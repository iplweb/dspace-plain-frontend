// dspace-iplweb CMS content (WP4): news (model, public pages, admin), site
// texts (footer bar, info pages, admin), the site/ directory, and the Site
// write helpers (plugins/common/site-admin.mjs), against a fake DSpace.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import {
  excerpt, formatNewsDate, isIsoDate, localizeNews, paginate, parseNews, serializeNewsItem, slugify, sortNews, uniqueSlug,
  validateNewsItem, visibleNews,
} from '../contrib/plugins/iplweb-news/model.mjs';
import { homeNewsCount } from '../contrib/plugins/iplweb-news/index.mjs';
import { footerBottomHtml, siteTextFor, standardFooterBottom } from '../contrib/plugins/iplweb-site-texts/index.mjs';
import { imageSize, uiLanguages } from '../contrib/plugins/iplweb-site/index.mjs';
import { formTexts } from '../plugins/submission/form-texts.mjs';
import { dspaceLink, footerCredit } from '../plugins/common/footer-credit.mjs';
import { siteFieldOperations } from '../plugins/common/site-admin.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const SITE_UUID = 'site-1';
let dspace;
let site;

function item(overrides = {}) {
  return {
    id: 'a1', title: 'First', date: '2026-01-10', html: '<p>Hello <b>world</b></p>', lang: '', pinned: false, hidden: false,
    slug: 'first', ...overrides,
  };
}

/** A Site object whose metadata the fake keeps and patches. */
function setSite(metadata) {
  dspace.state.site = { uuid: SITE_UUID, type: 'site', metadata: structuredClone(metadata) };
  site?.app.invalidate({ site: true });
}

function applyPatch(metadata, ops) {
  for (const op of ops) {
    const m = /^\/metadata\/([^/]+)(\/-)?$/.exec(op.path);
    assert.ok(m, `unexpected patch path ${op.path}`);
    if (op.op === 'remove') {
      delete metadata[m[1]];
    } else if (op.op === 'add') {
      (metadata[m[1]] ??= []).push({ value: op.value.value, language: op.value.language });
    } else {
      assert.fail(`unexpected op ${op.op}`);
    }
  }
}

const KNOWN_FIELDS = new Set(['dspace.cms.news', 'dspace.cms.news-hidden', 'dspace.cms.footer', 'dspace.cms.footer-bottom', 'dspace.cms.home-header',
  'dspace.cms.home-news', 'dspace.cms.privacy-statement', 'dspace.cms.deposit-license', 'dspace.cms.robots', 'dc.rights']);

/** The Site as DSpace returns it to this user: dspace-iplweb's metadata.hide keeps the hidden news from non-administrators. */
function siteFor(r) {
  const admin = r.user && dspace.state.features.has('administratorOf');
  if (admin) {
    return dspace.state.site;
  }
  const { 'dspace.cms.news-hidden': hidden, ...metadata } = dspace.state.site.metadata;
  return { ...dspace.state.site, metadata };
}

before(async () => {
  dspace = await fakeDSpace();
  setSite({});
  dspace.on('GET /api/core/sites', (req, r) => ({ json: { _embedded: { sites: [siteFor(r)] } } }));
  dspace.on(`GET /api/core/sites/${SITE_UUID}`, (req, r) => ({ json: siteFor(r) }));
  dspace.on(`PATCH /api/core/sites/${SITE_UUID}`, (req, r) => {
    const ops = r.json();
    dspace.state.patches.push(ops);
    if (!r.user) {
      return { status: 401, json: { message: 'Authentication is required' } };
    }
    const unknown = ops.map((op) => /^\/metadata\/([^/]+)/.exec(op.path)?.[1]).find((f) => !KNOWN_FIELDS.has(f));
    if (unknown) {
      return { status: 422, json: { message: 'Unprocessable or invalid entity' } };
    }
    applyPatch(dspace.state.site.metadata, ops);
    return { json: siteFor(r) };
  });
  dspace.on('GET /api/core/metadatafields/search/byFieldName', (req, r) => {
    const name = r.query.get('exactName');
    return { json: { _embedded: { metadatafields: KNOWN_FIELDS.has(name) ? [{ id: 1 }] : [] }, page: { totalElements: 0 } } };
  });
  dspace.on('GET /api/discover/search/objects', () => ({ json: { _embedded: { searchResult: { _embedded: { objects: [] }, page: {} } } } }));
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 60000, inlineCss: true,
    pageSize: 10, endUserAgreement: false, homeNews: 2,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/home/index.mjs', '../plugins/info/index.mjs',
    '../plugins/chrome/index.mjs', '../plugins/auth/index.mjs', '../plugins/admin-menu/index.mjs',
    '../plugins/account/index.mjs', '../contrib/plugins/iplweb-news/index.mjs', '../contrib/plugins/iplweb-site-texts/index.mjs']) {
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
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set();
  dspace.state.patches = [];
  setSite({});
});

