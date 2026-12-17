// File downloads over a period (plugins/statistics/downloads.mjs): the form's
// fields and defaults, the backend query, the table, the guard (site
// administrators only) and the XLSX/CSV export streamed with the user's token,
// against a fake DSpace with the stack's /api/iplweb/statistics/downloads.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { raw } from '../src/core/html.mjs';
import { createServer } from '../src/core/server.mjs';
import {
  bucketLabel, chart, chooseInterval, itemParams, niceMax, periodDays, presetStart,
} from '../plugins/statistics/downloads-item.mjs';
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
  assert.deepEqual(q(''), { startDate: '2026-01-01', endDate: '2026-12-17', scope: null, zero: false, error: null, page: 0, size: 50, interval: null });
  assert.deepEqual(q(`startDate=2025-01-01&endDate=2025-12-31&scope=${COLL}&zero=true&page=3&size=100&interval=month`),
    { startDate: '2025-01-01', endDate: '2025-12-31', scope: COLL, zero: true, error: null, page: 2, size: 100, interval: 'month' });
  assert.equal(q('size=7').size, 50);
  assert.equal(q('page=-1').page, 0);
  assert.equal(q('interval=hour').interval, null);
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
  // page and size are the page's own: the backend gives every row
  assert.equal(downloadsQuery({ ...p, page: 2, size: 25, interval: 'week' }), 'startDate=2026-01-01&endDate=2026-12-31&interval=week&format=json');
});

test('table: items linked to their downloads over time, the item itself beside; cells cut with the whole text kept', () => {
  const out = String(downloadsTable(ANSWER, { t, lang: 'pl' }, { period: { startDate: '2026-01-01', endDate: '2026-06-30' } }));
  assert.match(out, /<colgroup><col class="dl-col-item">/);
  assert.match(out, new RegExp(`<td><span class="dl-item"><span class="dl-cut" title="Paper &lt;one&gt;"><a href="/statistics/downloads/items/${ITEM}\\?startDate=2026-01-01&amp;endDate=2026-06-30">Paper &lt;one&gt;</a></span><a class="dl-open" href="/items/${ITEM}"`));
  assert.match(out, /<td><span class="dl-cut" title="Books">Books<\/span><\/td><td><span class="dl-cut" title="paper\.pdf">paper\.pdf<\/span><\/td><td><span class="dl-cut" title="Adobe PDF">Adobe PDF<\/span><\/td><td class="num">12\s345<\/td>/);
  assert.match(out, /<span class="dl-deleted">old\.pdf \(dl\.deleted\)<\/span>/);
  assert.match(out, /<tfoot><tr><th scope="row" colspan="4">dl\.total\{&quot;files&quot;:&quot;2&quot;\}<\/th><td class="num">12\s347<\/td>/);
  assert.match(String(downloadsTable({ rows: [] }, { t, lang: 'pl' })), /dl\.none/);
  // DSpace no longer knows the deleted file's name
  assert.match(String(downloadsTable({ rows: [{ item: { id: ITEM, title: 'X' }, bitstream: { id: 'b3', name: '', format: '', deleted: true }, downloads: 1 }] }, { t, lang: 'pl' })),
    /<td><span class="dl-cut" title="\(dl\.deleted\)"><span class="dl-deleted">\(dl\.deleted\)<\/span><\/span><\/td>/);
});

test('table: one page of the rows, "from–to of all", the total of all rows; a page past the end shows the last', () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({ item: { id: ITEM, title: `T${i}` }, collection: 'C', bitstream: { id: `b${i}`, name: `f${i}.pdf`, format: 'PDF' }, downloads: 120 - i }));
  const body = { total: 7260, rows };
  const ctx = { t, lang: 'pl', c: { pagination: ({ page, totalPages }) => raw(`<nav data-page="${page}" data-pages="${totalPages}"></nav>`) } };
  const second = String(downloadsTable(body, ctx, { page: 1, size: 50 }));
  assert.match(second, /dl\.range\{&quot;from&quot;:&quot;51&quot;,&quot;to&quot;:&quot;100&quot;,&quot;of&quot;:&quot;120&quot;\}/);
  assert.match(second, /title="T50"/);
  assert.doesNotMatch(second, /title="T49"|title="T100"/);
  assert.match(second, /data-page="1" data-pages="3"/);
  assert.match(second, /dl\.total\{&quot;files&quot;:&quot;120&quot;\}<\/th><td class="num">7260</);
  const past = String(downloadsTable(body, ctx, { page: 9, size: 50 }));
  assert.match(past, /&quot;from&quot;:&quot;101&quot;,&quot;to&quot;:&quot;120&quot;/);
});

