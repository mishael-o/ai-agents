// Runs the public command with the real OpenCode and the real OpenChamber, as a user does.
// It changes the home folder, so it runs only on the test machines of .github/workflows/install.yml.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { readConfig } from '../src/config.mjs';
import { readAgent, readChoices } from '../src/files.mjs';
import { openTerminal } from './terminal.mjs';

const { APP, CI, GITHUB_REPOSITORY, GITHUB_SHA } = process.env;
assert.ok(CI, 'This test changes the home folder. Run it only on a test machine.');

const NAME = 'software-orchestrator';
const DEBUG_PORT = 9333;
const config = readConfig(fileURLToPath(new URL('../agents', import.meta.url)), NAME);
const source = readAgent(config.files, config);
const choices = readChoices(source.get(`${NAME}.md`));

const home = (...parts) => join(homedir(), ...parts);
const skillFolder = name => home('.agents', 'skills', name);

// Tries again until `read` returns a value.
const waitFor = async (what, read) => {
  for (let i = 0; i < 60; i++) {
    const value = await read();
    if (value) return value;
    await new Promise(done => setTimeout(done, 2000));
  }
  throw new Error(`This did not occur in two minutes: ${what}`);
};

// Gives OpenCode the models of the agent. No test sends a request to a model, so the address does not exist.
const addModels = () => {
  const providers = {};
  for (const name of Object.values(choices).flatMap(({ model, fallback }) => [model, fallback]).filter(Boolean)) {
    const [, provider, model, effort] = /^([^/]+)\/([^#]+)#(.+)$/.exec(name);
    providers[provider] ??= { env: ['TEST_KEY'], package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: 'http://localhost:9' }, models: {} };
    const { variants } = providers[provider].models[model] ??= { variants: [] };
    if (!variants.some(({ id }) => id === effort)) variants.push({ id: effort });
  }
  mkdirSync(home('.config', 'opencode'), { recursive: true });
  writeFileSync(home('.config', 'opencode', 'opencode.json'), JSON.stringify({ providers }));
};

const startSetup = () => openTerminal(`npx -y github:${GITHUB_REPOSITORY}#${GITHUB_SHA} ${NAME}`, { seconds: 180 });

// Presses the Enter key for each question. The setup asks about OpenChamber only if the extension is not installed.
const acceptAll = async (setup, ...questions) => {
  for (const question of ['Looks good, continue', ...questions, `Install ${NAME}?`]) {
    await setup.see(question);
    setup.press('enter');
  }
};

const finish = async setup => {
  const exitCode = await setup.end();
  console.log(setup.text());
  assert.equal(exitCode, 0);
  return setup.text();
};
const startOpenChamber = async () => {
  // The Linux test machine does not permit the sandbox of the app.
  const parameters = [`--remote-debugging-port=${DEBUG_PORT}`, ...process.platform === 'linux' ? ['--no-sandbox'] : []];
  spawn(APP, parameters, { detached: true, stdio: 'ignore' }).unref();
  const browser = await waitFor('OpenChamber starts', () => chromium.connectOverCDP(`http://127.0.0.1:${DEBUG_PORT}`).catch(() => undefined));
  const page = await waitFor('OpenChamber has a window', () => browser.contexts().flatMap(context => context.pages())[0]);
  await page.getByText('What are we working on?').waitFor({ timeout: 120_000 });
  return page;
};

addModels();

console.log('--- Without OpenChamber');
const first = startSetup();
await acceptAll(first, 'Do you use OpenChamber');
await finish(first);
assert.deepEqual(readAgent(home('.config', 'opencode', 'agents'), config), source);
for (const skill of ['caveman', 'asd-ste100', 'approval-page']) assert.ok(existsSync(join(skillFolder(skill), 'SKILL.md')), `The skill ${skill} is missing.`);
rmSync(skillFolder('approval-page'), { recursive: true });

console.log('--- With OpenChamber');
const page = await startOpenChamber();
try {
  // OpenChamber shows the reason of a refused extension for only some seconds, so write it down.
  page.on('response', async response => {
    if (response.url().endsWith('/api/guests') && !response.ok()) console.log('OpenChamber refused the extension:', await response.text());
  });
  const second = startSetup();
  await acceptAll(second, 'Do you use OpenChamber');
  // The app hides the roles of these buttons, so find them by their text.
  for (const text of [/^Add$/, /^Allow and enable$/]) await page.locator('button', { hasText: text }).click({ timeout: 60_000 });
  const extensions = home('.config', 'openchamber', 'extensions.json');
  const folder = await waitFor('OpenChamber installs the extension', () => {
    const installed = existsSync(extensions) ? JSON.parse(readFileSync(extensions, 'utf8')).installedIds ?? {} : {};
    return Object.keys(installed).find(path => installed[path] === 'approval-page');
  });
  assert.ok(existsSync(join(folder, 'skills', 'approval-page', 'SKILL.md')));
  assert.match(await finish(second), /Extension approval-page is installed\s/);

  const third = startSetup();
  await acceptAll(third);
  assert.match(await finish(third), /Extension approval-page is installed already/);
} finally {
  console.log((await page.locator('body').innerText()).slice(-1500));
  await page.screenshot({ path: 'openchamber.png' });
}
console.log('All steps passed.');
// The connection to OpenChamber keeps this process open.
process.exit();
