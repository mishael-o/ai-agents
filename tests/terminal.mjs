// Starts a command in a real terminal of 100 columns, reads its screen, and presses keys. The tests use it as a user does.
import { spawn } from '@lydell/node-pty';
import xterm from '@xterm/headless';
import { stripVTControlCharacters } from 'node:util';

export const KEYS = { enter: '\r', down: '\x1b[B', up: '\x1b[A', escape: '\x1b', backspace: '\x7f', stop: '\x03' };

export const openTerminal = (command, { env = process.env, seconds = 30 } = {}) => {
  const screen = new xterm.Terminal({ cols: 100, rows: 40, scrollback: 1000, allowProposedApi: true });
  const [shell, parameters] = process.platform === 'win32' ? ['cmd.exe', `/d /s /c "${command}"`] : ['/bin/sh', ['-c', command]];
  // With TERM=dumb, which some tools set, Node.js does not know the Backspace key.
  const normal = { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', NO_COLOR: undefined };
  const terminal = spawn(shell, parameters, { cols: 100, rows: 40, env: normal });
  let output = '';
  terminal.onData(data => { output += data; screen.write(data); });
  let exitCode;
  terminal.onExit(event => { exitCode = event.exitCode; });

  const text = () => {
    const buffer = screen.buffer.active;
    return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)).join('\n').trimEnd();
  };
  // On Windows, an open terminal keeps the test process open, also after its program ends.
  const close = () => { try { terminal.kill(); } catch { /* The program ended already. */ } };
  const waitFor = async (what, isTrue) => {
    for (let i = 0; i < seconds * 10; i++) {
      if (isTrue()) return;
      await new Promise(done => setTimeout(done, 100));
    }
    close();
    throw new Error(`The terminal did not show this: ${what}\n${text()}`);
  };
  return {
    text,
    output: () => stripVTControlCharacters(output),
    press: (...keys) => keys.forEach(key => terminal.write(KEYS[key] ?? key)),
    // Waits until the last lines of the screen contain the text.
    see: part => waitFor(part, () => text().split('\n').slice(-25).join('\n').includes(part)),
    end: async () => {
      await waitFor('the end of the setup', () => exitCode !== undefined);
      close();
      return exitCode;
    },
  };
};
