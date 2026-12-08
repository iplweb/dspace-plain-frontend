// The live search's browser script (plugins/search/search.js) in node:vm
// with the small DOM of test/helpers/mini-dom.mjs: which clicks and forms it
// takes, the fragments it asks for (in parallel), what it puts in place and
// what it keeps (the search form and its query input, the filters' open
// state), history (push, back/forward), aborting a click by a newer one,
// focus after a page number, the fallback to a full load, and the hooks
// instant navigation asks (owns, handlesPop).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

import { MiniEvent, createDocument } from './helpers/mini-dom.mjs';

const CLIENT = readFileSync(new URL('../src/layout/client.js', import.meta.url), 'utf8');
const LIVE = readFileSync(new URL('../plugins/search/search.js', import.meta.url), 'utf8');
const ITEM = '11111111-1111-1111-1111-111111111111';

class CustomEvent extends MiniEvent {
  constructor(type, init = {}) {
    super(type, init);
    this.detail = init.detail;
  }
}

/** Builds the search region (as plugins/search renders it) for an address. */
function regionFor(make, href, { facets = 'placeholder', total = 31 } = {}) {
  const url = new URL(href, 'http://repo.test');
  const q = url.searchParams.get('query') ?? '';
  const facet = (name, open) => (facets === 'placeholder'
    ? make('details', { class: 'facet', 'data-facet': name, 'data-live-facet': name, 'aria-busy': 'true', ...(open ? { open: '' } : {}) }, make('summary'))
    : facetFor(make, name, href));
  const hidden = [...url.searchParams.entries()].filter(([k]) => !['query', 'page'].includes(k) && !k.startsWith('f.'))
    .map(([name, value]) => make('input', { type: 'hidden', name, value }));
  const page = Number(url.searchParams.get('page') ?? '1');
  const next = new URL(url);
  next.searchParams.set('page', String(page + 1));
  return make('div', { class: 'search-view', 'data-instant-region': 'search', 'data-live-search': '/search', 'data-live-facets': 'subject date empty' },
    make('form', { class: 'search-form', action: '/search' }, ...hidden, make('input', { type: 'search', name: 'query', value: q })),
    make('div', { class: 'search-layout' },
      make('aside', { class: 'facets' }, facet('subject', true), facet('date', false), ...(facets === 'placeholder' ? [facet('empty', false)] : []),
        make('form', { class: 'sort', action: '/search' }, make('select', { name: 'sort', value: 'dc.title,ASC' }))),
      make('section', { class: 'results-section' },
        make('p', { class: 'live-loading', hidden: '' }),
        make('h2', { class: 'results-title', 'data-instant-anchor': '' }),
        Object.assign(make('p', { class: 'showing', 'data-instant-announce': '' }), { text: `Showing 1 - 10 of ${total} for ${q}` }),
        make('a', { class: 'chip', href: '/search', rel: 'nofollow' }),
        make('a', { class: 'item', href: `/items/${ITEM}` }),
        make('a', { class: 'tools', href: '#search-sidebar' }),
        make('nav', { class: 'pagination' }, make('a', { class: 'next', href: next.pathname + next.search })))));
}

function facetFor(make, name, href) {
  if (name === 'empty') {
    return null;
  }
  const url = new URL(href, 'http://repo.test');
  const applied = url.searchParams.getAll(`f.${name}`).length > 0;
  const more = new URL(url);
  more.searchParams.set('more', name);
  return make('details', { class: 'facet', 'data-facet': name, ...(applied ? { 'data-applied': '' } : {}), ...(name === 'subject' || applied || url.searchParams.get('more') === name ? { open: '' } : {}) },
    make('summary'),
    make('ul', {}, make('li', {}, make('a', { class: 'value', href: `/search?f.${name}=v%2Cequals`, rel: 'nofollow' }))),
    make('a', { class: 'more', href: more.pathname + more.search, rel: 'nofollow' }),
    make('form', { class: 'facet-search', action: '/search' }, make('input', { name: `fq.${name}`, value: '' })));
}

