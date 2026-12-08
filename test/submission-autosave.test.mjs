// The submission autosave page script (plugins/submission/autosave.js), run
// in node:vm against a minimal fake of the page: the timer, the fields that
// save on change, one save at a time, a button pressed during a save, stale
// answers and failures.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../plugins/submission/autosave.js', import.meta.url), 'utf8');
const ERROR_TEXT = 'There was an issue when saving the item, please try again later.';

const flush = async () => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => { setImmediate(resolve); });
  }
};

class Listeners {
  constructor() {
    this.handlers = {};
  }

  addEventListener(type, handler) {
    (this.handlers[type] ??= []).push(handler);
  }

  dispatch(type, event = {}) {
    const e = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
    for (const handler of this.handlers[type] ?? []) {
      handler(e);
    }
    return e;
  }
}

/** A field wrapper (data-autosave) and its input. */
function field(trigger, value = '') {
  const wrapper = { dataset: trigger ? { autosave: trigger } : {} };
  const input = {
    type: 'text', value, closest: (selector) => (selector === '[data-autosave]' && trigger ? wrapper : null),
  };
  return input;
}

/** Loads the script on a fake submission form; returns the handles of the test. */
function page({ timer = 0 } = {}) {
  const stateText = { textContent: '✓ Saved' };
  const classes = new Set();
  const state = {
    dataset: { saved: 'Saved', pending: 'Unsaved changes' },
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    querySelector: (selector) => (selector === '[data-state-text]' ? stateText : null),
  };
  const notice = { children: [], replaceChildren(...nodes) { this.children = nodes; } };
  const form = new Listeners();
  Object.assign(form, {
    dataset: { autosaveUrl: '/_subm/save/workspaceitems/7', autosaveTimer: String(timer), autosaveError: ERROR_TEXT },
    fields: [['_token', 'TOKEN'], ['m.one.dc.title.v', 'Title'], ['file', { name: 'x.txt', size: 1 }]],
    submitted: [],
    querySelector: (selector) => ({ '[data-state]': state, '[data-autosave-notice]': notice }[selector] ?? null),
    requestSubmit(submitter) { this.submitted.push(submitter ?? null); },
  });
  const win = new Listeners();
  const requests = [];
  const errors = [];
  const timers = [];
  class FormData {
    constructor(f) {
      this.list = f ? f.fields.map(([k, v]) => [k, v]) : [];
    }

    append(k, v) {
      this.list.push([k, v]);
    }

    [Symbol.iterator]() {
      return this.list[Symbol.iterator]();
    }
  }
  const fetch = (url, options) => new Promise((resolve, reject) => {
    requests.push({ url, options, resolve, reject });
  });
  vm.runInNewContext(SOURCE, {
    document: {
      querySelectorAll: (selector) => (selector === 'form[data-submission]' ? [form] : []),
      createElement: (tag) => ({ tag, className: '', textContent: '' }),
    },
    window: win,
    fetch,
    FormData,
    console: { error: (...args) => errors.push(args) },
    setInterval: (fn, ms) => timers.push({ fn, ms }) - 1,
    clearInterval: (id) => { timers[id] = null; },
  });
  /** Answers the oldest open request. */
  const answer = async (status, body, { json = true } = {}) => {
    const r = requests.find((x) => !x.done);
    r.done = true;
    r.resolve({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name) => (name === 'Content-Type' && json ? 'application/json; charset=utf-8' : 'text/html') },
      json: async () => body,
    });
    await flush();
  };
  return {
    form, win, requests, errors, timers, notice, answer,
    stateText: () => stateText.textContent,
    pending: () => classes.has('pending'),
    tick: async () => { timers.filter(Boolean).forEach((t) => t.fn()); await flush(); },
    type: () => form.dispatch('input', { target: field(null, 'x') }),
    change: async (input) => { form.dispatch('change', { target: input }); await flush(); },
  };
}

test('timer: a tick sends the form only when something changed, without files', async () => {
  const p = page({ timer: 300000 });
  assert.equal(p.timers.length, 1);
  assert.equal(p.timers[0].ms, 300000);
  await p.tick();
  assert.equal(p.requests.length, 0, 'nothing changed');
  p.type();
  assert.equal(p.stateText(), '● Unsaved changes');
  assert.ok(p.pending());
  await p.tick();
  assert.equal(p.requests.length, 1);
  const [{ url, options }] = p.requests;
  assert.equal(url, '/_subm/save/workspaceitems/7');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.Accept, 'application/json');
  assert.deepEqual([...options.body].map(([k]) => k), ['_token', 'm.one.dc.title.v'], 'the token goes, the file does not');
  await p.answer(200, { saved: true, warnings: [] });
  assert.equal(p.stateText(), '✓ Saved');
  assert.ok(!p.pending());
  assert.deepEqual(p.notice.children, [], 'no notification after an autosave (as in Angular)');
  await p.tick();
  assert.equal(p.requests.length, 1, 'saved: the next tick sends nothing');
});

