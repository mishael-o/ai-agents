// Runs the full setup in a temporary home folder, with fake answers and a fake OpenCode. The keys and the screen are in terminal.test.mjs.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { listAgents, readConfig } from '../src/config.mjs';
import { readAgent, readChoices } from '../src/files.mjs';
import { readModels } from '../src/models.mjs';
import { setup } from '../src/setup.mjs';
import { Stop } from '../src/ui.mjs';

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
    return { providerID, id: id.join('/'), name: id.join('/').toUpperCase(), enabled: true, variants: efforts.map(effort => ({ id: effort })) };
  }),
});

const ESCAPE = Symbol('the Escape key');

// `answers` maps a part of a question to its answers, in sequence. Each other question gets the Enter key.
const start = async (wanted, answers = {}, { models = MODELS, version = 'opencode v2.6.7', folder = agentsFolder, onPause = () => {} } = {}) => {
  const result = { text: '', links: [], commands: [], questions: [] };
  const left = Object.entries(answers).map(([part, list]) => [part, [...list]]);
  const say = (...parts) => { result.text += `${stripVTControlCharacters(parts.join('\n'))}\n`; };
  const answer = (message, standard, options) => {
    const question = stripVTControlCharacters(message);
    const list = left.find(([part, values]) => question.includes(part) && values.length)?.[1];
    const value = list ? list.shift() : standard;
    result.questions.push(question);
    say(question, ...options?.map(({ value, label = value, hint = '' }) => `- ${label} ${hint}`) ?? []);
    assert.ok(result.questions.length < 100, 'The setup asks the same question again and again.');
    if (value === ESCAPE) return undefined;
    if (options) assert.ok(options.some(option => option.value === value), `"${question}" has no option "${value}".`);
    return value;
  };
  const ui = {
    start: () => {},
    select: async (message, options, current) => answer(message, current ?? options[0].value, options),
    search: async (message, options, current) => answer(message, current ?? options[0].value, options),
    confirm: async (message, standard = true) => answer(message, standard),
    wait: async (message, stopText, work) => { say(message); say(await work(say)); },
    note: say, info: say, warn: say, end: say,
  };
  const run = async command => {
    result.commands.push(command);
    if (command === 'opencode --version') return version;
    if (command.startsWith('opencode api')) return modelList(models);
    const skill = /--skill (\S+)/.exec(command)?.[1];
    if (skill) write(join(home, '.agents', 'skills', skill, 'SKILL.md'), 'skill');
    return '';
  };
  await setup({ ui, run, openLink: link => result.links.push(link), pause: async () => onPause(), secondsForApproval: 5, home, env: {}, agentsFolder: folder, wanted });
  result.unused = left.filter(([, list]) => list.length);
  assert.deepEqual(result.unused, [], 'The setup did not ask each question of the test.');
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

  const { text } = await start('third', { 'Which agent': ['first'] });
  for (const part of ['There is no agent "third"', '- first About first']) assert.ok(text.includes(part), part);
  assert.ok(readLive('first').size);
});

test('An agent without settings has only one question', async () => {
  addAgent('simple', 'model: test/gone#high\n');
  const { questions, commands } = await start('simple');
  assert.deepEqual(questions, ['Install simple?']);
  assert.deepEqual(commands.sort(), ['git --version', 'opencode --version']);
  assert.deepEqual(readdirSync(configFolder()), ['agents']);
});

test('An agent without a model does not need the models of OpenCode', async () => {
  addAgent('simple', 'No model.', { ask: ['lead'] });
  const { questions } = await start('simple', {}, { models: new Map() });
  assert.equal(questions.length, 1);
});

test('The setup reads the models one time', async () => {
  addTeam();
  const { commands } = await start('team', { 'your team': ['lead', 'reviewer', 'worker'] });
  assert.equal(commands.filter(command => command.startsWith('opencode api')).length, 1);
});

test('The menu shows only the models in "ask"', async () => {
  addTeam({ ask: ['lead'] });
  const { text } = await start('team', { 'your team': ['lead'], 'model for lead': ['test/two'], 'effort for TWO': ['max'] });
  assert.ok(!text.includes('- reviewer'));
  assert.deepEqual(liveChoices(), { ...readChoices(TEAM), lead: { model: 'test/two#max' } });

  addTeam({ ask: ['fallbacks'] });
  const second = await start('team', { 'your team': ['worker'], 'fallback for worker': ['test/two'], 'effort for TWO': ['low'] });
  assert.ok(!second.questions.some(question => question.includes('model for')));
  assert.equal(liveChoices().worker.fallback, 'test/two#low');
});

test('An update changes the models that the user cannot choose, and keeps the others', async () => {
  addTeam({ ask: ['lead'] });
  await start('team', { 'your team': ['lead'], 'model for lead': ['test/two'], 'effort for': ['max'] });
  addAgent('team', TEAM.replace('`test/two#high` | `test/one#high`', '`test/three#high` | none, ask the user'), { ...TEAM_CONFIG, ask: ['lead'] });
  await start('team');
  assert.equal(liveChoices().lead.model, 'test/two#max');
  assert.deepEqual(liveChoices().reviewer, { model: 'test/three#high', fallback: '' });
});

test('The setup writes the chosen models, remembers them, and can go back to the recommended models', async () => {
  addTeam();
  await start('team', { 'your team': ['lead', 'reviewer'], 'model for lead': ['test/two'], 'effort for TWO': ['low'], 'model for reviewer': ['test/plain'], 'fallback for reviewer': ['none'] });
  const chosen = { lead: { model: 'test/two#low' }, reviewer: { model: 'test/plain', fallback: '' }, worker: readChoices(TEAM).worker };
  assert.deepEqual(liveChoices(), chosen);

  const { text, commands } = await start('team');
  assert.match(text, /Agent team is installed already/);
  assert.ok(!commands.some(command => command.startsWith('npx')));
  assert.deepEqual(liveChoices(), chosen);

  await start('team', { 'your team': ['reset'] });
  assert.deepEqual(liveChoices(), readChoices(TEAM));
});

