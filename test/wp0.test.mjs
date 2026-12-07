// Shared prerequisites for plugins: sanitizer, static files, page scripts,
// object action slots, headerSearch, render.error hook, cache invalidation,
// HTML editor, retry after HTTP 429.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { createApi, rateLimitWait, retryAfterMs } from '../src/core/api.mjs';
import { createApp } from '../src/core/app.mjs';
import { html } from '../src/core/html.mjs';
import { createServer } from '../src/core/server.mjs';
import { htmlEditor, useHtmlEditor } from '../plugins/common/html-editor/index.mjs';
import { htmlToText, isSafeUrl, sanitizeHtml, sanitizeNewsHtml } from '../plugins/common/sanitize.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
before(async () => {
  dspace = await fakeDSpace();
});
after(() => dspace.close());

async function startSite(setup = () => {}, extra = {}) {
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 60000, inlineCss: true,
    pageSize: 10, plugins: [], ...extra,
  };
  const app = createApp(config);
  await app.use(new URL('../src/layout/index.mjs', import.meta.url).href);
  await setup(app);
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app, base, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}

// ---- sanitizer --------------------------------------------------------------

test('sanitizer drops scripts, handlers and unsafe URLs, keeps formatting', () => {
  assert.equal(sanitizeHtml('<p onclick="x()">Hi <b>there</b><script>alert(1)</script></p>'), '<p>Hi <b>there</b></p>');
  assert.equal(sanitizeHtml('<a href="javascript:alert(1)">x</a>'), '<a>x</a>');
  assert.equal(sanitizeHtml('<a href="jav&#x09;ascript:alert(1)">x</a>'), '<a>x</a>');
  assert.equal(sanitizeHtml('<a href="//evil.example/">x</a>'), '<a>x</a>');
  assert.equal(sanitizeHtml('<a href="https://ok.example/" target="_blank">x</a>'),
    '<a href="https://ok.example/" target="_blank" rel="noopener noreferrer">x</a>');
  assert.equal(sanitizeHtml('<img src="data:image/png;base64,AA" alt="a">'), '');
  assert.equal(sanitizeHtml('<img src="/x.png" alt="a" onerror="x()">'), '<img src="/x.png" alt="a">');
  assert.equal(sanitizeHtml('<iframe src="https://x"></iframe><style>p{}</style>ok'), 'ok');
  assert.equal(sanitizeHtml('<div class="jumbotron x-1" style="color:red">t</div>'), '<div class="jumbotron x-1">t</div>');
  assert.equal(sanitizeHtml('<custom-el>text</custom-el><!-- c -->'), 'text');
  assert.equal(sanitizeHtml('<p>open <b>bold'), '<p>open <b>bold</b></p>', 'well formed');
  assert.equal(sanitizeHtml('</div></div><p>x</p>'), '<p>x</p>', 'stray end tags cannot close the page');
  assert.equal(sanitizeHtml('a < b & c'), 'a &lt; b &amp; c');
  assert.equal(sanitizeHtml(null), '');
  assert.equal(sanitizeHtml('<td colspan="2x">a</td><th scope="row">b</th>'), '<td>a</td><th scope="row">b</th>');
});

test('sanitizer news profile: h1 becomes h2, no classes', () => {
  assert.equal(sanitizeNewsHtml('<h1 class="big">T</h1>'), '<h2>T</h2>');
  assert.equal(sanitizeHtml('<h1>T</h1>'), '<h1>T</h1>');
  assert.equal(isSafeUrl('mailto:a@b', 'link'), true);
  assert.equal(isSafeUrl('mailto:a@b', 'image'), false);
  assert.equal(htmlToText('<p>A&amp;B</p><script>x</script><p>C</p>'), 'A&B C');
});

// ---- static files and page scripts ------------------------------------------

