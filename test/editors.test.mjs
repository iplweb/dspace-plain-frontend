// Which editor each rich-text field gets (HTML editor, Markdown editor or a
// plain textarea), the Markdown preview (no-JS button and the endpoint of the
// Preview tab), saving round trips with the REST bodies Angular sends, and
// how the public pages render those texts, with markdown.enabled on and off
// (dspace-angular's environment.markdown.enabled), against a fake DSpace.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const COM = '22222222-2222-2222-2222-222222222222';
const COL = '33333333-3333-3333-3333-333333333333';
const ITEM = '44444444-4444-4444-4444-444444444444';
const PLUGINS = ['layout', 'ui', 'chrome', 'home', 'info', 'item', 'entities', 'search', 'communities', 'auth', 'admin-menu',
  'admin-common', 'admin-site', 'edit-item', 'edit-community', 'edit-collection'];

let dspace;
const sites = {};
async function startSite(markdown) {
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false, homeRecent: 0, markdown: { enabled: markdown },
  };
  const app = createApp(config);
  for (const p of PLUGINS) {
    await app.use(new URL(p === 'layout' || p === 'ui' ? `../src/${p}/index.mjs` : `../plugins/${p}/index.mjs`, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { app, server, base: `http://127.0.0.1:${server.address().port}` };
}

before(async () => {
  dspace = await fakeDSpace();
  sites.md = await startSite(true);
  sites.html = await startSite(false);
});
after(async () => {
  sites.md.server.close();
  sites.html.server.close();
  await dspace.close();
});

const SITE = {
  uuid: 'site-1',
  type: 'site',
  metadata: {
    'dspace.cms.home-header': [{ value: '# Welcome\n\nSee **this** & <em onclick="x">that</em>', language: 'en' }],
    'dspace.cms.home-news': [{ value: '| a | b |\n|---|---|\n| 1 | 2 |', language: 'en' }],
    'dspace.cms.footer': [{ value: 'Footer [link](https://x.org)<script>alert(1)</script>', language: 'en' }],
    'dc.rights': [{ value: '1. first\n2. second', language: 'en' }],
  },
};
const community = () => ({
  uuid: COM, id: COM, type: 'community', name: 'Com',
  metadata: {
    'dc.title': [{ value: 'Com' }],
    'dc.description': [{ value: 'Intro & <b>bold</b>\nsecond line' }],
    'dc.description.abstract': [{ value: 'Short' }],
    'dc.rights': [{ value: '<p>© 2026</p>' }],
    'dc.description.tableofcontents': [{ value: '<ul><li>news</li></ul>' }],
  },
  _links: {},
});
const item = () => ({
  uuid: ITEM, id: ITEM, type: 'item', name: 'It', handle: '1/2', inArchive: true, discoverable: true, withdrawn: false,
  metadata: { 'dc.title': [{ value: 'It' }], 'dc.description.abstract': [{ value: 'An *important* <b>finding</b>\n\n- one\n- two' }] },
  _links: {},
});

beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['administratorOf']);
  dspace.state.requests.length = 0;
  for (const s of Object.values(sites)) {
    s.app.invalidate({ all: true });
  }
  dspace.on('GET /api/core/sites', () => ({ json: { _embedded: { sites: [SITE] } } }));
  dspace.on('GET /api/core/sites/site-1', () => ({ json: SITE }));
  dspace.on('PATCH /api/core/sites/site-1', () => ({ json: SITE }));
  dspace.on('GET /api/core/communities/search/top', () => ({ json: { _embedded: { communities: [] }, page: { number: 0, size: 5, totalElements: 0, totalPages: 0 } } }));
  dspace.on(`GET /api/core/communities/${COM}`, () => ({ json: community() }));
  dspace.on(`PATCH /api/core/communities/${COM}`, () => ({ json: community() }));
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item() }));
  dspace.on('GET /api/discover/*', () => ({ json: { _embedded: { searchResult: { _embedded: { objects: [] }, page: { number: 0, size: 10, totalElements: 0, totalPages: 0 } } } } }));
});

