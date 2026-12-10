// Search results CSV export (plugins/search/export-csv.mjs), the Statistics
// menu entry and pages per user (plugins/statistics) and COAR Notify (footer
// link, /info/coar-notify-support, inbox links on the home and item pages),
// against a fake DSpace: the REST calls must be the ones dspace-angular 10.1 makes.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { exportParameters, searchFilters } from '../plugins/search/export-csv.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '22222222-2222-2222-2222-222222222222';
const SCOPE = '33333333-3333-3333-3333-333333333333';
const INBOX = 'http://repo.example/server/ldn/inbox';

let dspace;
let site;
// granted authorizations of /search/object: "<feature> <object path>" -> 'all' | 'user'
let grants;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    angularUrl: 'http://ng.example', limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs', '../plugins/account/index.mjs',
    '../plugins/chrome/index.mjs', '../plugins/info/index.mjs', '../plugins/home/index.mjs', '../plugins/search/index.mjs',
    '../plugins/item/index.mjs', '../plugins/statistics/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };

  dspace.on('GET /api/authz/authorizations/search/object', (req, q) => {
    const feature = q.query.get('feature');
    const path = q.query.get('uri').replace(`${dspace.rest}/api`, '');
    const who = grants.get(`${feature} ${path}`);
    const ok = who === 'all' || (who === 'user' && q.user);
    return { json: { _embedded: { authorizations: ok ? [{ id: `x_${feature}_y` }] : [] }, page: { totalElements: ok ? 1 : 0 } } };
  });
  dspace.on('GET /api/config/properties/ldn.notify.inbox', () => ({ json: { name: 'ldn.notify.inbox', values: [INBOX] } }));
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({
    json: { uuid: ITEM, type: 'item', name: 'Paper', entityType: 'Publication', metadata: { 'dc.title': [{ value: 'Paper' }] } },
  }));
  dspace.on(`GET /signposting/links/${ITEM}`, () => ({ json: [{ href: 'https://doi.org/10.1/x', rel: 'cite-as' }] }));
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
  dspace.state.features = new Set(['administratorOf']);
  grants = new Map();
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const get = (path, cookie) => fetch(`${site.base}${path}`, {
  redirect: 'manual', headers: { 'Accept-Language': 'en', ...(cookie ? { Cookie: cookie } : {}) },
});
const since = (n) => dspace.state.requests.slice(n);
const sitePath = '/core/sites/site-1';
/**
 * A feature on the Site: anonymous visitors are asked per feature
 * (search/object), logged-in ones in the layout's one site-features request
 * (search/objects, the fake's state.features).
 */
function grantSite(feature, who) {
  grants.set(`${feature} ${sitePath}`, who);
  if (who === 'all' || who === 'user') {
    dspace.state.features.add(feature);
  } else {
    dspace.state.features.delete(feature);
  }
}

function partsOf(record) {
  const boundary = /boundary=(.+)$/.exec(record.headers['content-type'])[1];
  return record.text.split(`--${boundary}`).slice(1, -1).map((chunk) => {
    const [head, ...rest] = chunk.replace(/^\r\n/, '').split('\r\n\r\n');
    return { name: /name="([^"]*)"/.exec(head)[1], text: rest.join('\r\n\r\n').replace(/\r\n$/, '') };
  });
}

function searchResults(total) {
  dspace.on('GET /api/discover/search/objects', () => ({
    json: { _embedded: { searchResult: { _embedded: { objects: [] }, page: { number: 0, size: 10, totalElements: total, totalPages: Math.ceil(total / 10) } } } },
  }));
}

test('export parameters as Angular: query, scope, configuration, filters with operators, date range, fixed filter', () => {
  const params = new URLSearchParams([
    ['query', 'x'], ['f.author', 'Smith, J.,equals'], ['f.author', 'Lee,query'], ['f.dateIssued.min', '1990'], ['f.subject', 'odd'],
  ]);
  assert.deepEqual(searchFilters(params), [
    { key: 'f.author', values: ['Smith, J.,equals', 'Lee,query'] },
    { key: 'f.dateIssued', values: ['[1990 TO *]'], operator: 'equals' },
    { key: 'f.subject', values: ['odd'] },
  ]);
  assert.deepEqual(exportParameters({ query: 'x', scope: SCOPE, configuration: 'publication', filters: searchFilters(params) }), [
    { name: '-q', value: 'x' }, { name: '-s', value: SCOPE }, { name: '-c', value: 'publication' },
    { name: '-f', value: 'author,equals=Smith, J.' }, { name: '-f', value: 'author,query=Lee' },
    { name: '-f', value: 'dateIssued,equals=[1990 TO *]' },
    { name: '-f', value: 'subject,odd=' }, // a value without an operator, exactly as Angular builds it
  ]);
  assert.deepEqual(exportParameters({ fixedFilter: `f.isAuthorOfPublication=${ITEM},equals` }),
    [{ name: '-f', value: `isAuthorOfPublication,equals=${ITEM}` }]);
  assert.deepEqual(exportParameters({}), []);
});