/** A fake browser on a search page; fetches wait until respond(). */
function browser({ href = 'http://repo.test/search?query=old&view=grid', facets = 'placeholder', status = {} } = {}) {
  const { document, window, make } = createDocument();
  const log = { fetches: [], pushed: [], assigned: [], reloads: 0, scrolled: [], errors: [], infos: [], events: [], beacons: [] };
  const main = make('main');
  const langs = make('nav', { 'data-instant-region': 'langs' }, make('a', { href: `/_plain/lang?l=pl&next=${encodeURIComponent('/search?query=old&view=grid')}` }));
  document.body.append(langs, main);
  main.append(regionFor(make, href, { facets }));
  document.cookie = '';
  document.adoptNode = (node) => node;
  const location = {
    href,
    get origin() { return new URL(this.href).origin; },
    get pathname() { return new URL(this.href).pathname; },
    get search() { return new URL(this.href).search; },
    assign(url) { log.assigned.push(url); },
    reload() { log.reloads += 1; },
  };
  const history = {
    state: null,
    pushState(state, title, url) { this.state = state; log.pushed.push(url); location.href = new URL(url, location.href).href; },
    replaceState(state) { this.state = state; },
  };
  Object.assign(window, {
    scrollY: 40, innerHeight: 800, scrollTo(x, y) { log.scrolled.push(y); },
  });
  const docs = new Map();
  const pending = [];
  const fetchFake = (url, options) => {
    const u = new URL(url);
    const name = u.searchParams.get('_fragment');
    const entry = { url, name, header: options.headers['X-Plain-Fragment'], signal: options.signal };
    log.fetches.push(entry);
    return new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      entry.resolve = () => {
        const page = new URL(u);
        page.searchParams.delete('_fragment');
        const key = `${name}|${page.href}`;
        let el;
        if (name === 'search') {
          el = regionFor(make, page.href, { facets: 'placeholder' });
        } else {
          el = facetFor(make, name.slice('facet:'.length), page.href);
        }
        docs.set(key, el);
        const code = status[name] ?? 200;
        resolve({
          ok: code < 300, status: code, body: { cancel() {} },
          headers: new Headers(code < 300 ? { 'X-Plain-Fragment': name } : {}),
          text: async () => (el ? key : ''),
        });
      };
      pending.push(entry);
    });
  };
  function DOMParser() {}
  DOMParser.prototype.parseFromString = (text) => {
    const key = text.replace(/^<!doctype html><html><body>/, '').replace(/<\/body><\/html>$/, '');
    const el = docs.get(key);
    const holder = make('body');
    if (el) {
      holder.append(el);
    }
    return holder;
  };
  const context = {
    window, document, location, history, fetch: fetchFake, DOMParser, URL, URLSearchParams, Headers, AbortController, CustomEvent, Promise,
    console: { error: (...a) => log.errors.push(a), info: (...a) => log.infos.push(a), debug() {} },
    setTimeout: (fn) => { fn(); return 0; }, clearTimeout() {}, requestAnimationFrame: (fn) => fn(),
    localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false }),
    FormData: function FormData(form) {
      const fields = form.querySelectorAll('input, select').filter((el) => el.getAttribute('name'));
      return fields.map((el) => [el.getAttribute('name'), el.value]);
    },
  };
  window.document = document;
  for (const type of ['plain:unload', 'plain:load']) {
    document.addEventListener(type, (event) => log.events.push([type, event.detail.roots.map((r) => (r === document ? 'document' : r.getAttribute('data-facet') ?? r.getAttribute('class')))]));
  }
  vm.runInNewContext(CLIENT, context);
  vm.runInNewContext(LIVE, context);
  const respond = async () => {
    while (pending.length) {
      pending.shift().resolve();
      await settle();
    }
    await settle();
  };
  const region = () => document.querySelector('[data-live-search]');
  return { document, window, location, history, log, respond, region, make, live: window.plain.liveSearch };
}

const settle = () => new Promise((r) => setImmediate(r));

function click(el, extra = {}) {
  const event = new MiniEvent('click', { bubbles: true, button: 0, ...extra });
  el.dispatchEvent(event);
  return event;
}

function submit(form, submitter = null) {
  const event = new MiniEvent('submit', { bubbles: true, submitter });
  form.dispatchEvent(event);
  return event;
}

const facetNames = (region) => region.querySelectorAll('details').map((d) => [d.getAttribute('data-facet'), d.hasAttribute('data-live-facet') ? 'placeholder' : 'loaded']);

test('live search: a page with placeholders loads every filter (one fragment each) and drops empty ones', async () => {
  const b = browser();
  assert.equal(b.document.cookie, 'plain_js=1; Path=/; Max-Age=31536000; SameSite=Lax');
  assert.deepEqual(b.log.fetches.map((f) => [f.name, f.header]), [['facet:subject', 'facet:subject'], ['facet:date', 'facet:date'], ['facet:empty', 'facet:empty']]);
  assert.equal(new URL(b.log.fetches[0].url).search, '?query=old&view=grid&_fragment=facet%3Asubject');
  assert.deepEqual({ ...b.history.state }, { plainSearch: '/search' });
  await b.respond();
  assert.deepEqual(facetNames(b.region()), [['subject', 'loaded'], ['date', 'loaded']]);
  assert.equal(b.log.fetches.length, 3, 'nothing asked twice');
  assert.deepEqual(b.log.events.filter(([t]) => t === 'plain:load').map(([, r]) => r[0]), ['subject', 'date']);
});