async function login(s) {
  const r = await fetch(`${s.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: s.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const get = (s, path, cookie) => fetch(`${s.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const post = (s, path, cookie, fields) => fetch(`${s.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: s.base, Cookie: cookie }, body: new URLSearchParams(fields),
});
const sent = (method, path) => dspace.state.requests.filter((r) => r.method === method && r.path === path);

test('public pages: CMS texts and the agreement as Markdown only with markdown.enabled', async () => {
  const md = await (await get(sites.md, '/')).text();
  assert.match(md, /<div class="home-header cms"><h1>Welcome<\/h1>\n<p>See <strong>this<\/strong> &amp; <em>that<\/em><\/p><\/div>/);
  assert.match(md, /<section class="home-hero cms"><table>/);
  assert.match(md, /<div class="custom"><p>Footer <a href="https:\/\/x.org">link<\/a><\/p><\/div>/);
  assert.doesNotMatch(md, /alert\(1\)|onclick/);
  const html = await (await get(sites.html, '/')).text();
  // Angular's default (markdown off): the value is sanitized HTML, no Markdown
  assert.match(html, /<div class="home-header cms"># Welcome\n\nSee \*\*this\*\* &amp; <em>that<\/em><\/div>/);
  assert.match(html, /<div class="custom">Footer \[link\]\(https:\/\/x.org\)<\/div>/);
  assert.doesNotMatch(html, /alert\(1\)|onclick/);
  assert.match(await (await get(sites.md, '/info/end-user-agreement')).text(), /<div class="cms info"><ol>\n<li>first<\/li>/);
  assert.match(await (await get(sites.html, '/info/end-user-agreement')).text(), /<div class="cms info">1. first\n2. second<\/div>/);
});

test('item page: the abstract as Markdown with markdown.enabled, else text paragraphs', async () => {
  const md = await (await get(sites.md, `/items/${ITEM}`)).text();
  assert.match(md, /<div class="markdown cms"><p>An <em>important<\/em> <b>finding<\/b><\/p>\n<ul>\n<li>one<\/li>/);
  const html = await (await get(sites.html, `/items/${ITEM}`)).text();
  assert.match(html, /<p>An \*important\* &lt;b&gt;finding&lt;\/b&gt;/);
});

test('CMS metadata: Markdown editor with markdown.enabled, HTML editor without', async () => {
  const cookie = await login(sites.md);
  const md = await (await get(sites.md, '/admin/edit-cms-metadata?field=dspace.cms.home-header', cookie)).text();
  assert.match(md, /<div class="markdown-editor" data-markdown-editor[^>]*data-preview-url="\/_plain\/markdown-preview" data-token="[^"]+">/);
  assert.match(md, /<textarea id="f-value-en" name="value.en" rows="10" class="markdown-editor-source"[^>]*># Welcome\n\nSee \*\*this\*\* &amp; &lt;em onclick=&quot;x&quot;&gt;that&lt;\/em&gt;<\/textarea>/);
  assert.match(md, /<textarea id="f-value-pl" name="value.pl"/);
  assert.match(md, /<button type="submit" class="button secondary small markdown-editor-preview-button" name="_markdown_preview" value="value.en" formnovalidate>Preview<\/button>/);
  assert.match(md, /CMS Metadata<\/i> text supports/); // Angular's notice: true here
  assert.match(md, /<script src="\/_plain\/page\/markdown-editor\.[\w-]+\.js" defer>/);
  assert.doesNotMatch(md, /data-html-editor/);
  const cookie2 = await login(sites.html);
  const html = await (await get(sites.html, '/admin/edit-cms-metadata?field=dspace.cms.home-header', cookie2)).text();
  assert.match(html, /<div class="html-editor" data-html-editor/);
  assert.match(html, /<textarea id="f-value-en" name="value.en" rows="10" class="html-editor-source"/);
  assert.doesNotMatch(html, /data-markdown-editor/);
  assert.match(html, /CMS Metadata<\/i> text supports/); // Angular shows the notice whatever markdown.enabled is
  const eua = await (await get(sites.md, '/admin/edit-user-agreement', cookie)).text();
  assert.match(eua, /<textarea id="f-text-en" name="text.en" rows="12" class="markdown-editor-source"[^>]*>1. first\n2. second<\/textarea>/);
  assert.match(await (await get(sites.html, '/admin/edit-user-agreement', cookie2)).text(), /<textarea id="f-text-en" name="text.en" rows="12" class="html-editor-source"/);
});

test('CMS metadata: the no-JS Preview shows the posted text rendered and saves nothing; Save sends it unchanged', async () => {
  const s = sites.md;
  const cookie = await login(s);
  const token = tokenOf(await (await get(s, '/admin/edit-cms-metadata?field=dspace.cms.home-news', cookie)).text());
  const text = 'Hello **world** & <b onclick="x">you</b>\r\n\r\n| a |\r\n|---|\r\n| 1 |';
  let r = await post(s, '/admin/edit-cms-metadata', cookie, {
    _token: token, field: 'dspace.cms.home-news', 'value.en': text, 'value.pl': 'Cześć', _markdown_preview: 'value.en',
  });
  assert.equal(r.status, 200);
  const page = await r.text();
  assert.match(page, /<section class="markdown-editor-rendered"[^>]*>.*\n<div class="cms"><p>Hello <strong>world<\/strong> &amp; <b>you<\/b><\/p>\n<table>/);
  assert.match(page, /name="value.pl"[^>]*>Cześć<\/textarea>/); // the posted values stay in the form
  assert.equal(page.match(/class="markdown-editor-rendered"/g).length, 1); // only the field asked for
  assert.equal(sent('PATCH', '/api/core/sites/site-1').length, 0);
  r = await post(s, '/admin/edit-cms-metadata', cookie, {
    _token: token, field: 'dspace.cms.home-news', 'value.en': text, 'value.pl': '',
  });
  assert.equal(r.status, 303);
  const [patch] = sent('PATCH', '/api/core/sites/site-1');
  // Angular's operations; the text as typed (browsers post line breaks as CRLF; Angular sends the textarea's LF)
  assert.deepEqual(JSON.parse(patch.text), [
    { op: 'remove', path: '/metadata/dspace.cms.home-news' },
    { op: 'add', path: '/metadata/dspace.cms.home-news/-', value: { value: text.replace(/\r\n/g, '\n'), language: 'en' } },
  ]);
});

test('end user agreement: no-JS Preview, then the replace/add operations with the texts unchanged', async () => {
  const s = sites.md;
  const cookie = await login(s);
  const form = await (await get(s, '/admin/edit-user-agreement', cookie)).text();
  const token = tokenOf(form);
  // one tab per UI language; every editor stays in the form
  assert.match(form, /<div class="ui-tablist js-only" role="tablist"[^>]*>.*role="tab" id="tab-lang-en" aria-controls="panel-lang-en"/s);
  assert.match(form, /id="tab-lang-pl"/);
  assert.match(form, /id="panel-lang-en"[^>]*>.*name="text\.en"/s);
  assert.match(form, /id="panel-lang-pl"[^>]*>.*name="text\.pl"/s);
  let r = await post(s, '/admin/edit-user-agreement', cookie, { _token: token, 'text.en': '*EN*', 'text.pl': '_PL_', _markdown_preview: 'text.pl' });
  assert.equal(r.status, 200);
  const preview = await r.text();
  assert.match(preview, /<div class="cms"><p><em>PL<\/em><\/p><\/div>/);
  // the previewed language's tab is the one shown
  assert.match(preview, /class="ui-tabpanel active" role="tabpanel" id="panel-lang-pl"/);
  assert.match(preview, /class="ui-tabpanel" role="tabpanel" id="panel-lang-en"/);
  assert.equal(sent('PATCH', '/api/core/sites/site-1').length, 0);
  r = await post(s, '/admin/edit-user-agreement', cookie, { _token: token, 'text.en': '*EN* & <i>x</i>', 'text.pl': '_PL_', choice: 'no' });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PATCH', '/api/core/sites/site-1')[0].text), [
    { op: 'replace', path: '/metadata/dc.rights', value: { value: '*EN* & <i>x</i>', language: 'en' } },
    { op: 'add', path: '/metadata/dc.rights', value: { value: '_PL_', language: 'pl' } },
  ]);
});

test('preview endpoint: logged-in users with the form token only; sanitized HTML, not cached', async () => {
  const s = sites.md;
  const anon = await fetch(`${s.base}/_plain/markdown-preview`, {
    method: 'POST', headers: { Origin: s.base }, body: new URLSearchParams({ text: '**x**' }),
  });
  assert.equal(anon.status, 403);
  const cookie = await login(s);
  const token = tokenOf(await (await get(s, '/admin/edit-user-agreement', cookie)).text());
  assert.equal((await post(s, '/_plain/markdown-preview', cookie, { _token: 'wrong', text: 'x' })).status, 403);
  const cross = await fetch(`${s.base}/_plain/markdown-preview`, {
    method: 'POST', headers: { Origin: 'https://evil.example', Cookie: cookie }, body: new URLSearchParams({ _token: token, text: 'x' }),
  });
  assert.equal(cross.status, 403);
  const r = await post(s, '/_plain/markdown-preview', cookie, { _token: token, text: '**x** <img src=y onerror=alert(1)> [j](javascript:alert(1))' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(await r.text(), '<p><strong>x</strong> <img src="y"> [j](javascript:alert(1))</p>');
});

test('community form: HTML editor for intro, copyright and news; textareas for the short description; saved as posted', async () => {
  const s = sites.html;
  const cookie = await login(s);
  const path = `/communities/${COM}/edit/metadata`;
  const page = await (await get(s, path, cookie)).text();
  for (const field of ['dc.description', 'dc.rights', 'dc.description.tableofcontents']) {
    assert.match(page, new RegExp(`<div class="ui-field"><div class="html-editor" data-html-editor[^>]*>\\n<label for="f-${field.replace(/\./g, '-')}">`));
    assert.match(page, new RegExp(`<textarea id="f-${field.replace(/\./g, '-')}" name="${field.replace(/\./g, '\\.')}" rows="6" class="html-editor-source"`));
  }
  assert.match(page, /<textarea id="f-dc-description" name="dc.description"[^>]*>Intro &amp; &lt;b&gt;bold&lt;\/b&gt;\nsecond line<\/textarea>/);
  assert.match(page, /<textarea rows="4" id="f-dc-description-abstract" name="dc.description.abstract">Short<\/textarea>/);
  assert.doesNotMatch(page, /name="dc.description.abstract"[^>]*class="html-editor-source"/);
  assert.match(page, /<script src="\/_plain\/page\/html-editor\.[\w-]+\.js" defer>/);
  // unchanged texts are not sent; a changed one is sent exactly as posted (no sanitizing on save, as Angular)
  const token = tokenOf(page);
  const form = new FormData();
  form.append('_token', token);
  form.append('dc.title', 'Com');
  form.append('dc.description', 'Intro & <b>bold</b>\nsecond line');
  form.append('dc.description.abstract', 'Short');
  form.append('dc.rights', '<p>© 2026</p>');
  form.append('dc.description.tableofcontents', '<ul><li>news</li></ul><script>kept()</script>');
  const r = await fetch(`${s.base}${path}`, { method: 'POST', redirect: 'manual', headers: { Origin: s.base, Cookie: cookie }, body: form });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PATCH', `/api/core/communities/${COM}`)[0].text), [
    { op: 'replace', path: '/metadata/dc.description.tableofcontents', value: { value: '<ul><li>news</li></ul><script>kept()</script>', language: null } },
  ]);
  // …and the community page sanitizes it
  dspace.on(`GET /api/core/communities/${COM}`, () => {
    const c = community();
    c.metadata['dc.description.tableofcontents'] = [{ value: '<ul><li>news</li></ul><script>kept()</script>' }];
    return { json: c };
  });
  const pub = await (await get(s, `/communities/${COM}`)).text();
  assert.match(pub, /<ul><li>news<\/li><\/ul>/);
  assert.doesNotMatch(pub, /kept\(\)/);
});

test('item metadata editor: the abstract gets the Markdown editor only with markdown.enabled', async () => {
  dspace.state.features = new Set(['canEditMetadata', 'canEditItem']);
  dspace.on(`GET /api/core/items/${ITEM}/owningCollection`, () => ({ json: { uuid: COL, id: COL, type: 'collection', name: 'Col', metadata: {} } }));
  const path = `/items/${ITEM}/edit/metadata`;
  const md = await (await get(sites.md, path, await login(sites.md))).text();
  assert.match(md, /<div class="markdown-editor" data-markdown-editor[^>]*>\n\n\n<textarea id="md-dc-description-abstract-0" name="m.dc.description.abstract.0.value" rows="4" class="markdown-editor-source" spellcheck="true" aria-label="dc.description.abstract 1">/);
  assert.doesNotMatch(md, /markdown-editor-preview-button/); // no no-JS preview inside the big metadata form
  assert.match(md, /<textarea name="m.dc.title.0.value"/);
  const html = await (await get(sites.html, path, await login(sites.html))).text();
  assert.doesNotMatch(html, /data-markdown-editor/);
  assert.match(html, /<textarea name="m.dc.description.abstract.0.value"/);
});

test('system-wide alert: the message is HTML (Angular\'s innerHTML): sanitized in the banner, HTML editor in the form', async () => {
  const alert = { alertId: 1, message: 'Down <b>today</b><script>x()</script>\r\nat noon', active: true, countdownTo: null };
  dspace.on('GET /api/system/systemwidealerts/search/active', () => ({ json: { _embedded: { systemwidealerts: [alert] } } }));
  dspace.on('GET /api/system/systemwidealerts', () => ({ json: { _embedded: { systemwidealerts: [alert] } } }));
  dspace.on('PUT /api/system/systemwidealerts/1', (req, q) => ({ json: q.json() }));
  try {
    const home = await (await get(sites.html, '/info/accessibility')).text();
    assert.match(home, /<span class="system-alert-message">Down <b>today<\/b>\r?\nat noon<\/span>/);
    assert.doesNotMatch(home, /x\(\)/);
    const cookie = await login(sites.html);
    const form = await (await get(sites.html, '/admin/system-wide-alert', cookie)).text();
    assert.match(form, /<div class="html-editor" data-html-editor[^>]*>\n<label for="f-message">/);
    assert.match(form, /<section class="alert-preview">[\s\S]*<span class="system-alert-message">Down <b>today<\/b>/);
    const r = await post(sites.html, '/admin/system-wide-alert', cookie, {
      _token: tokenOf(form), message: 'Line 1\r\nLine <i>2</i>', active: 'true', tz: '0',
    });
    assert.equal(r.status, 303);
    assert.equal(JSON.parse(sent('PUT', '/api/system/systemwidealerts/1')[0].text).message, 'Line 1\nLine <i>2</i>');
  } finally {
    dspace.on('GET /api/system/systemwidealerts/search/active', () => ({ json: { _embedded: { systemwidealerts: [] } } }));
  }
});