const get = (p, { cookie, lang = 'en' } = {}) => fetch(`${site.base}${p}`, {
  redirect: 'manual', headers: { 'Accept-Language': lang, ...(cookie ? { Cookie: cookie } : {}) },
});
const post = (p, cookie, fields) => fetch(`${site.base}${p}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: new URLSearchParams(fields),
});
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}

const newsValues = (items) => items.map((i) => ({ value: typeof i === 'string' ? i : serializeNewsItem(i), language: null }));

// ---- news model ---------------------------------------------------------------

test('news model: slugs, validation, parsing, order, pages, excerpts, dates', () => {
  assert.equal(slugify('Nowa wersja – Łódź 2026'), 'nowa-wersja-lodz-2026');
  assert.equal(slugify('  !!  '), '');
  assert.equal(uniqueSlug('Abc', ['abc', 'abc-2']), 'abc-3');
  assert.equal(uniqueSlug('', []), 'news');
  assert.equal(isIsoDate('2026-02-29'), false);
  assert.equal(isIsoDate('2028-02-29'), true);
  assert.deepEqual(validateNewsItem(item({ title: ' ', slug: 'Bad Slug', date: 'x', lang: 'xx-!' })),
    ['title-required', 'date', 'lang', 'slug']);
  assert.deepEqual(validateNewsItem(item({ id: 'b2' }), [item()]), ['slug-taken']);
  assert.deepEqual(validateNewsItem(item({ html: 'x'.repeat(20001) })), ['html-too-long']);

  const parsed = parseNews([serializeNewsItem(item()), 'not json', serializeNewsItem(item()), '{"id":"zz","title":"No slug","date":"2026-01-01","html":""}']);
  assert.deepEqual(parsed.items.map((i) => i.id), ['a1', 'zz']);
  assert.equal(parsed.items[1].slug, 'no-slug', 'missing slug made from the title');
  assert.deepEqual(parsed.invalid, ['not json', serializeNewsItem(item())], 'invalid and duplicate values kept');

  const list = [item({ id: 'o', date: '2025-01-01', slug: 'o' }), item({ id: 'n', date: '2026-05-01', slug: 'n' }),
    item({ id: 'p', date: '2024-01-01', pinned: true, slug: 'p' }), item({ id: 'h', hidden: true, slug: 'h' }),
    item({ id: 'pl', lang: 'pl', slug: 'pl' })];
  assert.deepEqual(sortNews(list).map((i) => i.id), ['p', 'n', 'h', 'pl', 'o']);
  assert.deepEqual(visibleNews(list, 'en').map((i) => i.id), ['p', 'n', 'o']);
  assert.deepEqual(visibleNews(list, 'pl').map((i) => i.id), ['p', 'n', 'pl', 'o']);
  assert.deepEqual(paginate([1, 2, 3].map((n) => item({ id: `x${n}` })), 9, 2).page, 2);
  assert.equal(excerpt(`<p>${'word '.repeat(100)}</p>`).endsWith('…'), true);
  assert.equal(excerpt('<p>Short</p><script>x</script>'), 'Short');
  assert.equal(formatNewsDate('2026-12-05', 'pl'), '5 grudnia 2026');
  assert.equal(formatNewsDate('2026-12-05', 'en'), 'December 5, 2026');
  assert.equal(homeNewsCount('0'), 0);
  assert.equal(homeNewsCount('x'), 5);
  assert.equal(homeNewsCount(500), 50);
});

test('news model: "unlisted" items and unknown keys survive parse + serialize', () => {
  const old = serializeNewsItem(item());
  assert.doesNotMatch(old, /unlisted/, 'written only when true: old values stay byte-identical');
  assert.equal(serializeNewsItem(parseNews([old]).items[0]), old);

  const stored = JSON.stringify({ ...item({ id: 'u', slug: 'about' }), unlisted: true, future: { x: [1] }, note: 'n' });
  const [u] = parseNews([stored]).items;
  assert.equal(u.unlisted, true);
  assert.deepEqual(u.extra, { future: { x: [1] }, note: 'n' });
  assert.deepEqual(JSON.parse(serializeNewsItem(u)), JSON.parse(stored), 'nothing dropped on save');
  assert.equal(JSON.parse(serializeNewsItem({ ...u, unlisted: false })).unlisted, undefined);
  assert.equal(JSON.parse(serializeNewsItem({ ...u, extra: { title: 'evil', unlisted: false } })).title, 'First',
    'extra keys never override known ones');
  assert.equal(parseNews(['{"id":"q","title":"Q","date":"2026-01-01","html":"","slug":"q","unlisted":"yes"}']).items[0].unlisted, false,
    'only true counts');

  const list = [item({ id: 'a', slug: 'a' }), item({ id: 'b', slug: 'b', unlisted: true }), item({ id: 'c', slug: 'c', unlisted: true, pinned: true })];
  assert.deepEqual(visibleNews(list, 'en').map((i) => i.id), ['a']);
});

test('site texts helpers: language order, bottom bar, standard bar, JSON Patch', () => {
  const s = {
    metadata: {
      k: [{ value: 'PL', language: 'pl' }, { value: 'EN', language: 'en' }, { value: '', language: 'de' }],
      none: [{ value: 'DE', language: 'de' }, { value: 'ANY', language: null }],
      fb: [{ value: 'DE', language: 'de' }, { value: 'EN', language: 'en' }],
    },
  };
  assert.equal(siteTextFor(s, 'k', 'pl', 'en'), 'PL');
  assert.equal(siteTextFor(s, 'k', 'de', 'pl'), 'PL', 'empty value skipped, default language');
  assert.equal(siteTextFor(s, 'none', 'fr', 'pl'), 'ANY', 'no-language value before the default language');
  assert.equal(siteTextFor(s, 'fb', 'fr', 'pl'), 'EN', 'English last');
  assert.equal(siteTextFor(s, 'missing', 'pl', 'en'), '');
  const bar = footerBottomHtml('<p>© {year} Us</p><ul><li><a href="#cookie-settings">Cookies</a></li><li><a href="/info/privacy">P</a></li></ul><script>x</script>', 2031);
  assert.equal(bar, '<p>© 2031 Us</p><ul><li><a href="/info/privacy">P</a></li></ul>');
  const t = (key, vars) => ({ 'ng:footer.copyright': 'copyright © 2002-{year}', 'ng:footer.link.dspace': 'DSpace <software>' }[key]
    ?.replace('{year}', vars?.year ?? '') ?? key.replace('ng:', ''));
  const std = standardFooterBottom(t, { feedback: true });
  assert.match(std, /^<p><a href="https:\/\/www.dspace.org\/">DSpace &lt;software&gt;<\/a> copyright © 2002-\{year\} /);
  assert.match(std, /<li><a href="\/info\/feedback">footer.link.feedback<\/a><\/li><\/ul>$/);
  assert.doesNotMatch(standardFooterBottom(t), /feedback/);
  assert.match(std, /footer.link.lyrasis<\/a> footer.credit.plain<\/p>/, 'the credit after LYRASIS (key when untranslated)');
  // the credit: plain always, dspace-iplweb only when configured; text escaped, links put in
  const tc = (key, vars) => ({
    'footer.credit.plain': 'with the {plain} <front> end',
    'footer.credit.iplweb-plain': 'with {iplweb} improvements and the {plain} front end',
  }[key]?.replace(/\{(\w+)\}/g, (_, name) => vars[name]) ?? t(key, vars));
  const plainLink = '<a href="https://github.com/iplweb/dspace-plain-frontend" rel="noopener">dspace-plain</a>';
  const iplwebLink = '<a href="https://dspace.iplweb.pl" rel="noopener">dspace-iplweb</a>';
  assert.equal(String(footerCredit(tc, {})), `with the ${plainLink} &lt;front&gt; end`);
  assert.equal(String(footerCredit(tc, { credits: { dspaceIplweb: false } })), `with the ${plainLink} &lt;front&gt; end`);
  assert.equal(String(footerCredit(tc, { credits: { dspaceIplweb: true } })), `with ${iplwebLink} improvements and the ${plainLink} front end`);
  assert.match(standardFooterBottom(tc, { config: { credits: { dspaceIplweb: true } } }), new RegExp(`footer.link.lyrasis</a> with ${iplwebLink} improvements`));
  // versions in the names only with credits.versions; dspace-iplweb's only when known
  const pv = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const versioned = { credits: { dspaceIplweb: true, versions: true, dspaceIplwebVersion: '0.4.3' } };
  assert.equal(String(footerCredit(tc, versioned)),
    `with <a href="https://dspace.iplweb.pl" rel="noopener">dspace-iplweb 0.4.3</a> improvements and the <a href="https://github.com/iplweb/dspace-plain-frontend" rel="noopener">dspace-plain ${pv}</a> front end`);
  assert.equal(String(footerCredit(tc, { credits: { dspaceIplweb: true, versions: true } })),
    `with ${iplwebLink} improvements and the <a href="https://github.com/iplweb/dspace-plain-frontend" rel="noopener">dspace-plain ${pv}</a> front end`);
  assert.equal(String(footerCredit(tc, { credits: { dspaceIplweb: true, dspaceIplwebVersion: '0.4.3' } })),
    `with ${iplwebLink} improvements and the ${plainLink} front end`, 'no versions unless asked');
  assert.match(String(footerCredit(tc, { credits: { dspaceIplweb: true, versions: true, dspaceIplwebVersion: '<b>' } })), /dspace-iplweb &lt;b&gt;</, 'version escaped');
  // the DSpace link carries the DSpace version with credits.versions, when known
  assert.equal(String(dspaceLink(t, {})), '<a href="https://www.dspace.org/">DSpace &lt;software&gt;</a>');
  assert.equal(String(dspaceLink(t, { credits: { dspaceVersion: '10.2' } })), '<a href="https://www.dspace.org/">DSpace &lt;software&gt;</a>', 'no version unless asked');
  assert.equal(String(dspaceLink(t, { credits: { versions: true } })), '<a href="https://www.dspace.org/">DSpace &lt;software&gt;</a>', 'no version when unknown');
  assert.equal(String(dspaceLink(t, { credits: { versions: true, dspaceVersion: '10.2' } }, ' rel="noopener"')),
    '<a href="https://www.dspace.org/" rel="noopener">DSpace &lt;software&gt; 10.2</a>');
  assert.match(String(dspaceLink(t, { credits: { versions: true, dspaceVersion: '<b>' } })), /&lt;software&gt; &lt;b&gt;</, 'version escaped');
  assert.match(standardFooterBottom(t, { config: { credits: { versions: true, dspaceVersion: '10.2' } } }), /^<p><a href="https:\/\/www.dspace.org\/">DSpace &lt;software&gt; 10.2<\/a> copyright/);
  assert.deepEqual(siteFieldOperations({ metadata: { f: [{ value: 'x' }] } }, 'f', [{ value: 'a', language: 'pl' }, { value: 'b' }]), [
    { op: 'remove', path: '/metadata/f' },
    { op: 'add', path: '/metadata/f/-', value: { value: 'a', language: 'pl' } },
    { op: 'add', path: '/metadata/f/-', value: { value: 'b', language: null } },
  ]);
  assert.deepEqual(siteFieldOperations({ metadata: {} }, 'f', []), []);
});

// ---- news: public pages -------------------------------------------------------

test('news: home block (count, language, pinned first), absent without news', async () => {
  let page = await (await get('/')).text();
  assert.doesNotMatch(page, /<section class="news-home"/, 'no block without news');
  setSite({
    'dspace.cms.news': newsValues([
      item({ id: 'a', slug: 'a', title: 'Old', date: '2025-01-01' }),
      item({ id: 'b', slug: 'b', title: 'Newest', date: '2026-06-01' }),
      item({ id: 'c', slug: 'c', title: 'Pinned', date: '2020-01-01', pinned: true }),
      item({ id: 'd', slug: 'd', title: 'Polish only', date: '2026-07-01', lang: 'pl' }),
      item({ id: 'e', slug: 'e', title: 'Hidden', date: '2026-08-01', hidden: true }),
    ]),
  });
  page = await (await get('/')).text();
  const block = /<section class="news-home"[\s\S]*?<\/section>/.exec(page)?.[0] ?? '';
  assert.match(block, /data-ap-section="news"/);
  assert.deepEqual([...block.matchAll(/<h3 class="news-title"><a href="\/news\/(\w)">/g)].map((m) => m[1]), ['c', 'b'], 'homeNews: 2');
  assert.match(block, /class="news-badge"/);
  assert.match(block, /href="\/news">All news/);
  const pl = await (await get('/', { lang: 'pl' })).text();
  assert.deepEqual([...pl.matchAll(/<h3 class="news-title"><a href="\/news\/(\w)">/g)].map((m) => m[1]), ['c', 'd']);
  assert.match(pl, /Wszystkie aktualności/);
});

test('news: archive with pages, item with OpenGraph tags, 404 for unknown and hidden', async () => {
  const many = Array.from({ length: 12 }, (_, i) => item({ id: `n${i}`, slug: `n${i}`, title: `Item ${i}`, date: `2026-01-${String(i + 1).padStart(2, '0')}` }));
  setSite({
    'dspace.cms.news': newsValues([...many,
      item({ id: 'img', slug: 'with-image', title: 'With <image>', date: '2025-05-05', html: '<h1>Big</h1><p>Text &amp; more</p><img src="https://img.example/a.png?x=1&amp;y=2" alt=""><script>alert(1)</script>' }),
      item({ id: 'old', slug: 'old-secret', hidden: true, title: 'Old secret' }), 'garbage']),
    'dspace.cms.news-hidden': newsValues([item({ id: 'hid', slug: 'secret', hidden: true, title: 'Secret' })]),
  });
  let r = await get('/news');
  let page = await r.text();
  assert.equal(r.status, 200);
  assert.equal((page.match(/<h2 class="news-title">/g) ?? []).length, 10);
  assert.match(page, /<title>News \| T<\/title>/);
  assert.match(page, /<meta property="og:type" content="website">/);
  assert.match(page, /href="\/news\?page=2"/);
  page = await (await get('/news?page=2')).text();
  assert.equal((page.match(/<h2 class="news-title">/g) ?? []).length, 3);
  assert.match(page, /<title>News \(page 2\) \| T<\/title>/);
  assert.doesNotMatch(page, /secret/);

  r = await get('/news/with-image');
  page = await r.text();
  assert.equal(r.status, 200);
  assert.match(page, /<title>With &lt;image&gt; \| T<\/title>/);
  assert.match(page, /<meta property="og:type" content="article">/);
  assert.match(page, /<meta property="article:published_time" content="2025-05-05">/);
  assert.match(page, /<meta property="og:image" content="https:\/\/img.example\/a.png\?x=1&amp;y=2">/);
  assert.match(page, /<meta name="description" content="Big Text &amp; more">/);
  assert.match(page, new RegExp(`<meta property="og:url" content="${site.base}/news/with-image">`));
  assert.match(page, /<h2>Big<\/h2>/, 'h1 in the text becomes h2');
  assert.doesNotMatch(page, /alert\(1\)/);

  assert.equal((await get('/news/nothing')).status, 404);
  r = await get('/news/secret');
  assert.equal(r.status, 404);
  assert.match(await r.text(), /News item not found/);
  assert.equal((await get('/news/old-secret')).status, 404, 'an item still marked hidden in the public field');
});

test('news: an administrator sees a hidden item with a notice', async () => {
  setSite({
    'dspace.cms.news': newsValues([item({ id: 'old', slug: 'old-secret', hidden: true, title: 'Old secret' })]),
    'dspace.cms.news-hidden': newsValues([item({ slug: 'secret', hidden: true, title: 'Secret' })]),
  });
  const cookie = await login();
  assert.equal((await get('/news/secret', { cookie })).status, 404, 'not an administrator');
  dspace.state.features = new Set(['administratorOf']);
  for (const slug of ['secret', 'old-secret']) {
    const r = await get(`/news/${slug}`, { cookie });
    assert.equal(r.status, 200, slug);
    assert.match(await r.text(), /This item is hidden: only administrators see it./);
  }
  const list = await (await get('/admin/news', { cookie })).text();
  assert.match(list, /Secret/);
  assert.match(list, /Old secret/);
  // an administrator's page is not cached for visitors
  dspace.state.features = new Set();
  assert.equal((await get('/news/secret')).status, 404);
  assert.doesNotMatch(await (await get('/')).text(), /Secret/);
});

test('news admin: hidden items are written to the hidden field only, hiding and showing move them', async () => {
  dspace.state.features = new Set(['administratorOf']);
  const legacy = item({ id: 'old', slug: 'old', hidden: true, title: 'Old secret' });
  setSite({
    'dspace.cms.news': newsValues([item(), legacy, 'garbage']),
    'dspace.cms.news-hidden': newsValues([item({ id: 'h1', slug: 'h1', hidden: true, title: 'Secret' }), 'secret garbage']),
  });
  const cookie = await login();
  const token = tokenOf(await (await get('/admin/news', { cookie })).text());
  const fields = () => Object.fromEntries(['dspace.cms.news', 'dspace.cms.news-hidden']
    .map((f) => [f, (dspace.state.site.metadata[f] ?? []).map((v) => (v.value.startsWith('{') ? JSON.parse(v.value).id : v.value))]));

  // any save moves an item still marked hidden in the public field (stored before the hidden field)
  let r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'pin' });
  assert.equal(r.status, 303);
  assert.deepEqual(fields(), { 'dspace.cms.news': ['a1', 'garbage'], 'dspace.cms.news-hidden': ['old', 'h1', 'secret garbage'] });
  assert.equal(dspace.state.patches.at(-1).length, 7, 'one PATCH: remove + add for both fields');

  r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'hide' });
  assert.deepEqual(fields(), { 'dspace.cms.news': ['garbage'], 'dspace.cms.news-hidden': ['a1', 'old', 'h1', 'secret garbage'] });
  r = await post('/admin/news', cookie, { _token: token, id: 'h1', action: 'show' });
  assert.deepEqual(fields(), { 'dspace.cms.news': ['h1', 'garbage'], 'dspace.cms.news-hidden': ['a1', 'old', 'secret garbage'] });
  for (const v of dspace.state.site.metadata['dspace.cms.news']) {
    assert.doesNotMatch(v.value, /"hidden":true/);
  }

  // the editor's checkbox too
  const page = await (await get('/admin/news/h1', { cookie })).text();
  r = await post('/admin/news/h1', cookie, {
    _token: tokenOf(page), id: 'h1', title: 'Secret', date: '2026-01-10', lang: '', slug: 'h1', html: '<p>x</p>', hidden: 'on', action: 'save',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(fields()['dspace.cms.news'], ['garbage']);
  assert.ok(fields()['dspace.cms.news-hidden'].includes('h1'));

  // visitors: neither the pages nor the Site they get have the hidden items
  dspace.state.features = new Set();
  assert.doesNotMatch(await (await get('/news')).text(), /Secret/);
  assert.equal((await get('/news/h1')).status, 404);
});

test('news model: language versions (translations) parse, validate, serialize and localize', () => {
  const plain = serializeNewsItem(item());
  assert.doesNotMatch(plain, /translations/, 'written only when there is one: old values stay byte-identical');
  const tr = item({ id: 't', slug: 'o-repozytorium', title: 'O repozytorium', lang: 'pl', html: '<p>PL</p>',
    translations: { en: { title: ' About ', html: '<p>EN</p>' } } });
  const stored = serializeNewsItem(tr);
  const [back] = parseNews([stored]).items;
  assert.deepEqual(back.translations, { en: { title: 'About', html: '<p>EN</p>' } });
  assert.equal(back.extra, undefined, 'a known key, not an extra one');
  assert.equal(serializeNewsItem(back), stored);

  assert.deepEqual(validateNewsItem({ ...tr, translations: { en: { title: '', html: '<p>x</p>' } } }), ['translation-title']);
  assert.deepEqual(validateNewsItem({ ...tr, translations: { pl: { title: 'X', html: '' } } }), ['translation-lang'], 'not into its own language');
  assert.deepEqual(validateNewsItem({ ...tr, translations: { 'e n': { title: 'X', html: '' } } }), ['translation-lang']);
  assert.equal(parseNews([serializeNewsItem({ ...tr, translations: { en: { title: '', html: '' } } })]).items.length, 0,
    'a broken version makes the value invalid (kept untouched)');

  assert.equal(localizeNews(back, 'en').title, 'About');
  assert.equal(localizeNews(back, 'en').textLang, 'en');
  assert.equal(localizeNews(back, 'pl').title, 'O repozytorium');
  assert.equal(localizeNews(back, 'de').textLang, 'pl', 'no version: the item\'s own text, in its language');

  const list = [item({ id: 'p', slug: 'p', lang: 'pl', title: 'Tylko PL' }), back];
  assert.deepEqual(visibleNews(list, 'en').map((i) => i.title), ['About'], 'a Polish item translated into English is listed in English');
  assert.deepEqual(visibleNews(list, 'pl').map((i) => i.title).sort(), ['O repozytorium', 'Tylko PL']);
});

test('news: one address, the reader\'s language version, else the item\'s own text marked with its language', async () => {
  setSite({
    'dspace.cms.news': newsValues([
      item({ id: 'o', slug: 'o-repozytorium', title: 'O repozytorium', lang: 'pl', html: '<p>Tekst polski.</p>', unlisted: true,
        translations: { en: { title: 'About the repository', html: '<p>English text.</p>' } } }),
      item({ id: 'n', slug: 'nowosc', title: 'Nowość', lang: 'pl', html: '<p>Tylko po polsku.</p>' }),
    ]),
  });
  let page = await (await get('/news/o-repozytorium', { lang: 'en' })).text();
  assert.match(page, /<title>About the repository \| T<\/title>/);
  assert.match(page, /English text\./);
  assert.doesNotMatch(page, /Tekst polski/);
  assert.doesNotMatch(page, /data-test="iplweb-news-item" lang=/, 'same language as the page: no lang attribute');
  page = await (await get('/news/o-repozytorium', { lang: 'pl' })).text();
  assert.match(page, /<title>O repozytorium \| T<\/title>/);
  assert.match(page, /Tekst polski\./);

  page = await (await get('/news/nowosc', { lang: 'en' })).text();
  assert.match(page, /data-test="iplweb-news-item" lang="pl"/, 'Polish text on an English page is marked');
  assert.match(page, /Tylko po polsku\./);
  assert.doesNotMatch(await (await get('/news', { lang: 'en' })).text(), /Nowość/, 'not listed in a language it has no text in');
});

test('news: a language version with its own address (slug), hreflang alternates, unique addresses', async () => {
  const o = item({ id: 'o', slug: 'o-repozytorium', title: 'O repozytorium', lang: 'pl', html: '<p>Tekst polski.</p>',
    translations: { en: { title: 'About the repository', html: '<p>English text.</p>', slug: 'about' } } });
  const stored = serializeNewsItem(o);
  assert.match(stored, /"slug":"about"/);
  assert.equal(serializeNewsItem(parseNews([stored]).items[0]), stored);
  assert.doesNotMatch(serializeNewsItem({ ...o, translations: { en: { title: 'A', html: '' } } }), /"en":\{[^}]*slug/, 'no slug key when none');
  assert.deepEqual(validateNewsItem({ ...o, translations: { en: { title: 'A', html: '', slug: 'Bad Slug' } } }), ['translation-slug']);
  assert.deepEqual(validateNewsItem({ ...o, translations: { en: { title: 'A', html: '', slug: 'o-repozytorium' } } }), ['translation-slug-taken']);
  assert.deepEqual(validateNewsItem({ ...o, translations: { en: { title: 'A', html: '', slug: 'first' } } }, [item()]), ['translation-slug-taken']);
  assert.deepEqual(validateNewsItem(item({ id: 'x', slug: 'about' }), [o]), ['slug-taken'], 'an item cannot take a version\'s address');
  assert.equal(parseNews([stored, serializeNewsItem(item({ id: 'x', slug: 'about' }))]).invalid.length, 1, 'stored duplicate: first wins');
  assert.equal(localizeNews(parseNews([stored]).items[0], 'en').slug, 'about');

  setSite({ 'dspace.cms.news': newsValues([o]) });
  let page = await (await get('/news/about', { lang: 'pl' })).text();
  assert.match(page, /<title>About the repository \| T<\/title>/, 'the version\'s own address shows it whatever the UI language');
  assert.match(page, /English text\./);
  assert.match(page, /data-test="iplweb-news-item" lang="en"/);
  assert.match(page, /<link rel="alternate" hreflang="pl" href="http:\/\/[^"]+\/news\/o-repozytorium">/);
  assert.match(page, /<link rel="alternate" hreflang="en" href="http:\/\/[^"]+\/news\/about">/);
  page = await (await get('/news/o-repozytorium', { lang: 'pl' })).text();
  assert.match(page, /Tekst polski\./);
  assert.match(page, /hreflang="en"/);
  assert.match(await (await get('/news/o-repozytorium', { lang: 'en' })).text(), /English text\./, 'the item\'s address still follows the UI language');

  setSite({ 'dspace.cms.news': newsValues([{ ...o, unlisted: false }]) });
  const archive = await (await get('/news', { lang: 'en' })).text();
  assert.match(archive, /href="\/news\/about"/, 'lists in English link to the English address');
  assert.doesNotMatch(archive, /href="\/news\/o-repozytorium"/);
  assert.match(await (await get('/news', { lang: 'pl' })).text(), /href="\/news\/o-repozytorium"/);
});

test('news: an unlisted item is a page of its own, not in the home block, the archive or the counts', async () => {
  setSite({
    'dspace.cms.news': newsValues([
      item({ id: 'a', slug: 'a', title: 'Listed', date: '2025-01-01' }),
      item({ id: 'b', slug: 'about-the-repository', title: 'About the repository', date: '2026-06-01', unlisted: true, pinned: true,
        html: '<p>We keep papers.</p>' }),
    ]),
  });
  const home = await (await get('/')).text();
  const block = /<section class="news-home"[\s\S]*?<\/section>/.exec(home)?.[0] ?? '';
  assert.deepEqual([...block.matchAll(/<h3 class="news-title"><a href="\/news\/([\w-]+)">/g)].map((m) => m[1]), ['a']);
  const archive = await (await get('/news')).text();
  assert.equal((archive.match(/<h2 class="news-title">/g) ?? []).length, 1);
  assert.doesNotMatch(archive, /about-the-repository/);

  const r = await get('/news/about-the-repository');
  const page = await r.text();
  assert.equal(r.status, 200);
  assert.match(page, /<title>About the repository \| T<\/title>/);
  assert.match(page, /<meta property="og:type" content="website">/);
  assert.doesNotMatch(page, /article:published_time/);
  assert.match(page, /We keep papers./);
  assert.doesNotMatch(page, /class="news-back"/, 'no link to an archive the item is not in');
  assert.doesNotMatch(page, /<time datetime="2026-06-01">/, 'no date on an info page');

  setSite({ 'dspace.cms.news': newsValues([item({ slug: 'only', unlisted: true })]) });
  assert.doesNotMatch(await (await get('/')).text(), /<section class="news-home"/, 'no block when every item is unlisted');
  assert.match(await (await get('/news')).text(), /There is no news yet./);
});

// ---- news: administration -------------------------------------------------------

test('news admin: login, permission, list with invalid values', async () => {
  let r = await get('/admin/news');
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location'), /^\/login\?next=/);
  const cookie = await login();
  assert.equal((await get('/admin/news', { cookie })).status, 403);
  dspace.state.features = new Set(['administratorOf']);
  setSite({ 'dspace.cms.news': newsValues([item(), 'garbage']) });
  r = await get('/admin/news', { cookie });
  const page = await r.text();
  assert.equal(r.status, 200);
  assert.match(page, /href="\/admin\/news\/a1">First<\/a>/);
  assert.match(page, /1 of at most 100 items/);
  assert.match(page, /1 stored value\(s\) of the news field are not valid news items/);
  assert.match(page, /href="\/admin\/news"[^>]*><span class="icon"/, 'admin menu entry');
});

test('news admin: create (address from the title), edit, validation, flags and delete with confirmation', async () => {
  dspace.state.features = new Set(['administratorOf']);
  setSite({ 'dspace.cms.news': newsValues([item(), 'garbage']), 'dspace.cms.footer': [{ value: 'F', language: 'en' }] });
  const cookie = await login();
  // the anonymous home page is cached before the write
  assert.doesNotMatch(await (await get('/')).text(), /Hello there/);

  let page = await (await get('/admin/news/new', { cookie })).text();
  const id = /name="id" value="([a-z0-9]{12})"/.exec(page)[1];
  const token = tokenOf(page);
  const base = { _token: token, id, title: 'Hello there – Łódź', date: '2026-12-01', lang: '', slug: '', html: '<p>Body</p><script>x()</script>', action: 'save' };

  let r = await post('/admin/news/new', cookie, { ...base, title: '', date: 'nope' });
  assert.equal(r.status, 422);
  page = await r.text();
  assert.match(page, /Enter a title./);
  assert.match(page, /Enter a valid date./);
  assert.equal(dspace.state.patches.length, 0);

  r = await post('/admin/news/new', cookie, { ...base, action: 'slug' });
  assert.match(await r.text(), /name="slug" value="hello-there-lodz"/, 'address from the title without JavaScript');

  r = await post('/admin/news/new', cookie, { ...base, slug: 'first' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Another news item already uses this address./);

  r = await post('/admin/news/new', cookie, base);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/admin/news');
  const ops = dspace.state.patches.at(-1);
  assert.deepEqual(ops[0], { op: 'remove', path: '/metadata/dspace.cms.news' });
  assert.deepEqual(ops.slice(1).map((o) => [o.path, o.value.language]), Array(3).fill(['/metadata/dspace.cms.news/-', null]));
  assert.equal(ops[1].value.value, serializeNewsItem(item()), 'other items unchanged, byte for byte');
  const saved = JSON.parse(ops[2].value.value);
  assert.deepEqual(saved, { id, title: 'Hello there – Łódź', date: '2026-12-01', html: '<p>Body</p>', lang: '', pinned: false, hidden: false, slug: 'hello-there-lodz' });
  assert.equal(ops[3].value.value, 'garbage', 'invalid values kept at the end');
  assert.match(await (await get('/admin/news', { cookie })).text(), /The news item was saved./);
  assert.match(await (await get('/')).text(), /Hello there/, 'caches invalidated');

  // edit: the id stays, the posted id is ignored
  r = await post(`/admin/news/${id}`, cookie, { ...base, id: 'other', title: 'Changed', slug: 'hello-there-lodz', pinned: 'on' });
  assert.equal(r.status, 303);
  let values = dspace.state.site.metadata['dspace.cms.news'].map((v) => v.value);
  assert.equal(JSON.parse(values[1]).title, 'Changed');
  assert.equal(JSON.parse(values[1]).id, id);
  assert.equal(JSON.parse(values[1]).pinned, true);

  // flags
  r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'hide' });
  assert.equal(r.status, 303);
  assert.equal(JSON.parse(dspace.state.site.metadata['dspace.cms.news-hidden'][0].value).hidden, true);
  r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'pin' });
  assert.equal(JSON.parse(dspace.state.site.metadata['dspace.cms.news-hidden'][0].value).pinned, true);
  r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'show' });
  const a1Stored = () => dspace.state.site.metadata['dspace.cms.news'].find((v) => v.value.includes('"id":"a1"'));
  assert.ok(a1Stored(), 'shown: back in the public field');
  assert.equal(dspace.state.site.metadata['dspace.cms.news-hidden'], undefined);

  // not listed: quick action, badge, checkbox; keys the editor does not know are kept
  r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'unlist' });
  assert.equal(r.status, 303);
  assert.equal(JSON.parse(a1Stored().value).unlisted, true);
  page = await (await get('/admin/news', { cookie })).text();
  assert.match(page, /The news item is no longer listed/);
  assert.match(page, /data-test="iplweb-news-unlisted-badge">Not listed</);
  assert.match(page, /name="action" value="list" aria-pressed="true">Show on the list</);
  assert.match(await (await get('/admin/news/a1', { cookie })).text(), /name="unlisted"[^>]*checked/);
  const stored = JSON.parse(a1Stored().value);
  a1Stored().value = JSON.stringify({ ...stored, future: 'kept' });
  site.app.invalidate({ site: true });
  r = await post('/admin/news/a1', cookie, { ...base, id: 'a1', title: 'First', slug: 'first', unlisted: 'on' });
  assert.equal(r.status, 303);
  let edited = JSON.parse(a1Stored().value);
  assert.equal(edited.unlisted, true);
  assert.equal(edited.future, 'kept', 'unknown key kept by the editor');
  r = await post('/admin/news/a1', cookie, { ...base, id: 'a1', title: 'First', slug: 'first' });
  edited = JSON.parse(a1Stored().value);
  assert.equal(edited.unlisted, undefined, 'unticked: listed again');
  assert.equal(edited.future, 'kept');
  r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'unlist' });
  r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'list' });
  assert.equal(JSON.parse(a1Stored().value).unlisted, undefined);
  assert.equal(JSON.parse(a1Stored().value).future, 'kept', 'kept by quick actions');

  // delete: confirmation page without JavaScript, then the delete
  const before = dspace.state.patches.length;
  r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'delete' });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /name="_confirm" value="1"/);
  assert.equal(dspace.state.patches.length, before);
  r = await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'delete', _confirm: '1' });
  assert.equal(r.status, 303);
  values = dspace.state.site.metadata['dspace.cms.news'].map((v) => v.value);
  assert.equal(values.length, 2);
  assert.equal(values[1], 'garbage');

  assert.equal((await post('/admin/news', cookie, { _token: 'bad', id, action: 'pin' })).status, 403, 'form token checked');
  assert.equal((await get('/admin/news/unknown', { cookie })).status, 404);
});

test('news admin: language versions are edited with the item and kept by other actions', async () => {
  dspace.state.features = new Set(['administratorOf']);
  setSite({ 'dspace.cms.news': newsValues([item({ id: 'o', slug: 'o', title: 'O nas', lang: 'pl', html: '<p>PL</p>' })]) });
  const cookie = await login();
  let page = await (await get('/admin/news/o', { cookie })).text();
  assert.match(page, /data-test="iplweb-news-translations"/);
  assert.match(page, /name="tr-en-title"/, 'a version for the other UI language');
  assert.doesNotMatch(page, /name="tr-pl-title"/, 'none for the item\'s own language');
  const base = { _token: tokenOf(page), id: 'o', title: 'O nas', date: '2026-01-10', lang: 'pl', slug: 'o', html: '<p>PL</p>', action: 'save' };

  let r = await post('/admin/news/o', cookie, { ...base, 'tr-en-title': '', 'tr-en-html': '<p>EN</p>' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /A language version needs a title./);

  r = await post('/admin/news/o', cookie, { ...base, 'tr-en-title': 'About us', 'tr-en-html': '<p>EN</p><script>x()</script>' });
  assert.equal(r.status, 303);
  let saved = JSON.parse(dspace.state.site.metadata['dspace.cms.news'][0].value);
  assert.deepEqual(saved.translations, { en: { title: 'About us', html: '<p>EN</p>' } }, 'sanitized like the main text');
  page = await (await get('/admin/news', { cookie })).text();
  assert.match(page, /Polski \+ English|Polish \+ English/);

  r = await post('/admin/news', cookie, { _token: tokenOf(page), id: 'o', action: 'pin' });
  assert.equal(r.status, 303);
  saved = JSON.parse(dspace.state.site.metadata['dspace.cms.news'][0].value);
  assert.equal(saved.pinned, true);
  assert.deepEqual(saved.translations, { en: { title: 'About us', html: '<p>EN</p>' } }, 'kept by the pin action');

  r = await post('/admin/news/o', cookie, { ...base, 'tr-en-title': 'About us', 'tr-en-html': '<p>EN</p>', 'tr-en-slug': 'o' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Another news item or language version already uses this address./);
  r = await post('/admin/news/o', cookie, { ...base, 'tr-en-title': 'About us', 'tr-en-html': '<p>EN</p>', 'tr-en-slug': 'about-us' });
  assert.equal(r.status, 303);
  assert.equal(JSON.parse(dspace.state.site.metadata['dspace.cms.news'][0].value).translations.en.slug, 'about-us');
  assert.match(await (await get('/admin/news/o', { cookie })).text(), /name="tr-en-slug" value="about-us"/);

  r = await post('/admin/news/o', cookie, { ...base, 'tr-en-title': '', 'tr-en-html': '' });
  assert.equal(r.status, 303);
  assert.equal(JSON.parse(dspace.state.site.metadata['dspace.cms.news'][0].value).translations, undefined, 'both fields empty: removed');
});

test('news admin: a backend without the field gives a clear error', async () => {
  dspace.state.features = new Set(['administratorOf']);
  KNOWN_FIELDS.delete('dspace.cms.news');
  try {
    const cookie = await login();
    const page = await (await get('/admin/news/new', { cookie })).text();
    const r = await post('/admin/news/new', cookie, {
      _token: tokenOf(page), id: 'abcdefabcdef', title: 'T', date: '2026-01-01', slug: 't', html: '', action: 'save',
    });
    assert.equal(r.status, 502);
    assert.match(await r.text(), /This DSpace has no metadata field dspace.cms.news/);
  } finally {
    KNOWN_FIELDS.add('dspace.cms.news');
  }
});

test('news admin: a backend without the hidden field refuses to hide, nothing goes public', async () => {
  dspace.state.features = new Set(['administratorOf']);
  setSite({ 'dspace.cms.news': newsValues([item()]) });
  KNOWN_FIELDS.delete('dspace.cms.news-hidden');
  try {
    const cookie = await login();
    const token = tokenOf(await (await get('/admin/news', { cookie })).text());
    await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'pin' });
    assert.equal(JSON.parse(dspace.state.site.metadata['dspace.cms.news'][0].value).pinned, true, 'other saves work');
    await post('/admin/news', cookie, { _token: token, id: 'a1', action: 'hide' });
    assert.equal(JSON.parse(dspace.state.site.metadata['dspace.cms.news'][0].value).hidden, false, 'not hidden in public');
    assert.match(await (await get('/admin/news', { cookie })).text(), /dspace.cms.news-hidden/);
  } finally {
    KNOWN_FIELDS.add('dspace.cms.news-hidden');
  }
});

// ---- site texts -------------------------------------------------------------------

test('footer: the dspace-plain credit, and the dspace-iplweb one when configured (pl, en)', async () => {
  const plainLink = '<a href="https://github.com/iplweb/dspace-plain-frontend" rel="noopener">dspace-plain</a>';
  const iplwebLink = '<a href="https://dspace.iplweb.pl" rel="noopener">dspace-iplweb</a>';
  const lyrasis = '<a href="https://www.lyrasis.org/" rel="noopener">LYRASIS</a>';
  let page = await (await get('/')).text();
  assert.match(page, new RegExp(`${lyrasis}\\s*<span class="credit">with the ${plainLink} front end</span></p>`));
  assert.doesNotMatch(page, /dspace\.iplweb\.pl/);
  site.app.config.credits = { dspaceIplweb: true };
  try {
    setSite({});
    page = await (await get('/')).text();
    assert.match(page, new RegExp(`${lyrasis}\\s*<span class="credit">with ${iplwebLink} improvements and the ${plainLink} front end</span></p>`));
    page = await (await get('/', { lang: 'pl' })).text();
    assert.match(page, new RegExp(`<span class="credit">wraz z poprawkami ${iplwebLink} i front-endem ${plainLink}</span>`));
  } finally {
    delete site.app.config.credits;
    setSite({});
  }
  page = await (await get('/', { lang: 'pl' })).text();
  assert.match(page, new RegExp(`<span class="credit">wraz z front-endem ${plainLink}</span>`));
});

test('site texts: footer top text (reader language only) and bottom bar', async () => {
  setSite({ 'dspace.cms.footer': [{ value: '<p>Top PL</p>', language: 'pl' }] });
  let page = await (await get('/')).text();
  assert.doesNotMatch(page, /Top PL/, 'upstream rule: the reader\'s language only');
  assert.match(page, /<p class="copyright">/, 'the standard bar');
  assert.match((await (await get('/', { lang: 'pl' })).text()), /Top PL/);
  setSite({
    'dspace.cms.footer-bottom': [{ value: '<p>© {year} Uni</p><ul><li><a href="#cookie-settings">C</a></li><li><a href="/info/privacy">Privacy</a></li></ul>', language: 'pl' }],
  });
  page = await (await get('/', { lang: 'pl' })).text();
  assert.match(page, new RegExp(`<div class="footer-bottom cms"><p>© ${new Date().getFullYear()} Uni</p><ul><li><a href="/info/privacy">Privacy</a></li></ul></div>`));
  assert.doesNotMatch(page, /<p class="copyright">/, 'replaces the standard bar');
  page = await (await get('/')).text();
  assert.match(page, /<p class="copyright">/, 'English reader: no English, no language-less, no default-language (en) text');
  setSite({ 'dspace.cms.footer-bottom': [{ value: '<p>Any {year}</p>', language: null }] });
  assert.match(await (await get('/')).text(), /<div class="footer-bottom cms"><p>Any \d{4}<\/p><\/div>/);
});

test('site texts: privacy and agreement pages: Site text in the iplweb language order, else the built-in text', async () => {
  setSite({ 'dspace.cms.privacy-statement': [{ value: '<p>Privacy EN</p>', language: 'en' }] });
  assert.match(await (await get('/info/privacy', { lang: 'pl' })).text(), /Privacy EN/, 'falls back to the default language');
  assert.match(await (await get('/info/end-user-agreement')).text(), /By using this repository you agree/);
});

test('site texts admin: list, per-language save, standard bar, missing fields', async () => {
  dspace.state.features = new Set(['administratorOf', 'canSendFeedback']);
  setSite({
    'dspace.cms.footer': [{ value: '<p>EN</p>', language: 'en' }, { value: '<p>PL</p>', language: 'pl' }, { value: 'none', language: null }],
  });
  const cookie = await login();
  let page = await (await get('/admin/edit-cms-metadata', { cookie })).text();
  assert.match(page, /<h1>Site texts<\/h1>/);
  assert.match(page, /Bottom footer bar \(copyright and links\)/);
  assert.match(page, /en: set<\/span><span class="site-text-lang filled" title="set">pl: set/);
  assert.equal((await get('/admin/site-texts', { cookie })).headers.get('location'), '/admin/edit-cms-metadata');

  page = await (await get('/admin/edit-cms-metadata?field=dspace.cms.footer&lang=pl', { cookie })).text();
  assert.match(page, /<textarea id="html-editor-text" name="text"[^>]*>&lt;p&gt;PL&lt;\/p&gt;<\/textarea>/);
  const token = tokenOf(page);
  let r = await post('/admin/edit-cms-metadata?field=dspace.cms.footer&lang=pl', cookie, {
    _token: token, field: 'dspace.cms.footer', lang: 'pl', text: '<p onclick="x">Nowa</p>', action: 'save',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(dspace.state.patches.at(-1), [
    { op: 'remove', path: '/metadata/dspace.cms.footer' },
    { op: 'add', path: '/metadata/dspace.cms.footer/-', value: { value: '<p>EN</p>', language: 'en' } },
    { op: 'add', path: '/metadata/dspace.cms.footer/-', value: { value: '<p>Nowa</p>', language: 'pl' } },
  ], 'one value per UI language, the edited one replaced and sanitized, others kept (no-language dropped, as dspace-iplweb)');
  assert.match(await (await get('/', { lang: 'pl' })).text(), /<p>Nowa<\/p>/, 'caches invalidated');

  // emptying a language removes its value
  await post('/admin/edit-cms-metadata', cookie, { _token: token, field: 'dspace.cms.footer', lang: 'en', text: ' ', action: 'save' });
  assert.deepEqual(dspace.state.site.metadata['dspace.cms.footer'], [{ value: '<p>Nowa</p>', language: 'pl' }]);

  // the deposit licence is plain text (not sanitized)
  await post('/admin/edit-cms-metadata', cookie, { _token: token, field: 'dspace.cms.deposit-license', lang: 'en', text: 'A <b> licence\r\nline 2', action: 'save' });
  assert.deepEqual(dspace.state.site.metadata['dspace.cms.deposit-license'], [{ value: 'A <b> licence\nline 2', language: 'en' }]);

  // insert the standard bar: in the tab's language, confirmation when there is text
  r = await post('/admin/edit-cms-metadata', cookie, { _token: token, field: 'dspace.cms.footer-bottom', lang: 'pl', text: '', action: 'insert-default' });
  page = await r.text();
  assert.match(page, /&lt;a href=&quot;\/info\/privacy&quot;&gt;Polityka prywatności&lt;\/a&gt;/);
  assert.match(page, /\/info\/feedback/);
  r = await post('/admin/edit-cms-metadata', cookie, { _token: token, field: 'dspace.cms.footer-bottom', lang: 'pl', text: 'x', action: 'insert-default' });
  assert.match(await r.text(), /Replace the text in this language with the standard bar\?/);

  // a field this DSpace lacks
  KNOWN_FIELDS.delete('dspace.cms.footer-bottom');
  try {
    site.app.invalidate({ all: true });
    page = await (await get('/admin/edit-cms-metadata', { cookie })).text();
    assert.match(page, /not available: this DSpace has no such field/);
    r = await post('/admin/edit-cms-metadata', cookie, { _token: token, field: 'dspace.cms.footer-bottom', lang: 'en', text: '<p>x</p>', action: 'save' });
    assert.equal(r.status, 422);
    assert.match(await r.text(), /This DSpace has no metadata field dspace.cms.footer-bottom/);
  } finally {
    KNOWN_FIELDS.add('dspace.cms.footer-bottom');
    site.app.invalidate({ all: true });
  }
  assert.equal((await get('/admin/edit-cms-metadata?field=nope', { cookie })).status, 404);
});

// ---- robots.txt ---------------------------------------------------------------------

test('robots.txt: the standard rules while dspace.cms.robots is empty, else the administrators\' text', async () => {
  let r = await get('/robots.txt');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/plain/);
  assert.equal(r.headers.get('cache-control'), 'max-age=300');
  assert.equal(await r.text(),
    `User-agent: *\nDisallow: /search\nDisallow: /_plain/\nDisallow: /statistics/\n\nSitemap: ${dspace.rest}/sitemaps/sitemap_index.xml\n`);

  setSite({ 'dspace.cms.robots': [{ value: 'User-agent: *\r\nDisallow: /\r\n\r\nSitemap: {sitemap}\n\n', language: null }] });
  assert.equal(await (await get('/robots.txt')).text(),
    `User-agent: *\nDisallow: /\n\nSitemap: ${dspace.rest}/sitemaps/sitemap_index.xml\n`, '{sitemap} replaced, one final newline');

  setSite({ 'dspace.cms.robots': [{ value: 'Disallow: /x', language: 'pl' }] });
  assert.equal(await (await get('/robots.txt')).text(), 'Disallow: /x\n', 'a value with a language still counts');
  setSite({ 'dspace.cms.robots': [{ value: '  \n', language: null }] });
  assert.match(await (await get('/robots.txt')).text(), /^User-agent: \*\nDisallow: \/search\n/, 'blank: the standard rules');
});

test('robots.txt: the standard rules when the REST API does not answer', async () => {
  const config = {
    port: 0, host: '127.0.0.1', rest: 'http://127.0.0.1:9', publicRest: 'https://repo.example/server', siteName: 'T',
    languages: ['en'], colorScheme: 'light', cache: { max: 10, ttlMs: 1000, staleMs: 1000 }, sharedTtlMs: 1000,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../contrib/plugins/iplweb-site-texts/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/robots.txt`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /^User-agent: \*\nDisallow: \/search\n[\s\S]*\nSitemap: https:\/\/repo\.example\/server\/sitemaps\/sitemap_index\.xml\n$/);
  } finally {
    server.close();
  }
});

