// Instant navigation (plugins/instant) against a fake DSpace: what each mode
// adds to pages, the Content-Security-Policy, the exclusions of the
// speculation rules, prefetch requests (no view event, no download, no
// flash message taken), and the browser scripts (client.js page life cycle,
// beacon.js, swap.js) in node:vm with a small fake DOM.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import vm from 'node:vm';

import { createApp } from '../src/core/app.mjs';
import { html } from '../src/core/html.mjs';
import { createServer } from '../src/core/server.mjs';
import { instantMode } from '../plugins/instant/index.mjs';
import {
  EXCLUDED_PATHS, EXCLUDED_QUERIES, isPrefetch, patternsSource, speculationRules,
} from '../plugins/instant/rules.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '22222222-2222-2222-2222-222222222222';
const FILE = '55555555-5555-5555-5555-555555555555';
let dspace;
const sites = {};

/** A small page plugin: a page about an item (view statistics), one that leaves a flash message. */
const pages = {
  name: 'test-pages',
  setup(app) {
    app.route('/test/item', () => ({
      title: 'An item', item: { type: 'item', uuid: ITEM, name: 'An item' }, body: html`<h1>An item</h1>`,
    }));
    app.route('/test/page', () => ({ title: 'A page', body: html`<h1>A page</h1>` }));
    app.route('/test/flash', (ctx) => {
      ctx.flash('Saved', 'success');
      ctx.redirect('/test/page');
    }, { cache: false });
  },
};

async function startSite(instantNav) {
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false, instantNav,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/chrome/index.mjs', '../plugins/statistics/index.mjs',
    '../plugins/auth/index.mjs', '../plugins/bitstreams/index.mjs', '../plugins/instant/index.mjs', '../plugins/ops/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  await app.use(pages);
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { app, server, base: `http://127.0.0.1:${server.address().port}` };
}

before(async () => {
  dspace = await fakeDSpace();
  for (const mode of ['off', 'prefetch', 'swap']) {
    sites[mode] = await startSite(mode);
  }
});
after(async () => {
  for (const site of Object.values(sites)) {
    site.server.close();
  }
  await dspace.close();
});

const get = (mode, path, headers = {}) => fetch(`${sites[mode].base}${path}`, { redirect: 'manual', headers });
const bundleOf = async (mode, page) => (await get(mode, /<script src="(\/_plain\/app\.[^"]+)"/.exec(page)[1])).text();

test('instant: the mode from INSTANT_NAV, off by default', () => {
  assert.equal(instantMode(undefined), 'off');
  assert.equal(instantMode(''), 'off');
  assert.equal(instantMode('prefetch'), 'prefetch');
  assert.equal(instantMode(' SWAP '), 'swap');
  assert.equal(instantMode('off'), 'off');
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    assert.equal(instantMode('turbo'), 'off');
  } finally {
    console.error = original;
  }
  assert.match(errors[0], /INSTANT_NAV=turbo: unknown/);
});

test('instant: off adds nothing to pages', async () => {
  const page = await (await get('off', '/test/page')).text();
  assert.doesNotMatch(page, /plain-instant|speculationrules/);
  const js = await bundleOf('off', page);
  assert.doesNotMatch(js, /speculationrules|plain:before-visit/);
  assert.match(js, /plain\.onPage = function onPage/, 'the page life cycle is core');
});

test('instant: prefetch mode has speculation rules allowed by the CSP, and the fallback script', async () => {
  const response = await get('prefetch', '/test/page');
  const page = await response.text();
  assert.match(page, /<meta name="plain-instant" content="prefetch" data-version="[\w-]{12}"/);
  const body = /<script type="speculationrules">([\s\S]*?)<\/script>/.exec(page)[1];
  assert.deepEqual(JSON.parse(body), speculationRules());
  const rule = JSON.parse(body).prefetch[0];
  assert.equal(rule.eagerness, 'moderate');
  assert.equal(rule.source, 'document');
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self' 'inline-speculation-rules'(;|$)/, 'the inline rules are allowed by the keyword, no hashes');
  const js = await bundleOf('prefetch', page);
  assert.match(js, /rel = 'prefetch'/);
  assert.doesNotMatch(js, /plain:before-visit/, 'no swap code in prefetch mode');
  // the same rules on every page: cached pages share one hash
  const other = await (await get('prefetch', '/test/item')).text();
  assert.equal(/<script type="speculationrules">([\s\S]*?)<\/script>/.exec(other)[1], body);
});