test('app.asset serves files of a directory with types, compression and immutable versioned URLs', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'plain-asset-'));
  mkdirSync(path.join(dir, 'css'));
  writeFileSync(path.join(dir, 'css', 'a.css'), `body{color:red}${' '.repeat(2000)}`);
  writeFileSync(path.join(dir, 'font.woff2'), Buffer.from([1, 2, 3]));
  writeFileSync(path.join(dir, '.secret'), 'no');
  const site = await startSite((app) => {
    app.asset('/_plugin/t/', dir);
    app.route('/p', (ctx) => ({ title: 'p', body: html`<a id="u" href="${ctx.app.assetUrl('/_plugin/t/css/a.css')}">x</a>` }));
  });
  try {
    const page = await (await fetch(`${site.base}/p`)).text();
    const url = /id="u" href="([^"]+)"/.exec(page)[1];
    assert.match(url, /^\/_plugin\/t\/css\/a\.css\?v=[\w-]+$/);
    let r = await fetch(site.base + url, { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'text/css; charset=utf-8');
    assert.equal(r.headers.get('content-encoding'), 'br');
    assert.match(r.headers.get('cache-control'), /immutable/);
    assert.match(await r.text(), /^body\{color:red\}/);
    r = await fetch(`${site.base}/_plugin/t/css/a.css`);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=3600', 'unversioned: not immutable');
    await r.arrayBuffer();
    r = await fetch(`${site.base}/_plugin/t/font.woff2`, { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(r.headers.get('content-type'), 'font/woff2');
    assert.equal(r.headers.get('content-encoding'), null, 'fonts are not compressed again');
    assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [1, 2, 3]);
    for (const bad of ['/_plugin/t/.secret', '/_plugin/t/../wp0.test.mjs', '/_plugin/t/%2e%2e/x', '/_plugin/t/css']) {
      r = await fetch(site.base + bad);
      assert.equal(r.status, 404, bad);
      await r.arrayBuffer();
    }
  } finally {
    await site.close();
  }
});

test('page scripts and styles load only on the pages that ask for them', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'plain-page-'));
  writeFileSync(path.join(dir, 'big.js'), 'window.big = 1;');
  writeFileSync(path.join(dir, 'big.css'), '.big{}');
  const site = await startSite((app) => {
    app.pageScript('big', path.join(dir, 'big.js'));
    app.pageStyle('big', path.join(dir, 'big.css'));
    app.route('/plain', () => ({ title: 'a', body: 'a' }));
    app.route('/by-route', () => ({ title: 'b', body: 'b' }), { scripts: ['big'], styles: ['big'] });
    app.route('/by-page', () => ({ title: 'c', body: 'c', scripts: ['big'] }));
    app.route('/by-ctx', (ctx) => {
      ctx.useScript('big');
      ctx.useScript('big');
      return { title: 'd', body: 'd' };
    });
  });
  try {
    const get = async (p) => (await fetch(site.base + p)).text();
    assert.doesNotMatch(await get('/plain'), /_plain\/page\//);
    const byRoute = await get('/by-route');
    const js = /<script src="(\/_plain\/page\/big\.[\w-]+\.js)" defer><\/script>/.exec(byRoute)[1];
    assert.match(byRoute, /<link rel="stylesheet" href="\/_plain\/page\/big\.[\w-]+\.css">/);
    assert.match(await get('/by-page'), /_plain\/page\/big\.[\w-]+\.js/);
    assert.equal((await get('/by-ctx')).match(/_plain\/page\/big\./g).length, 1);
    const r = await fetch(site.base + js);
    assert.equal(r.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.match(r.headers.get('cache-control'), /immutable/);
    assert.equal(await r.text(), 'window.big = 1;');
  } finally {
    await site.close();
  }
});

// ---- slots, components, hooks ---------------------------------------------

