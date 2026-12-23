// Installs one agent as its agent.json tells. cli.mjs gives the functions that ask, print, and start programs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listAgents, readConfig } from './config.mjs';
import { installAgent, readAgent, readChoices, writeChoices } from './files.mjs';
import { askModel, findModel, readModels, withoutEffort } from './models.mjs';

const readJson = (file, standard) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : standard;

const isYes = answer => /^y(es)?$/i.test(answer);

const checkPrograms = run => {
  const version = program => {
    try { return run(`${program} --version`); } catch { throw new Error(`"${program}" is not installed. Install it, and start the setup again.`); }
  };
  version('git');
  if (Number(/\d+/.exec(version('opencode'))?.[0]) < 2) throw new Error('The agents need OpenCode 2 or later. Update OpenCode, and start the setup again.');
};

// Returns the settings of the agent that the user named in the command or chooses from the list.
const chooseAgent = async ({ ask, say, agentsFolder }, wanted) => {
  const names = listAgents(agentsFolder);
  if (names.includes(wanted)) return readConfig(agentsFolder, wanted);
  if (wanted) say(`There is no agent "${wanted}".`);
  say('Agents:');
  names.forEach((name, i) => say(`  ${i + 1}. ${name}: ${readConfig(agentsFolder, name).description}`));
  while (true) {
    const name = names[Number(await ask('Number of the agent [1]') || 1) - 1];
    if (name) return readConfig(agentsFolder, name);
    say('  This number is not in the list.');
  }
};

const showChoices = (say, models, choices) => {
  const cell = name => name && !findModel(models, name) ? `${name} (not available)` : name;
  const hasRoles = Object.keys(choices).some(role => role !== 'lead');
  const rows = [['Role', 'Model', hasRoles ? 'Fallback' : '']];
  for (const [role, { model, fallback }] of Object.entries(choices)) rows.push([role, cell(model), role === 'lead' ? '' : cell(fallback) || 'none']);
  const widths = [0, 1].map(column => Math.max(...rows.map(row => row[column].length)) + 2);
  say('');
  for (const [role, model, fallback] of rows) say(`  ${role.padEnd(widths[0])}${model.padEnd(widths[1])}${fallback}`.trimEnd());
  say('');
};

const canAskModel = (questions, role) => questions.includes(role === 'lead' ? 'lead' : 'roles');

// Puts back the models from the last time. A new version can change each model that the user cannot choose.
const restoreChoices = (choices, saved, questions) => {
  for (const [role, choice] of Object.entries(choices)) {
    if (!saved?.[role]) continue;
    if (canAskModel(questions, role)) choice.model = saved[role].model;
    if (role !== 'lead' && questions.includes('fallbacks')) choice.fallback = saved[role].fallback;
  }
};

// Asks only the questions that the agent permits, and changes the choices.
const askChoices = async (context, choices, { ask: questions, hint }) => {
  const { say } = context;
  say('  Press Enter to keep the model. To change it, write a part of a name, such as "opus".');
  if (questions.includes('fallbacks')) say('  Write - if you do not want a fallback.');
  if (hint) say(`  ${hint}`);
  for (const [role, choice] of Object.entries(choices)) {
    if (canAskModel(questions, role)) choice.model = await askModel(context, role, choice.model);
    if (role === 'lead') continue;
    // A fallback replaces a model that is not available, so it must be a different model.
    const isMainModel = name => Boolean(name) && withoutEffort(name) === withoutEffort(choice.model);
    if (isMainModel(choice.fallback)) choice.fallback = '';
    if (!questions.includes('fallbacks')) continue;
    const current = choice.fallback;
    choice.fallback = await askModel(context, `${role}, fallback`, current, true);
    while (isMainModel(choice.fallback)) {
      say('    This is the main model of the role. Choose a different model.');
      choice.fallback = await askModel(context, `${role}, fallback`, current, true);
    }
  }
};