test('instant: swap mode has the swap script and no speculation rules', async () => {
  const page = await (await get('swap', '/test/page')).text();
  assert.match(page, /<meta name="plain-instant" content="swap"/);
  assert.doesNotMatch(page, /speculationrules/);
  const js = await bundleOf('swap', page);
  assert.match(js, /plain:before-visit/);
  assert.match(page, /plain-instant-loading/, 'its stylesheet');
});

test('instant: speculation rules exclude logins, downloads, plain endpoints, token links and actions', () => {
  const rule = speculationRules().prefetch[0];
  const [all, paths, queries, links] = rule.where.and;
  assert.deepEqual(all, { href_matches: '/*', relative_to: 'document' });
  for (const p of ['/logout', '/login', '/login/*', '/_plain/*', '/bitstreams/*', '/external-login/*', '/review-account/*',
    '/email-confirmation', '/register/*', '/forgot/*', '/request-a-copy/*', '/*/delete', '/*/create']) {
    assert.ok(paths.not.href_matches.includes(p), p);
  }
  assert.deepEqual(queries.not.href_matches[0], { pathname: '/*', search: 'code=*' });
  for (const s of ['[download]', '[target]:not([target="_self"])', '[rel~="external"]', '[rel~="nofollow"]', '[data-no-instant]']) {
    assert.ok(links.not.selector_matches.includes(s), s);
  }
  // the same list as regular expressions (the browser scripts)
  const path = new RegExp(patternsSource(EXCLUDED_PATHS));
  for (const p of ['/logout', '/login', '/login/external/orcid', '/_plain/lang', '/bitstreams/x/download', '/bitstream/handle/1/2/a.pdf',
    '/items/x/cite.bib', '/collections/x/itemtemplate/create', '/items/x/edit/versionhistory/delete', '/register/abc',
    '/external-login/t', '/review-account/t', '/request-a-copy/t', '/email-confirmation', '/robots.txt']) {
    assert.ok(path.test(p), `${p} excluded`);
  }
  for (const p of ['/', '/items/x', '/search', '/communities/x', '/browse/title', '/collections/x', '/entities/person/x',
    '/info/privacy', '/statistics/items/x', '/login-help', '/items/x/full']) {
    assert.ok(!path.test(p), `${p} allowed`);
  }
  const query = new RegExp(patternsSource(EXCLUDED_QUERIES));
  for (const q of ['code=1', 'a=1&code=2', 'token=x', 'action=delete']) {
    assert.ok(query.test(q), `?${q} excluded`);
  }
  for (const q of ['', 'barcode=1', 'query=code', 'page=2&f.author=x,equals']) {
    assert.ok(!query.test(q), `?${q} allowed`);
  }
});

test('instant: prefetch requests are recognised', () => {
  const req = (headers) => ({ headers });
  assert.ok(isPrefetch(req({ 'sec-purpose': 'prefetch' })));
  assert.ok(isPrefetch(req({ 'sec-purpose': 'prefetch;prerender' })));
  assert.ok(isPrefetch(req({ purpose: 'prefetch' })));
  assert.ok(isPrefetch(req({ 'x-plain-instant': 'prefetch' })));
  assert.ok(!isPrefetch(req({ 'x-plain-instant': '1' })));
  assert.ok(!isPrefetch(req({})));
});

test('instant: a prefetched page posts no view event; the shown page does, through /_plain/view', async () => {
  dspace.state.requests.length = 0;
  const page = await (await get('prefetch', '/test/item', { 'Sec-Purpose': 'prefetch' })).text();
  assert.match(page, new RegExp(`<meta name="plain-view" content="item:${ITEM}">`), 'the beacon reports it when shown');
  const swapped = await (await get('swap', '/test/item', { 'X-Plain-Instant': 'prefetch' })).text();
  assert.match(swapped, /plain-view/);
  assert.ok(!dspace.state.requests.some((r) => r.path.includes('/statistics/viewevents')), 'rendering a page never counts a view');
  dspace.on('POST /api/statistics/viewevents', () => ({ status: 201, json: {} }));
  const r = await fetch(`${sites.swap.base}/_plain/view`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'item', id: ITEM, referrer: 'http://x/search' }),
  });
  assert.equal(r.status, 204);
  const sent = dspace.state.requests.filter((q) => q.path === '/api/statistics/viewevents');
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0].text), { targetId: ITEM, targetType: 'item', referrer: 'http://x/search' });
});

