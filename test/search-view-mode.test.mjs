// Search results as a list or a grid (Angular's ds-view-mode-switch, ?view=list|grid),
// the filters' open state (openByDefault, applied values) and the dspace theme's
// motion (Angular's animations, off with prefers-reduced-motion), against a fake DSpace.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '11111111-1111-1111-1111-111111111111';
const COMMUNITY = '22222222-2222-2222-2222-222222222222';
const THUMB = '33333333-3333-3333-3333-333333333333';

let dspace;
let site;

const since = (n) => dspace.state.requests.slice(n);

before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/discover/search', () => ({
    json: {
      filters: [
        { filter: 'subject', hasFacets: true, type: 'text', openByDefault: false },
        { filter: 'author', hasFacets: true, type: 'text', openByDefault: true },
        { filter: 'has_files', hasFacets: true, type: 'standard', openByDefault: false },
      ],
      sortOptions: [{ name: 'score', sortOrder: 'DESC' }, { name: 'dc.title', sortOrder: 'ASC' }],
    },
  }));
  dspace.on('GET /api/discover/search/objects', () => ({
    json: {
      _embedded: {
        searchResult: {
          _embedded: {
            objects: [
              { _embedded: { indexableObject: {
                type: 'item', uuid: ITEM, name: 'A title', entityType: null,
                metadata: {
                  'dc.title': [{ value: 'A title' }],
                  'dc.contributor.author': [{ value: 'Doe, John' }],
                  'dc.contributor.editor': [{ value: 'Roe, Jane' }],
                  'dc.date.issued': [{ value: '2020' }],
                  'dc.description.abstract': [{ value: 'About it.' }],
                },
              } } },
              { _embedded: { indexableObject: {
                type: 'community', uuid: COMMUNITY, name: 'A community',
                metadata: { 'dc.description.abstract': [{ value: '<p>Short</p>' }] }, _embedded: { logo: null },
              } } },
            ],
          },
          page: { number: 2, size: 10, totalElements: 50, totalPages: 5 },
        },
      },
    },
  }));
  // thumbnails: asked for per item, in parallel, not embedded in the search
  dspace.on(`GET /api/core/items/${ITEM}/thumbnail`, () => ({
    json: { _links: { content: { href: `${dspace.rest}/api/core/bitstreams/${THUMB}/content` } } },
  }));
  const facet = (name, values) => () => ({
    json: {
      name,
      _embedded: {
        values: values.map((v) => ({ label: v, count: 3, _links: { search: { href: `${dspace.rest}/api/discover/search/objects?f.${name}=${v},equals` } } })),
      },
    },
  });
  dspace.on('GET /api/discover/facets/subject', facet('subject', ['history', 'art']));
  dspace.on('GET /api/discover/facets/author', facet('author', ['Doe, John']));
  dspace.on('GET /api/discover/facets/has_files', facet('has_files', ['true']));
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  });
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/bitstreams/index.mjs',
    '../plugins/search/index.mjs', '../themes/dspace/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});