test('timer 0: no timed save', () => {
  assert.equal(page({ timer: 0 }).timers.length, 0);
});

test('fields: "value" saves on a non-empty value, "always" on any, others not', async () => {
  const p = page();
  await p.change(field(null, 'x'));
  await p.change(field('value', '   '));
  assert.equal(p.requests.length, 0);
  await p.change(field('value', 'A title'));
  assert.equal(p.requests.length, 1);
  await p.answer(200, { saved: true, warnings: [] });
  await p.change(field('always', ''));
  assert.equal(p.requests.length, 2);
});

test('one save at a time: a change meanwhile saves again afterwards, the first answer does not clear it', async () => {
  const p = page();
  await p.change(field('value', 'A'));
  p.type();
  await p.change(field('value', 'B'));
  assert.equal(p.requests.length, 1, 'the second waits');
  await p.answer(200, { saved: true, warnings: [] });
  assert.ok(p.pending(), 'changed after the first post');
  assert.equal(p.requests.length, 2, 'saved again');
  await p.answer(200, { saved: true, warnings: [] });
  assert.ok(!p.pending());
  assert.equal(p.requests.length, 2);
});

test('a button pressed during a save waits for it; then nothing more is sent and the answer is ignored', async () => {
  const p = page({ timer: 1000 });
  await p.change(field('value', 'A'));
  const submitter = { name: '_action', value: 'deposit' };
  const event = p.form.dispatch('submit', { submitter });
  assert.ok(event.defaultPrevented, 'the post waits for the background save');
  assert.deepEqual(p.form.submitted, []);
  await p.answer(502, { error: 'Failed', level: 'error' });
  assert.deepEqual(p.form.submitted, [submitter], 'posted as the button asked');
  assert.deepEqual(p.notice.children, [], 'the late answer is ignored');
  assert.equal(p.timers.filter(Boolean).length, 0, 'timer stopped');
  await p.change(field('always', 'x'));
  assert.equal(p.requests.length, 1, 'no autosave once a button posted the form');
  const again = p.form.dispatch('submit', { submitter });
  assert.ok(!again.defaultPrevented, 'the resubmitted post goes');
  assert.equal(p.win.dispatch('beforeunload').defaultPrevented, false, 'no unsaved-changes prompt while posting');
});

test('a submit with nothing running goes at once; a cancelled confirmation stays untouched', async () => {
  const p = page();
  const cancelled = p.form.dispatch('submit', { defaultPrevented: true, preventDefault() {} });
  assert.ok(cancelled.defaultPrevented);
  await p.change(field('value', 'A'));
  await p.answer(200, { saved: true, warnings: [] });
  assert.ok(!p.form.dispatch('submit', {}).defaultPrevented);
});

test('failures are shown and logged; the changes stay unsaved', async () => {
  const p = page();
  await p.change(field('value', 'A'));
  await p.answer(422, { error: 'Cannot save current changes', level: 'warning' });
  assert.equal(p.notice.children[0].className, 'flash flash-warning');
  assert.equal(p.notice.children[0].textContent, 'Cannot save current changes');
  assert.equal(p.errors.length, 1);
  assert.ok(p.pending());
  assert.equal(p.win.dispatch('beforeunload').defaultPrevented, true, 'unsaved changes are still announced');

  await p.change(field('value', 'B'));
  await p.answer(403, '<html>', { json: false }); // e.g. the error page of a wrong form token
  assert.equal(p.notice.children[0].className, 'flash flash-error');
  assert.equal(p.notice.children[0].textContent, ERROR_TEXT);
  assert.equal(p.errors.length, 2);

  await p.change(field('value', 'C'));
  p.requests.at(-1).reject(new TypeError('Failed to fetch'));
  p.requests.at(-1).done = true;
  await flush();
  assert.equal(p.notice.children[0].textContent, ERROR_TEXT);
  assert.equal(p.errors.length, 3);
  assert.ok(p.errors[2].some((x) => x instanceof TypeError));

  await p.change(field('value', 'D'));
  await p.answer(200, { saved: true, warnings: ['Date of Issue: the date is not valid, it was not saved.'] });
  assert.equal(p.notice.children[0].className, 'flash flash-warning', 'warnings replace the error');
  assert.ok(!p.pending());
});
