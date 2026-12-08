// The appearance designer (plugins/iplweb-appearance-designer): the editing
// model of dspace-iplweb's designer, publishing and history exactly as its
// store service does, "imitate a site" (SSRF checks, extraction, limits),
// and the pages against a fake DSpace — the preview frame of the designer's
// session shows the draft, everybody else the published theme.

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import {
  applyFields, applyImitation, applyPalette, applyPreset, isDirty, moveSection, newState, redo, runAction, sections, set,
  setColor, setMode, undo,
} from '../contrib/plugins/iplweb-appearance-designer/edit.mjs';
import { createRateLimiter, imitate, imitateRequest, normalizeUrl } from '../contrib/plugins/iplweb-appearance-designer/imitate/index.mjs';
import { FetchRefused, checkUrl, isBlockedAddress, safeFetch } from '../contrib/plugins/iplweb-appearance-designer/imitate/ssrf.mjs';
import { HISTORY_FIELD, THEME_FIELD, publish } from '../contrib/plugins/iplweb-appearance-designer/store.mjs';
import { parseColor } from '../contrib/themes/iplweb/engine/color.mjs';
import { presetById } from '../contrib/themes/iplweb/engine/presets.mjs';
import { fontSetById, paletteById } from '../contrib/themes/iplweb/engine/schemes.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

// ---- editing model ---------------------------------------------------------------

test('presets keep custom CSS and admin colours; undo/redo; dirty against the published theme', () => {
  const published = JSON.stringify(presetById('dspace').theme);
  const state = newState(published);
  assert.equal(isDirty(state, published), false);
  set(state, 'customCss', '.x { color: red }');
  state.lastEdit.at = 0;
  set(state, 'admin', { ...state.draft.admin, sidebar: 'dark' });
  applyPreset(state, 'night');
  assert.equal(state.draft.preset, 'night');
  assert.equal(state.draft.customCss, '.x { color: red }');
  assert.equal(state.draft.admin.sidebar, 'dark');
  assert.equal(isDirty(state, published), true);
  undo(state);
  assert.equal(state.draft.preset, 'dspace');
  redo(state);
  assert.equal(state.draft.preset, 'night');
});

test('quick edits of one field merge into one undo step', () => {
  const state = newState('');
  set(state, 'shape.radius', 3);
  set(state, 'shape.radius', 4);
  set(state, 'shape.radius', 5);
  assert.equal(state.undo.length, 1);
  undo(state);
  assert.notEqual(state.draft.shape.radius, 5);
});

test('palettes bring their fonts unless fonts were chosen by hand; mode change derives the palette', () => {
  const state = newState(JSON.stringify(presetById('dspace').theme));
  applyPalette(state, 'archive');
  assert.equal(state.draft.typography.body, fontSetById(paletteById('archive').fonts).typography.body);
  runAction(state, 'fonts:heritage');
  applyPalette(state, 'night');
  assert.equal(state.draft.typography.body, 'lora'); // chosen by hand: kept
  runAction(state, 'fonts:night');
  applyPalette(state, 'library');
  assert.equal(state.draft.typography.body, 'open-sans'); // the previous palette's suggestion: replaced
  setMode(state, state.draft.mode === 'light' ? 'dark' : 'light');
  assert.deepEqual(state.draft.scheme.alternate, {});
});

test('colours of the other mode go to scheme.alternate; opacity is kept when picking a hue', () => {
  const state = newState(JSON.stringify(presetById('dspace').theme));
  runAction(state, `preview-mode:${state.draft.mode === 'light' ? 'dark' : 'light'}`);
  setColor(state, 'primary', { text: '#123456' });
  assert.equal(state.draft.scheme.alternate.primary, '#123456');
  runAction(state, 'reset-color:primary');
  assert.equal('primary' in state.draft.scheme.alternate, false);
  runAction(state, `preview-mode:${state.draft.mode}`);
  setColor(state, 'bannerOverlay', { text: 'rgba(0, 0, 0, 0.5)' });
  setColor(state, 'bannerOverlay', { picked: '#ff0000' });
  const c = parseColor(state.draft.colors.bannerOverlay);
  assert.deepEqual([c.r, c.g, c.b, Math.round(c.a * 100)], [255, 0, 0, 50]);
});

