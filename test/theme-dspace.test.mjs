// The dspace theme (themes/dspace, the default): what it changes in the markup
// (logo, language menu, Angular's list elements and pagination, keywords on
// one line, the menu button for phones) and that it keeps the core hooks
// other plugins rely on (<a class="brand">, the header slots).

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { html } from '../src/core/html.mjs';
import { createServer } from '../src/core/server.mjs';
import { languageName } from '../themes/dspace/index.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
let site;

const item = {
  type: 'item', uuid: '11111111-1111-1111-1111-111111111111', name: 'A title', entityType: null,
  metadata: {
    'dc.title': [{ value: 'A title' }],
    'dc.contributor.author': [{ value: 'Doe, John' }, { value: 'Roe, Jane' }],
    'dc.date.issued': [{ value: '2020' }],
    'dc.publisher': [{ value: 'Press' }],
    'dc.description.abstract': [{ value: 'About it.' }],
  },
  _embedded: {},
};

before(async () => {
  dspace = await fakeDSpace();
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'auto', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 60000, inlineCss: true,
    pageSize: 10, plugins: [],
  });
  await app.use(new URL('../src/layout/index.mjs', import.meta.url).href);
  await app.use(new URL('../plugins/home/index.mjs', import.meta.url).href);
  app.slot('header.tools', () => html`<a id="tools-slot" href="/login">Log in</a>`);
  await app.use(new URL('../themes/dspace/index.mjs', import.meta.url).href);
  app.route('/t', (ctx) => ({
    title: 't',
    body: html`${ctx.c.resultList([item])}${ctx.c.pagination({ page: 0, totalPages: 52 })}${ctx.c.pagination({ page: 0, totalPages: 3, param: 'efs.page' })}
${ctx.c.field('Keywords', [{ href: '/a', label: 'a' }, { href: '/b', label: 'b' }], { field: 'dc.subject' })}
${ctx.c.field('Authors', ['x', 'y'])}`,
  }));
  const withThumb = { ...item, _embedded: { thumbnail: { _links: { content: { href: `${dspace.rest}/api/core/bitstreams/t/content` } } } } };
  app.route('/thumb', (ctx) => ({ title: 'th', body: html`${ctx.c.resultList([withThumb])}` }));
  app.route('/home-default', (ctx) => ({ title: 'h', body: html`${ctx.c.homeNews('')}` }));
  app.route('/home-news', (ctx) => ({ title: 'h', body: html`${ctx.c.homeNews('<p>Our <b>news</b></p>')}` }));
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
});
after(async () => {
  await site.close();
  dspace.close();
});

test('header: DSpace logo in the brand link, a globe language menu, slots kept, a menu button for phones', async () => {
  const page = await (await fetch(`${site.base}/t`)).text();
  assert.match(page, /<a class="brand" href="\/"[^>]*><img class="header-logo" src="\/_plugin\/theme-dspace\/images\/dspace-logo\.svg\?v=/);
  // the image names where the link leads, not "Repository logo"
  assert.match(page, /<img class="header-logo" [^>]*alt="T: Home"/);
  assert.match(page, /<details class="menu lang-menu">/);
  assert.match(page, />English<\/a>/);
  assert.match(page, />Polski<\/a>/);
  assert.match(page, /id="tools-slot"/);
  assert.match(page, /<nav class="main-nav" id="main-nav"/);
  assert.match(page, /<button type="button" class="nav-toggle" data-nav-toggle aria-expanded="false" aria-controls="main-nav"/);
  const head = /<script src="(\/_plain\/head\.[^"]+\.js)"><\/script>/.exec(page)[1];
  assert.match(await (await fetch(`${site.base}${head}`)).text(), /classList\.add\('ds-js'\)/, 'ds-js before the first paint');
  assert.match(page, /font-family: Nunito|--font: Nunito/);
});

test('header: the browse menu is labelled as Angular\'s (menu.section.browse_global)', async () => {
  const en = await (await fetch(`${site.base}/t`, { headers: { 'Accept-Language': 'en' } })).text();
  assert.match(en, /<details class="menu"><summary>All of DSpace<\/summary>/);
  // Polish: dspace-iplweb's fix of the upstream text ("Wszystko na DSpace"), merged into angular-messages.mjs
  const pl = await (await fetch(`${site.base}/t`, { headers: { 'Accept-Language': 'pl' } })).text();
  assert.match(pl, /<details class="menu"><summary>Przeglądaj wg<\/summary>/);
  assert.equal((pl.match(/<summary>Przeglądaj wg<\/summary>/g) ?? []).length, 1, 'only the browse menu');
});

test('home: the search box right under the banner, as Angular\'s ds-search-form', async () => {
  const page = await (await fetch(`${site.base}/`, { headers: { 'Accept-Language': 'pl' } })).text();
  assert.match(page, /<\/div>\n<div class="home-search"><form class="search-form" action="\/search" role="search">\n\n<input type="search" name="query" value="" data-quick-search placeholder="Przeszukaj repozytorium\.\.\." aria-label="Przeszukaj repozytorium\.\.\.">\n<button type="submit">Wyszukaj<\/button>/);
  const banner = page.indexOf('<div class="home-news">');
  assert.ok(banner > 0 && banner < page.indexOf('<div class="home-search">'), 'after the banner');
});