// ---- one item over time ---------------------------------------------------------

test('item period: presets end today, start the day after; dates of its own win; wrong ones a year with an error', () => {
  const now = new Date(2026, 11, 17, 10);
  assert.deepEqual(['1m', '3m', '6m', '1y'].map((r) => presetStart(r, now)), ['2026-11-18', '2026-09-18', '2026-06-18', '2025-12-18']);
  assert.equal(presetStart('1m', new Date(2026, 2, 31)), '2026-03-01'); // 28 February + 1
  const q = (s) => itemParams(new URLSearchParams(s), now);
  assert.deepEqual(q(''), { range: '1y', startDate: '2025-12-18', endDate: '2026-12-17', error: null });
  assert.deepEqual(q('range=1m'), { range: '1m', startDate: '2026-11-18', endDate: '2026-12-17', error: null });
  assert.deepEqual(q('range=all'), { range: 'all', startDate: null, endDate: '2026-12-17', error: null });
  assert.deepEqual(q('range=all&startDate=2026-02-01&endDate=2026-03-01'), { range: null, startDate: '2026-02-01', endDate: '2026-03-01', error: null });
  assert.equal(q('startDate=2026-05-01&endDate=2026-04-01').error, 'invalid');
  assert.equal(q('range=nonsense').range, '1y');
});

test('item chart: the bucket from the period\'s length, a round axis top, labels in the page\'s language', () => {
  assert.equal(periodDays('2026-12-01', '2026-12-31'), 31);
  assert.equal(chooseInterval('2026-11-18', '2026-12-17'), 'day');
  assert.equal(chooseInterval('2026-06-18', '2026-12-17'), 'week');
  assert.equal(chooseInterval('2025-12-18', '2026-12-17'), 'month');
  assert.equal(chooseInterval('2020-01-01', '2026-12-17'), 'year');
  assert.deepEqual([0, 1, 7, 23, 100, 101].map(niceMax), [1, 1, 10, 25, 100, 200]);
  assert.equal(bucketLabel('2026-03-01', 'month', 'pl', true), 'marzec 2026');
  assert.equal(bucketLabel('2026-03-01', 'year', 'en'), '2026');
});

