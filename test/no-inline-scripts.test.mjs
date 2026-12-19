// Pages have no inline executable <script>: browser scripts come from files
// (app.script, app.pageScript, app.headScript), so the Content-Security-Policy
// is script-src 'self' without hashes and a <script> that gets into a page is
// blocked. Every plugin of the default configuration, the iplweb theme
// (also ?appearance=safe) and iplweb-portal, with and without the
// accessibility panel, against the portal demo backend.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import config, { DEFAULT_PLUGINS } from '../plain.config.mjs';
import { createServer } from '../src/core/server.mjs';
import { buildApp } from '../src/main.mjs';
import { parseDirectives } from '../plugins/ops/csp.mjs';
import { presetById } from '../contrib/themes/iplweb/engine/presets.mjs';
import { ANN, PASSWORD } from './helpers/fake-dspace.mjs';
import { ITEMS, portalDemo } from './e2e/portal-demo.mjs';

const EXECUTABLE = /^(|text\/javascript|application\/javascript|module)$/i;

/** The inline <script> elements of a page that a browser would run. */
function inlineScripts(page) {
  return [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs))
    .filter(([, attrs]) => EXECUTABLE.test((/\btype\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '').trim()))
    .map(([tag]) => tag.slice(0, 120));
}

test('what counts as an inline script', () => {
  assert.deepEqual(inlineScripts('<script src="/a.js"></script><script type="application/ld+json">{}</script><script type="speculationrules">{}</script>'), []);
  assert.equal(inlineScripts('<script>x()</script><script type="module">y()</script><script type="text/javascript">z()</script>').length, 3);
});

let dspace;
let root;
const servers = [];
before(async () => {
  dspace = await portalDemo();
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['administratorOf']);
  dspace.on('GET /api/system/systemwidealerts', () => ({ json: { _embedded: { systemwidealerts: [] } } }));
  root = mkdtempSync(path.join(tmpdir(), 'no-inline-'));
});
after(async () => {
  for (const s of servers) {
    s.closeAllConnections?.();
    s.close();
  }
  await dspace.close();
  rmSync(root, { recursive: true, force: true });
});

async function startSite({ plugins = DEFAULT_PLUGINS, theme = null, portal = null, instantNav = 'prefetch' } = {}) {
  const dir = mkdtempSync(path.join(root, 'site-'));
  if (portal) {
    writeFileSync(path.join(dir, 'portal.json'), JSON.stringify(portal));
  }
  if (theme) {
    mkdirSync(path.join(dir, 'appearance'));
    writeFileSync(path.join(dir, 'appearance/theme.json'), JSON.stringify(theme));
  }
  const app = await buildApp({
    ...config, rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'], colorScheme: 'auto',
    cache: { max: 0, ttlMs: 1, staleMs: 1 }, sharedTtlMs: 1, siteDir: dir, endUserAgreement: false, instantNav,
    plugins: [...plugins, ...(portal ? ['iplweb-portal'] : [])], theme: theme ? 'iplweb' : null,
  });
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

async function login(base) {
  const r = await fetch(`${base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303, 'logged in');
  return r.headers.get('set-cookie').split(';')[0];
}

/** Fetches the pages; each must have no inline script and no script hash in its CSP. */
async function check(base, paths, cookie = null) {
  const policies = [];
  for (const url of paths) {
    const r = await fetch(`${base}${url}`, { redirect: 'manual', headers: { 'Accept-Language': 'en', ...(cookie ? { Cookie: cookie } : {}) } });
    assert.equal(r.status, 200, `${url}: ${r.status}`);
    const page = await r.text();
    assert.deepEqual(inlineScripts(page), [], `${url}: inline scripts`);
    assert.match(page, /<script src="\/_plain\/head\.[\w-]+\.js"><\/script>\n<\/head>/, `${url}: the head bundle, last in <head>`);
    const csp = r.headers.get('content-security-policy');
    assert.ok(csp, `${url}: a CSP`);
    const scripts = parseDirectives(csp)['script-src'];
    assert.ok(!scripts.some((s) => /sha\d+-|nonce-|'unsafe-inline'/.test(s)), `${url}: script-src ${scripts.join(' ')}`);
    policies.push({ url, page, scripts });
  }
  return policies;
}

test('default plugins: home, item, search, settings page, admin page; prefetch rules by keyword only', async () => {
  const base = await startSite();
  const pages = await check(base, ['/', `/items/${ITEMS[0].uuid}`, '/search?query=ewakuacja', '/info/accessibility']);
  for (const { url, page, scripts } of pages) {
    assert.match(page, /<script type="speculationrules">/, url);
    assert.deepEqual(scripts, ["'self'", "'inline-speculation-rules'"], url);
  }
  const [admin] = await check(base, ['/admin/system-wide-alert'], await login(base));
  assert.match(admin.page, /<input type="hidden" name="tz" id="f-tz"/);
  assert.match(admin.page, /<script src="\/_plain\/page\/admin-alert-time\.[\w-]+\.js" defer><\/script>/, 'its page script');
});

test('iplweb theme and portal: themed page, safe mode, the designer\'s colours; swap mode', async () => {
  const base = await startSite({ theme: presetById('university').theme, portal: { topbar: { links: [] } }, instantNav: 'swap' });
  const [home, safe] = await check(base, ['/', '/?appearance=safe', `/items/${ITEMS[0].uuid}`]);
  assert.match(home.page, /<link rel="stylesheet" id="ap-theme" href="[^"]+">\n<script src="\/_plain\/head\./);
  assert.match(home.page, /<html[^>]* data-head-ap[ >]/);
  assert.match(safe.page, /<html[^>]* data-head-ap-safe[ >]/);
  assert.deepEqual(home.scripts, ["'self'"]);
});

test('without the accessibility panel: the portal\'s A+ and the light/dark choice of /info/accessibility', async () => {
  const base = await startSite({
    plugins: DEFAULT_PLUGINS.filter((p) => p !== 'accessibility'), portal: { topbar: { links: [], textSize: true } }, instantNav: 'off',
  });
  const [home, info] = await check(base, ['/', '/info/accessibility']);
  assert.match(home.page, /<html data-head-text-size /);
  assert.match(info.page, /<fieldset class="a11y-scheme">/);
  assert.match(info.page, /<script src="\/_plain\/page\/info-scheme\.[\w-]+\.js" defer><\/script>/, 'its page script');
  assert.deepEqual(home.scripts, ["'self'"]);
});