test('site texts admin: robots.txt is one text for all languages', async () => {
  dspace.state.features = new Set(['administratorOf']);
  setSite({ 'dspace.cms.robots': [{ value: 'Disallow: /old', language: null }] });
  const cookie = await login();
  let page = await (await get('/admin/edit-cms-metadata', { cookie })).text();
  assert.match(page, /robots\.txt \(rules for search engines\)/);
  assert.match(page, /all languages: set/);
  assert.match(page, /href="\/robots\.txt"/);

  page = await (await get('/admin/edit-cms-metadata?field=dspace.cms.robots&lang=pl', { cookie })).text();
  assert.match(page, /<textarea[^>]*name="text"[^>]*>Disallow: \/old<\/textarea>/);
  assert.doesNotMatch(page, /class="ui-tabs/, 'no language tabs');
  assert.match(page, /Disallow: \/statistics\/\n\nSitemap: \{sitemap\}/, 'the standard rules shown');
  const token = tokenOf(page);

  let r = await post('/admin/edit-cms-metadata', cookie, {
    _token: token, field: 'dspace.cms.robots', lang: 'pl', text: 'User-agent: *\r\nDisallow: /\r\n', action: 'save',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(dspace.state.site.metadata['dspace.cms.robots'], [{ value: 'User-agent: *\nDisallow: /', language: null }],
    'one value without a language, whatever tab was open');
  assert.equal(await (await get('/robots.txt')).text(), 'User-agent: *\nDisallow: /\n', 'caches invalidated');

  r = await post('/admin/edit-cms-metadata', cookie, { _token: token, field: 'dspace.cms.robots', lang: 'en', text: ' \n ', action: 'save' });
  assert.equal(r.status, 303);
  assert.equal(dspace.state.site.metadata['dspace.cms.robots'], undefined, 'emptied: the field removed');
  assert.match(await (await get('/robots.txt')).text(), /Disallow: \/search/);

  // not an administrator
  dspace.state.features = new Set();
  r = await post('/admin/edit-cms-metadata', cookie, { _token: token, field: 'dspace.cms.robots', lang: 'en', text: 'Disallow: /', action: 'save' });
  assert.equal(r.status, 403);
});

// ---- site/ directory -------------------------------------------------------------------

test('site/ directory: languages, logo, icons, banner, CSS, translations and texts', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'plain-site-'));
  for (const sub of ['branding', 'css', 'i18n', 'texts']) {
    mkdirSync(path.join(dir, sub));
  }
  writeFileSync(path.join(dir, 'branding', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 40"></svg>');
  writeFileSync(path.join(dir, 'branding', 'logo.png'), 'ignored: SVG wins');
  writeFileSync(path.join(dir, 'branding', 'favicon.ico'), Buffer.from([0, 0, 1, 0]));
  writeFileSync(path.join(dir, 'branding', 'banner.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
  writeFileSync(path.join(dir, 'css', 'b.css'), '.b-rule{color:blue}');
  writeFileSync(path.join(dir, 'css', 'a.css'), '.a-rule{color:red}');
  writeFileSync(path.join(dir, 'css', 'c.css.example'), '.example-rule{}');
  writeFileSync(path.join(dir, 'i18n', 'pl.json'), JSON.stringify({
    'home.title': 'Moje repozytorium', 'pagination.showing.detail': '{{ range }} z {{ total }}', 'plain:search': 'Znajdź',
    Author: 'Autor', 'Journal or book': 'Czasopismo albo książka',
  }));
  writeFileSync(path.join(dir, 'i18n', 'en.json'), '{broken');
  writeFileSync(path.join(dir, 'texts', 'privacy.pl.html'), '<p>Prywatność z pliku</p>');
  writeFileSync(path.join(dir, 'texts', 'other.pl.html'), '<p>ignored</p>');

  const saved = { ...process.env };
  Object.assign(process.env, { UI_LANGUAGES: 'en, PL, xx', UI_DEFAULT_LANGUAGE: 'pl', SITE_DIR: dir });
  const errors = [];
  const consoleError = console.error;
  const consoleLog = console.log;
  console.error = (...a) => errors.push(a.join(' '));
  console.log = () => {};
  let local;
  try {
    const config = {
      port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en'],
      colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 60000, inlineCss: true, pageSize: 10,
    };
    const app = createApp(config);
    for (const p of ['../src/layout/index.mjs', '../contrib/plugins/iplweb-site/index.mjs', '../plugins/home/index.mjs',
      '../plugins/info/index.mjs', '../contrib/plugins/iplweb-site-texts/index.mjs']) {
      await app.use(new URL(p, import.meta.url).href);
    }
    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    local = { app, server, base: `http://127.0.0.1:${server.address().port}`, config };
  } finally {
    console.error = consoleError;
    console.log = consoleLog;
    process.env = saved;
  }
  try {
    assert.deepEqual(local.config.languages, ['pl', 'en'], 'default first, unknown code left out');
    assert.ok(errors.some((e) => /unknown language "xx"/.test(e)));
    assert.ok(errors.some((e) => /en.json is not valid JSON/.test(e)));
    const g = (p, lang) => fetch(`${local.base}${p}`, { headers: lang ? { 'Accept-Language': lang } : {} });
    let page = await (await g('/')).text();
    assert.match(page, /<html lang="pl"/, 'the default language');
    assert.match(page, /<a class="brand" href="\/"><img class="site-logo" src="\/_plugin\/iplweb-site\/logo.svg\?v=[\w-]+" alt="T" width="200" height="40"><\/a>/);
    assert.match(page, /<link rel="icon" href="\/_plugin\/iplweb-site\/favicon.ico\?v=[\w-]+" sizes="any">/);
    assert.match(page, /\.home-hero\{background:[^}]*url\("\/_plugin\/iplweb-site\/banner.jpg\?v=/);
    assert.ok(page.indexOf('.a-rule') > 0 && page.indexOf('.a-rule') < page.indexOf('.b-rule'), 'CSS in name order');
    assert.doesNotMatch(page, /example-rule/);
    assert.match(page, /<title>Moje repozytorium \| T<\/title>/);
    assert.match(page, /placeholder="Znajdź"|aria-label="Znajdź"/, 'plain: keys');
    assert.equal((await g('/favicon.ico')).status, 200);
    assert.equal((await g('/_plugin/iplweb-site/logo.svg')).headers.get('content-type'), 'image/svg+xml');
    page = await (await g('/info/privacy', 'en')).text();
    assert.match(page, /Prywatność z pliku/, 'a language without its file shows the default language\'s file');
    page = await (await g('/info/privacy', 'pl')).text();
    assert.match(page, /Prywatność z pliku/);
    assert.doesNotMatch(await (await g('/')).text(), /rel="manifest"/, 'no PNG icon, no manifest');
    // submission form texts (the label is the key, as in Angular): the site's file over the catalogue, no fallback
    const pl = formTexts({ t: local.app.translator('pl') });
    assert.equal(pl('Author'), 'Autor');
    assert.equal(pl('Journal or book'), 'Czasopismo albo książka', 'the site file wins over dspace-iplweb\'s catalogue text');
    assert.equal(pl('Editor'), 'Redaktor', 'the catalogue under the site file');
    assert.equal(formTexts({ t: local.app.translator('en') })('Author'), 'Author', 'English: the REST text, not the Polish default');
  } finally {
    local.server.close();
  }
  assert.deepEqual(imageSize(Buffer.from('<svg width="120px" height="30"></svg>'), 'svg'), { w: 120, h: 30 });
  assert.equal(uiLanguages(''), null);
});
