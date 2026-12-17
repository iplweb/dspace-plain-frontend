// File downloads over a period (plugins/statistics/downloads.mjs): the form's
// fields and defaults, the backend query, the table, the guard (site
// administrators only) and the XLSX/CSV export streamed with the user's token,
// against a fake DSpace with the stack's /api/iplweb/statistics/downloads.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { downloadsParams, downloadsQuery, downloadsTable, validDate } from '../plugins/statistics/downloads.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '22222222-2222-2222-2222-222222222222';
const COLL = '33333333-3333-3333-3333-333333333333';
const t = (key, vars) => `${key}${vars ? JSON.stringify(vars) : ''}`;
const ANSWER = {
  startDate: '2026-01-01', endDate: '2026-12-17', scope: null, total: 12347,
  rows: [
    { item: { id: ITEM, handle: '123/4', title: 'Paper <one>', url: 'http://x/items/2' }, collection: 'Books',
      bitstream: { id: 'b1', name: 'paper.pdf', format: 'Adobe PDF', deleted: false }, downloads: 12345 },
    { item: { id: ITEM, handle: '123/4', title: 'Paper <one>', url: 'http://x/items/2' }, collection: 'Books',
      bitstream: { id: 'b2', name: 'old.pdf', format: 'Adobe PDF', deleted: true }, downloads: 2 },
  ],
};

// ---- fields ---------------------------------------------------------------------

test('dates: real calendar dates only', () => {
  assert.ok(validDate('2026-02-28'));
  assert.ok(validDate('2024-02-29'));
  assert.ok(!validDate('2026-02-29'));
  assert.ok(!validDate('2026-13-01'));
  assert.ok(!validDate('26-01-01'));
  assert.ok(!validDate(null));
});

test('fields: this year by default, wrong dates or periods back to it with an error, scope only a UUID', () => {
  const now = new Date(2026, 11, 17, 10);
  const q = (s) => downloadsParams(new URLSearchParams(s), now);
  assert.deepEqual(q(''), { startDate: '2026-01-01', endDate: '2026-12-17', scope: null, zero: false, error: null });
  assert.deepEqual(q(`startDate=2025-01-01&endDate=2025-12-31&scope=${COLL}&zero=true`),
    { startDate: '2025-01-01', endDate: '2025-12-31', scope: COLL, zero: true, error: null });
  assert.equal(q('startDate=2025-02-30').error, 'invalid');
  assert.equal(q('startDate=2025-02-30').startDate, '2026-01-01');
  assert.equal(q('startDate=2026-05-01&endDate=2026-04-01').error, 'order');
  assert.equal(q('scope=../../x').scope, null);
});

test('backend query: dates, scope and zero only when chosen, the format and the language', () => {
  const p = { startDate: '2026-01-01', endDate: '2026-12-31', scope: null, zero: false };
  assert.equal(downloadsQuery(p), 'startDate=2026-01-01&endDate=2026-12-31&format=json');
  assert.equal(downloadsQuery({ ...p, scope: COLL, zero: true }, 'xlsx', 'pl'),
    `startDate=2026-01-01&endDate=2026-12-31&scope=${COLL}&zero=true&format=xlsx&lang=pl`);
});

test('table: items linked and escaped, deleted files marked, numbers in the page\'s language, the total', () => {
  const out = String(downloadsTable(ANSWER, { t, lang: 'pl' }));
  assert.match(out, /<td><a href="\/items\/22222222-2222-2222-2222-222222222222">Paper &lt;one&gt;<\/a><\/td><td>Books<\/td><td>paper\.pdf<\/td><td>Adobe PDF<\/td><td class="num">12\s345<\/td>/);
  assert.match(out, /<span class="dl-deleted">old\.pdf \(dl\.deleted\)<\/span>/);
  assert.match(out, /<tfoot><tr><th scope="row" colspan="4">dl\.total\{&quot;files&quot;:&quot;2&quot;\}<\/th><td class="num">12\s347<\/td>/);
  assert.match(String(downloadsTable({ rows: [] }, { t, lang: 'pl' })), /dl\.none/);
  // DSpace no longer knows the deleted file's name
  assert.match(String(downloadsTable({ rows: [{ item: { id: ITEM, title: 'X' }, bitstream: { id: 'b3', name: '', format: '', deleted: true }, downloads: 1 }] }, { t, lang: 'pl' })),
    /<td><span class="dl-deleted">\(dl\.deleted\)<\/span><\/td>/);
});

