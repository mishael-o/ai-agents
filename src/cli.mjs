#!/usr/bin/env node
// Starts the setup in a terminal. The steps are in setup.mjs, and the screen is in ui.mjs.
import { exec, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { NOTHING_CHANGED, setup } from './setup.mjs';
import { Stop, createUi } from './ui.mjs';

// Each command is a fixed text or comes from agent.json. It never contains an answer of the user.
const run = async command => {
  const running = promisify(exec)(command, { maxBuffer: 64 * 1024 * 1024 });
  running.child.stdin.end();
  return (await running).stdout;
};

const openLink = link => {
  const [program, ...args] = { win32: ['rundll32', 'url.dll,FileProtocolHandler'], darwin: ['open'] }[process.platform] ?? ['xdg-open'];
  // If no program can open the link, the user follows the text on the screen.
  spawn(program, [...args, link], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
};

const parameters = process.argv.slice(2);
const keepsAnswers = parameters.includes('--yes');
const wanted = parameters.find(parameter => !parameter.startsWith('-'));
const ui = createUi({ keepsAnswers });
try {
  if (!keepsAnswers && !(process.stdin.isTTY && process.stdout.isTTY)) throw new Error('The menus need a terminal. To install without questions, add --yes.');
  const agentsFolder = fileURLToPath(new URL('../agents', import.meta.url));
  // Without a user, nobody can approve an extension.
  const secondsForApproval = keepsAnswers ? 0 : 90;
  await setup({ ui, run, openLink, pause, secondsForApproval, home: homedir(), env: process.env, agentsFolder, wanted });
} catch (error) {
  if (error instanceof Stop) ui.stop(NOTHING_CHANGED);
  else {
    ui.fail(`The setup stopped: ${error.message}`);
    process.exitCode = 1;
  }
}
ui.close();
// On Windows, a read of the terminal can stay open after the last menu, and the program would not end. The empty text makes sure that all other text is written.
process.stdout.write('', () => process.exit());