test('The Escape key goes back to the menu, and keeps the finished answers', async () => {
  addTeam();
  await start('team', { 'your team': ['lead', 'reviewer', 'worker'], 'effort for ONE': [ESCAPE, 'max'], 'model for reviewer': ['test/three'], 'fallback for reviewer': [ESCAPE], 'model for worker': ['test/one'] });
  assert.deepEqual(liveChoices(), { lead: { model: 'test/one#medium' }, reviewer: { model: 'test/three#high', fallback: 'test/one#high' }, worker: { model: 'test/one#max', fallback: '' } });
});

test('A fallback replaces a model that is not available', async () => {
  addTeam();
  const { text } = await start('team', {}, { models: new Map([['test/one', EFFORTS]]) });
  assert.match(text, /reviewer: test\/one#high replaces test\/two#high/);
  assert.deepEqual(liveChoices(), { ...readChoices(TEAM), reviewer: { model: 'test/one#high', fallback: '' } });

  // The setup uses the first model again when it is available again, but not if the user chose a different one.
  await start('team');
  assert.deepEqual(liveChoices(), readChoices(TEAM));
  await start('team', { 'your team': ['lead'], 'effort for ONE': ['max'] }, { models: new Map([['test/one', EFFORTS]]) });
  await start('team');
  assert.deepEqual(liveChoices(), { ...readChoices(TEAM), lead: { model: 'test/one#max' } });
});

test('The recommended models do not contain a model that is not available', async () => {
  addTeam();
  await start('team', { 'your team': ['lead', 'reset'], 'effort for ONE': ['max'] }, { models: new Map([['test/one', EFFORTS]]) });
  assert.deepEqual(liveChoices(), { ...readChoices(TEAM), reviewer: { model: 'test/one#high', fallback: '' } });
});

test('A fallback that the user cannot choose is not the main model', async () => {
  addTeam({ ask: ['roles'] });
  await start('team', { 'your team': ['reviewer'], 'model for reviewer': ['test/one'] });
  await start('team');
  assert.deepEqual(liveChoices().reviewer, { model: 'test/one#high', fallback: '' });
});

test('A role needs a model that is available, but no fallback', async () => {
  addTeam();
  const { text } = await start('team', { 'Choose a model for lead, reviewer, worker': ['lead'], 'Choose a model for reviewer, worker': ['reviewer'], 'Choose a model for worker': ['worker'] }, { models: PLAIN });
  assert.match(text, /reviewer: test\/one#high is removed as the fallback/);
  assert.match(text, /lead: test\/one#medium has no replacement/);
  assert.match(text, /There is no other model for a fallback/);
  assert.deepEqual(liveChoices().reviewer, { model: 'test/plain', fallback: '' });
});

test('The setup shows a model that is not available and that the user cannot choose', async () => {
  addAgent('team', TEAM.replace('test/two#high', 'test/gone#high'), { ...TEAM_CONFIG, ask: ['lead'] });
  const { text } = await start('team');
  assert.match(text, /reviewer: test\/gone#high has no replacement/);
});

test('A fallback cannot be the main model', async () => {
  addTeam();
  const { text } = await start('team', { 'your team': ['reviewer'], 'model for reviewer': ['test/one'] });
  assert.equal(liveChoices().reviewer.fallback, '');
  assert.ok(!text.split('fallback for reviewer')[1].split('Is this your team')[0].includes('test/one'));
});

test('The setup changes nothing if the user leaves a menu', async () => {
  addTeam();
  for (const answers of [{ 'your team': [ESCAPE] }, { 'OpenChamber on': [ESCAPE] }, { 'Install ': [ESCAPE] }, { 'Install ': [false] }]) await assert.rejects(start('team', answers), Stop);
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
  const appFolder = join(home, '.config', 'openchamber');
  const skill = join(home, '.agents', 'skills', 'page-skill');
  const first = await start('team');
  assert.ok(existsSync(skill) && !first.links.length);
  assert.match(first.text, /The agent works without the page/);

  mkdirSync(appFolder, { recursive: true });
  const second = await start('team');
  assert.deepEqual(second.links, ['openchamber://extensions/install?url=https%3A%2F%2Fexample.com%2Fpage.git']);
  assert.match(second.text, /Extension page is not approved yet/);
  assert.match(second.text, /Add this address in Settings, Extensions: https:\/\/example\.com\/page\.git/);
  assert.ok(!second.text.includes('remove the older copy'));

  let seconds = 0;
  const approve = () => { if (++seconds === 3) write(join(appFolder, 'extensions.json'), JSON.stringify({ installedIds: { [home]: 'page' } })); };
  const third = await start('team', {}, { onPause: approve });
  assert.equal(seconds, 3);
  assert.match(third.text, /Extension page is installed\n/);
  assert.match(third.text, /remove the older copy/);

  const fourth = await start('team');
  assert.deepEqual(fourth.links, []);
  assert.ok(!fourth.questions.some(question => question.includes('OpenChamber')));
});

test('The setup waits for the models of OpenCode', async () => {
  const lists = [new Map(), new Map(), PLAIN];
  let waits = 0;
  const models = await readModels(async () => modelList(lists.shift()), async () => {}, () => waits++);
  assert.deepEqual([...models.keys()], ['test/plain']);
  assert.equal(waits, 2);
  await assert.rejects(readModels(async () => modelList(new Map()), async () => {}), /Sign in to a provider/);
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