const get = async (path) => {
  const res = await fetch(`${site.base}${path}`, { headers: { 'Accept-Language': 'en' } });
  assert.equal(res.status, 200);
  return res.text();
};
const unescape = (href) => href.replaceAll('&amp;', '&');
/** The switch's buttons: { label, href, current }, the sidebar's copy. */
const switchOf = (page) => {
  const sidebar = /<div class="sidebar-view-modes">([\s\S]*?)<\/div><\/div>/.exec(page)[1];
  return [...sidebar.matchAll(/<a class="view-mode[^"]*" href="([^"]*)" aria-current="(true|false)" aria-label="([^"]*)"/g)]
    .map(([, href, current, label]) => ({ href: new URL(unescape(href), 'http://x'), current: current === 'true', label }));
};

test('list by default: the switch with "Show as list" current, links to view=list, view=cards, view=grid and view=covers', async () => {
  const n = dspace.state.requests.length;
  const page = await get('/search?query=x');
  const modes = switchOf(page);
  assert.deepEqual(modes.map((m) => [m.label, m.current, m.href.searchParams.get('view')]),
    [['Show as list', true, 'list'], ['Show as cards', false, 'cards'], ['Show as grid', false, 'grid'], ['Show as covers', false, 'covers']]);
  assert.match(page, /data-test="list-view"/);
  assert.match(page, /data-test="grid-view"/);
  assert.match(page, /<div class="results">/);
  assert.doesNotMatch(page, /<div class="results-grid"/);
  const search = since(n).find((q) => q.path === '/api/discover/search/objects');
  assert.deepEqual(search.query.getAll('embed'), []);
  // the item's thumbnail on its own, the community not asked for one
  const thumbs = since(n).filter((q) => q.path.endsWith('/thumbnail')).map((q) => q.path);
  assert.deepEqual(thumbs, [`/api/core/items/${ITEM}/thumbnail`]);
  // phones: the switch again above the results, and "Search Tools", a link to the sidebar without JavaScript
  assert.match(page, /<div class="search-controls"><div class="view-mode-switch">/);
  assert.match(page, /<a class="button secondary open-sidebar" href="#search-sidebar" aria-controls="search-sidebar" data-search-tools>[\s\S]*?Search Tools<\/a>/);
  assert.match(page, /<aside class="facets" id="search-sidebar"/);
  assert.match(page, /<small class="results">50 results<\/small>/);
  assert.match(page, /data-search-tools-close>[\s\S]*?Back to results<\/button>/);
});

test('grid: cards with thumbnail or placeholder, badge, title (the card\'s link), date and authors, abstract; logos asked for', async () => {
  const n = dspace.state.requests.length;
  const page = await get('/search?query=x&view=grid');
  const search = since(n).find((q) => q.path === '/api/discover/search/objects');
  assert.deepEqual(search.query.getAll('embed'), ['logo']);
  assert.match(page, /<div class="results-grid"><div class="grid-element"><article class="grid-card">/);
  assert.doesNotMatch(page, /<div class="results">/);
  // the thumbnail through this server (plugins/bitstreams), as in the list
  assert.match(page, new RegExp(`<div class="grid-thumb" aria-hidden="true" data-placeholder="No Thumbnail Available"><img src="/bitstreams/${THUMB}/content" alt=""`));
  // the title is the one link (stretched over the card by CSS); no "View" button
  assert.match(page, new RegExp(`<h3 class="card-title"><a class="card-link" href="/items/${ITEM}">A title</a></h3>`));
  assert.doesNotMatch(page, /class="grid-view"/);
  // date, then dc.contributor.author and the other dc.contributor.* (Angular's item grid element)
  assert.match(page, /<p class="card-text muted authors">2020, Doe, John, Roe, Jane<\/p>/);
  assert.match(page, /<p class="card-text abstract">About it\.<\/p>/);
  // a community without a logo: the placeholder, its description as text
  assert.match(page, /<div class="grid-thumb" aria-hidden="true"><span class="grid-thumb-placeholder">No Thumbnail Available<\/span><\/div>/);
  assert.match(page, new RegExp(`<h3 class="card-title"><a class="card-link" href="/communities/${COMMUNITY}">A community</a></h3>\\s*<p class="card-text abstract">Short</p>`));
  assert.deepEqual(switchOf(page).map((m) => m.current), [false, false, true, false]);
  // Angular's labels in Polish
  const pl = await (await fetch(`${site.base}/search?view=grid`, { headers: { 'Accept-Language': 'pl' } })).text();
  assert.match(pl, /aria-label="Wyświetl jako siatkę"/);
  assert.doesNotMatch(pl, />Widok<\/a>/);
  assert.match(pl, />Brak miniatury</);
});

test('covers: every result one link, the whole thumbnail on a sheet over a title page; without one the title page alone', async () => {
  const n = dspace.state.requests.length;
  const page = await get('/search?query=x&view=covers');
  const search = since(n).find((q) => q.path === '/api/discover/search/objects');
  assert.deepEqual(search.query.getAll('embed'), ['logo']);
  assert.match(page, /<div class="results-covers cols-4"><article class="cover-card">/);
  // "Covers in a row": 2 to 5 (the default), 4 current, each keeping the rest of the URL
  const cols = /<div class="cover-columns" role="group" aria-label="Covers in a row">([\s\S]*?)<\/div>/.exec(page)[1];
  const links = [...cols.matchAll(/<a class="cover-column( active)?" href="([^"]*)" aria-current="(true|false)" rel="nofollow">(\d)<\/a>/g)];
  assert.deepEqual(links.map((m) => [m[4], m[3]]), [['2', 'false'], ['3', 'false'], ['4', 'true'], ['5', 'false']]);
  const two = new URL(unescape(links[0][2]), 'http://x').searchParams;
  assert.equal(two.get('cols'), '2');
  assert.equal(two.get('view'), 'covers');
  assert.equal(two.get('query'), 'x');
  const narrow = await get('/search?query=x&view=covers&cols=2');
  assert.match(narrow, /<div class="results-covers cols-2">/);
  // the choice stays on the pages
  const pages = [...narrow.matchAll(/<nav class="pagination"[\s\S]*?<\/nav>/g)][0][0];
  for (const [, h] of pages.matchAll(/href="([^"]*)"/g)) {
    assert.equal(new URL(unescape(h), 'http://x').searchParams.get('cols'), '2');
  }
  // a number not allowed: the default
  assert.match(await get('/search?query=x&view=covers&cols=9'), /<div class="results-covers cols-4">/);
  // no switch in the other views
  assert.doesNotMatch(await get('/search?query=x&view=grid'), /class="cover-columns"/);
  assert.doesNotMatch(page, /<div class="results(-grid)?">/);
  const item = new RegExp(`<article class="cover-card"><a class="cover-link" href="/items/${ITEM}">([\\s\\S]*?)</a></article>`).exec(page)[1];
  assert.match(item, new RegExp(`<span class="cover-page has-image" aria-hidden="true"><span class="cover-generated"><span class="cover-generated-authors">Doe, John; Roe, Jane</span><span class="cover-generated-title">A title</span><span class="cover-generated-year">2020</span></span><img src="/bitstreams/${THUMB}/content" alt=""`));
  assert.match(item, /<span class="cover-caption"><span class="cover-title">A title<\/span><span class="cover-meta">2020 · Doe, John …<\/span><\/span>/);
  // a community without a logo: not a title page but its sheet, name and item count (no icon without a plugin)
  const community = new RegExp(`<a class="cover-link" href="/communities/${COMMUNITY}">([\\s\\S]*?)</a>`).exec(page)[1];
  assert.match(community, /<span class="cover-page cover-page-comcol" aria-hidden="true"><span class="cover-comcol"><span class="cover-comcol-name">A community<\/span><span class="cover-comcol-count">50 items<\/span><\/span><\/span>/);
  assert.doesNotMatch(community, /cover-generated|cover-comcol-icon|cover-meta/);
  // the count: a search in the community's scope
  const count = since(n).find((q) => q.path === '/api/discover/search/objects' && q.query.get('scope') === COMMUNITY);
  assert.equal(count.query.get('dsoType'), 'ITEM');
  assert.equal(count.query.get('size'), '1');
  // the type badge on the community only, not on every publication
  assert.match(community, /<span class="cover-caption"><span class="badge">Community<\/span><span class="cover-title">A community<\/span><\/span>/);
  assert.deepEqual(switchOf(page).map((m) => m.current), [false, false, false, true]);
  const pl = await (await fetch(`${site.base}/search?view=covers`, { headers: { 'Accept-Language': 'pl' } })).text();
  assert.match(pl, /aria-label="Wyświetl jako okładki"/);
  assert.match(pl, /<span class="cover-comcol-count">50 pozycji<\/span>/);
  // the list and the grid show no counts: no searches for them
  const m = dspace.state.requests.length;
  await get('/search?query=x&view=grid');
  await get('/search?query=x');
  assert.equal(since(m).filter((q) => q.query.get('scope') === COMMUNITY).length, 0);
});