test('search: the CSV export button only for administrators who may run metadata-export-search', async () => {
  searchResults(3);
  const anon = await (await get('/search?query=x')).text();
  assert.doesNotMatch(anon, /<form class="search-export"/);
  const cookie = await login();
  const n = dspace.state.requests.length;
  const page = await (await get(`/search?query=x&scope=${SCOPE}&f.author=Lee,equals&f.dateIssued.min=1990`, cookie)).text();
  assert.match(page, /<form class="search-export" method="post" action="\/_plain\/search-export">/);
  assert.match(page, /Export search results as CSV/);
  assert.match(page, /name="f.author" value="Lee,equals"/);
  assert.match(page, /name="f.dateIssued.min" value="1990"/);
  assert.match(page, new RegExp(`name="scope" value="${SCOPE}"`));
  assert.doesNotMatch(page, /name="configuration"/); // none chosen: Angular sends no -c
  assert.doesNotMatch(page, /Only the first/);
  const asked = since(n).map((q) => q.path);
  assert.ok(asked.includes('/api/system/scripts/metadata-export-search'));
  assert.ok(asked.includes('/api/config/properties/bulkedit.export.max.items'));
  // not on /search/<configuration>, as in Angular
  assert.doesNotMatch(await (await get('/search/person', cookie)).text(), /<form class="search-export"/);
  // not without administratorOf, nor when the script cannot be run
  dspace.state.features = new Set();
  const other = await login();
  assert.doesNotMatch(await (await get('/search?query=x', other)).text(), /<form class="search-export"/);
  dspace.state.features = new Set(['administratorOf']);
  dspace.on('GET /api/system/scripts/metadata-export-search', () => ({ status: 404, json: { message: 'no' } }));
  const third = await login();
  assert.doesNotMatch(await (await get('/search?query=x', third)).text(), /<form class="search-export"/);
  dspace.on('GET /api/system/scripts/metadata-export-search', () => ({ json: { id: 'metadata-export-search' } }));
});

test('search: limit warning over bulkedit.export.max.items (default 500)', async () => {
  searchResults(600);
  dspace.on('GET /api/config/properties/bulkedit.export.max.items', () => ({ status: 404, json: {} }));
  const cookie = await login();
  assert.match(await (await get('/search', cookie)).text(), /Only the first 500 items will be exported/);
  dspace.on('GET /api/config/properties/bulkedit.export.max.items', () => ({ json: { values: ['1000'] } }));
  assert.doesNotMatch(await (await get('/search', cookie)).text(), /Only the first/);
});

test('search export: starts the script with the search as parameters, then the process', async () => {
  const seen = [];
  dspace.on('POST /api/system/scripts/metadata-export-search/processes', (req, q) => {
    seen.push(q);
    return { status: 202, json: { processId: 42, scriptName: 'metadata-export-search' } };
  });
  const cookie = await login();
  const page = await (await get('/search', cookie)).text();
  const token = /name="_token" value="([^"]+)"/.exec(page)[1];
  const body = new URLSearchParams([
    ['_token', token], ['query', 'x'], ['configuration', 'publication'], ['f.author', 'Lee,equals'],
    ['fixed', `f.isAuthorOfPublication=${ITEM},equals`], ['next', '/search?query=x'],
  ]);
  const r = await fetch(`${site.base}/_plain/search-export`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body,
  });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), 'http://ng.example/processes/42');
  assert.equal(seen.length, 1);
  assert.ok(seen[0].csrfOk);
  const properties = JSON.parse(partsOf(seen[0]).find((p) => p.name === 'properties').text);
  assert.deepEqual(properties, [
    { name: '-q', value: 'x' }, { name: '-c', value: 'publication' }, { name: '-f', value: 'author,equals=Lee' },
    { name: '-f', value: `isAuthorOfPublication,equals=${ITEM}` },
  ]);

  // refused: back to the search with Angular's error message
  dspace.on('POST /api/system/scripts/metadata-export-search/processes', () => ({ status: 403, json: { message: 'Forbidden' } }));
  const failed = await fetch(`${site.base}/_plain/search-export`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body,
  });
  assert.equal(failed.status, 303);
  assert.equal(failed.headers.get('location'), '/search?query=x');
  assert.match(await (await get('/search?query=x', cookie)).text(), /Starting the export has failed/);

  // anonymous: to the login page
  const anon = await fetch(`${site.base}/_plain/search-export`, { method: 'POST', redirect: 'manual', headers: { Origin: site.base }, body: 'query=x' });
  assert.equal(anon.status, 303);
  assert.match(anon.headers.get('location'), /^\/login/);
});

