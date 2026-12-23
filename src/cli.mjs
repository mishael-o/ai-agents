#!/usr/bin/env node
// Starts the setup in a terminal. The steps are in setup.mjs.
import { execSync, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { setup } from './setup.mjs';

const input = createInterface({ input: process.stdin });
const lines = input[Symbol.asyncIterator]();

const ask = async question => {
  process.stdout.write(`${question}: `);
  const { value, done } = await lines.next();
  if (done) throw new Error('The input ended before the last question.');
  return value.trim();
};

// Each command is a fixed text or comes from setup.json. It never contains an answer of the user.
const run = command => execSync(command, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

const openLink = link => {
  const [program, ...args] = { win32: ['rundll32', 'url.dll,FileProtocolHandler'], darwin: ['open'] }[process.platform] ?? ['xdg-open'];
  // If no program can open the link, the user follows the text on the screen.
  spawn(program, [...args, link], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
};

try {
  await setup({ ask, say: console.log, run, openLink, home: homedir(), env: process.env });
} catch (error) {
  console.error(`\nThe setup stopped: ${error.message}`);
  process.exitCode = 1;
}
input.close();