test('cards: a small sheet with the whole cover beside title, authors, year, abstract; the title the card\'s link', async () => {
  const n = dspace.state.requests.length;
  const page = await get('/search?query=x&view=cards');
  const search = since(n).find((q) => q.path === '/api/discover/search/objects');
  assert.deepEqual(search.query.getAll('embed'), ['logo']);
  assert.match(page, /<div class="results-cards"><article class="row-card">/);
  assert.doesNotMatch(page, /<div class="results(-grid|-covers)?[ "]/);
  assert.doesNotMatch(page, /class="cover-columns"/);
  const item = new RegExp(`<article class="row-card">((?:(?!</article>)[\\s\\S])*?href="/items/${ITEM}"[\\s\\S]*?)</article>`).exec(page)[1];
  assert.match(item, new RegExp(`<span class="row-card-cover cover-page has-image" aria-hidden="true"><span class="cover-generated">[\\s\\S]*?</span><img src="/bitstreams/${THUMB}/content" alt=""`));
  // a publication: no badge; authors, the year, the abstract
  assert.doesNotMatch(item, /class="badge"/);
  assert.match(item, new RegExp(`<h3 class="card-title"><a class="card-link" href="/items/${ITEM}">A title</a></h3>`));
  assert.match(item, /<p class="card-text authors">Doe, John; Roe, Jane<\/p>/);
  assert.match(item, /<p class="card-text muted">2020<\/p>/);
  assert.match(item, /<p class="card-text abstract">About it\.<\/p>/);
  // a community without a logo: its sheet, its badge, the item count over its description
  const community = new RegExp(`<article class="row-card">((?:(?!</article>)[\\s\\S])*?href="/communities/${COMMUNITY}"[\\s\\S]*?)</article>`).exec(page)[1];
  assert.match(community, /<span class="row-card-cover cover-page cover-page-comcol" aria-hidden="true"><span class="cover-comcol"><span class="cover-comcol-name">A community<\/span><span class="cover-comcol-count">50 items<\/span><\/span><\/span>/);
  assert.match(community, /<span class="badge">Community<\/span>/);
  assert.match(community, /<p class="card-text muted">50 items<\/p>\s*<p class="card-text abstract">Short<\/p>/);
  assert.deepEqual(switchOf(page).map((m) => m.current), [false, true, false, false]);
  const pl = await (await fetch(`${site.base}/search?view=cards`, { headers: { 'Accept-Language': 'pl' } })).text();
  assert.match(pl, /aria-label="Wyświetl jako karty"/);
});