test('statistics menu: per object and per user, as StatisticsMenuProvider', async () => {
  // the site's statistics only for logged-in users, the item's for everybody
  grantSite('canViewUsageStatistics', 'user');
  grants.set(`canViewUsageStatistics /core/items/${ITEM}`, 'all');
  const statsLink = /<a href="([^"]*\/statistics[^"]*)">Statistics<\/a>/;
  assert.doesNotMatch(await (await get('/')).text(), statsLink);
  const anonItem = await (await get(`/entities/publication/${ITEM}`)).text();
  assert.equal(statsLink.exec(anonItem)?.[1], `/statistics/entities/publication/${ITEM}`);
  const cookie = await login();
  assert.equal(statsLink.exec(await (await get('/', cookie)).text())?.[1], '/statistics');
  // the item's statistics withheld from this user: no entry on its page
  grants.set(`canViewUsageStatistics /core/items/${ITEM}`, 'none');
  assert.doesNotMatch(await (await get(`/entities/publication/${ITEM}`, cookie)).text(), statsLink);
});

test('statistics pages: guarded by canViewUsageStatistics on the Site, with the session', async () => {
  dspace.on('GET /api/statistics/usagereports/search/object', (req, q) => (q.user || q.query.get('uri').includes('/sites/')
    ? { json: { _embedded: { usagereports: [{ id: 'r1', 'report-type': 'TotalVisits', points: [{ label: 'Paper', values: { views: 7 } }] }] } } }
    : { status: 401, json: { message: 'Unauthorized' } }));
  // nobody: anonymous visitors go to the login page
  const anon = await get('/statistics');
  assert.equal(anon.status, 303);
  assert.match(anon.headers.get('location'), /^\/login\?next=%2Fstatistics/);
  const cookie = await login();
  assert.equal((await get('/statistics', cookie)).status, 403);
  // granted to logged-in users only
  grantSite('canViewUsageStatistics', 'user');
  const page = await get(`/statistics/items/${ITEM}`, cookie);
  assert.equal(page.status, 200);
  const text = await page.text();
  assert.match(text, /Total visits/);
  assert.match(text, /<td class="num">7<\/td>/);
  assert.equal((await get(`/statistics/items/${ITEM}`)).status, 303);
  // granted to everybody; reports REST refuses for the object: Angular's "No data available"
  grantSite('canViewUsageStatistics', 'all');
  const open = await get(`/statistics/entities/publication/${ITEM}`);
  assert.equal(open.status, 200);
  assert.match(await open.text(), /No data available/);
});

test('COAR Notify off: no footer link, no inbox links, /info/coar-notify-support is 404', async () => {
  const home = await get('/');
  const text = await home.text();
  assert.doesNotMatch(text, /coar-notify-support/);
  assert.doesNotMatch(text, /ldp#inbox/);
  assert.equal(home.headers.get('link'), null);
  assert.equal((await get('/info/coar-notify-support')).status, 404);
  const item = await get(`/entities/publication/${ITEM}`);
  assert.equal(item.headers.get('link'), '<https://doi.org/10.1/x> ; rel="cite-as"');
});

test('COAR Notify on (coarNotifyEnabled): footer link, support page with the inbox, inbox links on home and item pages', async () => {
  grantSite('coarNotifyEnabled', 'all');
  const home = await get('/');
  const text = await home.text();
  assert.match(text, /<a href="\/info\/coar-notify-support"><img src="\/_plugin\/chrome\/n-coar.svg\?v=[^"]+" alt="Repository logo" height="20">\s*COAR Notify<\/a>/);
  assert.match(text, new RegExp(`<link href="${INBOX}" rel="http://www.w3.org/ns/ldp#inbox">`));
  assert.equal(home.headers.get('link'), `<${INBOX}> ; rel="http://www.w3.org/ns/ldp#inbox"`);
  assert.equal((await get('/_plugin/chrome/n-coar.svg')).status, 200);

  const info = await get('/info/coar-notify-support');
  assert.equal(info.status, 200);
  const page = await info.text();
  assert.match(page, /<h1>COAR Notify Protocol<\/h1>/);
  assert.match(page, /<a href="https:\/\/notify.coar-repositories.org\/" rel="noopener noreferrer">COAR Notify website<\/a>/);
  assert.match(page, new RegExp(`accessible at <a href="${INBOX}" target="_blank" rel="noopener">${INBOX}</a>`));
  assert.match(page, /<a href="\/info\/feedback"> Feedback form.<\/a>/);

  const item = await get(`/entities/publication/${ITEM}`);
  assert.equal(item.headers.get('link'), `<https://doi.org/10.1/x> ; rel="cite-as", <${INBOX}> ; rel="http://www.w3.org/ns/ldp#inbox"`);
  assert.match(await item.text(), /ldp#inbox/);
});