test('home sections: order, hiding; form fields: unticked switches are off, ranges clamped', () => {
  const state = newState('');
  const before = sections(state.draft).map((s) => s.id);
  moveSection(state, 1, -1);
  assert.equal(state.draft.home.order[0], before[1]);
  applyFields(state, new URLSearchParams({ _fields: 'sections,header.sticky,shape.radius', section: 'banner', 'shape.radius': '99' }));
  assert.deepEqual(state.draft.home.order, ['banner']);
  assert.equal(state.draft.header.sticky, false);
  assert.equal(state.draft.shape.radius, 32);
});

test('imitation: all, colours only or fonts only', () => {
  const state = newState(JSON.stringify(presetById('dspace').theme));
  state.imitate = { ok: true, proposal: { name: 'Example', mode: 'dark', colors: { primary: '#ff6600' }, typography: { body: 'lora' } } };
  applyImitation(state, 'fonts');
  assert.equal(state.draft.typography.body, 'lora');
  assert.notEqual(state.draft.colors.primary, '#ff6600');
  applyImitation(state, 'all');
  assert.equal(state.draft.name, 'Example');
  assert.equal(state.draft.preset, 'imitated');
  assert.equal(state.draft.colors.primary, '#ff6600');
});

// ---- publishing and history (as appearance-store.service.ts) ---------------------

function fakeApi(site, group, { failGroup = false } = {}) {
  const calls = [];
  return {
    calls,
    async get(path) {
      calls.push(['GET', path]);
      if (path === '/api/core/sites') {
        return { ok: true, body: { _embedded: { sites: [site] } } };
      }
      return failGroup ? { ok: false, status: 403, error: { message: 'Forbidden' } } : { ok: true, body: { _embedded: { groups: [{ id: 'x', name: 'Administrator-ish', metadata: {} }, group] } } };
    },
    async patch(path, ops) {
      calls.push(['PATCH', path, ops]);
      return { ok: true };
    },
  };
}

test('publish: the Site field replaced, the previous version first in the group history (no duplicates, at most 20)', async () => {
  const old = Array.from({ length: 25 }, (_, i) => ({ value: `{"n":${i}}` }));
  const site = { uuid: 's', metadata: { [THEME_FIELD]: [{ value: '{"n":3}' }] } };
  const group = { id: 'g', name: 'Administrator', metadata: { [HISTORY_FIELD]: old } };
  const api = fakeApi(site, group);
  assert.equal(await publish(api, '{"new":1}'), null);
  const [sitePatch, groupPatch] = api.calls.filter((c) => c[0] === 'PATCH');
  assert.deepEqual(sitePatch, ['PATCH', '/api/core/sites/s', [
    { op: 'remove', path: `/metadata/${THEME_FIELD}` },
    { op: 'add', path: `/metadata/${THEME_FIELD}/-`, value: { value: '{"new":1}', language: null } },
  ]]);
  assert.equal(groupPatch[1], '/api/eperson/groups/g');
  const values = groupPatch[2].filter((o) => o.op === 'add').map((o) => o.value.value);
  assert.equal(groupPatch[2][0].op, 'remove');
  assert.equal(values.length, 20);
  assert.equal(values[0], '{"n":3}');
  assert.equal(values.filter((v) => v === '{"n":3}').length, 1);
  assert.ok(api.calls.some((c) => c[1] === '/api/eperson/groups/search/byMetadata?query=Administrator&size=20'));
});

