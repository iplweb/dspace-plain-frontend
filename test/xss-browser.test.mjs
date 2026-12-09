// XSS with poisoned data, checked in real browsers: the same proxy and site as
// test/xss-live.test.mjs, the crawler collects the pages (with reflected
// payloads in GET forms), and test/e2e/xss_browser.py opens each in Chromium
// and Firefox (Playwright, headless) with a trap for xss(n): it fires only if
// a payload actually ran (after the page's own scripts, hover/focus events and
// clicks on javascript: links). What the HTML detector cannot see (browser
// parsing quirks, scripts changing the page) shows up here.
//
// Only with XSS_BROWSER=1 (it is slow) and a backend that answers:
//   XSS_BROWSER=1 REST=http://localhost:8080/server node --test test/xss-browser.test.mjs
//   (make xss-browser REST=...)
//
// Needs uv (Playwright is fetched by `uv run --with playwright`) and its
// browsers (`uv run --with playwright playwright install chromium firefox`).
// Settings: XSS_BROWSER_PAGES (most pages per mode, default 150),
// XSS_BROWSERS=chromium,firefox, XSS_MODES=text,url, XSS_USER/XSS_PASSWORD
// (logged in), XSS_PLUGINS, XSS_REPORT (as in test/xss-live.test.mjs).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { writeFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

import config from '../plain.config.mjs';
import { createServer } from '../src/core/server.mjs';
import { buildApp } from '../src/main.mjs';
import { poisonProxy } from './helpers/poison-proxy.mjs';
import { crawl, pattern, REFLECTED_BASE } from './helpers/xss-crawl.mjs';

const REST = process.env.REST ?? config.rest;
let backendUp = false;
if (process.env.XSS_BROWSER === '1') {
  try {
    backendUp = (await fetch(`${REST}/api`, { signal: AbortSignal.timeout(3000) })).ok;
  } catch (error) {
    if (!(error instanceof TypeError || error.name === 'TimeoutError')) {
      throw error;
    }
  }
}
const skip = process.env.XSS_BROWSER !== '1' ? 'XSS_BROWSER=1 not set' : backendUp ? false : `backend ${REST} not available`;
const PAGES = Number(process.env.XSS_BROWSER_PAGES ?? 150);
const BROWSERS = (process.env.XSS_BROWSERS ?? 'chromium,firefox').split(',').map((s) => s.trim()).filter(Boolean);
const MODES = (process.env.XSS_MODES ?? 'text,url').split(',').map((s) => s.trim()).filter(Boolean);
const SEEDS = ['/', '/community-list', '/search', '/search?view=grid', '/search?query=a', '/browse/title', '/browse/author',
  '/browse/subject', '/statistics', '/news', '/login'];
const ADMIN_SEEDS = ['/mydspace', '/profile', '/admin/search', '/admin/workflow', '/processes', '/access-control/epeople',
  '/access-control/groups', '/admin/registries/metadata', '/admin/system-wide-alert', '/submit/select'];

let proxy;
let server;
let base;

before(async () => {
  if (skip) {
    return;
  }
  proxy = await poisonProxy(REST);
  const extra = (process.env.XSS_PLUGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const app = await buildApp({ ...config, plugins: [...config.plugins, ...extra], rest: proxy.rest, publicRest: proxy.rest, cache: { max: 0 } });
  server = createServer(app).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  await proxy?.close();
});

/** Runs the Playwright script on the pages; resolves to its result lines. */
function browse(urls, cookie) {
  return new Promise((resolve, reject) => {
    const child = spawn('uv', ['run', '--quiet', '--no-project', '--with', 'playwright', 'python', 'test/e2e/xss_browser.py'], {
      cwd: new URL('..', import.meta.url), stdio: ['pipe', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`test/e2e/xss_browser.py exited with ${code}`));
        return;
      }
      resolve(out.split('\n').filter(Boolean).map((line) => JSON.parse(line)));
    });
    child.stdin.end(JSON.stringify({ base, urls, cookie, browsers: BROWSERS }));
  });
}

async function login() {
  const response = await fetch(`${base}/login`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: process.env.XSS_USER, password: process.env.XSS_PASSWORD, next: '/' }),
  });
  assert.ok(response.status === 303 || response.status === 302, `login: ${response.status}`);
  return response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

const reports = [];

