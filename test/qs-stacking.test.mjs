// Quick-search results (contrib/plugins/iplweb-quick-search) open above
// everything. On the portal home page they used to open under the "Popular"
// chips and under the section below the banner: the banner painted its
// full-width background with box-shadow + clip-path, which clips whatever
// opens out of it, and the sections after it are stacking contexts painted
// later. Now the full-width background is a border image (nothing clipped),
// the banner's ring is a background of its own height, and while a panel is
// open its section of the page comes up (qs.css). The first test reads the
// rules; the second types into the fields in a real browser
// (test/e2e/qs_stacking.py): the home banner of the portal with the iplweb
// banner variants, the stock home search box and the header field in the
// bundled themes.
//
// The browser test runs only with QS_BROWSER=1 (needs uv and Playwright's
// chromium): QS_BROWSER=1 node --test test/qs-stacking.test.mjs
// QS_SHOTS=/dir keeps screenshots.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import config from '../plain.config.mjs';
import { presetById } from '../contrib/themes/iplweb/engine/presets.mjs';
import { createServer } from '../src/core/server.mjs';
import { buildApp } from '../src/main.mjs';
import { portalDemo } from './e2e/portal-demo.mjs';

const read = (p) => readFile(new URL(p, import.meta.url), 'utf8');

test('quick search: nothing clips an open panel, its section comes up', async () => {
  const layouts = await read('../contrib/themes/iplweb/layouts.mjs');
  const bleed = /const fullBleed = \(bg\) => `([^`]*)`/.exec(layouts)?.[1] ?? '';
  assert.match(bleed, /border-image: conic-gradient\(\$\{bg\} 0 0\) fill 0 \/ \/ 0 100vmax;/);
  assert.doesNotMatch(bleed, /clip-path/, 'the banner clips nothing');
  const portal = await read('../contrib/plugins/iplweb-portal/portal.css');
  const ring = portal.slice(portal.indexOf('.portal-hero::after {'), portal.indexOf('}', portal.indexOf('.portal-hero::after {')));
  assert.match(ring, /top: 0; bottom: 0;/, 'the ring is cut by its own box, not by the banner');
  const qs = await read('../contrib/plugins/iplweb-quick-search/qs.css');
  assert.match(qs, /main > :has\(\.qs-panel:not\(\[hidden\]\)\) \{ z-index: 18; \}/);
});

const BROWSER = process.env.QS_BROWSER === '1';
let dspace;
let root;
const servers = [];
before(async () => {
  if (BROWSER) {
    dspace = await portalDemo();
    root = mkdtempSync(path.join(tmpdir(), 'qs-stacking-'));
  }
});
after(async () => {
  for (const s of servers) s.close();
  await dspace?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

const PORTAL = {
  hero: { eyebrow: 'Repozytorium', title: 'Wiedza\nw otwartym dostępie', lead: 'Publikacje.' },
  popular: { source: 'manual', queries: ['ewakuacja', 'pożary lasów', 'blackout', 'ochrona ludności'] },
  stats: { counters: ['items', 'authors', 'fulltext'] },
  communities: true,
  recent: true,
};

async function startSite(theme, { portal = null, banner = null } = {}) {
  const dir = mkdtempSync(path.join(root, 'site-'));
  if (portal) {
    writeFileSync(path.join(dir, 'portal.json'), JSON.stringify(portal));
  }
  if (banner) {
    const preset = presetById('university').theme;
    mkdirSync(path.join(dir, 'appearance'));
    writeFileSync(path.join(dir, 'appearance/theme.json'), JSON.stringify({ ...preset, home: { ...preset.home, banner } }));
  }
  const app = await buildApp({
    ...config, theme, rest: dspace.rest, publicRest: dspace.rest, siteDir: dir, cache: { max: 0 }, cookieConsent: false,
    plugins: [...config.plugins, 'iplweb-quick-search', ...(portal ? ['iplweb-portal'] : [])],
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

test('quick search in a real browser: the panel is on top, under its field', { skip: !BROWSER && 'QS_BROWSER=1 not set' }, async (t) => {
  const HERO = '.portal-search input[name=query]';
  const HEADER = '.site-header .quick-search input';
  const sites = [];
  for (const banner of ['plain', 'image', 'split']) {
    sites.push({ name: `portal-${banner}`, base: await startSite('iplweb', { portal: PORTAL, banner }), path: '/', field: HERO });
  }
  for (const theme of ['plain', 'iplweb', 'dspace']) {
    const base = await startSite(theme);
    sites.push({ name: `${theme}-home`, base, path: '/', field: '.home-search input[name=query]' });
    sites.push({ name: `${theme}-header`, base, path: '/community-list', field: HEADER });
  }
  const job = { sites, shots: process.env.QS_SHOTS ?? null };
  const results = await new Promise((resolve, reject) => {
    const child = spawn('uv', ['run', '--quiet', '--no-project', '--with', 'playwright', 'python', 'test/e2e/qs_stacking.py'], {
      cwd: new URL('..', import.meta.url), stdio: ['pipe', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`test/e2e/qs_stacking.py exited with ${code}`));
        return;
      }
      resolve(out.split('\n').filter(Boolean).map((line) => JSON.parse(line)));
    });
    child.stdin.end(JSON.stringify(job));
  });
  assert.equal(results.length, sites.length * 3, 'every site and width was checked');
  for (const r of results) {
    t.diagnostic(`${r.site} ${r.width}: ${r.skipped ? 'field hidden at this width' : `panel ${JSON.stringify(r.box)}`}${r.problems.length ? `; ${r.problems.join('; ')}` : ''}`);
  }
  assert.ok(results.filter((r) => r.site.startsWith('portal-') && !r.skipped).length === 9, 'the banner field is checked at every width');
  assert.deepEqual(results.flatMap((r) => r.problems.map((p) => `${r.site} ${r.width}: ${p}`)), []);
});