test('publish: removing the theme; nothing new for the history; history failure is a warning', async () => {
  let api = fakeApi({ uuid: 's', metadata: { [THEME_FIELD]: [{ value: '{"a":1}' }] } }, { id: 'g', name: 'Administrator', metadata: {} });
  await publish(api, null);
  assert.deepEqual(api.calls.find((c) => c[0] === 'PATCH')[2], [{ op: 'remove', path: `/metadata/${THEME_FIELD}` }]);
  api = fakeApi({ uuid: 's', metadata: {} }, { id: 'g', name: 'Administrator', metadata: {} });
  await publish(api, '{"a":1}');
  assert.deepEqual(api.calls.filter((c) => c[0] === 'PATCH').map((c) => c[1]), ['/api/core/sites/s']);
  api = fakeApi({ uuid: 's', metadata: { [THEME_FIELD]: [{ value: '{"a":1}' }] } }, null, { failGroup: true });
  assert.match(await publish(api, '{"b":1}'), /Administrator group: 403/);
});

// ---- imitate a site ---------------------------------------------------------------

test('SSRF checks: schemes, ports, credentials, private and special addresses', () => {
  for (const bad of ['ftp://example.org/', 'http://user:pw@example.org/', 'http://example.org:22/', 'http://127.0.0.1/',
    'http://10.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest', 'http://192.168.1.1:8080/', 'file:///etc/passwd']) {
    assert.throws(() => checkUrl(bad), FetchRefused, bad);
  }
  assert.equal(checkUrl('https://example.org:8443/x').hostname, 'example.org');
  assert.equal(isBlockedAddress('100.64.0.1'), true);
  assert.equal(isBlockedAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedAddress('93.184.216.34'), false);
  assert.equal(normalizeUrl('example.org'), 'https://example.org');
  assert.equal(normalizeUrl('x'.repeat(2001)), null);
});

test('a name resolving to a private address is refused at connect time (no DNS rebinding)', async () => {
  // localhost resolves to 127.0.0.1: the lookup itself refuses it
  await assert.rejects(safeFetch('http://localhost/', { maxBytes: 1000, timeoutMs: 2000, accept: 'text/html' }), FetchRefused);
});

test('extraction from a page and its stylesheets; unreadable stylesheets are noted', async () => {
  const pages = {
    'https://example.org/': {
      status: 200, contentType: 'text/html', url: 'https://example.org/',
      body: '<html><head><title>Example Uni</title><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css">'
        + '<meta name="theme-color" content="#7a1f2b"></head><body><header class="navbar">x</header></body></html>',
    },
    'https://example.org/a.css': {
      status: 200, contentType: 'text/css', url: 'https://example.org/a.css',
      body: 'body { font-family: "Lora", serif; color: #222; background: #fff } a { color: #7a1f2b } .navbar { background: #7a1f2b }',
    },
  };
  const fetcher = async (url) => {
    if (!pages[url]) {
      throw new FetchRefused('address not allowed');
    }
    return pages[url];
  };
  const r = await imitate('https://example.org/', fetcher);
  assert.equal(r.found.title, 'Example Uni');
  assert.ok(r.found.colors.some((c) => c.color.toLowerCase() === '#7a1f2b'));
  assert.equal(r.proposal.typography.body, 'lora');
  assert.ok(r.notes.some((n) => n.includes('/b.css skipped')));
  const denied = await imitateRequest('https://elsewhere.example/', { fetcher });
  assert.deepEqual(denied, { status: 422, body: { ok: false, error: 'address not allowed' } });
  assert.equal((await imitateRequest('', {})).status, 400);
  const limited = createRateLimiter({ max: 2 });
  assert.equal(limited('k'), false);
  assert.equal(limited('k'), false);
  assert.equal(limited('k'), true);
  assert.equal((await imitateRequest('https://example.org/', { limited: () => true })).status, 429);
});

// ---- the pages -----------------------------------------------------------------------

