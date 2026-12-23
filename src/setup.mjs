// Installs the agent, its skills, and its approval page. cli.mjs gives the functions that ask, print, and start programs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installAgent, readAgent, readChoices, writeChoices } from './files.mjs';
import { askModel, findModel, readModels, withoutEffort } from './models.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const readJson = (file, standard) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : standard;

const isYes = answer => /^y(es)?$/i.test(answer);

const checkPrograms = run => {
  const version = program => {
    try { return run(`${program} --version`); } catch { throw new Error(`"${program}" is not installed. Install it, and start the setup again.`); }
  };
  version('git');
  if (Number(/\d+/.exec(version('opencode'))?.[0]) < 2) throw new Error('This agent needs OpenCode 2 or later. Update OpenCode, and start the setup again.');
};

const askChoices = async (context, choices) => {
  const { say } = context;
  say('  Press Enter to keep the model. To change it, write a part of a name, such as "opus".');
  say('  Write - if you do not want a fallback. A reviewer is most useful if its model is not the model of the lead.');
  for (const [role, choice] of Object.entries(choices)) {
    choice.model = await askModel(context, role, choice.model);
    if (role === 'lead') continue;
    // A fallback replaces a model that is not available, so it must be a different model.
    const isMainModel = name => Boolean(name) && withoutEffort(name) === withoutEffort(choice.model);
    const current = isMainModel(choice.fallback) ? '' : choice.fallback;
    choice.fallback = await askModel(context, `${role}, fallback`, current, true);
    while (isMainModel(choice.fallback)) {
      say('    This is the main model of the role. Choose a different model.');
      choice.fallback = await askModel(context, `${role}, fallback`, current, true);
    }
  }
};

const showChoices = (say, choices) => {
  const rows = [['Role', 'Model', 'Fallback'], ...Object.entries(choices).map(([role, { model, fallback }]) => [role, model, role === 'lead' ? '' : fallback || 'none'])];
  const widths = [0, 1].map(column => Math.max(...rows.map(row => row[column].length)) + 2);
  say('');
  for (const [role, model, fallback] of rows) say(`  ${role.padEnd(widths[0])}${model.padEnd(widths[1])}${fallback}`);
  say('');
};

export const setup = async ({ ask, say, run, openLink, home, env }) => {
  const settings = readJson(join(ROOT, 'setup.json'));
  const leadFile = `${settings.name}.md`;
  const configFolder = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode');
  const liveFolder = join(configFolder, 'agents');
  const choicesFile = join(configFolder, `${settings.name}.models.json`);
  const skillFolder = name => join(home, '.agents', 'skills', name);

  say(`Setup of ${settings.name} ${settings.version}\n`);
  checkPrograms(run);

  say('Step 1 of 3: Models');
  const files = readAgent(join(ROOT, 'agent'), settings);
  const choices = readChoices(files.get(leadFile));
  // The models that the user chose the last time replace the models of the version.
  const saved = readJson(choicesFile);
  for (const role of Object.keys(choices)) Object.assign(choices[role], saved?.[role]);
  const models = await readModels(run, say);
  showChoices(say, choices);
  const areAvailable = Object.values(choices).flatMap(({ model, fallback }) => [model, fallback]).every(name => !name || findModel(models, name));
  const isKept = saved && areAvailable && isYes(await ask('  Keep these models? (y/n) [y]') || 'y');
  if (!isKept) {
    await askChoices({ ask, say, models }, choices);
    showChoices(say, choices);
  }

  const live = readAgent(liveFolder, settings);
  const removed = [...live.keys()].filter(file => !files.has(file));
  if (removed.length) say(`These files are not a part of the agent. The setup makes a backup and removes them: ${removed.join(', ')}`);
  if (!isYes(await ask('Install the agent with these models? (y/n)'))) return say('Nothing changed.');

  files.set(leadFile, writeChoices(files.get(leadFile), choices));
  const backupFolder = join(configFolder, 'agent-backups', new Date().toISOString().replace(/\D/g, '-').slice(0, 23));
  const isChanged = installAgent(files, live, liveFolder, backupFolder);
  writeFileSync(choicesFile, `${JSON.stringify(choices, null, 2)}\n`);
  if (isChanged && live.size) say(`  Backup of the old agent: ${backupFolder}`);
  say(isChanged ? '  The agent is installed.' : '  The agent is installed already.');

  const installSkill = ({ name, source }) => {
    const file = join(skillFolder(name), 'SKILL.md');
    if (existsSync(file)) return say(`  ${name} is installed already.`);
    let output;
    try { output = run(`npx -y skills add ${source} --skill ${name} --global --yes --agent opencode`); } catch (error) { output = `${error.stdout ?? ''}${error.stderr ?? error.message}`; }
    if (!existsSync(file)) throw new Error(`The skill "${name}" from "${source}" is not installed.\n${output}`);
    say(`  ${name} is installed.`);
  };
  say('\nStep 2 of 3: Skills');
  settings.skills.forEach(installSkill);

  say('\nStep 3 of 3: Approval page');
  const { id, source } = settings.extension;
  const appFolder = env.OPENCHAMBER_DATA_DIR || join(home, '.config', 'openchamber');
  const standard = existsSync(appFolder) ? 'y' : 'n';
  const answer = await ask(`  Do you use OpenChamber on this computer? (y/n) [${standard}]`) || standard;
  if (!isYes(answer)) {
    say('  The page needs OpenChamber. Without it, the agent shows the same list as text. This needs only the skill.');
    installSkill({ name: id, source });
  } else {
    // This file has the folder and the ID of each extension.
    const installed = readJson(join(appFolder, 'extensions.json'), {}).installedIds ?? {};
    if (Object.keys(installed).some(folder => installed[folder] === id && existsSync(folder))) say(`  ${id} is installed already.`);
    else {
      openLink(`openchamber://extensions/install?url=${encodeURIComponent(source)}`);
      say(`  Approve the installation of ${id} in the OpenChamber window.`);
      say(`  If no window opens, add this address in Settings, Extensions: ${source}`);
    }
    // A setup without OpenChamber installs the skill alone. The extension contains the same skill.
    if (existsSync(skillFolder(id))) say(`  After the installation, remove the folder ${skillFolder(id)}, because the extension contains this skill.`);
  }
  say(`\nThe setup is complete. Choose the agent "${settings.name}" in OpenCode or OpenChamber.`);
};