test('live search: a filter value: results and filters asked in parallel, put in place, the search form kept', async () => {
  const b = browser();
  await b.respond();
  const form = b.region().querySelector('form.search-form');
  const query = form.querySelector('input[name="query"]');
  const subject = b.region().querySelector('details[data-facet="subject"]');
  subject.open = false; // the visitor closed it
  const before = b.region();
  b.log.fetches.length = 0;
  const event = click(b.region().querySelector('a.value'));
  assert.ok(event.defaultPrevented, 'instant navigation sees defaultPrevented');
  // all at once, before any answer
  assert.deepEqual(b.log.fetches.map((f) => f.name), ['facet:subject', 'facet:date', 'facet:empty', 'search']);
  assert.equal(b.region().getAttribute('aria-busy'), 'true');
  assert.ok(b.region().querySelector('.results-section').classList.contains('live-busy'));
  assert.equal(b.region().querySelector('details[data-facet="date"]').hasAttribute('data-live-stale'), true);
  await b.respond();
  assert.deepEqual(b.log.pushed, ['http://repo.test/search?f.subject=v%2Cequals']);
  assert.deepEqual({ ...b.history.state }, { plainInstant: true, scrollY: 0, plainSearch: '/search' });
  const region = b.region();
  assert.equal(region, before, 'the same region element, with the new attributes');
  assert.equal(region.querySelector('form.search-form'), form, 'the same form element');
  assert.equal(form.querySelector('input[name="query"]'), query, 'the same query input');
  assert.equal(query.value, '', 'with the new query');
  assert.equal(form.querySelectorAll('input[type="hidden"]').length, 0, 'the hidden fields of the new address');
  assert.equal(region.getAttribute('aria-busy'), null);
  assert.ok(!region.querySelector('.results-section').classList.contains('live-busy'));
  assert.deepEqual(facetNames(region), [['subject', 'loaded'], ['date', 'loaded']]);
  assert.equal(region.querySelector('details[data-facet="subject"]').open, true, 'a value applied: open');
  assert.equal(b.document.querySelector('a[href^="/_plain/lang"]').getAttribute('href'), '/_plain/lang?l=pl&next=%2Fsearch%3Ff.subject%3Dv%252Cequals');
  assert.equal(b.document.querySelector('.plain-live-announcer').textContent, 'Showing 1 - 10 of 31 for');
  assert.equal(b.window.scrollY, 40, 'the page stays where it was');
  assert.deepEqual(b.log.scrolled, []);
  assert.deepEqual(b.log.assigned, []);
  // the old results go (unload), the new ones come (load), then each filter
  assert.deepEqual(JSON.parse(JSON.stringify(b.log.events.slice(-7))), [
    // the search form stays: the rest of the region goes and comes
    ['plain:unload', ['search-layout']], ['plain:load', ['search-layout']],
    ['plain:unload', ['subject']], ['plain:load', ['subject']], ['plain:unload', ['date']], ['plain:load', ['date']],
    ['plain:unload', ['empty']], // no values: its placeholder goes
  ]);
});

test('live search: a closed filter stays closed, an open one open, when nothing is applied to it', async () => {
  const b = browser();
  await b.respond();
  b.region().querySelector('details[data-facet="subject"]').open = false;
  b.region().querySelector('details[data-facet="date"]').open = true;
  click(b.region().querySelector('nav.pagination a'));
  await b.respond();
  assert.equal(b.region().querySelector('details[data-facet="subject"]').open, false);
  assert.equal(b.region().querySelector('details[data-facet="date"]').open, true);
});

test('live search: a newer click aborts the older one; only its results are shown', async () => {
  const b = browser();
  await b.respond();
  b.log.fetches.length = 0;
  click(b.region().querySelector('a.chip'));
  const first = b.log.fetches.slice();
  click(b.region().querySelector('nav.pagination a'));
  assert.ok(first.every((f) => f.signal.aborted), 'the first click\'s requests are aborted');
  await b.respond();
  assert.deepEqual(b.log.pushed, ['http://repo.test/search?query=old&view=grid&page=2']);
  assert.deepEqual(b.log.errors, []);
  assert.deepEqual(b.log.assigned, []);
});

