// Quick search on every search field (contrib/plugins/iplweb-quick-search): the
// data-quick-search hooks of the header field, the home page box, the search
// page and community / collection search tabs (against a fake DSpace), and the
// browser scripts in node:vm on a mini DOM — qs.js attaching one dropdown to
// each field, the scope of scoped forms, "Show all results" sending the form,
// Escape, and the "/" rules of qs-loader.js.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import vm from 'node:vm';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';
import { MiniElement, MiniEvent, createDocument } from './helpers/mini-dom.mjs';

const COMMUNITY = '22222222-2222-2222-2222-222222222222';
const QS = readFileSync(new URL('../contrib/plugins/iplweb-quick-search/qs.js', import.meta.url), 'utf8');
const LOADER = readFileSync(new URL('../contrib/plugins/iplweb-quick-search/qs-loader.js', import.meta.url), 'utf8');

// ---- markup ------------------------------------------------------------------

let dspace;
let site;

before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/discover/search', () => ({ json: { filters: [], sortOptions: [] } }));
  dspace.on('GET /api/discover/search/objects', () => ({
    json: { _embedded: { searchResult: { _embedded: { objects: [] }, page: { number: 0, size: 10, totalElements: 0, totalPages: 0 } } } },
  }));
  dspace.on(`GET /api/core/communities/${COMMUNITY}`, () => ({
    json: { uuid: COMMUNITY, type: 'community', name: 'Theses', metadata: { 'dc.title': [{ value: 'Theses' }] } },
  }));
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  });
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/home/index.mjs',
    '../plugins/search/index.mjs', '../plugins/communities/index.mjs', '../themes/dspace/index.mjs',
    '../contrib/plugins/iplweb-quick-search/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  site = { server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});

const page = async (path) => (await fetch(`${site.base}${path}`)).text();
const marked = (html) => [...html.matchAll(/<input [^>]*data-quick-search[^>]*>/g)].map((m) => m[0]);