test('titleRow shows object actions only when a plugin adds them; headerSearch is replaceable', async () => {
  const site = await startSite((app) => {
    app.route('/o', (ctx) => ({ title: 'o', body: ctx.c.titleRow(html`<h1>Obj</h1>`, 'item.actions', { id: 7 }) }));
  });
  const withActions = await startSite((app) => {
    app.slot('item.actions', (ctx, data) => html`<button id="share">${data.id}</button>`);
    app.component('headerSearch', (ctx) => html`<div id="qs">quick</div>`);
    app.route('/o', (ctx) => ({ title: 'o', body: ctx.c.titleRow(html`<h1>Obj</h1>`, 'item.actions', { id: 7 }) }));
  });
  try {
    const plain = await (await fetch(`${site.base}/o`)).text();
    assert.match(plain, /<main id="main" class="container">\s*<h1>Obj<\/h1>/);
    assert.doesNotMatch(plain, /class="title-row"/);
    assert.match(plain, /<form class="quick-search" action="\/search" role="search">/);
    const page = await (await fetch(`${withActions.base}/o`)).text();
    assert.match(page, /<div class="title-row"><h1>Obj<\/h1><div class="object-actions"><button id="share">7<\/button><\/div><\/div>/);
    assert.match(page, /<div id="qs">quick<\/div>/);
    assert.doesNotMatch(page, /class="quick-search"/);
  } finally {
    await site.close();
    await withActions.close();
  }
});

test('render.error hook sees unexpected page errors, not 404s', async () => {
  const seen = [];
  const site = await startSite((app) => {
    app.hook('render.error', ({ error, status, url }) => {
      seen.push([status, error.message, url.pathname]);
    });
    app.hook('render.error', () => {
      throw new Error('reporter broken'); // logged, does not break the page
    });
    app.route('/boom', () => {
      throw new Error('kaboom');
    });
  });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    let r = await fetch(`${site.base}/boom`);
    assert.equal(r.status, 500);
    await r.text();
    r = await fetch(`${site.base}/missing`);
    assert.equal(r.status, 404);
    await r.text();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    assert.deepEqual(seen, [[500, 'kaboom', '/boom']]);
    assert.ok(errors.some((args) => String(args[0]).includes('hook render.error failed')));
  } finally {
    console.error = original;
    await site.close();
  }
});

// ---- cache invalidation ------------------------------------------------------

test('app.invalidate purges cached pages and the shared Site entry', async () => {
  let title = 'One';
  dspace.on('GET /api/core/sites', () => ({ json: { _embedded: { sites: [{ uuid: 's', type: 'site', metadata: { 'dc.title': [{ value: title }] } }] } } }));
  const site = await startSite((app) => {
    app.route('/s', async (ctx) => {
      const r = await ctx.api.get('/api/core/sites?projection=allLanguages', ctx.shared);
      return { title: 's', body: html`<p id="t">${r.body._embedded.sites[0].metadata['dc.title'][0].value}</p>` };
    });
    app.route('/other', () => ({ title: 'x', body: html`<p id="n">${title}</p>` }));
  });
  const text = async (p) => /id="[tn]">([^<]*)/.exec(await (await fetch(site.base + p)).text())[1];
  site.app.invalidate({ site: true }); // the Site answer of earlier tests is in the shared cache
  try {
    assert.equal(await text('/s'), 'One');
    assert.equal(await text('/other'), 'One');
    title = 'Two';
    assert.equal(await text('/s'), 'One', 'cached');
    site.app.invalidate({ paths: ['/other/'] });
    assert.equal(await text('/other'), 'Two');
    assert.equal(await text('/s'), 'One', 'only the listed path');
    site.app.invalidate({ site: true });
    assert.equal(await text('/s'), 'Two', 'page cache and shared Site entry purged');
  } finally {
    dspace.on('GET /api/core/sites', () => ({ json: { _embedded: { sites: [{ uuid: 'site-1', type: 'site', metadata: {} }] } } }));
    await site.close();
  }
});

// ---- HTML editor -----------------------------------------------------------------

