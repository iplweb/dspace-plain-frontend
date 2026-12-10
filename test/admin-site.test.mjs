// Health, system-wide alert, CMS texts and the end user agreement
// (plugins/admin-site) against a fake DSpace.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { agreementOperations, cmsOperations, toIso, titlecase } from '../plugins/admin-site/index.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    angularUrl: 'http://ng.example', endUserAgreement: false,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs', '../plugins/admin-menu/index.mjs',
    '../plugins/account/index.mjs', '../plugins/admin-common/index.mjs', '../plugins/admin-site/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});

const SITE = {
  uuid: 'site-1',
  type: 'site',
  metadata: {
    'dspace.cms.home-news': [{ value: 'News EN', language: 'en' }, { value: 'Wieści', language: 'pl' }],
    'dc.rights': [{ value: 'Agreement EN', language: 'en' }],
  },
};
let alerts;

beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['administratorOf']);
  alerts = [];
  dspace.on('GET /api/core/sites/site-1', (req, q) => ({ json: q.query.get('projection') === 'allLanguages' ? SITE : { ...SITE, metadata: {} } }));
  dspace.on('PATCH /api/core/sites/site-1', () => ({ json: SITE }));
  dspace.on('GET /api/system/systemwidealerts', () => ({ json: { _embedded: { systemwidealerts: alerts } } }));
  dspace.on('POST /api/system/systemwidealerts', (req, q) => ({ status: 201, json: { alertId: 1, ...q.json() } }));
  dspace.on('PUT /api/system/systemwidealerts/1', (req, q) => ({ json: q.json() }));
  dspace.on('POST /api/system/scripts/metadata-deletion/processes', () => ({ status: 201, json: { processId: 9 } }));
  dspace.on('GET /actuator/health', () => ({
    status: 503,
    json: {
      status: 'DOWN',
      components: {
        db: { status: 'UP', components: { dataSource: { status: 'UP', details: { database: 'PostgreSQL' } } } },
        geoIp: { status: 'UP_WITH_ISSUES', details: { reason: 'no dbfile' } },
        solrSearchCore: { status: 'UP', details: { status: 0 } },
        ping: { status: 'UP' },
      },
    },
  }));
  dspace.on('GET /actuator/info', () => ({ json: { app: { name: 'Demo', version: '10.1', solr: { server: 'http://solr' } }, java: { version: '21' } } }));
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const post = (path, cookie, fields) => fetch(`${site.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: new URLSearchParams(fields),
});
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const sent = (method, path) => dspace.state.requests.filter((q) => q.method === method && q.path === path);

test('helpers: titlecase, local time to ISO, Angular patch operations', () => {
  assert.equal(titlecase('Solr: search core'), 'Solr: Search Core');
  assert.equal(titlecase('geoIp'), 'Geoip');
  assert.equal(toIso('2030-01-02', '10:30', -60), '2030-01-02T09:30:00.000Z'); // UTC+1
  assert.equal(toIso('2030-01-02', '', 0), null);
  assert.deepEqual(cmsOperations(SITE, 'dspace.cms.home-news', { en: 'New', pl: '  ' }), [
    { op: 'remove', path: '/metadata/dspace.cms.home-news' },
    { op: 'add', path: '/metadata/dspace.cms.home-news/-', value: { value: 'New', language: 'en' } },
  ]);
  assert.deepEqual(cmsOperations(SITE, 'dspace.cms.home-header', { en: '', pl: '' }), []);
  assert.deepEqual(agreementOperations(['en', 'pl'], { en: 'A', pl: '' }), [
    { op: 'replace', path: '/metadata/dc.rights', value: { value: 'A', language: 'en' } },
    { op: 'add', path: '/metadata/dc.rights', value: { value: '', language: 'pl' } },
  ]);
});

test('health: status tab from actuator/health (also when DOWN), info tab', async () => {
  const cookie = await login();
  const page = await (await get('/health', cookie)).text();
  assert.match(page, /<h1>Health<\/h1>/);
  assert.match(page, /Problems detected/);
  assert.match(page, /Database/);
  assert.match(page, /Solr: Search Core/);
  assert.match(page, /Possible issues detected/);
  assert.match(page, /<strong>reason<\/strong> : no dbfile/);
  assert.match(page, /<strong>Status code<\/strong> : 0/);
  assert.match(page, /No issues detected/); // ping has neither components nor details
  const info = await (await get('/health?tab=info', cookie)).text();
  assert.match(info, /Application Backend/);
  assert.match(info, /<strong>version<\/strong> : 10\.1/);
  assert.match(info, /Solr/);
  dspace.state.features = new Set();
  assert.equal((await get('/health', cookie)).status, 403);
});

test('system-wide alert: create (POST), then update (PUT of the whole alert) with the countdown', async () => {
  const cookie = await login();
  let page = await (await get('/admin/system-wide-alert', cookie)).text();
  assert.match(page, /System-wide Alert/);
  const token = tokenOf(page);
  let r = await post('/admin/system-wide-alert', cookie, { _token: token, message: '  ', active: 'true' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /must have a message/);
  r = await post('/admin/system-wide-alert', cookie, { _token: token, message: 'Maintenance', active: 'true', tz: '0' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/');
  assert.deepEqual(JSON.parse(sent('POST', '/api/system/systemwidealerts').at(-1).text), { message: 'Maintenance', active: true, countdownTo: null });

  alerts = [{ alertId: 1, message: 'Maintenance', allowSessions: 'all', countdownTo: null, active: true, type: 'systemwidealert', _links: { self: { href: 'x' } } }];
  page = await (await get('/admin/system-wide-alert', cookie)).text();
  assert.match(page, />Maintenance<\/textarea>/);
  assert.match(page, /System-wide alert preview/);
  r = await post('/admin/system-wide-alert', cookie, {
    _token: token, message: 'Down soon', countdown: 'true', date: '2099-05-01', time: '12:00', tz: '-120',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PUT', '/api/system/systemwidealerts/1').at(-1).text), {
    alertId: 1, message: 'Down soon', allowSessions: 'all', countdownTo: '2099-05-01T10:00:00.000Z', active: false, type: 'systemwidealert',
  });
  assert.match(await (await get('/', cookie)).text(), /successfully updated/);

  // the switch saves at once (Angular's setActive) and stays on the page
  assert.match(page, /name="toggle" value="off"/);
  r = await post('/admin/system-wide-alert', cookie, { _token: token, message: 'Maintenance', active: 'true', toggle: 'off', tz: '0' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/admin/system-wide-alert');
  assert.equal(JSON.parse(sent('PUT', '/api/system/systemwidealerts/1').at(-1).text).active, false);
});

test('CMS metadata: choose a field, one text per language, Angular operations', async () => {
  const cookie = await login();
  let page = await (await get('/admin/edit-cms-metadata', cookie)).text();
  assert.match(page, /<option value="dspace.cms.home-news">/);
  page = await (await get('/admin/edit-cms-metadata?field=dspace.cms.home-news', cookie)).text();
  assert.match(page, />News EN<\/textarea>/);
  assert.match(page, />Wieści<\/textarea>/);
  const token = tokenOf(page);
  assert.equal((await post('/admin/edit-cms-metadata', cookie, { _token: token, field: 'dc.title' })).status, 400);
  const r = await post('/admin/edit-cms-metadata', cookie, {
    _token: token, field: 'dspace.cms.home-news', 'value.en': 'Fresh', 'value.pl': 'Świeże',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PATCH', '/api/core/sites/site-1').at(-1).text), [
    { op: 'remove', path: '/metadata/dspace.cms.home-news' },
    { op: 'add', path: '/metadata/dspace.cms.home-news/-', value: { value: 'Fresh', language: 'en' } },
    { op: 'add', path: '/metadata/dspace.cms.home-news/-', value: { value: 'Świeże', language: 'pl' } },
  ]);
  assert.match(await (await get('/admin/edit-cms-metadata', cookie)).text(), /Metadata successfully updated/);
});

test('end user agreement: confirmation, "update only", "update and force" starts metadata-deletion', async () => {
  const cookie = await login();
  const page = await (await get('/admin/edit-user-agreement', cookie)).text();
  assert.match(page, />Agreement EN<\/textarea>/);
  const token = tokenOf(page);
  const patches = () => sent('PATCH', '/api/core/sites/site-1').length;
  const before = patches();
  let r = await post('/admin/edit-user-agreement', cookie, { _token: token, 'text.en': 'New EN', 'text.pl': 'Nowa PL' });
  assert.equal(r.status, 200);
  const confirm = await r.text();
  assert.match(confirm, /Force acceptance/);
  assert.match(confirm, /name="choice" value="no"/);
  assert.match(confirm, /name="text.pl" value="Nowa PL"/);
  assert.equal(patches(), before);

  r = await post('/admin/edit-user-agreement', cookie, { _token: token, 'text.en': 'New EN', 'text.pl': 'Nowa PL', choice: 'no' });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PATCH', '/api/core/sites/site-1').at(-1).text), [
    { op: 'replace', path: '/metadata/dc.rights', value: { value: 'New EN', language: 'en' } },
    { op: 'add', path: '/metadata/dc.rights', value: { value: 'Nowa PL', language: 'pl' } },
  ]);
  assert.equal(sent('POST', '/api/system/scripts/metadata-deletion/processes').length, 0);

  r = await post('/admin/edit-user-agreement', cookie, { _token: token, 'text.en': 'New EN', 'text.pl': 'Nowa PL', choice: 'yes' });
  assert.equal(r.status, 303);
  const script = sent('POST', '/api/system/scripts/metadata-deletion/processes');
  assert.equal(script.length, 1);
  assert.match(script[0].headers['content-type'], /^multipart\/form-data/);
  assert.match(script[0].text, /name="properties"\r\n\r\n\[\{"name":"-metadata","value":"dspace.agreements.end-user"\}\]/);
});
