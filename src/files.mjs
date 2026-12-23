// Reads and writes the files of the agent.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const NO_FALLBACK = 'none, ask the user';
const MODEL_LINE = /^model: (\S+)/m;
// One row of the table with the roles: role, subagent, model, and fallback.
const ROLE_ROW = new RegExp(`^\\| (?<role>\\S+) \\| (?<subagent>\`[^\`]+\`) \\| \`(?<model>[^\`]+)\` \\| (?:\`(?<fallback>[^\`]+)\`|${NO_FALLBACK}) \\|$`, 'gm');

// Returns the text of each agent file in a folder. The folder can also contain other agents.
export const readAgent = (folder, { name, roleFolder }) => {
  const roles = existsSync(join(folder, roleFolder)) ? readdirSync(join(folder, roleFolder)).filter(file => file.endsWith('.md')) : [];
  const files = [`${name}.md`, ...roles.map(file => `${roleFolder}/${file}`)].filter(file => existsSync(join(folder, file)));
  return new Map(files.map(file => [file, readFileSync(join(folder, file), 'utf8')]));
};

// Returns the model of the lead, and the model and the fallback of each other role.
export const readChoices = text => {
  const choices = { lead: { model: MODEL_LINE.exec(text)?.[1] } };
  for (const { groups } of text.matchAll(ROLE_ROW)) choices[groups.role] = { model: groups.model, fallback: groups.fallback ?? '' };
  if (!choices.lead.model || Object.keys(choices).length < 2) throw new Error('The models in the agent file do not have the expected form.');
  return choices;
};

export const writeChoices = (text, choices) => text
  .replace(MODEL_LINE, () => `model: ${choices.lead.model}`)
  .replace(ROLE_ROW, (...match) => {
    const { role, subagent } = match.at(-1);
    const { model, fallback } = choices[role];
    return `| ${role} | ${subagent} | \`${model}\` | ${fallback ? `\`${fallback}\`` : NO_FALLBACK} |`;
  });

// Copies the live files to the backup folder, and then installs the new files. It returns false if there is no difference.
export const installAgent = (files, live, liveFolder, backupFolder) => {
  const isEqual = files.size === live.size && [...files].every(([file, text]) => live.get(file) === text);
  if (isEqual) return false;
  for (const file of live.keys()) {
    mkdirSync(dirname(join(backupFolder, file)), { recursive: true });
    copyFileSync(join(liveFolder, file), join(backupFolder, file));
  }
  for (const [file, text] of files) {
    mkdirSync(dirname(join(liveFolder, file)), { recursive: true });
    writeFileSync(join(liveFolder, file), text);
  }
  for (const file of live.keys()) if (!files.has(file)) rmSync(join(liveFolder, file));
  return true;
};