test('the view stays when filtering, sorting, paging, searching; a switch keeps the rest and starts at page 1', async () => {
  const page = await get('/search?query=x&view=grid&page=3&sort=dc.title,ASC&f.subject=history,equals');
  // switch: query, filters, sorting kept, page dropped
  const list = switchOf(page)[0].href.searchParams;
  assert.equal(list.get('view'), 'list');
  assert.equal(list.get('query'), 'x');
  assert.equal(list.get('sort'), 'dc.title,ASC');
  assert.equal(list.get('f.subject'), 'history,equals');
  assert.equal(list.get('page'), null);
  // facet values, chips, "Reset filters", pagination keep view=grid
  const facets = [...page.matchAll(/<details class="facet"[\s\S]*?<\/details>/g)].map((m) => m[0]).join('');
  const facetLinks = [...facets.matchAll(/<li(?: class="selected")?><a href="([^"]*)"/g)].map(([, h]) => new URL(unescape(h), 'http://x'));
  assert.ok(facetLinks.length >= 3);
  for (const href of facetLinks) {
    assert.equal(href.searchParams.get('view'), 'grid', href.href);
  }
  const chip = /<a class="chip" href="([^"]*)"/.exec(page)[1];
  assert.equal(new URL(unescape(chip), 'http://x').searchParams.get('view'), 'grid');
  const reset = /<a class="button secondary small" href="([^"]*)">Reset filters/.exec(page)[1];
  assert.equal(new URL(unescape(reset), 'http://x').searchParams.get('view'), 'grid');
  const pages = [...page.matchAll(/<nav class="pagination"[\s\S]*?<\/nav>/g)][0][0];
  for (const [, h] of pages.matchAll(/href="([^"]*)"/g)) {
    assert.equal(new URL(unescape(h), 'http://x').searchParams.get('view'), 'grid');
  }
  // the sort form and the search box carry it as a hidden field
  assert.match(page, /<form class="sort"[^>]*>[\s\S]*?<input type="hidden" name="view" value="grid">/);
  assert.match(page, /<form class="search-form with-scope"[\s\S]*?<input type="hidden" name="view" value="grid">/);
});

