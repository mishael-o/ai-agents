// Reads the settings of an agent from agents/<agent>/agent.json. The README describes each setting.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const REQUIRED = ['description', 'version'];
const QUESTIONS = ['lead', 'roles', 'fallbacks'];
// The settings that an agent does not have to give.
const STANDARD = { roleFolders: [], ask: [], hint: '', skills: [], extensions: [] };

export const listAgents = folder => readdirSync(folder).filter(name => existsSync(join(folder, name, 'agent.json'))).sort();

export const readConfig = (folder, name) => {
  const need = (ok, text) => { if (!ok) throw new Error(`The agent "${name}" is not correct. ${text}`); };
  let settings;
  try { settings = JSON.parse(readFileSync(join(folder, name, 'agent.json'), 'utf8')); } catch (error) { need(false, `agent.json: ${error.message}`); }

  for (const key of REQUIRED) need(settings[key], `The setting "${key}" is missing.`);
  for (const key of Object.keys(settings)) need(REQUIRED.includes(key) || key in STANDARD, `"${key}" is not a setting.`);
  const config = { name, files: join(folder, name, 'files'), ...STANDARD, ...settings };
  for (const key of ['roleFolders', 'ask', 'skills', 'extensions']) need(Array.isArray(config[key]), `The setting "${key}" must be a list.`);
  for (const question of config.ask) need(QUESTIONS.includes(question), `"${question}" is not a question. Use ${QUESTIONS.join(', ')}.`);
  for (const skill of config.skills) need(skill.name && skill.source, 'Each skill needs a "name" and a "source".');
  for (const extension of config.extensions) need(extension.id && extension.source, 'Each extension needs an "id" and a "source".');

  // The setup installs only these files, so each different file is a mistake.
  const files = existsSync(config.files) ? readdirSync(config.files, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath ?? entry.path, entry.name)) : [];
  const isRole = file => file.endsWith('.md') && config.roleFolders.some(roleFolder => file === join(config.files, roleFolder, file.split(/[\\/]/).at(-1)));
  const leadFile = join(config.files, `${name}.md`);
  need(files.includes(leadFile), `The file files/${name}.md is missing.`);
  for (const file of files) need(file === leadFile || isRole(file), `The setup does not install ${file}. Put subagents in a folder of "roleFolders".`);
  return config;
};
