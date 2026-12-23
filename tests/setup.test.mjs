// Runs the full setup in a temporary home folder, with fake answers and a fake OpenCode.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';
import { listAgents, readConfig } from '../src/config.mjs';
import { readAgent, readChoices } from '../src/files.mjs';
import { readModels } from '../src/models.mjs';
import { setup } from '../src/setup.mjs';

const REAL_AGENTS = fileURLToPath(new URL('../agents', import.meta.url));
const EFFORTS = ['low', 'medium', 'high', 'max'];
const PLAIN = new Map([['test/plain', []]]);
const MODELS = new Map([['test/one', EFFORTS], ['test/two', EFFORTS], ['test/three', EFFORTS], ...PLAIN]);

// An agent with two roles. The second role has no fallback.
const TEAM = `---
model: test/one#medium
---

| Role | Subagent | Model | Fallback |
| --- | --- | --- | --- |
| reviewer | \`team/reviewer\` | \`test/two#high\` | \`test/one#high\` |
| worker | \`team/worker\` | \`test/one#low\` | none, ask the user |
`;
const TEAM_CONFIG = {
  roleFolders: ['roles'],
  ask: ['lead', 'roles', 'fallbacks'],
  skills: [{ name: 'writing', source: 'someone/writing' }],
  extensions: [{ id: 'page', source: 'https://example.com/page.git', skill: 'page-skill', without: 'The agent works without the page.' }],
};

let home;
let agentsFolder;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'setup test '));
  agentsFolder = mkdtempSync(join(tmpdir(), 'setup agents '));
});
afterEach(() => [home, agentsFolder].forEach(folder => rmSync(folder, { recursive: true, force: true })));

const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const addAgent = (name, text, config = {}) => {
  write(join(agentsFolder, name, 'agent.json'), JSON.stringify({ description: `About ${name}`, version: 'v1', ...config }));
  write(join(agentsFolder, name, 'files', `${name}.md`), text);
  for (const folder of config.roleFolders ?? []) write(join(agentsFolder, name, 'files', folder, 'worker.md'), 'worker');
};
const addTeam = (config = {}) => addAgent('team', TEAM, { ...TEAM_CONFIG, ...config });

const configFolder = () => join(home, '.config', 'opencode');
const readLive = (name, roleFolders = []) => readAgent(join(configFolder(), 'agents'), { name, roleFolders });
const liveChoices = () => readChoices(readLive('team').get('team.md'));

// The answer of OpenCode for a map from the name of each model to its efforts.
const modelList = models => JSON.stringify({
  data: [...models].map(([name, efforts]) => {
    const [providerID, ...id] = name.split('/');
    return { providerID, id: id.join('/'), enabled: true, variants: efforts.map(effort => ({ id: effort })) };
  }),
});

// `answers` maps a part of a question to its answers, in sequence. Each other question gets the Enter key, and the installation gets "y".
const start = async (wanted, answers = {}, { models = MODELS, version = 'opencode v2.6.7', folder = agentsFolder } = {}) => {
  const result = { text: '', links: [], commands: [], questions: 0 };
  const left = Object.entries({ 'Install ': ['y'], ...answers }).map(([part, list]) => [part, [...list]]);
  const ask = async question => {
    const answer = left.find(([part, list]) => question.includes(part) && list.length)?.[1].shift() ?? '';
    result.text += `${question}: ${answer}\n`;
    assert.ok(++result.questions < 100, 'The setup asks the same question again and again.');
    return answer;
  };
  const run = command => {
    result.commands.push(command);
    if (command === 'opencode --version') return version;
    if (command.startsWith('opencode api')) return modelList(models);
    const skill = /--skill (\S+)/.exec(command)?.[1];
    if (skill) write(join(home, '.agents', 'skills', skill, 'SKILL.md'), 'skill');
    return '';
  };
  await setup({ ask, say: text => { result.text += `${text}\n`; }, run, openLink: link => result.links.push(link), home, env: {}, agentsFolder: folder, wanted });
  return result;
};

for (const name of listAgents(REAL_AGENTS)) {
  test(`The agent ${name} is complete, and the Enter key installs it without a change`, async () => {
    const config = readConfig(REAL_AGENTS, name);
    const source = readAgent(config.files, config);
    const choices = readChoices(source.get(`${name}.md`));
    if (config.ask.includes('lead')) assert.ok(choices.lead, 'The agent file needs a line "model:".');
    if (config.ask.includes('roles') || config.ask.includes('fallbacks')) assert.ok(Object.keys(choices).length > 1, 'The agent file needs a table with the roles.');
    // The fake OpenCode has exactly the models and the efforts of this agent.
    const models = new Map();
    for (const choice of Object.values(choices).flatMap(({ model, fallback }) => [model, fallback]).filter(Boolean)) {
      const [model, effort] = choice.split('#');
      models.set(model, [...models.get(model) ?? [], ...effort ? [effort] : []]);
    }
    await start(name, {}, { models, folder: REAL_AGENTS });
    assert.deepEqual(readLive(name, config.roleFolders), source);
  });
}

