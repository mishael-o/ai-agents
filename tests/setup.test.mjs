// Runs the full setup in a temporary home folder, with fake answers and a fake OpenCode.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';
import { readAgent, readChoices, writeChoices } from '../src/files.mjs';
import { readModels } from '../src/models.mjs';
import { setup } from '../src/setup.mjs';

const settings = JSON.parse(readFileSync(new URL('../setup.json', import.meta.url), 'utf8'));
const source = readAgent(fileURLToPath(new URL('../agent', import.meta.url)), settings);
const leadFile = `${settings.name}.md`;
const standard = readChoices(source.get(leadFile));
const efforts = ['low', 'medium', 'high', 'max'];
// The models of the agent, and three models for the answers in the tests.
const names = ['test/one', 'test/two', 'test/plain', ...new Set(Object.values(standard).flatMap(({ model, fallback }) => [model, fallback]).filter(Boolean).map(name => name.split('#')[0]))];

let home;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'setup test ')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

const file = (...parts) => join(home, ...parts);
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const live = () => readAgent(file('.config', 'opencode', 'agents'), settings);

// The answer of OpenCode for a list of models. The model "plain" has no efforts.
const modelList = models => JSON.stringify({
  data: models.map(name => {
    const [providerID, id] = name.split('/');
    return { providerID, id, enabled: true, variants: id === 'plain' ? [] : efforts.map(effort => ({ id: effort })) };
  }),
});

// `answers` maps a part of a question to its answers, in sequence. Each other question gets the Enter key, and the installation gets "y".
const start = async (answers = {}, { models = names, version = 'opencode v2.6.7' } = {}) => {
  const result = { text: '', links: [], commands: [] };
  const left = Object.entries({ 'Install the agent': ['y'], ...answers }).map(([part, list]) => [part, [...list]]);
  const ask = async question => {
    const answer = left.find(([part, list]) => question.includes(part) && list.length)?.[1].shift() ?? '';
    result.text += `${question}: ${answer}\n`;
    assert.ok(result.text.length < 100_000, 'The setup asks the same question again and again.');
    return answer;
  };
  const run = command => {
    result.commands.push(command);
    if (command === 'opencode --version') return version;
    if (command.startsWith('opencode api')) return modelList(models);
    const skill = /--skill (\S+)/.exec(command)?.[1];
    if (skill) write(file('.agents', 'skills', skill, 'SKILL.md'), 'skill');
    return '';
  };
  await setup({ ask, say: text => { result.text += `${text}\n`; }, run, openLink: link => result.links.push(link), home, env: {} });
  return result;
};

test('The Enter key installs the agent without a change', async () => {
  const { text } = await start();
  assert.deepEqual(live(), source);
  assert.match(text, /The agent is installed\.\n/);
  assert.ok(existsSync(file('.agents', 'skills', 'caveman', 'SKILL.md')) && existsSync(file('.agents', 'skills', 'asd-ste100', 'SKILL.md')));
});

test('The setup writes the chosen models, and remembers them', async () => {
  await start({ 'lead [': ['TEST/one#LOW'], 'worker [': ['test/plain'], 'worker, fallback': ['-'] });
  const choices = readChoices(live().get(leadFile));
  assert.equal(choices.lead.model, 'test/one#low');
  assert.deepEqual(choices.worker, { model: 'test/plain', fallback: '' });
  assert.deepEqual(choices.explorer, standard.explorer);

  const { text, commands } = await start();
  assert.match(text, /The agent is installed already/);
  assert.ok(!commands.some(command => command.startsWith('npx')));
  assert.equal(readChoices(live().get(leadFile)).lead.model, 'test/one#low');
  assert.ok(!text.includes('lead ['), 'One answer keeps all models');

  await start({ 'Keep these models': ['no'], 'Install the agent': ['Yes'], 'lead [': ['test/two#high'] });
  assert.equal(readChoices(live().get(leadFile)).lead.model, 'test/two#high');
});

