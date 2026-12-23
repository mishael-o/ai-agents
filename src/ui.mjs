// Shows the menus and the messages in the terminal. The rest of the setup does not know the library for the menus.
import { S_BAR, autocomplete, cancel, confirm, isCancel, log, note, outro, select, spinner, unicode } from '@clack/prompts';
import { setTimeout as pause } from 'node:timers/promises';
import { stripVTControlCharacters, styleText } from 'node:util';

// The user stopped the setup. This is not an error.
export class Stop extends Error {}

export const dim = text => styleText('dim', text);
export const strong = text => styleText('bold', text);
export const accent = text => styleText('cyan', text);

const LOGO = [
  '▄▀█ █   ▄▀█ █▀▀ █▀▀ █▄ █ ▀█▀ █▀',
  '█▀█ █   █▀█ █▄█ ██▄ █ ▀█  █  ▄█',
];
const FIRST_COLOR = [34, 211, 238];
const LAST_COLOR = [217, 70, 239];
const WHITE = [255, 255, 255];

// The Enter key in the search, without a model in the list.
const NO_RESULT = Symbol('no result');

// Paints the logo with a color gradient, and moves a light over it one time.
const showLogo = async output => {
  if (!unicode || !output.isTTY || output.getColorDepth() < 24) return output.write(`\n${accent(strong(unicode ? LOGO.join('\n') : 'AI AGENTS'))}\n\n`);
  const mix = (from, to, part) => from.map((value, i) => Math.round(value + (to[i] - value) * part));
  const paint = (line, light) => [...line].map((character, x) => {
    const color = mix(mix(FIRST_COLOR, LAST_COLOR, x / line.length), WHITE, Math.max(0, 1 - Math.abs(x - light) / 4));
    return `\x1b[38;2;${color.join(';')}m${character}`;
  }).join('');
  output.write('\n');
  for (let light = -4; light <= LOGO[0].length + 4; light += 2) {
    output.write(`${LOGO.map(line => paint(line, light)).join('\n')}\x1b[0m\n`);
    await pause(30);
    output.write(`\x1b[${LOGO.length}A`);
  }
  output.write(`${'\n'.repeat(LOGO.length)}\n`);
};

// `keepsAnswers` gives each question its standard answer, for a setup without a user.
export const createUi = ({ keepsAnswers }) => {
  // On Windows, no key arrives after a menu turns the raw mode off and the next menu turns it on. So the raw mode stays on until `close`.
  const { stdin } = process;
  const setRawMode = stdin.isTTY ? stdin.setRawMode.bind(stdin) : () => {};
  if (stdin.isTTY) stdin.setRawMode = isRaw => isRaw ? setRawMode(true) : stdin;

  // The Escape key gives undefined, so the caller can go back. Ctrl+C stops the setup. `noAnswer` is the result if the menu gives no value.
  const answer = async (question, noAnswer) => {
    let isStopped = false;
    const readKey = (_, key) => { isStopped = key?.ctrl && key.name === 'c'; };
    process.stdin.on('keypress', readKey);
    const value = await question;
    process.stdin.off('keypress', readKey);
    if (!isCancel(value)) return value ?? noAnswer;
    if (isStopped) throw new Stop();
    return undefined;
  };

  // Gives the standard answer without a menu.
  const keep = (message, standard) => {
    if (standard === undefined) throw new Error(`--yes cannot answer this question: ${stripVTControlCharacters(message).split('\n')[0]}`);
    return standard;
  };

  return {
    start: () => showLogo(process.stdout),
    // An option has a `value`, and can have a `label` and a `hint`.
    select: async (message, options, current) => keepsAnswers ? keep(message, current) : answer(select({ message, options, initialValue: current })),
    search: async (message, options, current) => {
      if (keepsAnswers) return keep(message);
      const matches = (text, { label, value }) => text.toLowerCase().split(/\s+/).every(part => stripVTControlCharacters(`${label} ${value}`).toLowerCase().includes(part));
      // This menu does not put the line at the left before the second line of its message.
      const text = message.replaceAll('\n', `\n${styleText('cyan', S_BAR)}  `);
      while (true) {
        const value = await answer(autocomplete({ message: text, options, initialValue: current, maxItems: 8, placeholder: 'Type to search', filter: matches }), NO_RESULT);
        if (value !== NO_RESULT) return value;
        log.warn('No model has this text.');
      }
    },
    confirm: async (message, standard = true) => keepsAnswers ? standard : answer(confirm({ message, initialValue: standard })),
    // Shows a moving line during the work. The work returns the text for the finished line. Escape and Ctrl+C show `stopText` and stop the setup.
    wait: async (message, stopText, work) => {
      if (keepsAnswers) return log.step(await work(() => {}));
      const line = spinner({ cancelMessage: stopText });
      line.start(message);
      try {
        line.stop(await work(text => line.message(text)));
      } catch (error) {
        line.error(message);
        throw error;
      }
    },
    note: (title, text) => note(text, title, { format: line => line }),
    info: text => log.info(text),
    warn: text => log.warn(text),
    end: text => outro(text),
    stop: text => cancel(text),
    fail: text => log.error(text),
    close: () => setRawMode(false),
  };
};