test('Two agents do not use the same role folder', () => {
  // The setup of one agent removes the files of the other agent from this folder.
  const folders = listAgents(REAL_AGENTS).flatMap(name => readConfig(REAL_AGENTS, name).roleFolders);
  assert.equal(new Set(folders).size, folders.length);
});

test('The user chooses the agent in the command or from a list', async () => {
  addAgent('first', 'first');
  addAgent('second', 'second');
  await start('second');
  assert.ok(readLive('second').size && !readLive('first').size);

  const { text } = await start('third', { Number: ['9', '1'] });
  for (const part of ['There is no agent "third"', '1. first: About first', 'This number is not in the list']) assert.ok(text.includes(part), part);
  assert.ok(readLive('first').size);
});

test('An agent without settings has only one question', async () => {
  addAgent('simple', 'model: test/gone#high\n');
  const { questions, commands } = await start('simple');
  assert.equal(questions, 1);
  assert.deepEqual(commands, ['git --version', 'opencode --version']);
  assert.deepEqual(readdirSync(configFolder()), ['agents']);
});

test('An agent without a model does not need the models of OpenCode', async () => {
  addAgent('simple', 'No model.', { ask: ['lead'] });
  const { questions } = await start('simple', {}, { models: new Map() });
  assert.equal(questions, 1);
});

test('The setup asks only the questions in "ask"', async () => {
  addTeam({ ask: ['lead'] });
  const { text } = await start('team', { 'lead [': ['test/two#max'] });
  assert.ok(!text.includes('reviewer ['));
  assert.deepEqual(liveChoices(), { ...readChoices(TEAM), lead: { model: 'test/two#max' } });

  addTeam({ ask: ['fallbacks'] });
  const second = await start('team', { 'Keep these': ['n'], 'worker, fallback [none]': ['test/two#low'] });
  assert.ok(!second.text.includes('worker ['));
  assert.equal(liveChoices().worker.fallback, 'test/two#low');
});

test('An update changes the models that the user cannot choose, and keeps the others', async () => {
  addTeam({ ask: ['lead'] });
  await start('team', { 'lead [': ['test/two#max'] });
  addAgent('team', TEAM.replace('`test/two#high` | `test/one#high`', '`test/three#high` | none, ask the user'), { ...TEAM_CONFIG, ask: ['lead'] });
  await start('team');
  assert.equal(liveChoices().lead.model, 'test/two#max');
  assert.deepEqual(liveChoices().reviewer, { model: 'test/three#high', fallback: '' });
});