test('An incorrect answer gets the question again', async () => {
  const { text } = await start({ 'lead [': ['TWO#', 'test/tw', 'test/tw'], Number: ['99', '1'], 'Effort:': ['much', 'max'] });
  for (const part of ['No model has this text', 'This number is not in the list', 'This effort is not in the list']) assert.ok(text.includes(part), part);
  assert.equal(readChoices(live().get(leadFile)).lead.model, 'test/two#max');
});

test('A role needs a model that is available, but no fallback', async () => {
  const answers = Object.fromEntries(Object.keys(standard).map(role => [`  ${role} [`, ['test/plain']]));
  answers['  lead ['].unshift('');
  const { text } = await start(answers, { models: ['test/plain'] });
  assert.match(text, /This role needs a model/);
  assert.match(text, /is not available, Enter for no fallback/);
  const { lead, worker } = readChoices(live().get(leadFile));
  assert.deepEqual([lead.model, worker.model, worker.fallback], ['test/plain', 'test/plain', '']);
});

test('A fallback cannot be the main model with a different effort', async () => {
  const { text } = await start({ 'worker, fallback': [standard.worker.model.replace(/#.*/, '#low'), '-'] });
  assert.match(text, /This is the main model of the role/);
  assert.equal(readChoices(live().get(leadFile)).worker.fallback, '');
});

test('The setup changes nothing without "y"', async () => {
  const { text } = await start({ 'Install the agent': ['n'] });
  assert.match(text, /Nothing changed/);
  assert.deepEqual(readdirSync(home), []);
});

test('The setup makes a backup of the old files, and keeps other agents', async () => {
  const agents = file('.config', 'opencode', 'agents');
  write(join(agents, leadFile), 'old');
  write(join(agents, settings.roleFolder, 'old-role.md'), 'old role');
  write(join(agents, 'other.md'), 'other');
  const { text } = await start();
  assert.match(text, /removes them: orchestrator\/old-role\.md/);
  assert.deepEqual(live(), source);
  assert.equal(readFileSync(join(agents, 'other.md'), 'utf8'), 'other');
  const backups = file('.config', 'opencode', 'agent-backups');
  const backup = readAgent(join(backups, readdirSync(backups)[0]), settings);
  assert.deepEqual([...backup.values()], ['old', 'old role']);
});

test('OpenChamber gets the extension, and other computers get only the skill', async () => {
  const skill = file('.agents', 'skills', settings.extension.id);
  const first = await start();
  assert.ok(existsSync(skill) && !first.links.length);

  mkdirSync(file('.config', 'openchamber'), { recursive: true });
  const second = await start();
  assert.deepEqual(second.links, ['openchamber://extensions/install?url=https%3A%2F%2Fgithub.com%2Fmishael-o%2Fapproval-page.git']);
  assert.match(second.text, /remove the folder/);

  write(file('.config', 'openchamber', 'extensions.json'), JSON.stringify({ installedIds: { [home]: settings.extension.id } }));
  assert.deepEqual((await start()).links, []);
});

test('The setup waits for the models of OpenCode', async () => {
  const lists = [[], [], ['test/one']];
  const said = [];
  const models = await readModels(() => modelList(lists.shift()), text => said.push(text), 0);
  assert.deepEqual([...models.keys()], ['test/one']);
  assert.equal(said.length, 1);
  await assert.rejects(readModels(() => modelList([]), () => {}, 0), /Sign in to a provider/);
});

test('The setup stops if OpenCode is too old', async () => {
  await assert.rejects(start({}, { version: '1.19.6' }), /needs OpenCode 2/);
});

test('A role without a fallback keeps its row', () => {
  const choices = structuredClone(standard);
  choices.worker.fallback = '';
  const text = writeChoices(source.get(leadFile), choices);
  assert.deepEqual(readChoices(text), choices);
  assert.equal(writeChoices(text, standard), source.get(leadFile));
});