test('live search: a page number moves focus to the results heading, scrolled to when off screen', async () => {
  const b = browser();
  await b.respond();
  const link = b.region().querySelector('nav.pagination a');
  link.focus();
  click(link);
  await b.respond();
  const heading = b.region().querySelector('[data-instant-anchor]');
  assert.equal(b.document.activeElement, heading);
  assert.equal(heading.getAttribute('tabindex'), '-1');
  assert.equal(b.document.scrolledInto, undefined, 'on screen: no scroll');

});

test('live search: a filter link that had focus gives it to the new filter\'s heading; a typing visitor keeps the query', async () => {
  const b = browser();
  await b.respond();
  const value = b.region().querySelector('details[data-facet="subject"] a.value');
  value.focus();
  click(value);
  await b.respond();
  assert.equal(b.document.activeElement, b.region().querySelector('details[data-facet="subject"] summary'));

  const query = b.region().querySelector('input[name="query"]');
  query.focus();
  query.value = 'typing';
  click(b.region().querySelector('a.chip'));
  await b.respond();
  assert.equal(b.region().querySelector('input[name="query"]'), query);
  assert.equal(query.value, 'typing', 'not overwritten while the visitor is in it');
  assert.equal(b.document.activeElement, query);
});

test('live search: "Show more" asks for that filter alone', async () => {
  const b = browser();
  await b.respond();
  b.log.fetches.length = 0;
  click(b.region().querySelector('details[data-facet="date"] a.more'));
  assert.deepEqual(b.log.fetches.map((f) => f.name), ['facet:date']);
  // while it waits (setTimeout runs at once here): dimmed, and Angular's ten dots without a message
  const waiting = b.region().querySelector('details[data-facet="date"]');
  assert.ok(waiting.hasAttribute('data-live-stale'));
  const pending = waiting.querySelector('.ds-loading.facet-pending');
  assert.ok(pending, 'the loader is in the filter');
  assert.equal(pending.querySelector('label'), null);
  assert.equal(pending.querySelector('.loader').getAttribute('aria-hidden'), 'true');
  assert.deepEqual([...pending.querySelector('.loader').children].map((s) => s.className), Array.from({ length: 10 }, (_, i) => `l-${i + 1}`));
  await b.respond();
  assert.equal(b.region().querySelector('.facet-pending'), null, 'gone with the old values');
  assert.deepEqual(b.log.pushed, ['http://repo.test/search?query=old&view=grid&more=date']);
  assert.equal(b.region().querySelector('details[data-facet="date"]').open, true, 'paging: open');
  assert.deepEqual([...b.live.pagedFacets(new URL('http://x/search?more=a&q=1'), new URL('http://x/search?q=1'))], ['a']);
  assert.equal(b.live.pagedFacets(new URL('http://x/search?q=1'), new URL('http://x/search?q=2')), null);
});

test('live search: forms: the search box, a filter\'s search (fq. becomes f.…,query), sort; POST forms are left alone', async () => {
  const b = browser();
  await b.respond();
  const facetForm = b.region().querySelector('form.facet-search');
  facetForm.querySelector('input').value = ' phy ';
  assert.equal(b.live.formUrl(facetForm).href, 'http://repo.test/search?f.subject=phy%2Cquery');
  b.log.fetches.length = 0;
  const event = submit(facetForm);
  assert.ok(event.defaultPrevented);
  assert.ok(b.log.fetches.some((f) => f.name === 'search' && f.url.includes('f.subject=phy%2Cquery')));
  await b.respond();

  const search = b.region().querySelector('form.search-form');
  search.querySelector('input[name="query"]').value = 'new words';
  b.log.fetches.length = 0;
  assert.ok(submit(search).defaultPrevented);
  await b.respond();
  assert.equal(b.log.pushed.at(-1), 'http://repo.test/search?query=new+words');

  const post = b.make('form', { method: 'post', action: '/search' });
  b.region().append(post);
  assert.ok(!submit(post).defaultPrevented);
  const elsewhere = b.make('form', { action: '/browse' });
  b.region().append(elsewhere);
  assert.ok(!submit(elsewhere).defaultPrevented, 'another address: a page');
});

