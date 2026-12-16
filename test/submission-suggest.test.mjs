// Suggestions from a vocabulary or authority while typing in the submission
// form (plugins/submission/submission.js, /_subm/vocab), e.g. authors from BPP
// and ORCID (dspace-iplweb's AUTHOR_SUGGEST): the entries of the endpoint, and
// the browser script in node:vm on a small fake DOM.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

import { suggestion } from '../plugins/submission/vocabulary.mjs';
import { MiniEvent, createDocument } from './helpers/mini-dom.mjs';

test('suggestion: value, key and the detail after the value', () => {
  assert.deepEqual(suggestion({
    display: 'Kowalski, Jan — Instytut Inżynierii Bezpieczeństwa — ORCID 0000-0002-1825-0097',
    value: 'Kowalski, Jan', authority: 'bpp:1|orcid:0000-0002-1825-0097',
  }), {
    display: 'Kowalski, Jan — Instytut Inżynierii Bezpieczeństwa — ORCID 0000-0002-1825-0097',
    value: 'Kowalski, Jan',
    authority: 'bpp:1|orcid:0000-0002-1825-0097',
    detail: 'Instytut Inżynierii Bezpieczeństwa — ORCID 0000-0002-1825-0097',
  });
  assert.equal(suggestion({ display: 'Biology', value: 'Biology' }).detail, '', 'display = value');
  assert.equal(suggestion({ display: 'Biology::Zoology', value: 'Zoology' }).detail, '', 'another display: shown whole');
  assert.equal(suggestion({ display: 'Kowalskian studies', value: 'Kowalski' }).detail, '', 'not a separator');
  assert.equal(suggestion({ display: 'Nowak, Ewa (Uniwersytet A)', value: 'Nowak, Ewa' }).detail, '(Uniwersytet A)');
  assert.deepEqual(suggestion({ value: 'X' }), { display: 'X', value: 'X', authority: null, detail: '' });
});

const SCRIPT = readFileSync(new URL('../plugins/submission/submission.js', import.meta.url), 'utf8');

const ENTRIES = [
  { display: 'Kowalski, Jan — Instytut — ORCID 0000-0002-1825-0097', value: 'Kowalski, Jan', authority: 'bpp:1|orcid:0000-0002-1825-0097', detail: 'Instytut — ORCID 0000-0002-1825-0097' },
  { display: 'Kowalska, Ewa', value: 'Kowalska, Ewa', authority: 'orcid:0000-0009-9999-999X', detail: '' },
];

/** A submission form with an author row (onebox with a vocabulary), a closed one and a plain title. */
function page() {
  const { document, window, make } = createDocument();
  const hidden = (part, value = '') => make('input', { type: 'hidden', name: `s.dc.contributor.author.0.${part}`, value });
  const author = make('input', { type: 'text', name: 's.dc.contributor.author.0.v', 'data-vocab': 'IplwebAuthor' });
  const a = hidden('a');
  const o = hidden('o');
  const c = hidden('c');
  const closed = make('input', { type: 'text', name: 's.dc.type.0.v', 'data-vocab': 'types', 'data-vocab-closed': '' });
  const title = make('input', { type: 'text', name: 's.dc.title.0.v' });
  const form = make('form', { 'data-submission': '' },
    make('div', { 'data-repeat-row': '' }, author, a, o, c),
    make('div', { 'data-repeat-row': '' }, closed),
    make('div', {}, title));
  document.body.append(form);
  const fetches = [];
  const timers = [];
  const events = [];
  for (const type of ['input', 'change']) {
    form.addEventListener(type, (e) => events.push(`${type}:${e.target.name}`));
  }
  let answer = () => ({ ok: true, status: 200, json: async () => ({ entries: ENTRIES, status: 'Suggestions: 2.', keep: 'Keep as typed: “kowal”' }) });
  const context = {
    window, document, console, Event: MiniEvent, MouseEvent: MiniEvent, AbortController, TypeError, SyntaxError,
    setTimeout: (fn, ms, ...args) => timers.push(() => fn(...args)),
    clearTimeout: () => { timers.length = 0; },
    fetch: async (url, init) => {
      fetches.push(url);
      if (init.signal.aborted) {
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      }
      return answer();
    },
  };
  vm.createContext(context);
  vm.runInContext(SCRIPT, context);
  const flush = async () => {
    while (timers.length) {
      timers.shift()();
    }
    for (let i = 0; i < 5; i += 1) {
      await new Promise((r) => { setImmediate(r); });
    }
  };
  const type = async (input, text) => {
    input.focus();
    input.value = text;
    input.dispatchEvent(new MiniEvent('input', { bubbles: true }));
    await flush();
  };
  const key = (input, k) => input.dispatchEvent(new MiniEvent('keydown', { bubbles: true, key: k }));
  return {
    document, author, a, o, c, closed, title, fetches, events, type, key, flush,
    setAnswer: (fn) => { answer = fn; },
    panel: () => document.querySelector('.subm-suggest'),
    options: () => document.querySelectorAll('[role=option]'),
  };
}

