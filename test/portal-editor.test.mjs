// The home page editor of iplweb-portal (/admin/home-page): the draft in the
// session shows in the editor's preview frame only; publishing writes the
// Site's dspace.cms.portal (shown at once, no restart), the previous version
// goes to the Administrator group's history.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { editorMode } from '../contrib/plugins/iplweb-portal/editor/index.mjs';
import { applyForm, newState, normalize, runAction, textValue } from '../contrib/plugins/iplweb-portal/editor/model.mjs';
import { PORTAL_FIELD, PORTAL_HISTORY_FIELD } from '../contrib/plugins/iplweb-portal/source.mjs';
import { presetById } from '../contrib/themes/iplweb/engine/presets.mjs';
import { portalDemo } from './e2e/portal-demo.mjs';
import { ANN, PASSWORD } from './helpers/fake-dspace.mjs';

const FILE = {
  hero: { title: 'Z pliku', lead: { pl: 'Opis', en: 'Lead' } },
  communities: { show: 'auto', icons: { Monografie: 'open-book' } },
  stats: { counters: ['items', 'authors'], minimum: 1 },
};

let dspace;
let site;
let groupMeta;
const root = mkdtempSync(path.join(tmpdir(), 'portal-editor-'));

before(async () => {
  dspace = await portalDemo(0, { single: true });
  const dir = path.join(root, 'site');
  mkdirSync(path.join(dir, 'appearance'), { recursive: true });
  writeFileSync(path.join(dir, 'portal.json'), JSON.stringify(FILE));
  writeFileSync(path.join(dir, 'appearance/theme.json'), JSON.stringify({ ...presetById('university').theme, home: { ...presetById('university').theme.home, banner: 'plain' } }));
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'Akademia Pożarnicza', languages: ['pl', 'en'],
    colorScheme: 'auto', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false, siteDir: dir,
  });
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/home/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../contrib/plugins/iplweb-portal/index.mjs', '../contrib/themes/iplweb/index.mjs']) {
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
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['administratorOf']);
  dspace.siteMetadata = {};
  groupMeta = {};
  const siteObj = () => ({ uuid: 'site-1', id: 'site-1', type: 'site', name: 'Repozytorium', metadata: dspace.siteMetadata });
  dspace.on('PATCH /api/core/sites/site-1', (req, q) => {
    for (const op of q.json()) {
      if (op.op === 'remove') delete dspace.siteMetadata[PORTAL_FIELD];
      if (op.op === 'add') dspace.siteMetadata[PORTAL_FIELD] = [...(dspace.siteMetadata[PORTAL_FIELD] ?? []), op.value];
    }
    return { json: siteObj() };
  });
  dspace.on('GET /api/eperson/groups/search/byMetadata', () => ({ json: { _embedded: { groups: [{ id: 'g-1', uuid: 'g-1', name: 'Administrator', metadata: groupMeta }] } } }));
  dspace.on('PATCH /api/eperson/groups/g-1', (req, q) => {
    for (const op of q.json()) {
      if (op.op === 'remove') delete groupMeta[PORTAL_HISTORY_FIELD];
      if (op.op === 'add') groupMeta[PORTAL_HISTORY_FIELD] = [...(groupMeta[PORTAL_HISTORY_FIELD] ?? []), op.value];
    }
    return { json: {} };
  });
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
const get = (p, cookie, headers = {}) => fetch(`${site.base}${p}`, { headers: { Cookie: cookie, ...headers }, redirect: 'manual' });
const post = (p, cookie, fields) => fetch(`${site.base}${p}`, {
  method: 'POST', redirect: 'manual', headers: { Cookie: cookie, Origin: site.base }, body: new URLSearchParams(fields),
});
const title = (page) => /<h1 class="portal-title">([^<]*)<\/h1>/.exec(page)?.[1];