export const setup = async context => {
  const { ask, say, run, home, env, wanted } = context;
  const config = await chooseAgent(context, wanted);
  const { name, extensions, skills } = config;
  const leadFile = `${name}.md`;
  const configFolder = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode');
  const liveFolder = join(configFolder, 'agents');
  const choicesFile = join(configFolder, `${name}.models.json`);

  say(`\nSetup of ${name} ${config.version}`);
  checkPrograms(run);

  const files = readAgent(config.files, config);
  const choices = readChoices(files.get(leadFile));
  const canChoose = config.ask.length > 0 && Object.keys(choices).length > 0;
  if (canChoose) {
    say('\nModels');
    const saved = readJson(choicesFile);
    restoreChoices(choices, saved, config.ask);
    const models = await readModels(run, say);
    showChoices(say, models, choices);
    const areAvailable = Object.values(choices).flatMap(({ model, fallback }) => [model, fallback]).every(model => !model || findModel(models, model));
    const isKept = saved && areAvailable && isYes(await ask('  Keep these models? (y/n) [y]') || 'y');
    if (!isKept) {
      await askChoices({ ask, say, models }, choices, config);
      showChoices(say, models, choices);
    }
    files.set(leadFile, writeChoices(files.get(leadFile), choices));
  }

  const live = readAgent(liveFolder, config);
  const removed = [...live.keys()].filter(file => !files.has(file));
  if (removed.length) say(`These files are not a part of the agent. The setup makes a backup and removes them: ${removed.join(', ')}`);
  if (!isYes(await ask(`Install ${name}? (y/n)`))) return say('Nothing changed.');

  const backupFolder = join(configFolder, 'agent-backups', new Date().toISOString().replace(/\D/g, '-').slice(0, 23));
  const isChanged = installAgent(files, live, liveFolder, backupFolder);
  if (canChoose) writeFileSync(choicesFile, `${JSON.stringify(choices, null, 2)}\n`);
  if (isChanged && live.size) say(`  Backup of the old agent: ${backupFolder}`);
  say(isChanged ? '  The agent is installed.' : '  The agent is installed already.');

  if (skills.length) say('\nSkills');
  for (const skill of skills) installSkill(context, skill.name, skill.source);
  if (extensions.length) await installExtensions(context, extensions);
  say(`\nThe setup is complete. Choose the agent "${name}" in OpenCode or OpenChamber.`);
};

const skillFolder = (home, name) => join(home, '.agents', 'skills', name);

const installSkill = ({ say, run, home }, name, source) => {
  const file = join(skillFolder(home, name), 'SKILL.md');
  if (existsSync(file)) return say(`  The skill ${name} is installed already.`);
  let output;
  try { output = run(`npx -y skills add ${source} --skill ${name} --global --yes --agent opencode`); } catch (error) { output = `${error.stdout ?? ''}${error.stderr ?? error.message}`; }
  if (!existsSync(file)) throw new Error(`The skill "${name}" from "${source}" is not installed.\n${output}`);
  say(`  The skill ${name} is installed.`);
};

const installExtensions = async (context, extensions) => {
  const { ask, say, openLink, home, env } = context;
  say('\nExtensions of OpenChamber');
  const appFolder = env.OPENCHAMBER_DATA_DIR || join(home, '.config', 'openchamber');
  const standard = existsSync(appFolder) ? 'y' : 'n';
  const hasApp = isYes(await ask(`  Do you use OpenChamber on this computer? (y/n) [${standard}]`) || standard);
  // This file has the folder and the ID of each extension.
  const installed = readJson(join(appFolder, 'extensions.json'), {}).installedIds ?? {};

  for (const { id, source, skill, without } of extensions) {
    if (!hasApp) {
      say(`  The extension ${id} needs OpenChamber, so the setup does not install it.${without ? ` ${without}` : ''}`);
      if (skill) installSkill(context, skill, source);
      continue;
    }
    if (Object.keys(installed).some(folder => installed[folder] === id && existsSync(folder))) say(`  The extension ${id} is installed already.`);
    else {
      openLink(`openchamber://extensions/install?url=${encodeURIComponent(source)}`);
      say(`  In the OpenChamber window, select Add, and approve the extension ${id}.`);
      say(`  If no window opens, add this address in Settings, Extensions: ${source}`);
    }
    // A setup without OpenChamber installs the skill alone. The extension contains the same skill.
    if (skill && existsSync(skillFolder(home, skill))) say(`  When the extension is installed, remove the folder ${skillFolder(home, skill)}, because the extension contains this skill.`);
  }
};
