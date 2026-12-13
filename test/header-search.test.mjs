// The search field in the header keeps a usable width. The bar used to measure
// the window: with the admin sidebar open (15rem of a wide window) the links and
// tools kept their width and the search shrank to almost nothing. Now the header
// is a size container: when it is narrow the search gets a row of its own, and
// the search never goes below 12rem (the bar wraps instead). The first test reads
// the rules; the second opens the site in real browsers (test/e2e/header_search.py)
// in every bundled theme and the iplweb layouts with other headers.
//
// The browser test runs only with HEADER_BROWSER=1 (needs uv and Playwright's
// browsers: `uv run --with playwright playwright install chromium firefox`):
//   HEADER_BROWSER=1 node --test test/header-search.test.mjs
// Settings: HEADER_BROWSERS=chromium,firefox, HEADER_SHOTS=/dir (screenshots).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

import config from '../plain.config.mjs';
import { createServer } from '../src/core/server.mjs';
import { buildApp } from '../src/main.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('header search: a size container, a row of its own when narrow, never below 12rem', async () => {
  const css = await read('../src/layout/layout.css');
  assert.match(css, /\.bar \{ display: flex; flex-wrap: wrap;/);
  assert.match(css, /\.quick-search \{ flex: 1 1 12rem; min-width: min\(12rem, 100%\);/);
  assert.match(css, /\.site-header \{ container: site-header \/ inline-size; \}/);
  const narrow = css.slice(css.indexOf('@container site-header (max-width: 63rem)'));
  assert.ok(narrow.length > 30);
  assert.match(narrow.slice(0, narrow.indexOf('\n}')), /\.quick-search \{ order: 5; max-width: none; flex-basis: 100%; \}/);
  // the dspace theme's magnifier is narrow by design; the iplweb side header is a column
  assert.match(await read('../themes/dspace/theme.css'), /\.site-header \.quick-search \{ flex: 0 0 auto; min-width: 0;/);
  assert.match(await read('../contrib/themes/iplweb/layouts.mjs'), /\$\{H\('side'\)\} \.site-header \{ container-type: normal; \}/);
});

const BROWSER = process.env.HEADER_BROWSER === '1';
let dspace;
before(async () => {
  if (!BROWSER) {
    return;
  }
  dspace = await fakeDSpace();
  dspace.state.person = structuredClone({ ...ANN, metadata: { ...ANN.metadata, 'dspace.agreements.end-user': [{ value: 'true' }] } });
  dspace.state.features = new Set(['administratorOf', 'canSubmit', 'isCommunityAdmin', 'isCollectionAdmin', 'canEditItem']);
});
after(() => dspace?.close());

async function startSite(theme, setup = () => {}) {
  const app = await buildApp({ ...config, theme, rest: dspace.rest, publicRest: dspace.rest, cache: { max: 0 }, angularUrl: 'http://ng.example' });
  setup(app);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/profile' }),
  });
  assert.equal(response.status, 303);
  return { base, cookie: response.headers.get('set-cookie').split(';')[0], close: () => server.close() };
}

test('header search in real browsers: usable width, no overflow, with and without the admin sidebar', { skip: !BROWSER && 'HEADER_BROWSER=1 not set' }, async (t) => {
  const sites = [];
  try {
    const min = 192; // 12rem
    for (const theme of ['plain', 'forest', 'iplweb']) {
      sites.push({ name: theme, min, ...await startSite(theme) });
    }
    sites.push({ name: 'dspace', min: 30, ...await startSite('dspace') }); // a magnifier that opens on focus
    const { composeTheme } = await import('../contrib/themes/iplweb/engine/schemes.mjs');
    for (const layout of ['sidebar', 'campus', 'catalogue', 'bottom']) { // side, centred, classic, bottom headers
      sites.push({ name: `iplweb-${layout}`, min, ...await startSite('iplweb', (app) => {
        app.appearancePreview = () => ({ theme: composeTheme(layout, 'dspace'), mode: null, admin: true });
      }) });
    }
    const job = {
      sites: sites.map(({ name, base, cookie, min: m }) => ({ name, base, cookie, min: m })),
      browsers: (process.env.HEADER_BROWSERS ?? 'chromium,firefox').split(',').map((s) => s.trim()).filter(Boolean),
      shots: process.env.HEADER_SHOTS ?? null,
    };
    const results = await new Promise((resolve, reject) => {
      const child = spawn('uv', ['run', '--quiet', '--no-project', '--with', 'playwright', 'python', 'test/e2e/header_search.py'], {
        cwd: new URL('..', import.meta.url), stdio: ['pipe', 'pipe', 'inherit'],
      });
      let out = '';
      child.stdout.on('data', (chunk) => {
        out += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(`test/e2e/header_search.py exited with ${code}`));
          return;
        }
        resolve(out.split('\n').filter(Boolean).map((line) => JSON.parse(line)));
      });
      child.stdin.end(JSON.stringify(job));
    });
    assert.equal(results.length, job.sites.length * job.browsers.length * 5 * 3, 'every site, browser, width and state was checked');
    const problems = results.flatMap((r) => r.problems.map((p) => `${r.site} ${r.browser} ${r.width} ${r.state}: ${p}`));
    for (const r of results) {
      t.diagnostic(`${r.site} ${r.browser} ${r.width} ${r.state}: search ${r.search}px${r.problems.length ? `; ${r.problems.join('; ')}` : ''}`);
    }
    assert.deepEqual(problems, []);
  } finally {
    for (const site of sites) {
      site.close();
    }
  }
});