test('markup: the header field (dspace magnifier), the home box, the search page, a community search tab', async () => {
  const home = await page('/');
  const fields = marked(home);
  assert.equal(fields.length, 2, 'header and home box');
  assert.match(home, /<form class="quick-search qs" action="\/search" role="search" data-qs="\/_iplweb\/quick-search"/);
  assert.match(fields[0], /data-quick-search placeholder="Search titles/, 'header field');
  assert.match(home, /<div class="home-search"><form class="search-form" action="\/search" role="search">\s*<input type="search" name="query" value="" data-quick-search placeholder/);
  assert.doesNotMatch(home, /data-quick-search="page"/, '"/" goes to the header field on the home page');

  const search = await page('/search?scope=&query=test');
  const onSearch = marked(search);
  assert.equal(onSearch.length, 2);
  assert.match(onSearch[1], /name="query" value="test" data-quick-search="page" placeholder/);
  assert.doesNotMatch(onSearch[1], /data-quick-search-scope/, 'the scope comes from the scope selector');
  assert.match(search, /<select name="scope"/);

  const tab = await page(`/communities/${COMMUNITY}/search?query=x`);
  const own = marked(tab).find((f) => f.includes('"page"'));
  assert.match(own, new RegExp(`data-quick-search="page" data-quick-search-scope="${COMMUNITY}"`));
});

test('markup: the dspace theme opens the magnifier into a field when it has the focus', () => {
  const css = readFileSync(new URL('../themes/dspace/theme.css', import.meta.url), 'utf8');
  assert.match(css, /\.site-header \.quick-search input\[type=search\]:focus[^{]*\{\s*width: min\(250px/);
});

// ---- browser -------------------------------------------------------------------

const FRAGMENT = '<div id="qs-list" role="listbox"><div class="qs-group" role="group" aria-labelledby="qs-g-items">'
  + '<span class="qs-group-title" id="qs-g-items">Items</span>'
  + '<a class="qs-opt" role="option" aria-selected="false" tabindex="-1" id="qs-items-0" href="/items/1">One</a></div>'
  + '<div class="qs-group" role="group"><a class="qs-opt qs-all" role="option" aria-selected="false" tabindex="-1" id="qs-all" href="/search?query=x">All</a></div>'
  + '</div><span hidden data-qs-status="2 results"></span>';

/** innerHTML for the mini DOM: the start tags of a fragment, flat, with their attributes. */
function setInnerHTML(el, text) {
  el.textContent = '';
  for (const [, tag, attrs] of text.matchAll(/<(\w+)([^>]*)>/g)) {
    const child = el.ownerDocument.createElement(tag);
    for (const [, name, value] of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      child.setAttribute(name, value ?? '');
    }
    el.append(child);
  }
}

function browser() {
  const { document, window, make } = createDocument();
  const fetches = [];
  const timers = [];
  const storage = new Map();
  window.localStorage = {
    getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k),
  };
  const header = make('form', {
    class: 'quick-search qs', action: '/search', 'data-qs': '/_iplweb/quick-search', 'data-qs-script': '/_plain/page/qs.js',
    'data-qs-hint': 'Type', 'data-qs-recent': 'Recent', 'data-qs-clear': 'Clear', 'data-qs-loading': '…', 'data-qs-results': 'Results',
  }, make('input', { type: 'search', name: 'query', 'data-quick-search': '' }));
  document.body.append(make('header', { class: 'site-header' }, header));
  const context = {
    window, document, console, AbortController, DOMException, SyntaxError, innerWidth: 1280, innerHeight: 800,
    location: { href: '/' },
    setTimeout: (fn, ms, ...args) => timers.push(() => fn(...args)),
    clearTimeout: () => { timers.length = 0; },
    fetch: async (url) => {
      fetches.push(url);
      return { ok: true, status: 200, text: async () => FRAGMENT };
    },
  };
  vm.createContext(context);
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
  const key = (target, k) => target.dispatchEvent(new MiniEvent('keydown', { bubbles: true, key: k }));
  return {
    document, window, make, header, headerInput: header.querySelector('input'), fetches, type, key, flush,
    run: (source) => vm.runInContext(source, context),
  };
}

before(() => {
  Object.defineProperty(MiniElement.prototype, 'innerHTML', { set(v) { setInnerHTML(this, v); }, configurable: true });
  MiniElement.prototype.select = function select() { this.selected = true; };
});

test('qs.js: one dropdown per field, under its own field; ids unique; a hidden scope goes to the endpoint', async () => {
  const p = browser();
  const homeInput = p.make('input', { type: 'search', name: 'query', 'data-quick-search': '' });
  const home = p.make('form', { class: 'search-form', action: '/search' },
    p.make('input', { type: 'hidden', name: 'scope', value: COMMUNITY }), homeInput);
  p.document.body.append(home);
  p.run(QS);
  p.run(QS); // a second copy does nothing

  await p.type(homeInput, 'phys');
  assert.deepEqual(p.fetches, [`/_iplweb/quick-search?q=phys&scope=${COMMUNITY}`]);
  const homePanel = home.querySelector('.qs-panel');
  assert.ok(homePanel, 'the panel is in the home form');
  assert.equal(homePanel.hidden, false);
  assert.ok(home.classList.contains('qs-on'));
  assert.equal(homeInput.getAttribute('role'), 'combobox');
  assert.equal(homeInput.getAttribute('autocomplete'), 'off');
  const list = homeInput.getAttribute('aria-controls');
  assert.match(list, /^qs\d+-qs-list$/);
  assert.ok(homePanel.querySelector(`#${list}`), 'aria-controls names the list of this field');
  const prefix = list.replace('qs-list', '');
  assert.equal(homePanel.querySelector('[aria-labelledby]').getAttribute('aria-labelledby'), `${prefix}qs-g-items`);
  assert.equal(p.header.querySelector('.qs-panel'), null, 'the header field is not set up before its first focus');

  await p.type(p.headerInput, 'chem');
  assert.equal(homePanel.hidden, true, 'leaving a field closes its dropdown');
  assert.equal(p.fetches[1], '/_iplweb/quick-search?q=chem', 'no scope for the header field');
  const headerPanel = p.header.querySelector('.qs-panel');
  assert.equal(headerPanel.hidden, false);
  const other = p.headerInput.getAttribute('aria-controls');
  assert.equal(other, 'qs-list', 'the header field keeps the plain ids');
  assert.ok(headerPanel.querySelector(`#${other}`));
  assert.equal(p.document.querySelectorAll('.qs-panel').length, 2);

  p.key(p.headerInput, 'ArrowDown');
  assert.equal(p.headerInput.getAttribute('aria-activedescendant'), 'qs-items-0');
});

test('qs.js: the search page field — its own query does not open the list, the scope selector scopes, "Show all" sends the form', async () => {
  const p = browser();
  const input = p.make('input', { type: 'search', name: 'query', 'data-quick-search': 'page' });
  input.value = 'test';
  input.defaultValue = 'test';
  const select = p.make('select', { name: 'scope' });
  select.value = '';
  const form = p.make('form', { class: 'search-form with-scope', action: '/search' }, select, input);
  const sent = [];
  form.requestSubmit = () => sent.push(input.value);
  p.document.body.append(form);
  p.run(QS);

  input.focus();
  await p.flush();
  assert.deepEqual(p.fetches, [], 'the query the page came with: no dropdown');
  assert.equal(form.querySelector('.qs-panel').hidden, true);

  select.value = COMMUNITY;
  input.value = 'tests';
  input.dispatchEvent(new MiniEvent('input', { bubbles: true }));
  await p.flush();
  assert.deepEqual(p.fetches, [`/_iplweb/quick-search?q=tests&scope=${COMMUNITY}`]);

  // Enter with nothing selected: the form goes as it is (the event is not stopped)
  const enter = new MiniEvent('keydown', { bubbles: true, key: 'Enter' });
  input.dispatchEvent(enter);
  assert.equal(enter.defaultPrevented, false);

  p.key(input, 'ArrowUp'); // the last option: "Show all results"
  assert.match(input.getAttribute('aria-activedescendant'), /qs-all$/);
  const choose = new MiniEvent('keydown', { bubbles: true, key: 'Enter' });
  input.dispatchEvent(choose);
  assert.equal(choose.defaultPrevented, true);
  assert.deepEqual(sent, ['tests'], 'the form is sent (requestSubmit: its submit event bubbles)');
  assert.equal(form.querySelector('.qs-panel').hidden, true);
});

test('qs.js: a fixed scope on the field (community search tab); Escape closes, then leaves the field', async () => {
  const p = browser();
  const input = p.make('input', { type: 'search', name: 'query', 'data-quick-search': 'page', 'data-quick-search-scope': COMMUNITY });
  const form = p.make('form', { action: `/communities/${COMMUNITY}` }, input);
  p.document.body.append(form);
  p.run(QS);
  await p.type(input, 'ab');
  assert.deepEqual(p.fetches, [`/_iplweb/quick-search?q=ab&scope=${COMMUNITY}`]);
  const panel = form.querySelector('.qs-panel');
  assert.equal(panel.hidden, false);

  p.key(input, 'Escape');
  assert.equal(panel.hidden, true);
  assert.equal(input.getAttribute('aria-expanded'), 'false');
  assert.equal(p.document.activeElement, input, 'the first Escape only closes');
  p.key(input, 'Escape');
  assert.equal(p.document.activeElement, p.document.body, 'the second one leaves the field');

  // after "/": back where the visitor was
  const link = p.make('a', { href: '/x' });
  p.document.body.append(link);
  input.focus();
  input.qsBack = link;
  assert.equal(panel.hidden, false, 'the focus opens the list again');
  p.key(input, 'Escape');
  p.key(input, 'Escape');
  assert.equal(p.document.activeElement, link);
});

test('qs-loader.js: "/" goes to the search page field, otherwise to the header field (the dspace magnifier); qs.js loads once', () => {
  const p = browser();
  const pageInput = p.make('input', { type: 'search', name: 'query', 'data-quick-search': 'page' });
  const other = p.make('input', { type: 'text', name: 'title' });
  p.document.body.append(p.make('form', { action: '/search' }, pageInput), other);
  p.run(LOADER);
  assert.ok(p.header.classList.contains('qs-js'));
  assert.equal(p.document.head.querySelectorAll('script').length, 0, 'nothing loaded before a field is focused');

  const slash = p.key(p.document.body, '/');
  assert.equal(slash, false, '"/" is not typed anywhere');
  assert.equal(p.document.activeElement, pageInput, 'on the search page: its own field');
  assert.equal(pageInput.selected, true);
  assert.deepEqual(p.document.head.querySelectorAll('script').map((s) => s.getAttribute('src') ?? s.src), ['/_plain/page/qs.js']);

  // typing "/" in another field is just typing
  other.focus();
  assert.equal(p.key(other, '/'), true);
  assert.equal(p.document.activeElement, other);

  // no visible search page field: the header field, which the dspace theme opens on focus
  pageInput.offsetParent = null;
  other.blur();
  p.key(p.document.body, '/');
  assert.equal(p.document.activeElement, p.headerInput);
  assert.equal(p.headerInput.qsBack, null, 'from the page body: nothing to go back to');
  const third = p.make('input', { 'data-quick-search': '' });
  p.document.body.append(third);
  third.focus();
  assert.equal(p.document.head.querySelectorAll('script').length, 1, 'loaded once');
});