test('live search: which links it takes (instant navigation asks owns)', async () => {
  const b = browser();
  const r = b.region();
  assert.ok(b.live.owns(r.querySelector('a.chip')));
  assert.ok(b.live.owns(r.querySelector('nav.pagination a')));
  assert.ok(!b.live.owns(r.querySelector('a.item')), 'a result: a page');
  assert.ok(!b.live.owns(r.querySelector('a.tools')), 'a #jump');
  const blank = b.make('a', { href: '/search?x=1', target: '_blank' });
  r.append(blank);
  assert.ok(!b.live.owns(blank));
  const outside = b.make('a', { href: '/search?x=1' });
  b.document.body.append(outside);
  assert.ok(!b.live.owns(outside), 'outside the search');
  const event = click(r.querySelector('a.chip'), { ctrlKey: true });
  assert.ok(!event.defaultPrevented, 'a new tab');
  assert.ok(!click(r.querySelector('a.item')).defaultPrevented);
});

test('live search: back and forward load the results of the address, scroll restored; other entries are instant\'s', async () => {
  const b = browser();
  await b.respond();
  click(b.region().querySelector('a.chip'));
  await b.respond();
  b.log.fetches.length = 0;
  // back to the first address
  b.location.href = 'http://repo.test/search?query=old&view=grid';
  const state = { plainSearch: '/search', scrollY: 120 };
  b.history.state = state;
  const pop = Object.assign(new MiniEvent('popstate'), { state });
  assert.ok(b.live.handlesPop(pop));
  b.window.fire(pop);
  assert.deepEqual(b.log.fetches.map((f) => f.name).sort(), ['facet:date', 'facet:empty', 'facet:subject', 'search']);
  await b.respond();
  assert.equal(b.log.pushed.length, 1, 'no new entry');
  assert.deepEqual(b.log.scrolled, [120]);
  assert.equal(b.region().querySelector('input[name="query"]').value, 'old');
  // an entry of another page, or of a page that was not a search
  assert.ok(!b.live.handlesPop({ state: { plainSearch: '/browse' } }));
  assert.ok(!b.live.handlesPop({ state: null }));
});

test('live search: an answer that is not the fragment loads the page', async () => {
  const b = browser({ status: { search: 500 } });
  await b.respond();
  click(b.region().querySelector('a.chip'));
  await b.respond();
  assert.deepEqual(b.log.assigned, ['http://repo.test/search']);
  assert.deepEqual(b.log.pushed, []);
});

test('beacon.js: one search event for every search shown, none for a filter, one more for a result opened', async () => {
  const BEACON = readFileSync(new URL('../plugins/statistics/beacon.js', import.meta.url), 'utf8');
  const { document, window, make } = createDocument();
  const event = { page: { size: 10, totalElements: 31, totalPages: 4, number: 1 }, sort: { by: 'score', order: 'desc' }, configuration: 'default' };
  const results = (n) => make('div', { 'data-live-search': '/search', 'data-search-event': JSON.stringify({ ...event, page: { ...event.page, number: n } }) },
    make('a', { class: 'item', href: `/items/${ITEM}` }), make('a', { class: 'chip', href: '/search' }));
  const first = results(1);
  document.body.append(first);
  const sent = [];
  const context = {
    window, document, console, CustomEvent, Blob, URL, location: { href: 'http://repo.test/search', origin: 'http://repo.test' },
    navigator: { sendBeacon: (url, blob) => sent.push({ url, blob }) },
  };
  vm.runInNewContext(CLIENT, context);
  vm.runInNewContext(BEACON, context);
  const bodies = async () => Promise.all(sent.map(async (s) => [s.url, JSON.parse(await s.blob.text())]));
  assert.deepEqual((await bodies()).map(([u, b]) => [u, b.page.number]), [['/_plain/search-event', 1]]);
  // the live search puts other results in place: their event; a filter: none
  const second = results(2);
  first.replaceWith(second);
  document.dispatchEvent(new CustomEvent('plain:load', { detail: { roots: [second] } }));
  document.dispatchEvent(new CustomEvent('plain:load', { detail: { roots: [make('details', { 'data-facet': 'subject' })] } }));
  // the same results again (a page script's own plain:load): not twice
  document.dispatchEvent(new CustomEvent('plain:load', { detail: { roots: [second] } }));
  assert.equal(sent.length, 2);
  second.querySelector('a.chip').dispatchEvent(new MiniEvent('click', { bubbles: true, button: 0 }));
  assert.equal(sent.length, 2, 'a link within the search: no click event');
  second.querySelector('a.item').dispatchEvent(new MiniEvent('click', { bubbles: true, button: 0 }));
  const all = await bodies();
  assert.equal(all.length, 3);
  assert.deepEqual(all[2][1], { ...event, page: { ...event.page, number: 2 }, clickedObject: ITEM });
});