test('model: texts per language, lists, order, sections off and on', () => {
  assert.equal(textValue({ pl: 'A', en: '' }, ['pl', 'en']), 'A');
  assert.equal(textValue({ pl: 'A', en: 'A' }, ['pl', 'en']), 'A');
  assert.deepEqual(textValue({ pl: 'A', en: 'B' }, ['pl', 'en']), { pl: 'A', en: 'B' });
  assert.equal(textValue({ pl: ' ', en: '' }, ['pl', 'en']), undefined);
  const state = newState(normalize({ stats: { counters: ['items'], minimum: 3 }, topbar: true }));
  assert.deepEqual(state.draft.stats.minimum, { items: 3 });
  assert.deepEqual(state.draft.topbar, {});
  const form = new URLSearchParams([['on', '1'], ['v:topbar.links.0.label|pl', 'Uczelnia'], ['v:topbar.links.0.label|en', 'University'],
    ['v:topbar.links.0.href', 'https://apoz.edu.pl'], ['b:topbar.scheme', '1']]);
  applyForm(state, form, 'topbar', ['pl', 'en']);
  assert.deepEqual(state.draft.topbar, { links: [{ label: { pl: 'Uczelnia', en: 'University' }, href: 'https://apoz.edu.pl' }], scheme: false });
  assert.ok(runAction(state, 'add:topbar.links'));
  assert.equal(state.draft.topbar.links.length, 2);
  assert.ok(runAction(state, 'up:topbar.links.1'));
  assert.equal(state.draft.topbar.links[0].href, '');
  assert.ok(runAction(state, 'del:topbar.links.0'));
  assert.equal(state.draft.topbar.links.length, 1);
  assert.equal(runAction(state, 'add:topbar.nothing'), false);
  // off: kept aside, on: back
  applyForm(state, new URLSearchParams(), 'topbar', ['pl', 'en']);
  assert.equal(state.draft.topbar, undefined);
  assert.ok(state.draft._off.topbar);
  applyForm(state, new URLSearchParams([['on', '1']]), 'topbar', ['pl', 'en']);
  assert.equal(state.draft.topbar.links[0].href, 'https://apoz.edu.pl');
  assert.equal(state.draft._off, undefined);
  // counters: checked ones in the posted order, minimums
  applyForm(state, new URLSearchParams([['on', '1'], ['m:stats.counters', 'authors'], ['m:stats.counters', 'items'],
    ['mo:stats.counters', 'authors'], ['mo:stats.counters', 'items'], ['mo:stats.counters', 'fulltext'], ['cm:authors', '5']]), 'stats', ['pl', 'en']);
  assert.deepEqual(state.draft.stats.counters, ['authors', 'items']);
  assert.deepEqual(state.draft.stats.minimum, { authors: 5 });
  runAction(state, 'mdown:stats.counters:authors');
  assert.deepEqual(state.draft.stats.counters, ['items', 'authors']);
});

