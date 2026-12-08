// The terminal side of `make configure`: raw-mode keys, a full-screen frame
// (alternate screen buffer, windowed to the terminal's height) and three
// widgets: ask (text), choose (one of a list), checklist (any of a list).
// Each widget returns its answer, BACK on Esc or QUIT on Ctrl-C.

export const BACK = Symbol('back');
export const QUIT = Symbol('quit');

const color = !process.env.NO_COLOR;
const sgr = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
export const bold = sgr('1');
export const dim = sgr('2');
export const accent = sgr('36');
export const good = sgr('32');
export const warn = sgr('33');
const bad = sgr('31');
const inverse = sgr('7');
const visibleLength = (text) => text.replace(/\x1b\[[0-9;]*m/g, '').length;

const width = () => Math.min(process.stdout.columns || 80, 100);
const height = () => process.stdout.rows || 24;

/** Text broken into lines of the terminal's width, each indented. */
export function wrap(text, indent = 2) {
  const max = width() - indent - 1;
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      if (line && visibleLength(`${line} ${word}`) > max) {
        out.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    out.push(line);
  }
  return out.map((l) => ' '.repeat(indent) + l);
}

const SEQUENCES = new Map([
  ['\x1b[A', 'up'], ['\x1b[B', 'down'], ['\x1b[C', 'right'], ['\x1b[D', 'left'],
  ['\x1bOA', 'up'], ['\x1bOB', 'down'], ['\x1b[H', 'home'], ['\x1b[F', 'end'], ['\x1b[3~', 'delete'],
]);
const CONTROL = { '\r': 'enter', '\n': 'enter', '\x7f': 'backspace', '\b': 'backspace', '\x03': 'quit', '\x15': 'ctrl-u', '\t': 'tab', ' ': 'space' };
// an escape sequence that may continue in the next chunk
const PARTIAL = /^\x1b(?:\[[0-9;]*|O)?$/;
const ESC_WAIT_MS = 40;

/** Keys of a chunk of input, and the start of an escape sequence left over. */
export function parseKeys(data) {
  const keys = [];
  let i = 0;
  while (i < data.length) {
    if (data[i] === '\x1b') {
      const seq = data.slice(i).match(/^\x1b(?:\[[0-9;]*[A-Za-z~]|O[A-Za-z])/)?.[0];
      if (seq) {
        keys.push(SEQUENCES.get(seq) ?? 'unknown');
        i += seq.length;
        continue;
      }
      const rest = data.slice(i);
      if (PARTIAL.test(rest)) {
        return { keys, rest };
      }
      keys.push('esc');
      i += 1;
      continue;
    }
    const ch = data[i];
    i += 1;
    if (CONTROL[ch]) {
      keys.push(CONTROL[ch]);
    } else if (ch >= ' ') {
      keys.push({ text: ch });
    }
  }
  return { keys, rest: '' };
}

export class Terminal {
  #queue = [];
  #waiting = null;
  #pending = '';
  #timer = null;
  #opened = false;

  #push(key) {
    if (this.#waiting) {
      const resolve = this.#waiting;
      this.#waiting = null;
      resolve(key);
    } else {
      this.#queue.push(key);
    }
  }

  #onData = (text) => {
    clearTimeout(this.#timer);
    const { keys, rest } = parseKeys(this.#pending + text);
    keys.forEach((key) => this.#push(key));
    this.#pending = rest;
    if (rest) {
      // a lone Esc, unless the rest of a sequence follows at once
      this.#timer = setTimeout(() => {
        this.#pending = '';
        this.#push(rest === '\x1b' ? 'esc' : 'unknown');
      }, ESC_WAIT_MS);
    }
  };

  #onSignal = (signal) => {
    this.close();
    process.kill(process.pid, signal);
  };

  open() {
    process.stdin.setEncoding('utf8'); // keeps characters split across chunks whole
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', this.#onData);
    for (const signal of ['SIGTERM', 'SIGHUP']) {
      process.once(signal, this.#onSignal);
    }
    process.stdout.write('\x1b[?1049h\x1b[?25l');
    this.#opened = true;
  }

  close() {
    if (!this.#opened) {
      return;
    }
    this.#opened = false;
    clearTimeout(this.#timer);
    for (const signal of ['SIGTERM', 'SIGHUP']) {
      process.off(signal, this.#onSignal);
    }
    process.stdout.write('\x1b[?25h\x1b[?1049l');
    process.stdin.off('data', this.#onData);
    process.stdin.setRawMode(false);
    process.stdin.pause();
  }

  key() {
    return this.#queue.length ? Promise.resolve(this.#queue.shift()) : new Promise((resolve) => { this.#waiting = resolve; });
  }

  /**
   * Draws a screen: the top bar, title, help, body and the key line. When the
   * body does not fit, it is windowed around the line `focus`.
   */
  draw({ step, title, help, body, keys, focus = 0 }) {
    const w = width();
    const head = ' dspace-plain-frontend · configuration';
    const right = step ? `${step} ` : '';
    const top = [inverse(head + ' '.repeat(Math.max(1, w - head.length - right.length)) + right), '', `  ${bold(title)}`,
      ...(help ? wrap(help).map(dim) : []), ''];
    const bottom = ['', dim(`  ${keys}`)];
    const room = Math.max(3, height() - top.length - bottom.length);
    let shown = body;
    if (body.length > room) {
      const start = Math.min(Math.max(0, focus - Math.floor(room / 2)), body.length - room + 2);
      shown = [start > 0 ? dim('  ↑ more') : '', ...body.slice(start, start + room - 2),
        start + room - 2 < body.length ? dim('  ↓ more') : ''];
    }
    const lines = [...top, ...shown, ...bottom];
    process.stdout.write(`\x1b[H${lines.map((l) => `${l}\x1b[K`).join('\n')}\x1b[J`);
  }
}

// ---- widgets ---------------------------------------------------------------

const moves = { up: -1, down: 1, tab: 1 };
const step = (key) => moves[key] ?? { k: -1, j: 1 }[key?.text] ?? 0;

/** One line of text. options: value, placeholder, required, validate(text) → error or null. */
export async function ask(term, frame, { value = '', placeholder = '', validate = () => null, required = false }) {
  let text = value;
  let error = null;
  for (;;) {
    const caret = inverse(' ');
    term.draw({
      ...frame,
      body: [`  ${accent('›')} ${text}${caret}${text ? '' : ` ${dim(placeholder)}`}`, ...(error ? ['', `  ${bad(error)}`] : [])],
      keys: 'Enter accept · Esc back · Ctrl-U clear · Ctrl-C quit',
    });
    const key = await term.key();
    error = null;
    if (key === 'quit') return QUIT;
    if (key === 'esc') return BACK;
    if (key === 'enter') {
      const final = text.trim();
      error = !final ? (required ? 'Required.' : null) : validate(final);
      if (!error) return final;
    } else if (key === 'backspace') text = text.slice(0, -1);
    else if (key === 'ctrl-u') text = '';
    else if (key === 'space') text += ' ';
    else if (typeof key === 'object') text += key.text;
  }
}

/** Lines of a list of options; the focused one with its hint. */
function optionLines(options, index, mark) {
  const body = [];
  let focus = 0;
  options.forEach((o, i) => {
    if (i === index) focus = body.length;
    body.push(`  ${i === index ? accent('❯ ') : '  '}${mark(o)}${i === index ? bold(o.label) : o.label}${o.tag ? ` ${dim(`[${o.tag}]`)}` : ''}`);
    if (o.hint && i === index) body.push(...wrap(o.hint, mark(o) ? 8 : 6).map(dim));
  });
  return { body, focus };
}

/**
 * One of the options ({ value, label, tag?, hint? }). A current value that is
 * not among them is offered first as "keep: <value>", so it is not lost.
 */
export async function choose(term, frame, options, value) {
  const list = value !== undefined && value !== '' && !options.some((o) => o.value === value)
    ? [{ value, label: `keep: ${value}`, tag: 'current' }, ...options] : options;
  let index = Math.max(0, list.findIndex((o) => o.value === value));
  for (;;) {
    term.draw({ ...frame, ...optionLines(list, index, () => ''), keys: '↑↓ move · Enter choose · Esc back · Ctrl-C quit' });
    const key = await term.key();
    if (key === 'quit') return QUIT;
    if (key === 'esc') return BACK;
    if (key === 'enter') return list[index].value;
    index = (index + step(key) + list.length) % list.length;
  }
}

/** Any of the options; returns the chosen values in the options' order. */
export async function checklist(term, frame, options, selected) {
  const on = new Set(selected);
  let index = 0;
  for (;;) {
    const lines = options.length ? optionLines(options, index, (o) => `${on.has(o.value) ? good('◉') : '○'} `)
      : { body: [dim('  (nothing to choose)')], focus: 0 };
    term.draw({ ...frame, ...lines, keys: '↑↓ move · Space tick · Enter accept · Esc back · Ctrl-C quit' });
    const key = await term.key();
    if (key === 'quit') return QUIT;
    if (key === 'esc') return BACK;
    if (key === 'enter') return options.filter((o) => on.has(o.value)).map((o) => o.value);
    if (!options.length) continue;
    if (key === 'space' || key?.text === 'x') {
      const v = options[index].value;
      if (on.has(v)) on.delete(v);
      else on.add(v);
    }
    index = (index + step(key) + options.length) % options.length;
  }
}

/** Waits for Enter (BACK on Esc, QUIT on Ctrl-C) on a screen of text. */
export async function show(term, frame, body) {
  term.draw({ ...frame, body, focus: body.length, keys: 'Enter continue · Esc back · Ctrl-C quit' });
  for (;;) {
    const key = await term.key();
    if (key === 'quit') return QUIT;
    if (key === 'esc') return BACK;
    if (key === 'enter') return true;
  }
}

/** A screen while something runs (no keys read). */
export function busy(term, frame, body) {
  term.draw({ ...frame, body, keys: '…' });
}