test('item chart: an SVG with a bar per non-empty bucket, its title and summary, the data as a table', () => {
  const series = [{ start: '2026-10-01', downloads: 4 }, { start: '2026-11-01', downloads: 0 }, { start: '2026-12-01', downloads: 9 }];
  const out = String(chart(series, 'month', { t, lang: 'pl' }, { startDate: '2026-10-01', endDate: '2026-12-17' }));
  assert.match(out, /<svg class="dl-chart" viewBox="0 0 760 240" role="img" aria-labelledby="dl-chart-title dl-chart-desc"/);
  assert.equal((out.match(/<rect class="dl-bar"/g) ?? []).length, 2);
  assert.match(out, /<title>grudzień 2026: 9<\/title>/);
  assert.match(out, /dl\.chart\.summary\{[^}]*&quot;total&quot;:&quot;13&quot;[^}]*&quot;max&quot;:&quot;9&quot;/);
  assert.match(out, /<details class="dl-data"><summary>dl\.chart\.data<\/summary>/);
  assert.match(out, /<tr><td>listopad 2026<\/td><td class="num">0<\/td><\/tr>/);
  assert.equal(String(chart([], 'month', { t, lang: 'pl' }, { startDate: '2026-10-01', endDate: '2026-12-17' })), '');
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
    '../plugins/admin-menu/index.mjs', '../plugins/statistics/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };

  dspace.on('GET /api/core/communities', () => ({ json: { _embedded: { communities: [{ uuid: '44444444-4444-4444-4444-444444444444', name: 'Wydawnictwo' }] } } }));
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: {
    uuid: ITEM, type: 'item', name: 'Paper <one>', handle: '123/4',
    metadata: { 'dc.title': [{ value: 'Paper <one>' }], 'dc.date.accessioned': [{ value: '2026-08-01T10:00:00Z' }] },
  } }));
  dspace.on('GET /api/core/collections', () => ({ json: { _embedded: { collections: [{ uuid: COLL, name: 'Books' }] } } }));
  dspace.on('GET /api/iplweb/statistics/downloads', (req, q) => {
    dspace.state.downloadQueries.push({ query: q.query.toString(), auth: req.headers.authorization ?? null });
    if (!q.user) {
      return { status: 401, json: { message: 'Authentication is required' } };
    }
    if (q.query.get('scope') === '55555555-5555-5555-5555-555555555555') {
      return { status: 404, json: { message: 'No such scope' } };
    }
    if (q.query.get('scope') === ITEM) {
      return { json: {
        startDate: q.query.get('startDate'), endDate: q.query.get('endDate'), scope: { id: ITEM, name: 'Paper', type: 'item' },
        total: 7, firstDownload: '2026-09-03',
        series: q.query.get('interval') ? [{ start: '2026-11-01', downloads: 3 }, { start: '2026-12-01', downloads: 4 }] : undefined,
        rows: [{ item: { id: ITEM, title: 'Paper' }, collection: 'Books', bitstream: { id: 'b1', name: 'paper.pdf', format: 'Adobe PDF', deleted: false }, downloads: 7 }],
      } };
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

test('item over time: only site administrators; presets, the chart, the files and the item\'s export', async () => {
  assert.equal((await get(`/statistics/downloads/items/${ITEM}`)).status, 303);
  const cookie = await login();
  dspace.state.features = new Set(['canViewUsageStatistics']);
  assert.equal((await get(`/statistics/downloads/items/${ITEM}`, cookie)).status, 403);
  dspace.state.features = new Set(['administratorOf', 'canViewUsageStatistics']);
  assert.equal((await get('/statistics/downloads/items/not-a-uuid', cookie)).status, 404);
  const r = await get(`/statistics/downloads/items/${ITEM}?startDate=2026-10-01&endDate=2026-12-17`, cookie);
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.match(text, /<h1>Pobrania w czasie: Paper &lt;one&gt;<\/h1>/);
  assert.match(text, new RegExp(`<a class="button secondary" href="/statistics/downloads/items/${ITEM}\\?range=1m">Ostatni miesiąc</a>`));
  assert.match(text, /<svg class="dl-chart"/);
  assert.match(text, /paper\.pdf/);
  // 78 days: by week; the export of this item with the series
  assert.equal(dspace.state.downloadQueries.at(-1).query, `startDate=2026-10-01&endDate=2026-12-17&scope=${ITEM}&interval=week&format=json`);
  assert.match(text, new RegExp(`href="/_plain/statistics-downloads\\?startDate=2026-10-01&amp;endDate=2026-12-17&amp;scope=${ITEM}&amp;interval=week&amp;format=xlsx&amp;lang=pl" download>`));
});

test('item over time: "since the start" begins at the first download the backend knows', async () => {
  const cookie = await login();
  const text = await (await get(`/statistics/downloads/items/${ITEM}?range=all`, cookie)).text();
  assert.match(dspace.state.downloadQueries[0].query, new RegExp(`^startDate=2000-01-01&endDate=\\d{4}-\\d{2}-\\d{2}&scope=${ITEM}&format=json$`));
  assert.match(dspace.state.downloadQueries[1].query, new RegExp(`^startDate=2026-09-03&endDate=\\d{4}-\\d{2}-\\d{2}&scope=${ITEM}&interval=`));
  assert.match(text, /aria-current="true">Od początku</);
});

test('the list links items to their downloads over time; an item\'s statistics page links there too', async () => {
  const cookie = await login();
  const list = await (await get('/statistics/downloads?startDate=2026-01-01&endDate=2026-06-30', cookie)).text();
  assert.match(list, new RegExp(`href="/statistics/downloads/items/${ITEM}\\?startDate=2026-01-01&amp;endDate=2026-06-30"`));
  dspace.on('GET /api/statistics/usagereports/search/object', () => ({ json: { _embedded: { usagereports: [] } } }));
  assert.match(await (await get(`/statistics/items/${ITEM}`, cookie)).text(), new RegExp(`href="/statistics/downloads/items/${ITEM}">Pobrania w czasie</a>`));
});

test('admin sidebar: Statistics with the repository\'s statistics and the file downloads, for site administrators only', async () => {
  const cookie = await login();
  const text = await (await get('/statistics/downloads', cookie)).text();
  assert.match(text, /<span class="label">Statystyki<\/span><\/summary>/);
  assert.match(text, /<a href="\/statistics\/downloads" aria-current="page">[^]*?Pobrania plików/);
  dspace.state.features = new Set(['canViewUsageStatistics', 'canSubmit']);
  assert.doesNotMatch(await (await get('/', cookie)).text(), /href="\/statistics\/downloads"/);
});