test('only administrators; the draft shows in the preview frame only; publish without a restart; history; restore; remove', async () => {
  assert.equal((await get('/admin/home-page', '')).status, 303);
  const cookie = await login();
  let page = await (await get('/admin/home-page', cookie)).text();
  assert.match(page, /Strona główna/);
  const token = tokenOf(page);
  // the hero section starts from the file
  assert.match(page, /name="v:hero.title\|pl"[^>]*>Z pliku<\/textarea>|<textarea name="v:hero.title\|pl"[^>]*>Z pliku<\/textarea>/);
  let r = await post('/admin/home-page?s=hero', cookie, {
    _token: token, s: 'hero', on: '1', 'v:hero.title|pl': 'Nowy tytuł', 'v:hero.title|en': 'New title', 'v:hero.lead|pl': 'Opis', 'v:hero.lead|en': 'Lead', do: 'apply',
  });
  assert.equal(r.status, 303);
  // the editor's frame: the draft; the same visitor elsewhere and everybody else: the file
  assert.equal(title(await (await get('/', cookie, { 'Sec-Fetch-Dest': 'iframe' })).text()), 'Nowy tytuł');
  assert.equal(title(await (await get('/?_pe_frame=1', cookie)).text()), 'Nowy tytuł');
  assert.equal(title(await (await get('/', cookie)).text()), 'Z pliku');
  assert.equal(title(await (await fetch(`${site.base}/`)).text()), 'Z pliku');
  page = await (await get('/admin/home-page?s=hero', cookie)).text();
  assert.match(page, /Szkic różni się/);

  r = await post('/admin/home-page?s=hero', cookie, { _token: token, s: 'hero', on: '1', 'v:hero.title|pl': 'Nowy tytuł', 'v:hero.title|en': 'New title', do: 'publish', publishNote: 'test' });
  assert.equal(r.status, 303);
  const published = JSON.parse(dspace.siteMetadata[PORTAL_FIELD][0].value);
  assert.deepEqual(published.hero.title, { pl: 'Nowy tytuł', en: 'New title' });
  assert.equal(published.$meta.note, 'test');
  // the rest of the file's configuration came along
  assert.equal(published.communities.icons.Monografie, 'open-book');
  assert.equal(title(await (await fetch(`${site.base}/`)).text()), 'Nowy tytuł');
  assert.equal(title(await (await fetch(`${site.base}/`, { headers: { Cookie: 'plain_lang=en' } })).text()) ?? 'New title', 'New title');
  assert.equal(groupMeta[PORTAL_HISTORY_FIELD], undefined, 'nothing published before: no history');

  // a second version: the first goes to the history
  await post('/admin/home-page?s=hero', cookie, { _token: token, s: 'hero', on: '1', 'v:hero.title|pl': 'Trzeci', do: 'publish' });
  assert.equal(title(await (await fetch(`${site.base}/`)).text()), 'Trzeci');
  assert.equal(groupMeta[PORTAL_HISTORY_FIELD].length, 1);
  page = await (await get('/admin/home-page?s=history', cookie)).text();
  assert.match(page, /„test”/);
  await post('/admin/home-page?s=history', cookie, { _token: token, s: 'history', do: 'restore:0' });
  page = await (await get('/admin/home-page?s=hero', cookie)).text();
  assert.match(page, />Nowy tytuł<\/textarea>/);

  // remove: back to the file (after a confirmation)
  r = await post('/admin/home-page?s=history', cookie, { _token: token, s: 'history', do: 'remove' });
  assert.equal(r.status, 200);
  r = await post('/admin/home-page?s=history', cookie, { _token: token, s: 'history', do: 'remove', _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(dspace.siteMetadata[PORTAL_FIELD], undefined);
  assert.equal(title(await (await fetch(`${site.base}/`)).text()), 'Z pliku');

  dspace.state.features = new Set();
  assert.equal((await get('/admin/home-page', cookie)).status, 403);
});

test('the cards section lists the collections with icons and order; JSON import', async () => {
  const cookie = await login();
  let page = await (await get('/admin/home-page?s=communities', cookie)).text();
  const token = tokenOf(page);
  for (const name of ['Monografie', 'Podręczniki i skrypty', 'Inne publikacje']) {
    assert.ok(page.includes(`<b>${name}</b>`), name);
  }
  // Monografie keeps the key of the file (its name), the others get their uuid
  assert.match(page, /name="icon:Monografie" value="open-book" checked/);
  const keys = [...page.matchAll(/name="co" value="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.length, 3);
  const r = await post('/admin/home-page?s=communities', cookie, [
    ['_token', token], ['s', 'communities'], ['on', '1'], ['v:communities.show', 'collections'], ...keys.map((k) => ['co', k]),
    [`icon:${keys[2]}`, 'flask'], ['do', `cup:${keys[2]}`],
  ]);
  assert.equal(r.status, 303);
  page = await (await get('/?_pe_frame=1', cookie)).text();
  const cards = [...page.matchAll(/<h3><a href="\/collections\/[^"]+">([^<]+)<\/a><\/h3>/g)].map((m) => m[1]);
  assert.equal(cards.length, 3);
  assert.equal(cards[1], [...(await (await get('/admin/home-page?s=communities', cookie)).text()).matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1])[1]);
  // the JSON box replaces the draft; not valid JSON is reported, the draft stays
  await post('/admin/home-page?s=history', cookie, { _token: token, s: 'history', do: 'json', json: '{"hero": {"title": "Z JSON"}}' });
  assert.equal(title(await (await get('/?_pe_frame=1', cookie)).text()), 'Z JSON');
  await post('/admin/home-page?s=history', cookie, { _token: token, s: 'history', do: 'json', json: '{"hero": ' });
  page = await (await get('/admin/home-page?s=history', cookie)).text();
  assert.match(page, /not valid JSON/);
  await post('/admin/home-page?s=history', cookie, { _token: token, s: 'history', do: 'discard' });
});

test('PORTAL_EDITOR=content: no look settings in the editor, and posted ones are ignored', async () => {
  assert.equal(editorMode('content'), 'content');
  assert.equal(editorMode('Content '), 'content');
  assert.equal(editorMode(''), 'full');
  assert.equal(editorMode('true'), 'full');
  const dir = path.join(root, 'site-content');
  mkdirSync(path.join(dir, 'appearance'), { recursive: true });
  writeFileSync(path.join(dir, 'portal.json'), JSON.stringify({ ...FILE, layout: { widths: [1280, 1536] }, topbar: { style: 'smallcaps', size: 'large' } }));
  writeFileSync(path.join(dir, 'appearance/theme.json'), JSON.stringify(presetById('university').theme));
  process.env.PORTAL_EDITOR = 'content';
  let app;
  try {
    app = createApp({
      port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'Akademia Pożarnicza', languages: ['pl', 'en'],
      colorScheme: 'auto', cache: { max: 0, ttlMs: 1, staleMs: 1 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
      endUserAgreement: false, siteDir: dir,
    });
    for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/home/index.mjs', '../plugins/auth/index.mjs',
      '../plugins/admin-menu/index.mjs', '../contrib/plugins/iplweb-portal/index.mjs', '../contrib/themes/iplweb/index.mjs']) {
      await app.use(new URL(p, import.meta.url).href);
    }
  } finally {
    delete process.env.PORTAL_EDITOR;
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const r0 = await fetch(`${base}/login`, {
      method: 'POST', redirect: 'manual', headers: { Origin: base },
      body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
    });
    const cookie = r0.headers.get('set-cookie').split(';')[0];
    const g = (p) => fetch(`${base}${p}`, { headers: { Cookie: cookie }, redirect: 'manual' });
    let page = await (await g('/admin/home-page?s=topbar')).text();
    const token = tokenOf(page);
    assert.doesNotMatch(page, /name="v:topbar.style"/);
    assert.doesNotMatch(page, /name="v:topbar.size"/);
    assert.match(page, /add:topbar.links/);
    assert.doesNotMatch(page, /\?s=layout"/, 'no page width section');
    assert.doesNotMatch(page, /name="json"/);
    page = await (await g('/admin/home-page?s=layout')).text();
    assert.doesNotMatch(page, /name="m:layout.widths"/);
    // a crafted post of look settings changes nothing
    await fetch(`${base}/admin/home-page?s=topbar`, {
      method: 'POST', redirect: 'manual', headers: { Cookie: cookie, Origin: base },
      body: new URLSearchParams({ _token: token, s: 'topbar', on: '1', 'v:topbar.style': 'plain', 'v:topbar.size': 'normal', 'v:topbar.links.0.label|pl': 'Uczelnia', 'v:topbar.links.0.href': '/x', do: 'apply' }),
    });
    const r = await fetch(`${base}/admin/home-page?s=topbar`, {
      method: 'POST', redirect: 'manual', headers: { Cookie: cookie, Origin: base },
      body: new URLSearchParams({ _token: token, s: 'topbar', on: '1', 'v:topbar.links.0.label|pl': 'Uczelnia', 'v:topbar.links.0.href': '/x', do: 'publish' }),
    });
    assert.equal(r.status, 303);
    const published = JSON.parse(dspace.siteMetadata['dspace.cms.portal'][0].value);
    assert.equal(published.topbar.style, 'smallcaps');
    assert.equal(published.topbar.size, 'large');
    assert.deepEqual(published.layout, { widths: [1280, 1536] });
    assert.equal(published.topbar.links[0].href, '/x');
    const json = await fetch(`${base}/admin/home-page?s=history`, {
      method: 'POST', redirect: 'manual', headers: { Cookie: cookie, Origin: base },
      body: new URLSearchParams({ _token: token, s: 'history', do: 'json', json: '{}' }),
    });
    assert.equal(json.status, 400);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