test('instant: a file download is never served to a prefetch (DSpace would count it)', async () => {
  dspace.state.requests.length = 0;
  const r = await get('prefetch', `/bitstreams/${FILE}/download`, { 'Sec-Purpose': 'prefetch' });
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.ok(!dspace.state.requests.some((q) => q.path.includes(FILE)), 'DSpace was not asked');
  dspace.on(`GET /api/core/bitstreams/${FILE}/content`, () => ({ status: 200, json: { file: true } }));
  assert.equal((await get('prefetch', `/bitstreams/${FILE}/download`)).status, 200, 'a real download');
});

test('instant: a prefetch does not take a pending flash message', async () => {
  const login = await fetch(`${sites.swap.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: sites.swap.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  // the welcome message of the login: taken by the first page
  await (await get('swap', '/test/page', { Cookie: cookie })).text();
  assert.equal((await get('swap', '/test/flash', { Cookie: cookie })).status, 303);
  const ahead = await get('swap', '/test/page', { Cookie: cookie, 'X-Plain-Instant': 'prefetch' });
  assert.equal(ahead.status, 503, 'refused');
  assert.doesNotMatch(await ahead.text(), /Saved/);
  const chrome = await get('swap', '/test/item', { Cookie: cookie, 'Sec-Purpose': 'prefetch' });
  assert.equal(chrome.status, 503);
  const shown = await (await get('swap', '/test/page', { Cookie: cookie, 'X-Plain-Instant': '1' })).text();
  assert.match(shown, /class="flash flash-success"[^>]*>Saved</, 'the page the visitor opens shows it');
  assert.equal((await get('swap', '/test/page', { Cookie: cookie, 'X-Plain-Instant': 'prefetch' })).status, 200, 'nothing pending: served');
});

// ---- browser scripts in node:vm ---------------------------------------------------------------

const CLIENT = readFileSync(new URL('../src/layout/client.js', import.meta.url), 'utf8');
const BEACON = readFileSync(new URL('../plugins/statistics/beacon.js', import.meta.url), 'utf8');
const SWAP = readFileSync(new URL('../plugins/instant/swap.js', import.meta.url), 'utf8');

/** An element: attributes, matches() for the simple selectors the scripts use, closest(). */
function element(tag, attrs = {}, extra = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    parent: null,
    getAttribute(name) { return name in this.attrs ? String(this.attrs[name]) : null; },
    hasAttribute(name) { return name in this.attrs; },
    getAttributeNames() { return Object.keys(this.attrs); },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    matches(selectors) {
      return selectors.split(/,\s*/).some((one) => {
        const m = /^\[([\w-]+)(?:~="([^"]+)"|="([^"]+)")?\](?::not\(\[[\w-]+="([^"]+)"\]\))?( \*)?$/.exec(one.trim());
        if (!m) {
          throw new Error(`selector not supported by the fake: ${one}`);
        }
        const [, name, word, equals, not, descendant] = m;
        const test = (node) => node.hasAttribute(name)
          && (word === undefined || node.getAttribute(name).split(/\s+/).includes(word))
          && (equals === undefined || node.getAttribute(name) === equals)
          && (not === undefined || node.getAttribute(name) !== not);
        if (descendant) {
          for (let p = this.parent; p; p = p.parent) {
            if (test(p)) {
              return true;
            }
          }
          return false;
        }
        return test(this);
      });
    },
    closest(selector) {
      for (let node = this; node; node = node.parent) {
        if (node.matches(selector)) {
          return node;
        }
      }
      return null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    ...extra,
  };
  return el;
}

function link(href, attrs = {}, parent = null) {
  const a = element('a', { href, ...attrs }, { href: new URL(href, 'http://repo.test/items/1').href });
  a.parent = parent;
  return a;
}

test('client.js: plain.onPage runs at once, again on plain:load, and cleans up what goes', () => {
  const document = Object.assign(new EventTarget(), { referrer: 'http://repo.test/from' });
  const window = {};
  vm.runInNewContext(CLIENT, { window, document, console, CustomEvent });
  const { plain } = window;
  assert.equal(plain.referrer, 'http://repo.test/from');
  const runs = [];
  const cleaned = [];
  plain.onPage((root) => {
    runs.push(root);
    return () => cleaned.push(root);
  });
  assert.deepEqual(runs, [document], 'at once, with the document');
  const region = { name: 'region', contains: () => false };
  const inner = { name: 'inner', contains: () => false };
  const outer = { name: 'outer', contains: (node) => node === inner };
  // a partial swap: only the parts that go are cleaned up, the new parts are set up
  document.dispatchEvent(new CustomEvent('plain:load', { detail: { roots: [region, inner] } }));
  assert.deepEqual(runs.slice(1), [region, inner]);
  document.dispatchEvent(new CustomEvent('plain:unload', { detail: { roots: [outer] } }));
  assert.deepEqual(cleaned, [inner], 'inside a part that goes');
  // a whole new page: everything left is cleaned up, init runs with the document
  document.dispatchEvent(new CustomEvent('plain:unload', { detail: { roots: null } }));
  assert.deepEqual(cleaned, [inner, document, region]);
  document.dispatchEvent(new CustomEvent('plain:load', { detail: { roots: [document] } }));
  assert.equal(runs.at(-1), document);
  // a cleanup that fails is logged; the others still run
  const errors = [];
  const window2 = {};
  const doc2 = Object.assign(new EventTarget(), { referrer: '' });
  vm.runInNewContext(CLIENT, { window: window2, document: doc2, console: { error: (...a) => errors.push(a) }, CustomEvent });
  let second = false;
  window2.plain.onPage(() => () => { throw new Error('boom'); });
  window2.plain.onPage(() => () => { second = true; });
  doc2.dispatchEvent(new CustomEvent('plain:unload', { detail: {} }));
  assert.equal(errors.length, 1);
  assert.ok(second);
});

test('beacon.js: one view event per page shown, none for a partial swap, a prerendered page when shown', () => {
  const sent = [];
  const document = Object.assign(new EventTarget(), {
    referrer: 'http://repo.test/search', prerendering: false,
    querySelector: (selector) => (selector === 'meta[name="plain-view"]' ? { content: `item:${ITEM}` } : null),
    querySelectorAll: () => [],
  });
  const window = {};
  const context = {
    window, document, console, CustomEvent, Blob,
    navigator: { sendBeacon: (url, blob) => sent.push({ url, blob }) },
  };
  vm.runInNewContext(CLIENT, context);
  vm.runInNewContext(BEACON, context);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/_plain/view');
  window.plain.referrer = 'http://repo.test/collections/1';
  document.dispatchEvent(new CustomEvent('plain:load', { detail: { roots: [document] } }));
  assert.equal(sent.length, 2, 'a swapped-in page');
  document.dispatchEvent(new CustomEvent('plain:load', { detail: { roots: [{ querySelectorAll: () => [] }] } }));
  assert.equal(sent.length, 2, 'only results changed: the same page');
  return sent[1].blob.text().then((text) => {
    assert.deepEqual(JSON.parse(text), { type: 'item', id: ITEM, referrer: 'http://repo.test/collections/1' });
    document.prerendering = true;
    document.dispatchEvent(new CustomEvent('plain:load', { detail: { roots: [document] } }));
    assert.equal(sent.length, 2, 'not while prerendered');
    document.dispatchEvent(new Event('prerenderingchange'));
    assert.equal(sent.length, 3, 'when shown');
  });
});

/** A fake browser for swap.js; returns the pieces to drive and inspect. */
function browser({ version = 'v1', answers = {}, docs = {}, reloadMarked = false } = {}) {
  const log = { fetches: [], assigned: [], replaced: [], reloads: 0, pushed: [], replacedStates: [], errors: [], infos: [], scripts: [], events: [] };
  const meta = element('meta', {
    name: 'plain-instant', content: 'swap', 'data-version': version,
    'data-exclude-path': patternsSource(EXCLUDED_PATHS), 'data-exclude-query': patternsSource(EXCLUDED_QUERIES),
  });
  const location = {
    href: 'http://repo.test/items/1',
    get origin() { return new URL(this.href).origin; },
    get pathname() { return new URL(this.href).pathname; },
    get search() { return new URL(this.href).search; },
    get hash() { return new URL(this.href).hash; },
    assign(url) { log.assigned.push(url); },
    replace(url) { log.replaced.push(url); },
    reload() { log.reloads += 1; },
  };
  const history = {
    state: null,
    scrollRestoration: 'auto',
    pushState(state, title, url) { this.state = state; log.pushed.push(url); location.href = new URL(url, location.href).href; },
    replaceState(state, title, url) { this.state = state; log.replacedStates.push(url ?? null); if (url) location.href = new URL(url, location.href).href; },
  };
  const window = new EventTarget();
  Object.assign(window, { scrollY: 0, innerHeight: 800, scrolled: [], scrollTo(x, y) { this.scrolled.push(y); }, matchMedia: () => ({ matches: true }) });
  const h1 = element('h1', {}, { focus() { log.focused = 'h1'; }, textContent: 'New page' });
  const head = { children: [], appendChild(el) { this.children.push(el); return el; }, querySelectorAll: () => [] };
  const document = new EventTarget();
  Object.assign(document, {
    title: 'Old', head,
    documentElement: element('html', { lang: 'en' }, { classList: { add() {}, remove() {} }, removeAttribute() {} }),
    body: { replaceWith(next) { next.appendChild = this.appendChild; next.replaceWith = this.replaceWith; document.body = next; }, appendChild(el) { log.scripts.push(el.src ?? el.className); return el; } },
    querySelector(selector) {
      if (selector === 'meta[name="plain-instant"]') return meta;
      if (selector === '[data-instant="reload"]') return reloadMarked ? {} : null;
      if (selector === 'main h1') return h1;
      return null;
    },
    querySelectorAll(selector) {
      return selector === 'script[src]' ? [{ src: 'http://repo.test/_plain/app.1.js' }] : [];
    },
    adoptNode: (node) => node,
    importNode: (node) => node,
    createElement: (tag) => element(tag, {}, { setAttribute(n, v) { this[n] = v; }, appendChild() {} }),
  });
  for (const type of ['plain:unload', 'plain:load']) {
    document.addEventListener(type, (event) => log.events.push([type, event.detail]));
  }
  const fetchFake = async (url, options) => {
    log.fetches.push({ url, purpose: options.headers['X-Plain-Instant'] });
    const answer = answers[url];
    if (!answer) {
      throw new TypeError('Failed to fetch');
    }
    const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8', ...answer.headers });
    return {
      url: answer.url ?? url, status: answer.status ?? 200, ok: (answer.status ?? 200) < 300, headers,
      body: { cancel() { log.cancelled = true; } }, text: async () => answer.text ?? '',
    };
  };
  function DOMParser() {}
  DOMParser.prototype.parseFromString = (text) => docs[text];
  const context = {
    window, document, location, history, console: { error: (...a) => log.errors.push(a), info: (...a) => log.infos.push(a), debug() {} },
    fetch: fetchFake, DOMParser, URL, URLSearchParams, CustomEvent, Event, AbortController, Headers, Promise, Map, Object, Array,
    setTimeout: (fn) => { fn(); return 0; }, clearTimeout() {},
    FormData: function FormData(form) { this.entries = [...form.fields]; this.append = (k, v) => this.entries.push([k, v]); this[Symbol.iterator] = () => this.entries[Symbol.iterator](); },
  };
  window.plain = {};
  vm.runInNewContext(SWAP, context);
  return { window, document, location, history, log, instant: window.plain.instant, h1 };
}

/** A parsed page for the fake DOMParser. */
function page({ version = 'v1', title = 'New page', scripts = [], reload = false, inline = false, headScript = '', root = {} } = {}) {
  const meta = element('meta', { name: 'plain-instant', content: 'swap', 'data-version': version });
  const body = { tagName: 'BODY', querySelectorAll: (s) => (s === 'script:not([src])' && inline ? [element('script')] : []) };
  return {
    title,
    head: {
      children: [], querySelectorAll: (s) => (s === 'script:not([src])' && headScript ? [element('script', {}, { textContent: headScript })] : []),
    },
    body,
    documentElement: element('html', { lang: 'pl', ...root }),
    querySelector: (s) => (s === 'meta[name="plain-instant"]' ? meta : s === '[data-instant="reload"]' && reload ? {} : null),
    querySelectorAll: (s) => (s === 'body script[src]' ? scripts.map((src) => element('script', { src })) : []),
  };
}

const click = (target, extra = {}) => {
  const event = new Event('click', { cancelable: true });
  Object.assign(event, { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...extra });
  Object.defineProperty(event, 'target', { value: { closest: () => target } });
  return event;
};
const settle = () => new Promise((r) => setImmediate(r));

test('swap.js: which links are swapped', () => {
  const { instant } = browser();
  const target = (href, attrs, event) => instant.linkTarget(link(href, attrs), event)?.href ?? null;
  assert.equal(target('/items/2'), 'http://repo.test/items/2');
  assert.equal(target('/search?query=x&f.author=a,equals', { rel: 'nofollow' }), 'http://repo.test/search?query=x&f.author=a,equals', 'nofollow is swapped (not prefetched)');
  assert.equal(target('https://other.example/items/2'), null, 'another site');
  assert.equal(target('/items/2', { target: '_blank' }), null);
  assert.equal(target('/items/2', { target: '_self' }), 'http://repo.test/items/2');
  assert.equal(target('/items/2', { download: '' }), null);
  assert.equal(target('/items/2', { rel: 'noopener external' }), null);
  assert.equal(target('/items/2', { 'data-no-instant': '' }), null);
  assert.equal(instant.linkTarget(link('/items/2', {}, element('div', { 'data-no-instant': '' })), null), null, 'inside data-no-instant');
  assert.equal(target('#files'), null, 'a jump within the page');
  assert.equal(target('/items/1#files'), null, 'the same page with a hash');
  assert.equal(target('/items/2#files'), 'http://repo.test/items/2#files');
  for (const href of ['/logout', '/login', '/_plain/lang?l=pl&next=/', '/bitstreams/x/download', '/items/x/cite.ris',
    '/items/1/orcid?code=abc', '/register/token', 'mailto:a@b.c']) {
    assert.equal(target(href), null, href);
  }
  const plainClick = { defaultPrevented: false, button: 0 };
  assert.ok(target('/items/2', {}, plainClick));
  assert.equal(target('/items/2', {}, { ...plainClick, ctrlKey: true }), null);
  assert.equal(target('/items/2', {}, { ...plainClick, metaKey: true }), null);
  assert.equal(target('/items/2', {}, { ...plainClick, shiftKey: true }), null);
  assert.equal(target('/items/2', {}, { ...plainClick, altKey: true }), null);
  assert.equal(target('/items/2', {}, { ...plainClick, button: 1 }), null, 'middle click');
  assert.equal(target('/items/2', {}, { ...plainClick, defaultPrevented: true }), null, 'a page script took the click');
});

test('swap.js: GET forms are swapped, POST forms and uploads are posted', () => {
  const { instant } = browser();
  const form = (attrs, fields = [], extra = {}) => element('form', attrs, { fields, ...extra });
  assert.equal(instant.formTarget(form({ action: '/search' }, [['query', 'a b'], ['scope', '']]), null).href,
    'http://repo.test/search?query=a+b&scope=');
  const sort = element('button', { name: 'sort' }, { name: 'sort', value: 'dc.title,ASC' });
  assert.equal(instant.formTarget(form({ action: '/search', method: 'GET' }, [['query', 'x']]), sort).href,
    'http://repo.test/search?query=x&sort=dc.title%2CASC', 'the button pressed is part of the query');
  assert.equal(instant.formTarget(form({ action: '/search', method: 'post' }, []), null), null);
  assert.equal(instant.formTarget(form({ action: '/search' }, []), element('button', { formmethod: 'post' })), null);
  assert.equal(instant.formTarget(form({ action: '/search', target: '_blank' }, []), null), null);
  assert.equal(instant.formTarget(form({ action: '/search', 'data-no-instant': '' }, []), null), null);
  assert.equal(instant.formTarget(form({ action: '/search' }, [], { querySelector: (s) => (s === 'input[type="file"]' ? {} : null) }), null), null);
  assert.equal(instant.formTarget(form({ action: '/_plain/lang' }, [['l', 'pl']]), null), null, 'excluded address');
  assert.equal(instant.formTarget(form({ action: 'https://other.example/search' }, []), null), null);
});

test('swap.js: answers that are not swapped in', () => {
  const { instant } = browser();
  const ok = { ok: true, status: 200, type: 'text/html; charset=utf-8', url: 'http://repo.test/items/2', disposition: null };
  assert.equal(instant.decideResponse(ok).reload, null);
  assert.match(instant.decideResponse({ ...ok, ok: false, status: 404 }).reload, /status 404/);
  assert.match(instant.decideResponse({ ...ok, type: 'application/pdf' }).reload, /not HTML/);
  assert.match(instant.decideResponse({ ...ok, disposition: 'attachment; filename=a.html' }).reload, /download/);
  assert.match(instant.decideResponse({ ...ok, url: 'https://login.example/' }).reload, /another site/);
  assert.equal(instant.decideDocument(page()).reload, null);
  assert.match(instant.decideDocument(page({ version: 'v2' })).reload, /another release/);
  assert.match(instant.decideDocument(page({ reload: true })).reload, /full load/);
  assert.match(instant.decideDocument(page({ inline: true })).reload, /inline scripts/);
  assert.match(instant.decideDocument(page({ headScript: 'x()' })).reload, /scripts in the head/);
  // the head bundle is told otherwise (data-head-* on <html>): it runs only on a full load
  assert.match(instant.decideDocument(page({ root: { 'data-head-ap-safe': '' } })).reload, /head scripts/);
  assert.equal(instant.decideDocument(page({ root: { 'data-ap-page': 'item' } })).reload, null, 'other attributes do not matter');
});

test('swap.js: a click swaps the page in: history, title, plain:unload/plain:load, new scripts, focus, announcement', async () => {
  const text = '<html>new</html>';
  const b = browser({
    answers: { 'http://repo.test/items/2': { text } },
    docs: { [text]: page({ scripts: ['/_plain/app.1.js', '/_plain/page/geo.js'] }) },
  });
  const event = click(link('/items/2'));
  b.window.dispatchEvent(event);
  assert.ok(event.defaultPrevented, 'no browser navigation');
  await settle();
  await settle();
  assert.deepEqual(b.log.fetches, [{ url: 'http://repo.test/items/2', purpose: '1' }]);
  assert.deepEqual(b.log.pushed, ['http://repo.test/items/2']);
  assert.equal(b.location.href, 'http://repo.test/items/2');
  assert.equal(b.document.title, 'New page');
  assert.equal(b.document.documentElement.getAttribute('lang'), 'pl');
  assert.deepEqual(b.log.events.map(([type]) => type), ['plain:unload', 'plain:load']);
  assert.equal(b.log.events[0][1].roots, null, 'the whole page goes');
  assert.equal(b.log.events[1][1].roots.length, 1);
  assert.equal(b.log.events[1][1].roots[0], b.document, 'the whole page is new');
  assert.equal(b.window.plain.referrer, 'http://repo.test/items/1');
  assert.ok(b.log.scripts.includes('http://repo.test/_plain/page/geo.js'), 'a script the page needs more');
  assert.ok(!b.log.scripts.includes('http://repo.test/_plain/app.1.js'), 'not one that already ran');
  assert.equal(b.log.focused, 'h1');
  assert.equal(b.h1.getAttribute('tabindex'), '-1');
  assert.ok(b.log.scripts.includes('plain-instant-announcer'));
  assert.deepEqual(b.window.scrolled.at(-1), 0, 'to the top');
  assert.deepEqual(b.log.assigned, [], 'no full load');
  assert.equal(b.history.scrollRestoration, 'manual');
});

test('swap.js: a click with a modifier key or on an excluded link is left to the browser', () => {
  const b = browser();
  const withCtrl = click(link('/items/2'), { ctrlKey: true });
  b.window.dispatchEvent(withCtrl);
  assert.ok(!withCtrl.defaultPrevented);
  const logout = click(link('/logout'));
  b.window.dispatchEvent(logout);
  assert.ok(!logout.defaultPrevented);
  assert.deepEqual(b.log.fetches, []);
});

test('swap.js: full page loads when the answer does not fit, the network fails or a script asks', async () => {
  const html1 = '<html>other release</html>';
  const b = browser({
    answers: {
      'http://repo.test/files/report': { headers: { 'Content-Type': 'application/pdf' } },
      'http://repo.test/items/3': { text: html1 },
      'http://repo.test/items/4': { status: 500, text: 'error' },
    },
    docs: { [html1]: page({ version: 'v2' }) },
  });
  const go = async (href) => {
    await b.instant.navigate(new URL(href), { history: 'push' });
  };
  await go('http://repo.test/files/report');
  assert.deepEqual(b.log.assigned, ['http://repo.test/files/report']);
  assert.ok(b.log.cancelled, 'the file is not read');
  await go('http://repo.test/items/3');
  assert.equal(b.log.assigned.at(-1), 'http://repo.test/items/3');
  await go('http://repo.test/items/4');
  assert.equal(b.log.assigned.at(-1), 'http://repo.test/items/4');
  await go('http://repo.test/items/5'); // no answer: a network error
  assert.equal(b.log.assigned.at(-1), 'http://repo.test/items/5');
  assert.match(String(b.log.errors.at(-1)[0]), /could not swap/);
  assert.deepEqual(b.log.pushed, [], 'history untouched');
  // plain:before-visit cancelled (unsaved changes): a normal navigation, so beforeunload can ask
  b.document.addEventListener('plain:before-visit', (event) => event.preventDefault(), { once: true });
  const fetches = b.log.fetches.length;
  await go('http://repo.test/items/3');
  assert.equal(b.log.fetches.length, fetches, 'nothing fetched');
  assert.equal(b.log.assigned.at(-1), 'http://repo.test/items/3');
  // a page marked data-instant="reload" is left with a full load
  const marked = browser({ reloadMarked: true });
  await marked.instant.navigate(new URL('http://repo.test/items/2'), { history: 'push' });
  assert.deepEqual(marked.log.assigned, ['http://repo.test/items/2']);
  assert.deepEqual(marked.log.fetches, []);
});

test('swap.js: back and forward swap and restore the scroll position; #hash moves are the browser\'s', async () => {
  const text = '<html>first</html>';
  const b = browser({ answers: { 'http://repo.test/items/0': { text } }, docs: { [text]: page() } });
  b.location.href = 'http://repo.test/items/1#files';
  b.window.dispatchEvent(new Event('popstate'));
  await settle();
  assert.deepEqual(b.log.fetches, [], 'only the hash changed');
  b.location.href = 'http://repo.test/items/0';
  const pop = new Event('popstate');
  pop.state = { plainInstant: true, scrollY: 420 };
  b.window.dispatchEvent(pop);
  await settle();
  await settle();
  assert.equal(b.log.fetches.length, 1);
  assert.deepEqual(b.log.pushed, [], 'back does not push');
  assert.equal(b.window.scrolled.at(-1), 420);
  // back to an excluded address: the browser loads it
  b.location.href = 'http://repo.test/login';
  b.window.dispatchEvent(new Event('popstate'));
  assert.equal(b.log.reloads, 1);
});

test('swap.js: a link loaded ahead is used by the click (and asked again when the prefetch was refused)', async () => {
  const text = '<html>ahead</html>';
  const b = browser({
    answers: {
      'http://repo.test/items/2': { text },
      'http://repo.test/items/3': { status: 503 },
    },
    docs: { [text]: page() },
  });
  b.instant.prefetch(link('/items/2'));
  b.instant.prefetch(link('/items/2'));
  b.instant.prefetch(link('/search?f.author=a,equals', { rel: 'nofollow' }));
  b.instant.prefetch(link('/logout'));
  assert.deepEqual(b.log.fetches, [{ url: 'http://repo.test/items/2', purpose: 'prefetch' }], 'once, and not nofollow or excluded links');
  await b.instant.navigate(new URL('http://repo.test/items/2'), { history: 'push' });
  assert.equal(b.log.fetches.length, 1, 'the click used the prefetched page');
  assert.deepEqual(b.log.pushed, ['http://repo.test/items/2']);
  b.instant.prefetch(link('/items/3'));
  await b.instant.navigate(new URL('http://repo.test/items/3'), { history: 'push' });
  assert.deepEqual(b.log.fetches.slice(1).map((f) => f.purpose), ['prefetch', '1'], 'refused prefetch: asked again');
});

test('swap.js: details the visitor opened or closed keep their state in the new region', () => {
  const { instant } = browser();
  const details = (key, open) => element('details', { 'data-instant-key': key }, { open });
  const old = [details('facet-author', false), details('facet-subject', true), details('facet-gone', true)];
  const next = [details('facet-author', true), details('facet-subject', false), details('facet-new', false)];
  instant.keepDetails({ querySelectorAll: () => old }, { querySelectorAll: () => next });
  assert.deepEqual(next.map((d) => d.open), [false, true, false]);
});

test('swap.js: the live search\'s links are not loaded ahead, and its back/forward are left to it', async () => {
  const b = browser();
  b.window.plain.liveSearch = {
    owns: (l) => l.getAttribute('href').startsWith('/search'),
    handlesPop: (event) => Boolean(event.state && event.state.plainSearch),
  };
  b.instant.prefetch(link('/search?page=2'));
  assert.deepEqual(b.log.fetches, [], 'the live search loads them in place');
  b.location.href = 'http://repo.test/search?page=3';
  const pop = new Event('popstate');
  pop.state = { plainSearch: '/search' };
  b.window.dispatchEvent(pop);
  await settle();
  assert.deepEqual(b.log.fetches, []);
  assert.equal(b.log.reloads, 0);
});
