// Installs one agent as its agent.json tells. cli.mjs gives the functions that show menus and start programs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listAgents, readConfig } from './config.mjs';
import { installAgent, readAgent, readChoices, readJobs, writeChoices } from './files.mjs';
import { readModels } from './models.mjs';
import { choicesToSave, chooseTeam, copyChoices, useAvailableModels } from './team.mjs';
import { Stop, accent, dim, strong } from './ui.mjs';

const readJson = (file, standard) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : standard;

// Returns the settings of the agent that the user named in the command or chooses from the list.
const chooseAgent = async ({ ui, agentsFolder, wanted }) => {
  const names = listAgents(agentsFolder);
  if (names.includes(wanted)) return readConfig(agentsFolder, wanted);
  if (wanted) ui.warn(`There is no agent "${wanted}".`);
  const options = names.map(name => ({ value: name, hint: readConfig(agentsFolder, name).description }));
  const name = await ui.select('Which agent do you want?', options);
  if (!name) throw new Stop();
  return readConfig(agentsFolder, name);
};

const checkPrograms = async run => {
  const version = async program => {
    try { return await run(`${program} --version`); } catch { throw new Error(`"${program}" is not installed. Install it, and start the setup again.`); }
  };
  const [opencode] = await Promise.all([version('opencode'), version('git')]);
  const number = /\d+(\.\d+)*/.exec(opencode)?.[0];
  if (parseInt(number) < 2) throw new Error('The agents need OpenCode 2 or later. Update OpenCode, and start the setup again.');
  return `OpenCode ${number}`;
};

const skillFolder = (home, name) => join(home, '.agents', 'skills', name);
const hasSkill = (home, name) => existsSync(join(skillFolder(home, name), 'SKILL.md'));

const installSkill = async ({ ui, run, home }, { name, source }) => {
  if (hasSkill(home, name)) return ui.info(`Skill ${strong(name)} ${dim('is installed already')}`);
  await ui.wait(`Teaching the skill ${name}`, 'The setup is not complete. Start it again to install the other parts.', async () => {
    let output;
    try { output = await run(`npx -y skills add ${source} --skill ${name} --global --yes --agent opencode`); } catch (error) { output = `${error.stdout ?? ''}${error.stderr ?? error.message}`; }
    if (!hasSkill(home, name)) throw new Error(`The skill "${name}" from "${source}" is not installed.\n${output}`);
    return `Skill ${strong(name)} ${dim('is installed')}`;
  });
};

// Opens OpenChamber, and waits until the user approves the extension there.
const installExtension = async ({ ui, openLink, pause, secondsForApproval }, { id, source }, isInstalled) => {
  if (isInstalled(id)) return ui.info(`Extension ${strong(id)} ${dim('is installed already')}`);
  openLink(`openchamber://extensions/install?url=${encodeURIComponent(source)}`);
  let isApproved = false;
  // A longer text does not fit in a terminal of 80 columns, and then each step of the moving line stays on the screen.
  await ui.wait('Select Add in OpenChamber, then approve it (Escape: later)', `The agent is installed. To add ${id} later, start the setup again.`, async () => {
    for (let i = 0; i < secondsForApproval && !isApproved; i++) {
      await pause(1000);
      isApproved = isInstalled(id);
    }
    return `Extension ${strong(id)} ${dim(isApproved ? 'is installed' : 'is not approved yet')}`;
  });
  if (!isApproved) ui.warn(`You can approve ${id} later. If no window opened, or if nothing occurs after you select Add:\n1. Update OpenChamber.\n2. Add this address in Settings, Extensions: ${source}`);
};

const installExtensions = async (context, extensions, hasApp, isInstalled) => {
  const { ui, home } = context;
  for (const extension of extensions) {
    const { id, source, skill, without } = extension;
    if (hasApp) {
      await installExtension(context, extension, isInstalled);
      // A setup without OpenChamber installs the skill alone. The extension contains the same skill.
      if (skill && hasSkill(home, skill) && isInstalled(id)) ui.warn(`The extension contains the skill ${skill}, so remove the older copy: ${skillFolder(home, skill)}`);
      continue;
    }
    if (skill) await installSkill(context, { name: skill, source });
    if (without) ui.info(without);
  }
};