/** Per mode: crawl, open the HTML pages in the browsers, report what ran. */
async function check(t, label, seeds, cookie = '') {
  const found = [];
  for (const mode of MODES) {
    proxy.registry.mode = mode;
    const { pages, reflected } = await crawl({ base, seeds, cookie, maxPages: PAGES * 2, perPattern: 3 });
    const urls = [...new Set(pages.filter((p) => p.status === 200 && /html/.test(p.type) && !/ \[/.test(p.url)).map((p) => p.url))]
      .slice(0, PAGES);
    const results = await browse(urls, cookie);
    const ran = new Map(); // "browser source page" -> row
    for (const r of results) {
      for (const n of r.ran) {
        const source = n >= REFLECTED_BASE
          ? `reflected: ${reflected.get(n)?.url} ?${reflected.get(n)?.field}`
          : proxy.registry.get(n)?.where ?? `#${n}`;
        const where = pattern(new URL(r.url, 'http://x').pathname);
        const key = `${r.browser}|${source}|${where}`;
        const row = ran.get(key) ?? { browser: r.browser, source, where, example: r.url.slice(0, 200), count: 0 };
        row.count += 1;
        ran.set(key, row);
      }
    }
    const errors = results.filter((r) => r.error);
    const lines = [`## ${label}, payloads: ${mode}`, '',
      `${urls.length} pages × ${BROWSERS.join(', ')}; ${errors.length} could not be opened.`, ''];
    lines.push(...(ran.size ? [...ran.values()].map((r) => `- **ran in ${r.browser}** on \`${r.where}\` (${r.count}×), data: \`${r.source}\`, e.g. \`${r.example}\``)
      : ['Nothing ran.']), '');
    lines.push(...errors.slice(0, 20).map((e) => `- could not open \`${e.url.slice(0, 120)}\` in ${e.browser}: ${e.error}`), '');
    reports.push(lines.join('\n'));
    t.diagnostic(`${mode}: ${lines[2]}`);
    for (const r of ran.values()) {
      t.diagnostic(`${mode}: ran in ${r.browser} on ${r.where}: ${r.source} (${r.count}×)`);
      found.push(`${mode} ${r.browser}: ${r.where}: ${r.source}`);
    }
    assert.ok(urls.length > 0 && results.length === urls.length * BROWSERS.length, 'every page was opened in every browser');
  }
  assert.deepEqual(found, []);
}

test('the trap catches payloads that run (a page made vulnerable on purpose)', { skip: process.env.XSS_BROWSER === '1' ? false : skip }, async () => {
  const VULNERABLE = `<!doctype html><title>x</title><img src=x onerror=xss(1)><div onmouseover="xss(2)">hover</div>
<a href="javascript:xss(3)//">link</a><input onfocus="xss(4)"><svg><animate onbegin="xss(5)" attributeName=x dur=1s></svg>
<div id=late></div><script>document.getElementById('late').innerHTML = '<img src=y onerror=xss(6)>';</script>
<p>text xss(7) is only text</p>`;
  const page = http.createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html' }).end(VULNERABLE));
  await new Promise((r) => page.listen(0, '127.0.0.1', r));
  const saved = base;
  base = `http://127.0.0.1:${page.address().port}`;
  try {
    const results = await browse(['/']);
    assert.equal(results.length, BROWSERS.length);
    for (const r of results) {
      assert.equal(r.error, null, r.browser);
      assert.deepEqual(r.ran, [1, 2, 3, 4, 5, 6], r.browser);
    }
  } finally {
    base = saved;
    page.close();
  }
});

test('anonymous: no poisoned data runs in a browser', { skip, timeout: 60 * 60000 }, async (t) => {
  await check(t, 'Anonymous', SEEDS);
});

const loggedIn = process.env.XSS_USER && process.env.XSS_PASSWORD ? skip : 'XSS_USER / XSS_PASSWORD not set';
test('logged in: no poisoned data runs in a browser', { skip: loggedIn, timeout: 60 * 60000 }, async (t) => {
  await check(t, 'Logged in', [...SEEDS, ...ADMIN_SEEDS], await login());
});

after(async () => {
  if (process.env.XSS_REPORT && reports.length) {
    await writeFile(process.env.XSS_REPORT, `# XSS with poisoned data, in browsers\n\nREST: ${REST}\n\n${reports.join('\n')}`);
  }
});