// ---- pages ----------------------------------------------------------------------

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 }, statistics: {},
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs', '../plugins/chrome/index.mjs',
    '../plugins/statistics/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };

  dspace.on('GET /api/core/communities', () => ({ json: { _embedded: { communities: [{ uuid: '44444444-4444-4444-4444-444444444444', name: 'Wydawnictwo' }] } } }));
  dspace.on('GET /api/core/collections', () => ({ json: { _embedded: { collections: [{ uuid: COLL, name: 'Books' }] } } }));
  dspace.on('GET /api/iplweb/statistics/downloads', (req, q) => {
    dspace.state.downloadQueries.push({ query: q.query.toString(), auth: req.headers.authorization ?? null });
    if (!q.user) {
      return { status: 401, json: { message: 'Authentication is required' } };
    }
    if (q.query.get('scope') === '55555555-5555-5555-5555-555555555555') {
      return { status: 404, json: { message: 'No such scope' } };
    }
    const format = q.query.get('format');
    if (format === 'csv') {
      return { body: '\uFEFFPozycja;Plik;Pobrania\r\n', headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="pobrania-2026-01-01-2026-12-17.csv"' } };
    }
    if (format === 'xlsx') {
      return { body: Buffer.from('PK\u0003\u0004fake'), headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="pobrania.xlsx"' } };
    }
    return { json: ANSWER };
  });
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
  dspace.state.features = new Set(['administratorOf', 'canViewUsageStatistics']);
  dspace.state.downloadQueries = [];
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const get = (path, cookie, lang = 'pl') => fetch(`${site.base}${path}`, {
  redirect: 'manual', headers: { 'Accept-Language': lang, ...(cookie ? { Cookie: cookie } : {}) },
});

test('anonymous visitors go to the login page, users who are not site administrators get 403', async () => {
  const r = await get('/statistics/downloads?startDate=2026-01-01');
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location'), /^\/login\?next=%2Fstatistics%2Fdownloads%3FstartDate%3D2026-01-01/);
  const cookie = await login();
  dspace.state.features = new Set(['canViewUsageStatistics']);
  assert.equal((await get('/statistics/downloads', cookie)).status, 403);
  // and /statistics shows no link to it
  assert.doesNotMatch(await (await get('/statistics', cookie)).text(), /\/statistics\/downloads/);
  assert.deepEqual(dspace.state.downloadQueries, []);
});

test('the page: the form with this year, scopes, the table and the export links; never cached', async () => {
  const cookie = await login();
  const r = await get(`/statistics/downloads?startDate=2026-01-01&endDate=2026-06-30&scope=${COLL}&zero=true`, cookie);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control') ?? '', /no-store|private/);
  const text = await r.text();
  assert.match(text, /<h1>Pobrania plików<\/h1>/);
  assert.match(text, /<input type="date" id="dl-start" name="startDate" value="2026-01-01" required>/);
  assert.match(text, /<input type="date" id="dl-end" name="endDate" value="2026-06-30" required>/);
  assert.match(text, /<optgroup label="Zbiory"><option value="44444444-4444-4444-4444-444444444444">Wydawnictwo<\/option><\/optgroup>/);
  assert.match(text, new RegExp(`<option value="${COLL}" selected>Books</option>`));
  assert.match(text, /name="zero" value="true" checked/);
  assert.match(text, /<p class="dl-period">1 stycznia 2026 – 30 czerwca 2026<\/p>/);
  assert.match(text, new RegExp(`href="/_plain/statistics-downloads\\?startDate=2026-01-01&amp;endDate=2026-06-30&amp;scope=${COLL}&amp;zero=true&amp;format=xlsx&amp;lang=pl" download>Pobierz XLSX`));
  assert.match(text, /format=csv&amp;lang=pl" download>Pobierz CSV/);
  assert.match(text, /<td class="num">12\s345<\/td>/);
  // the backend asked with the user's token
  assert.equal(dspace.state.downloadQueries.length, 1);
  assert.equal(dspace.state.downloadQueries[0].query, `startDate=2026-01-01&endDate=2026-06-30&scope=${COLL}&zero=true&format=json`);
  assert.match(dspace.state.downloadQueries[0].auth, /^Bearer /);
});

test('the page: wrong dates fall back to this year with a message; an unknown scope is said so', async () => {
  const cookie = await login();
  const text = await (await get('/statistics/downloads?startDate=2026-05-01&endDate=2026-04-01', cookie, 'en')).text();
  assert.match(text, /The period ends before it starts/);
  assert.match(dspace.state.downloadQueries[0].query, new RegExp(`^startDate=${new Date().getFullYear()}-01-01&`));
  const gone = await (await get('/statistics/downloads?scope=55555555-5555-5555-5555-555555555555', cookie)).text();
  assert.match(gone, /Taki zbiór lub kolekcja nie istnieje/);
});

test('/statistics links site administrators to the downloads; a collection\'s statistics to its downloads', async () => {
  const cookie = await login();
  dspace.on('GET /api/statistics/usagereports/search/object', () => ({ json: { _embedded: { usagereports: [] } } }));
  dspace.on(`GET /api/core/collections/${COLL}`, () => ({ json: { uuid: COLL, type: 'collection', name: 'Books', metadata: {} } }));
  assert.match(await (await get('/statistics', cookie)).text(), /<a class="button secondary" href="\/statistics\/downloads">Pobrania plików za okres \(XLSX, CSV\)<\/a>/);
  assert.match(await (await get(`/statistics/collections/${COLL}`, cookie)).text(), new RegExp(`href="/statistics/downloads\\?scope=${COLL}"`));
});

test('export: XLSX and CSV streamed from DSpace with the user\'s token, name and type kept, not cached', async () => {
  const cookie = await login();
  const xlsx = await get('/_plain/statistics-downloads?startDate=2026-01-01&endDate=2026-12-17&format=xlsx&lang=en', cookie);
  assert.equal(xlsx.status, 200);
  assert.equal(xlsx.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(xlsx.headers.get('content-disposition'), 'attachment; filename="pobrania.xlsx"');
  assert.equal(xlsx.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2), Buffer.from('PK'));
  assert.equal(dspace.state.downloadQueries[0].query, 'startDate=2026-01-01&endDate=2026-12-17&format=xlsx&lang=en');
  assert.match(dspace.state.downloadQueries[0].auth, /^Bearer /);
  const csv = await get('/_plain/statistics-downloads?startDate=2026-01-01&endDate=2026-12-17&format=csv', cookie);
  assert.match(csv.headers.get('content-type'), /^text\/csv/);
  assert.match(await csv.text(), /Pozycja;Plik;Pobrania/);
  // the page's language when the link has none
  assert.match(dspace.state.downloadQueries[1].query, /&lang=pl$/);
});

test('export: anonymous to the login page; bad format or dates 400; DSpace\'s refusal 403, unknown scope 404', async () => {
  const anon = await get('/_plain/statistics-downloads?format=xlsx');
  assert.equal(anon.status, 303);
  assert.match(anon.headers.get('location'), /^\/login\?next=%2Fstatistics%2Fdownloads%3Fformat%3Dxlsx/);
  const cookie = await login();
  assert.equal((await get('/_plain/statistics-downloads?format=pdf', cookie)).status, 400);
  assert.equal((await get('/_plain/statistics-downloads?format=csv&startDate=2026-02-30', cookie)).status, 400);
  assert.equal((await get('/_plain/statistics-downloads?format=csv&scope=55555555-5555-5555-5555-555555555555', cookie)).status, 404);
  dspace.state.tokens.clear(); // DSpace no longer knows the token
  assert.equal((await get('/_plain/statistics-downloads?format=csv', cookie)).status, 403);
});