test('a page size of 1 becomes 10 on a switch (SearchService.setViewMode); an unknown view is the list', async () => {
  const page = await get('/search?view=grid&rpp=1');
  assert.equal(switchOf(page)[0].href.searchParams.get('rpp'), '10');
  const unknown = await get('/search?view=detailed');
  assert.deepEqual(switchOf(unknown).map((m) => m.current), [true, false, false, false]);
  assert.match(unknown, /<div class="results">/);
});

test('filters: open when openByDefault or a value is applied, closed otherwise', async () => {
  const page = await get('/search?f.subject=history,equals');
  assert.match(page, /<details class="facet" data-facet="subject" data-applied open>/);
  assert.match(page, /<details class="facet" data-facet="author" open>/);
  assert.match(page, /<details class="facet" data-facet="has_files"><summary>/);
  const plain = await get('/search');
  assert.match(plain, /<details class="facet" data-facet="subject"><summary>/);
});

test('dspace theme: Angular\'s animations in CSS, all off with prefers-reduced-motion; the page script', async () => {
  const page = await get('/search');
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1];
  // the filters' slide (250 ms), the navbar dropdown (200 ms), the phone menu (300 ms), the sidebar (250 ms), fadeIn (300 ms)
  assert.match(css, /\.facet::details-content\s*\{[^}]*transition:\s*block-size \.25s linear/);
  assert.match(css, /\.main-nav \.menu::details-content\s*\{[^}]*transition:\s*block-size \.2s linear/);
  assert.match(css, /transition:\s*height \.3s linear, min-height \.3s linear/);
  assert.match(css, /\.search-layout > \.facets\s*\{[^}]*transition:\s*transform \.25s linear/);
  assert.match(css, /@keyframes ds-fade-in/);
  // fadeIn (300 ms) and facetLoad (100 ms) only on elements a script put in the page (.ds-fade,
  // .ds-facet-load), never on what the server drew: no rule that fades a page's content as a whole
  assert.match(css, /\.ds-fade\s*\{\s*animation: ds-fade-in \.3s linear;\s*\}/);
  assert.match(css, /\.ds-facet-load\s*\{\s*animation: ds-fade-in \.1s linear;\s*\}/);
  assert.doesNotMatch(css.replace(/\.ds-(fade|facet-load)\s*\{[^}]*\}/g, ''), /animation: ds-fade-in/);
  assert.doesNotMatch(css, /ds-motion/);
  // the community tree's chevron turns without a transition (Angular swaps the icon)
  assert.doesNotMatch(css, /\.community-tree summary::before\s*\{[^}]*transition/);
  assert.match(css, /interpolate-size:\s*allow-keywords/);
  const reduced = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?\}\s*)\}/g)].map((m) => m[1]).join('\n');
  assert.match(reduced, /animation:\s*none !important;\s*transition:\s*none !important/);
  assert.match(reduced, /::details-content[^{]*\{\s*transition:\s*none !important/);
  // the script: idempotent, also after a page swap
  const src = /<script src="([^"]+\.js)" defer><\/script>/.exec(page)[1];
  const js = await (await fetch(`${site.base}${src}`)).text();
  assert.match(js, /window\.plainDspaceTheme/);
  assert.match(js, /addEventListener\('plain:load'/);
  assert.doesNotMatch(js, /ds-motion/);
  assert.match(js, /play\(el, 'ds-fade'\)/);
  assert.match(js, /details\.facet\[open\]/);
  assert.match(js, /\[data-search-tools\]/);
});