test('The setup shows a model that is not available', async () => {
  addAgent('simple', 'model: test/gone#high\n', { ask: ['lead'] });
  const { text } = await start('simple', { 'lead [': ['test/one#high'] });
  assert.match(text, /test\/gone#high \(not available\)/);
});

test('The setup writes the chosen models, and remembers them', async () => {
  addTeam();
  await start('team', { 'lead [': ['TEST/two#LOW'], 'reviewer [': ['test/plain'], 'reviewer, fallback': ['-'] });
  assert.deepEqual(liveChoices(), { lead: { model: 'test/two#low' }, reviewer: { model: 'test/plain', fallback: '' }, worker: readChoices(TEAM).worker });

  const { text, commands } = await start('team');
  assert.match(text, /The agent is installed already/);
  assert.ok(!commands.some(command => command.startsWith('npx')));
  assert.ok(!text.includes('lead ['), 'One answer keeps all models');

  await start('team', { 'Keep these models': ['no'], 'Install ': ['Yes'], 'lead [': ['test/one#high'] });
  assert.equal(liveChoices().lead.model, 'test/one#high');
});

test('An incorrect answer gets the question again', async () => {
  addTeam();
  const { text } = await start('team', { 'lead [': ['TWO#', 'test/t', 'test/t'], Number: ['99', '1'], 'Effort:': ['much', 'max'] });
  for (const part of ['No model has this text', 'This number is not in the list', 'This effort is not in the list']) assert.ok(text.includes(part), part);
  assert.equal(liveChoices().lead.model, 'test/three#max');
});

test('A role needs a model that is available, but no fallback', async () => {
  addTeam();
  const { text } = await start('team', { 'lead [': ['', 'test/plain'], 'reviewer [': ['test/plain'], 'worker [': ['test/plain'] }, { models: PLAIN });
  assert.match(text, /This role needs a model/);
  assert.match(text, /is not available, Enter for no fallback/);
  assert.deepEqual(liveChoices().reviewer, { model: 'test/plain', fallback: '' });
});

test('A fallback cannot be the main model with a different effort', async () => {
  addTeam();
  const { text } = await start('team', { 'reviewer, fallback': ['test/two#low', '-'] });
  assert.match(text, /This is the main model of the role/);
  assert.equal(liveChoices().reviewer.fallback, '');
});

test('The setup changes nothing without "y"', async () => {
  addTeam();
  const { text } = await start('team', { 'Install ': ['n'] });
  assert.match(text, /Nothing changed/);
  assert.deepEqual(readdirSync(home), []);
});

test('The setup makes a backup of the old files, and keeps other agents', async () => {
  addTeam();
  const agents = join(configFolder(), 'agents');
  write(join(agents, 'team.md'), 'old');
  write(join(agents, 'roles', 'old-role.md'), 'old role');
  write(join(agents, 'other.md'), 'other');
  const { text } = await start('team');
  assert.match(text, /removes them: roles\/old-role\.md/);
  assert.deepEqual([...readLive('team', ['roles']).keys()], ['team.md', 'roles/worker.md']);
  assert.equal(readFileSync(join(agents, 'other.md'), 'utf8'), 'other');
  const backups = join(configFolder(), 'agent-backups');
  const backup = readAgent(join(backups, readdirSync(backups)[0]), { name: 'team', roleFolders: ['roles'] });
  assert.deepEqual([...backup.values()], ['old', 'old role']);
});

test('OpenChamber gets the extension, and other computers get only the skill', async () => {
  addTeam();
  const skill = join(home, '.agents', 'skills', 'page-skill');
  const first = await start('team');
  assert.ok(existsSync(skill) && !first.links.length);
  assert.match(first.text, /page needs OpenChamber.*The agent works without the page/);

  mkdirSync(join(home, '.config', 'openchamber'), { recursive: true });
  const second = await start('team');
  assert.deepEqual(second.links, ['openchamber://extensions/install?url=https%3A%2F%2Fexample.com%2Fpage.git']);
  assert.match(second.text, /remove the folder/);

  write(join(home, '.config', 'openchamber', 'extensions.json'), JSON.stringify({ installedIds: { [home]: 'page' } }));
  assert.deepEqual((await start('team')).links, []);
});

test('The setup waits for the models of OpenCode', async () => {
  const lists = [new Map(), new Map(), PLAIN];
  const said = [];
  const models = await readModels(() => modelList(lists.shift()), text => said.push(text), 0);
  assert.deepEqual(models, PLAIN);
  assert.equal(said.length, 1);
  await assert.rejects(readModels(() => modelList(new Map()), () => {}, 0), /Sign in to a provider/);
});

test('The setup stops if OpenCode is too old', async () => {
  addTeam();
  await assert.rejects(start('team', {}, { version: '1.19.6' }), /need OpenCode 2/);
});

test('A mistake in an agent gives a clear message', async () => {
  const mistakes = [
    [{ skils: [] }, /"skils" is not a setting/],
    [{ version: '' }, /"version" is missing/],
    [{ roleFolders: 'roles' }, /"roleFolders" must be a list/],
    [{ roleFolders: [] }, /does not install .*worker\.md/],
    [{ ask: ['worker'] }, /"worker" is not a question/],
    [{ skills: [{ name: 'writing' }] }, /Each skill needs/],
    [{ extensions: [{ source: 'x' }] }, /Each extension needs/],
  ];
  addTeam();
  for (const [settings, message] of mistakes) {
    write(join(agentsFolder, 'team', 'agent.json'), JSON.stringify({ description: 'About team', version: 'v1', ...TEAM_CONFIG, ...settings }));
    await assert.rejects(start('team'), message);
  }
  write(join(agentsFolder, 'team', 'agent.json'), '{ "version": "v1", }');
  await assert.rejects(start('team'), /"team" is not correct\. agent\.json/);
  addAgent('team', TEAM.replace('none, ask the user', 'none'), TEAM_CONFIG);
  await assert.rejects(start('team'), /This row .* worker/);
  rmSync(join(agentsFolder, 'team', 'files', 'team.md'));
  await assert.rejects(start('team'), /files\/team\.md is missing/);
});