test('htmlEditor renders a textarea with preview and loads its script only on its page', async () => {
  const site = await startSite((app) => {
    useHtmlEditor(app);
    useHtmlEditor(app); // idempotent
    app.route('/edit', (ctx) => ({
      title: 'e',
      body: html`<form method="post">${htmlEditor(ctx, { name: 'text', value: '<p>Hi <script>x</script></p>', label: 'Text' })}</form>`,
    }));
    app.route('/other', () => ({ title: 'o', body: 'o' }));
  });
  try {
    const page = await (await fetch(`${site.base}/edit`, { headers: { 'Accept-Language': 'pl' } })).text();
    assert.match(page, /<label for="html-editor-text">Text<\/label>/);
    assert.match(page, /<textarea id="html-editor-text" name="text"[^>]*>&lt;p&gt;Hi &lt;script&gt;x&lt;\/script&gt;&lt;\/p&gt;<\/textarea>/);
    assert.match(page, /<summary>Podgląd<\/summary><div class="cms"><p>Hi <\/p><\/div>/);
    assert.match(page, /data-labels="[^"]*Pogrubienie/);
    assert.match(page, /<script src="\/_plain\/page\/html-editor\.[\w-]+\.js" defer>/);
    assert.match(page, /<link rel="stylesheet" href="\/_plain\/page\/html-editor\.[\w-]+\.css">/);
    assert.doesNotMatch(await (await fetch(`${site.base}/other`)).text(), /html-editor/);
  } finally {
    await site.close();
  }
});

// ---- retry after HTTP 429 -------------------------------------------------------

test('Retry-After parsing and wait limits', () => {
  const limits = { enabled: true, maxRetries: 2, maxWaitMs: 2000, totalWaitMs: 3000 };
  assert.equal(retryAfterMs('2'), 2000);
  assert.equal(retryAfterMs('Sun, 06 Nov 1994 08:49:39 GMT', Date.parse('Sun, 06 Nov 1994 08:49:37 GMT')), 2000);
  assert.equal(retryAfterMs('soon'), null);
  assert.equal(rateLimitWait(0, null, 0, limits, 0), 1000);
  assert.equal(rateLimitWait(1, null, 1000, limits, 0), 2000);
  assert.equal(rateLimitWait(1, null, 1500, limits, 0), null, 'over the total wait');
  assert.equal(rateLimitWait(2, null, 0, limits, 0), null, 'max retries');
  assert.equal(rateLimitWait(0, '5', 0, limits, 0), null, 'asks for longer than the page may wait');
  assert.equal(rateLimitWait(0, '1', 0, limits, 100), 1100);
  assert.equal(rateLimitWait(0, '0', 0, { ...limits, enabled: false }, 0), null);
});

test('GET requests are retried after 429, writes are not; a lasting 429 is not shared', async () => {
  let calls = 0;
  dspace.on('GET /api/t/limited', () => {
    calls += 1;
    return calls < 2 ? { status: 429, json: { message: 'slow down' }, headers: { 'Retry-After': '0' } } : { json: { ok: 1 } };
  });
  dspace.on('GET /api/t/always', () => ({ status: 429, json: {}, headers: { 'Retry-After': '0' } }));
  let posts = 0;
  dspace.on('POST /api/t/limited', () => {
    posts += 1;
    return { status: 429, json: {} };
  });
  const api = createApi({ rest: dspace.rest, rateLimitRetry: { maxRetries: 2, maxWaitMs: 1000, totalWaitMs: 2000 } });
  const r = await api.get('/api/t/limited');
  assert.equal(r.status, 200);
  assert.equal(calls, 2);
  const original = console.error;
  console.error = () => {};
  try {
    const shared = await createApi({ rest: dspace.rest, rateLimitRetry: { maxRetries: 1 } }).get('/api/t/always', { shared: 60000 });
    assert.equal(shared.status, 429);
  } finally {
    console.error = original;
  }
  dspace.on('GET /api/t/always', () => ({ json: { fine: true } }));
  const again = await createApi({ rest: dspace.rest }).get('/api/t/always', { shared: 60000 });
  assert.equal(again.status, 200, 'the 429 was not kept for everybody');
  const w = await api.post('/api/t/limited', {});
  assert.equal(w.status, 429);
  assert.equal(posts, 1);
});