export const NOTHING_CHANGED = 'No problem. Nothing changed.';

export const setup = async context => {
  const { ui, run, pause, home, env } = context;
  await ui.start();
  const config = await chooseAgent(context);
  const { name, extensions, skills } = config;
  const leadFile = `${name}.md`;
  const configFolder = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode');
  const liveFolder = join(configFolder, 'agents');
  const choicesFile = join(configFolder, `${name}.models.json`);

  const files = readAgent(config.files, config);
  const choices = readChoices(files.get(leadFile));
  const canChoose = config.ask.length > 0 && Object.keys(choices).length > 0;
  let models;
  let saved;
  await ui.wait('Waking up OpenCode', NOTHING_CHANGED, async show => {
    const version = await checkPrograms(run);
    if (!canChoose) return `${version} is ready`;
    show('Finding your models');
    models = await readModels(run, pause, () => show('OpenCode is still waking up'));
    return `${version} is ready with ${accent(`${models.size} models`)}`;
  });
  ui.note(`${name} ${config.version}`, config.description);

  if (canChoose) {
    const recommended = structuredClone(choices);
    const recommendedHere = structuredClone(recommended);
    useAvailableModels(models, recommendedHere, config.ask);
    copyChoices(choices, readJson(choicesFile), config.ask);
    const wanted = structuredClone(choices);
    const problems = useAvailableModels(models, choices, config.ask);
    const wantedHere = structuredClone(choices);
    if (problems.length) ui.warn(`Some models are not available on this computer:\n${problems.join('\n')}`);
    if (!await chooseTeam({ ui, models }, choices, recommendedHere, { ...config, jobs: readJobs(files, leadFile) })) throw new Stop();
    saved = choicesToSave(choices, { before: wanted, after: wantedHere }, { before: recommended, after: recommendedHere });
    files.set(leadFile, writeChoices(files.get(leadFile), choices));
  }

  const appFolder = env.OPENCHAMBER_DATA_DIR || join(home, '.config', 'openchamber');
  // The file has the folder and the ID of each extension.
  const isInstalled = id => Object.entries(readJson(join(appFolder, 'extensions.json'), {}).installedIds ?? {}).some(([folder, installed]) => installed === id && existsSync(folder));
  let hasApp = extensions.every(({ id }) => isInstalled(id));
  if (!hasApp) {
    const answer = await ui.confirm('Do you use OpenChamber on this computer?', existsSync(appFolder));
    if (answer === undefined) throw new Stop();
    hasApp = answer;
  }

  const live = readAgent(liveFolder, config);
  const removed = [...live.keys()].filter(file => !files.has(file));
  if (removed.length) ui.warn(`These files are not a part of the agent. The setup makes a backup and removes them: ${removed.join(', ')}`);
  if (!await ui.confirm(`Install ${name}?`)) throw new Stop();

  const backupFolder = join(configFolder, 'agent-backups', new Date().toISOString().replace(/\D/g, '-').slice(0, 23));
  const isChanged = installAgent(files, live, liveFolder, backupFolder);
  if (saved) writeFileSync(choicesFile, `${JSON.stringify(saved, null, 2)}\n`);
  ui.info(`Agent ${strong(name)} ${dim(isChanged ? 'is installed' : 'is installed already')}`);
  if (isChanged && live.size) ui.info(`Backup of the old agent: ${dim(backupFolder)}`);

  for (const skill of skills) await installSkill(context, skill);
  await installExtensions(context, extensions, hasApp, isInstalled);
  ui.end(`${strong(accent('Ready to work!'))} Open OpenCode or OpenChamber, choose the agent ${strong(name)}, and give it a task.`);
};