test('browser: ARIA combobox, keys, the key saved with the name', async () => {
  const p = page();
  await p.type(p.author, 'k');
  assert.equal(p.fetches.length, 0, 'one character: nothing asked');
  await p.type(p.author, 'kowal');
  assert.deepEqual(p.fetches, ['/_subm/vocab?name=IplwebAuthor&filter=kowal']);
  assert.equal(p.author.getAttribute('role'), 'combobox');
  assert.equal(p.author.getAttribute('aria-autocomplete'), 'list');
  assert.equal(p.author.getAttribute('aria-controls'), 'subm-suggest-list');
  assert.equal(p.author.getAttribute('aria-expanded'), 'true');
  const panel = p.panel();
  assert.equal(panel.parentNode, p.author.parentNode, 'under the field, in its row');
  assert.equal(p.document.querySelector('#subm-suggest-list').getAttribute('role'), 'listbox');
  assert.deepEqual(p.options().map((li) => li.textContent), [
    'Kowalski, JanInstytut — ORCID 0000-0002-1825-0097', 'Kowalska, Ewa', 'Keep as typed: “kowal”',
  ]);
  assert.equal(p.document.querySelector('.subm-suggest-detail').textContent, 'Instytut — ORCID 0000-0002-1825-0097');
  assert.equal(p.document.querySelector('[role=status]').textContent, 'Suggestions: 2.');

  p.key(p.author, 'ArrowDown');
  assert.equal(p.author.getAttribute('aria-activedescendant'), 'subm-suggest-0');
  assert.equal(p.options()[0].getAttribute('aria-selected'), 'true');
  assert.ok(p.options()[0].classList.contains('active'));
  p.key(p.author, 'ArrowUp');
  assert.equal(p.author.getAttribute('aria-activedescendant'), 'subm-suggest-2', 'wraps around');
  p.key(p.author, 'ArrowDown');
  assert.equal(p.key(p.author, 'Enter'), false, 'Enter does not save the form');
  assert.equal(p.author.value, 'Kowalski, Jan');
  assert.deepEqual([p.a.value, p.o.value, p.c.value], ['bpp:1|orcid:0000-0002-1825-0097', 'Kowalski, Jan', '600']);
  assert.equal(panel.hidden, true);
  assert.equal(p.author.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(p.events.slice(-2), ['input:s.dc.contributor.author.0.v', 'change:s.dc.contributor.author.0.v'], 'autosave sees a change');
  assert.equal(p.fetches.length, 1, 'setting the value does not search again');

  // another entry by click; a name without a key empties the key
  await p.type(p.author, 'kowals');
  const down = new MiniEvent('mousedown', { bubbles: true });
  p.options()[1].dispatchEvent(down);
  assert.equal(down.defaultPrevented, true, 'the field keeps the focus');
  p.options()[1].querySelector('.subm-suggest-name').dispatchEvent(new MiniEvent('click', { bubbles: true }));
  assert.deepEqual([p.author.value, p.a.value, p.o.value], ['Kowalska, Ewa', 'orcid:0000-0009-9999-999X', 'Kowalska, Ewa']);
});

test('browser: keep as typed, Escape, Enter with nothing highlighted, leaving the field', async () => {
  const p = page();
  await p.type(p.author, 'Zielińska, Ola');
  const before = p.events.length;
  p.key(p.author, 'ArrowUp'); // the last option: keep
  assert.ok(p.options()[2].classList.contains('subm-suggest-keep'));
  p.key(p.author, 'Enter');
  assert.deepEqual([p.author.value, p.a.value], ['Zielińska, Ola', '']);
  assert.equal(p.events.length, before, 'nothing changed');

  await p.type(p.author, 'kowal');
  assert.equal(p.key(p.author, 'Escape'), false);
  assert.equal(p.panel().hidden, true);
  assert.equal(p.key(p.author, 'Enter'), true, 'closed: the form\'s own Enter');
  p.key(p.author, 'ArrowDown');
  assert.equal(p.panel().hidden, false, '↓ opens the list again');
  assert.equal(p.fetches.length, 2, 'the same filter: not asked again');
  assert.equal(p.key(p.author, 'Enter'), false, 'open, nothing highlighted: closes only');
  assert.equal(p.author.value, 'kowal');

  await p.type(p.author, 'kowal');
  p.title.focus();
  assert.equal(p.panel().hidden, true, 'leaving the field closes the list');
});

test('browser: a closed vocabulary has no "keep"; no entries, errors and late answers', async () => {
  const p = page();
  await p.type(p.closed, 'ar');
  assert.deepEqual(p.options().map((li) => li.classList.contains('subm-suggest-keep')), [false, false]);

  p.setAnswer(() => ({ ok: true, status: 200, json: async () => ({ entries: [], status: 'No suggestions.', keep: 'Keep as typed: “qq”' }) }));
  await p.type(p.author, 'qq');
  assert.deepEqual(p.options().map((li) => li.textContent), ['Keep as typed: “qq”']);
  assert.equal(p.document.querySelector('[role=status]').textContent, 'No suggestions.');
  await p.type(p.closed, 'qq');
  assert.equal(p.panel().hidden, true, 'closed and nothing found: no list');

  p.setAnswer(() => ({ ok: false, status: 502 }));
  const warn = console.warn;
  console.warn = () => {};
  try {
    await p.type(p.author, 'xyz');
    p.setAnswer(() => { throw new TypeError('network down'); });
    await p.type(p.author, 'xyzw');
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(p.options().map((li) => li.textContent), ['xyzw'], 'a failure: only keep (the typed text)');

  // the answer comes after the user left the field: no list
  let release;
  p.setAnswer(() => new Promise((r) => { release = () => r({ ok: true, status: 200, json: async () => ({ entries: ENTRIES }) }); }));
  p.author.focus();
  p.author.value = 'kowal';
  p.author.dispatchEvent(new MiniEvent('input', { bubbles: true }));
  await p.flush();
  p.title.focus();
  release();
  await p.flush();
  assert.equal(p.panel().hidden, true);
});
