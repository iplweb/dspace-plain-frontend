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
  app.slot('header.tools', () => html`<a id="tools-slot" href="/login">Log in</a>`);
  await app.use(new URL('../themes/dspace/index.mjs', import.meta.url).href);
  app.route('/t', (ctx) => ({
    title: 't',
    body: html`${ctx.c.resultList([item])}${ctx.c.pagination({ page: 0, totalPages: 52 })}${ctx.c.pagination({ page: 0, totalPages: 3, param: 'efs.page' })}
${ctx.c.field('Keywords', [{ href: '/a', label: 'a' }, { href: '/b', label: 'b' }], { field: 'dc.subject' })}
${ctx.c.field('Authors', ['x', 'y'])}`,
  }));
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
  assert.match(page, /<details class="menu lang-menu">/);
  assert.match(page, />English<\/a>/);
  assert.match(page, />Polski<\/a>/);
  assert.match(page, /id="tools-slot"/);
  assert.match(page, /<nav class="main-nav" id="main-nav"/);
  assert.match(page, /<button type="button" class="nav-toggle" data-nav-toggle aria-expanded="false" aria-controls="main-nav"/);
  assert.match(page, /classList\.add\("ds-js"\)/);
  assert.match(page, /font-family: Nunito|--font: Nunito/);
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
