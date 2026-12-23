// Starts the setup in a real terminal and presses keys, with fake "opencode" and "npx" programs. The steps are in setup.test.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';
import { readAgent, readChoices } from '../src/files.mjs';
import { openTerminal } from './terminal.mjs';

const NAME = 'software-orchestrator';
const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const SOURCE = readFileSync(new URL(`../agents/${NAME}/files/${NAME}.md`, import.meta.url), 'utf8');

const FAKE_PROGRAM = `
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const [program, ...parameters] = process.argv.slice(2);
if (program === 'opencode') console.log(parameters[0] === 'api' ? process.env.FAKE_MODELS : 'opencode v2.6.7');
else {
  const folder = join(homedir(), '.agents', 'skills', parameters[parameters.indexOf('--skill') + 1]);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'SKILL.md'), 'skill');
}`;

let home;
let env;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'terminal test '));
  const script = join(home, 'fake.mjs');
  writeFileSync(script, FAKE_PROGRAM);
  for (const program of ['opencode', 'npx']) {
    writeFileSync(join(home, `${program}.cmd`), `@node "${script}" ${program} %*\r\n`);
    writeFileSync(join(home, program), `#!/bin/sh\nexec node "${script}" ${program} "$@"\n`);
    chmodSync(join(home, program), 0o755);
  }
  const models = {};
  for (const name of Object.values(readChoices(SOURCE)).flatMap(({ model, fallback }) => [model, fallback]).filter(Boolean)) {
    const [, providerID, id, effort] = /^([^/]+)\/([^#]+)#(.+)$/.exec(name);
    const model = models[`${providerID}/${id}`] ??= { providerID, id, name: id, enabled: true, variants: [] };
    if (!model.variants.some(variant => variant.id === effort)) model.variants.push({ id: effort });
  }
  models.new = { providerID: 'test', id: 'new-model', name: 'New Model', enabled: true, variants: [{ id: 'low' }, { id: 'high' }] };
  const { XDG_CONFIG_HOME, OPENCHAMBER_DATA_DIR, CI, ...rest } = process.env;
  const pathName = Object.keys(rest).find(key => key.toUpperCase() === 'PATH');
  env = { ...rest, [pathName]: `${home}${delimiter}${rest[pathName]}`, HOME: home, USERPROFILE: home, FAKE_MODELS: JSON.stringify({ data: Object.values(models) }) };
});
afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }));

const configFolder = () => join(home, '.config', 'opencode');
const readLive = () => readAgent(join(configFolder(), 'agents'), { name: NAME, roleFolders: ['orchestrator'] }).get(`${NAME}.md`);
const open = () => openTerminal(`node "${CLI}" ${NAME}`, { env });

test('The keyboard changes a model and installs the agent', async () => {
  const terminal = open();
  await terminal.see('Looks good, continue');
  terminal.press('down', 'enter');
  await terminal.see('Which model for lead?');
  // The search does not read the color codes, such as "22". A text without a result gives a message.
  terminal.press('22');
  await terminal.see('No matches found');
  terminal.press('enter');
  await terminal.see('No model has this text');
  terminal.press('newx', 'backspace');
  await terminal.see('(1 match)');
  terminal.press('enter');
  await terminal.see('How much effort for New Model?');
  terminal.press('up', 'enter');
  await terminal.see('lead               test/new-model#low');
  await terminal.see('Looks good, continue');
  terminal.press('enter');
  await terminal.see('Do you use OpenChamber');
  terminal.press('enter');
  await terminal.see(`Install ${NAME}?`);
  terminal.press('enter');
  assert.equal(await terminal.end(), 0);
  assert.match(terminal.text(), /Ready to work!/);
  assert.equal(readChoices(readLive()).lead.model, 'test/new-model#low');
  for (const skill of ['caveman', 'asd-ste100', 'approval-page']) assert.ok(existsSync(join(home, '.agents', 'skills', skill)), skill);
});

test('Escape goes back, and Ctrl+C stops the setup without a change', async () => {
  const terminal = open();
  await terminal.see('Looks good, continue');
  terminal.press('down', 'enter');
  await terminal.see('Search:');
  terminal.press('escape');
  await terminal.see('Looks good, continue');
  terminal.press('down', 'enter');
  await terminal.see('Search:');
  terminal.press('stop');
  assert.equal(await terminal.end(), 0);
  assert.match(terminal.text(), /Nothing changed/);
  assert.ok(!existsSync(configFolder()));
});

test('Without a terminal, the setup needs --yes', () => {
  const run = (...parameters) => spawnSync('node', [CLI, ...parameters], { env, input: '', encoding: 'utf8' });
  const refused = run(NAME);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout + refused.stderr, /add --yes/);
  assert.ok(!existsSync(configFolder()));

  const misspelled = run('sofware-orchestrator', '--yes');
  assert.equal(misspelled.status, 1);
  assert.match(misspelled.stdout + misspelled.stderr, /cannot answer this question: Which agent/);
  assert.ok(!existsSync(configFolder()));

  const installed = run(NAME, '--yes');
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  assert.equal(readLive(), SOURCE);
  assert.deepEqual(readdirSync(configFolder()).sort(), ['agents', `${NAME}.models.json`]);
});