let dspace;
let site;
let siteMeta;
let groupMeta;
before(async () => {
  dspace = await fakeDSpace();
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'auto', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false, iplweb: { siteDir: '/nonexistent' },
  });
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/home/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../contrib/themes/iplweb/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.closeAllConnections();
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['administratorOf']);
  siteMeta = { [THEME_FIELD]: [{ value: JSON.stringify(presetById('dspace').theme), language: null }] };
  groupMeta = {};
  const siteObj = () => ({ uuid: 'site-1', type: 'site', metadata: siteMeta, _links: { self: { href: `${dspace.rest}/api/core/sites/site-1` } } });
  dspace.on('GET /api/core/sites', () => ({ json: { _embedded: { sites: [siteObj()] } } }));
  dspace.on('PATCH /api/core/sites/site-1', (req, q) => {
    for (const op of q.json()) {
      if (op.op === 'remove') delete siteMeta[THEME_FIELD];
      if (op.op === 'add') siteMeta[THEME_FIELD] = [...(siteMeta[THEME_FIELD] ?? []), op.value];
    }
    return { json: siteObj() };
  });
  dspace.on('GET /api/eperson/groups/search/byMetadata', () => ({ json: { _embedded: { groups: [{ id: 'g-1', uuid: 'g-1', name: 'Administrator', metadata: groupMeta }] } } }));
  dspace.on('PATCH /api/eperson/groups/g-1', (req, q) => {
    for (const op of q.json()) {
      if (op.op === 'remove') delete groupMeta[HISTORY_FIELD];
      if (op.op === 'add') groupMeta[HISTORY_FIELD] = [...(groupMeta[HISTORY_FIELD] ?? []), op.value];
    }
    return { json: {} };
  });
  dspace.on('GET /api/discover/search/objects', () => ({ json: { _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: { uuid: 'item-1' } } }] } } } } }));
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const get = (path, cookie, headers = {}) => fetch(`${site.base}${path}`, { headers: { Cookie: cookie, ...headers }, redirect: 'manual' });
const post = (path, cookie, fields, headers = {}) => fetch(`${site.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Cookie: cookie, Origin: site.base, ...headers }, body: new URLSearchParams(fields),
});

test('administrators only; the menu entry; the designer page (not themed itself)', async () => {
  assert.equal((await get('/admin/appearance', '')).status, 303);
  const cookie = await login();
  const home = await (await get('/', cookie)).text();
  assert.match(home, /href="\/admin\/appearance"/);
  const page = await (await get('/admin/appearance', cookie)).text();
  assert.match(page, /<form id="apd-form"/);
  assert.match(page, /value="preset:avantgarde"/);
  assert.ok(!/<html[^>]*data-ap=/.test(page));
  assert.match(page, /data-ap-frame="/);
  dspace.state.features = new Set();
  assert.equal((await get('/admin/appearance', cookie)).status, 403);
});

test('the draft: shown in the session\'s preview frame only; publish; history; remove', async () => {
  const cookie = await login();
  const token = tokenOf(await (await get('/admin/appearance', cookie)).text());
  let r = await post('/admin/appearance', cookie, { _token: token, _fields: 'name', name: 'Mine', do: 'preset:library' });
  assert.equal(r.status, 303);
  const frame = await (await get('/search', cookie, { 'Sec-Fetch-Dest': 'iframe' })).text();
  assert.match(frame, /data-ap="library"/);
  assert.match(frame, /data-ap-frame/);
  const normal = await (await get('/search', cookie)).text();
  assert.match(normal, /data-ap="dspace"/);
  const anonymous = await (await fetch(`${site.base}/search`, { headers: { 'Sec-Fetch-Dest': 'iframe' } })).text();
  assert.match(anonymous, /data-ap="dspace"/);
  const page = await (await get('/admin/appearance', cookie)).text();
  assert.match(page, /unpublished changes/);

  // the background post answers with the page itself
  r = await post('/admin/appearance?step=colors', cookie, { _token: token, do: 'preview-mode:dark' }, { 'X-Requested-With': 'dspace-appearance' });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /&quot;mode&quot;:&quot;dark&quot;/);

  const previous = siteMeta[THEME_FIELD][0].value;
  r = await post('/admin/appearance', cookie, { _token: token, do: 'publish', publishNote: 'for the test' });
  assert.equal(r.status, 303);
  const published = JSON.parse(siteMeta[THEME_FIELD][0].value);
  assert.equal(published.preset, 'library');
  assert.equal(published.meta.note, 'for the test');
  assert.equal(published.meta.savedBy, ANN.email);
  assert.deepEqual(groupMeta[HISTORY_FIELD].map((v) => v.value), [previous]);
  // the site shows it at once (this process's caches are invalidated)
  assert.match(await (await fetch(`${site.base}/`)).text(), /data-ap="library"/);

  const history = await (await get('/admin/appearance?step=history', cookie)).text();
  assert.match(history, /value="restore:0"/);
  r = await post('/admin/appearance?step=history', cookie, { _token: token, do: 'restore:0' });
  assert.equal(r.status, 303);
  assert.match(await (await get('/', cookie, { 'Sec-Fetch-Dest': 'iframe' })).text(), /data-ap="dspace"/);

  // removing asks first (without JavaScript: a confirmation page)
  r = await post('/admin/appearance?step=history', cookie, { _token: token, do: 'remove' });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /name="_confirm" value="1"/);
  r = await post('/admin/appearance?step=history', cookie, { _token: token, do: 'remove', _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(siteMeta[THEME_FIELD], undefined);
  assert.ok(!(await (await fetch(`${site.base}/search`)).text()).includes('data-ap='));
});

test('export and import of a theme file; discard', async () => {
  const cookie = await login();
  const token = tokenOf(await (await get('/admin/appearance', cookie)).text());
  const file = await get('/admin/appearance/export', cookie);
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition'), /attachment; filename="theme-/);
  assert.equal(JSON.parse(await file.text()).preset, 'dspace');
  assert.equal((await get('/admin/appearance/export', '')).status, 401);

  const body = new FormData();
  body.append('_token', token);
  body.append('file', new Blob([JSON.stringify(presetById('brutalist').theme)], { type: 'application/json' }), 'x.json');
  const r = await fetch(`${site.base}/admin/appearance/import`, { method: 'POST', body, redirect: 'manual', headers: { Cookie: cookie, Origin: site.base } });
  assert.equal(r.status, 303);
  assert.match(await (await get('/', cookie, { 'Sec-Fetch-Dest': 'iframe' })).text(), /data-ap="brutalist"/);
  await post('/admin/appearance', cookie, { _token: token, do: 'discard' });
  assert.match(await (await get('/', cookie, { 'Sec-Fetch-Dest': 'iframe' })).text(), /data-ap="dspace"/);
});

test('the imitate endpoint: header, origin, login, administrator, address', async () => {
  const cookie = await login();
  const call = (headers, body = '{"url":"http://127.0.0.1/"}') => fetch(`${site.base}/appearance-api/imitate`, { method: 'POST', headers, body });
  assert.equal((await call({ Cookie: cookie })).status, 400);
  assert.equal((await call({ Cookie: cookie, 'X-Requested-With': 'dspace-appearance', Origin: 'https://evil.example' })).status, 403);
  assert.equal((await call({ 'X-Requested-With': 'dspace-appearance' })).status, 401);
  const refused = await call({ Cookie: cookie, 'X-Requested-With': 'dspace-appearance', Origin: site.base });
  assert.equal(refused.status, 422);
  assert.equal((await refused.json()).ok, false);
  assert.equal((await call({ Cookie: cookie, 'X-Requested-With': 'dspace-appearance' }, '{}')).status, 400);
  dspace.state.features = new Set();
  assert.equal((await call({ Cookie: cookie, 'X-Requested-With': 'dspace-appearance' })).status, 403);
});

test('nothing changes for anonymous visitors when the frame header is sent without a designer session', async () => {
  const r = await new Promise((resolve) => {
    http.get(`${site.base}/`, { headers: { 'Sec-Fetch-Dest': 'iframe' } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve(text));
    });
  });
  assert.match(r, /data-ap="dspace"/);
  assert.ok(!/<html[^>]*data-ap-frame/.test(r));
});