test('lists, pagination and keywords as in Angular', async () => {
  const page = await (await fetch(`${site.base}/t`)).text();
  assert.match(page, /<article class="card ds-result">/);
  assert.match(page, /No Thumbnail Available/);
  assert.match(page, /\(<span class="item-list-publisher">Press<\/span>, <span class="item-list-date">2020<\/span>\) <span class="item-list-authors">Doe, John; Roe, Jane<\/span>/);
  assert.match(page, /<span class="disabled" aria-hidden="true">«<\/span><span class="current" aria-current="page">1<\/span>/);
  assert.match(page, />10<\/a><span class="gap">…<\/span><a href="\/t\?page=52">52<\/a>/);
  assert.match(page, /aria-label="Next ›">»<\/a>/);
  assert.match(page, /href="\/t\?efs\.page=2"/, 'a pagination with its own parameter (the Dataset file section)');
  assert.match(page, /<a href="\/a">a<\/a>, <a href="\/b">b<\/a>/);
  assert.match(page, /<div class="value">x<\/div><div class="value">y<\/div>/);
});

test('language names in their own language', () => {
  assert.equal(languageName('pl'), 'Polski');
  assert.equal(languageName('en'), 'English');
  assert.equal(languageName('de'), 'Deutsch');
});

test('home banner as Angular\'s ds-home-news: photo, band, credit; the default text without news', async () => {
  const page = await (await fetch(`${site.base}/home-default`)).text();
  assert.match(page, /<div class="home-news">\s*<div class="container">\s*<div class="home-news-content">\s*<div class="d-flex">/);
  assert.match(page, /<h1 class="display-2">DSpace 10<\/h1>/);
  assert.match(page, /This site is running DSpace 10\. For more information, see the <a href="https:\/\/wiki\.lyrasis\.org\/display\/DSDOC10x\/Release\+Notes">DSpace 10 Release Notes<\/a>/);
  assert.match(page, /<li>Demo Submitter = dspacedemo\+submit&#64;gmail\.com<\/li>/);
  // the photo in three sizes (Angular's srcset), the credit
  assert.match(page, /<source type="image\/webp" srcset="\/_plugin\/theme-dspace\/images\/banner\.webp\?v=[\w-]+ 2000w, \/_plugin\/theme-dspace\/images\/banner-half\.webp\?v=[\w-]+ 1200w, \/_plugin\/theme-dspace\/images\/banner-tall\.webp\?v=[\w-]+ 768w">/);
  assert.match(page, /<img alt="" src="\/_plugin\/theme-dspace\/images\/banner\.webp\?v=[\w-]+">/);
  assert.match(page, /<small class="credits">Photo by <a href="https:\/\/www\.pexels\.com\/@inspiredimages">&#64;inspiredimages<\/a><\/small>/);
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1];
  assert.match(css, /\.home-news > \.container \{[^}]*background: rgba\(0, 0, 0, \.58\); text-shadow: 1px 1px 4px rgba\(0, 0, 0, \.6\)/);
  // the shade beside the band: 300 px at most, never past the window (a phone scrolled sideways, WCAG 1.4.10)
  assert.match(css, /\.home-news > \.container::before \{ right: 100%; background: linear-gradient\(to left, rgba\(0, 0, 0, \.58\), transparent\); \}/);
  assert.match(css, /width: clamp\(0px, calc\(50vw - 50%\), 300px\)/);
  assert.match(css, /\.home-news > \.background-image > img \{[^}]*object-fit: cover; object-position: top;/);
  assert.match(css, /@media \(min-width: 576px\) \{ \.home-news-content \{ padding: 3rem 0; \} \}/);
  assert.match(css, /\.home-news \.display-2 \{[^}]*font-size: calc\(1\.575rem \+ 3\.9vw\); font-weight: 300;/);

  // the site's news (dspace.cms.home-news) instead of the default text, on the same banner
  const news = await (await fetch(`${site.base}/home-news`)).text();
  assert.match(news, /<div class="home-news-content">\s*<div class="container cms"><p>Our <b>news<\/b><\/p>/);
  assert.doesNotMatch(news, /DSpace 10 Release Notes/);
  assert.match(news, /<small class="credits">/);
});

test('thumbnails: no spinner while an image loads, the placeholder when it does not', async () => {
  const page = await (await fetch(`${site.base}/t`)).text();
  assert.match(page, /<a class="ds-thumb" href="[^"]+" tabindex="-1" aria-hidden="true"><span class="thumbnail-placeholder">No Thumbnail Available<\/span><\/a>/, 'no thumbnail: no data-placeholder');
  const thumb = await (await fetch(`${site.base}/thumb`)).text();
  assert.match(thumb, /<a class="ds-thumb" href="[^"]+" tabindex="-1" aria-hidden="true" data-placeholder="No Thumbnail Available"><img class="thumb" src="[^"]+" alt=""/);
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1];
  assert.match(css, /\.thumbnail-placeholder \{[^}]*aspect-ratio: 210 \/ 297;/);
  assert.doesNotMatch(css, /thumb-loading|ds-spinner-border/);
  const src = /<script src="([^"]+\.js)" defer><\/script>/.exec(page)[1];
  const js = await (await fetch(`${site.base}${src}`)).text();
  assert.match(js, /\.ds-thumb > img, \.grid-thumb > img/);
  assert.doesNotMatch(js, /thumb-loading/);
  assert.match(js, /placeholder\.textContent = box\.dataset\.placeholder/);
});
