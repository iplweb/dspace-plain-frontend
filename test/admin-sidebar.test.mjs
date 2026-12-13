// The admin sidebar (plugins/admin-menu) collapsed to a rail of icons. A closed
// <details> shows only its summary: without the rail rules the entries vanish
// and the header label spills out of the narrow strip. The first test reads the
// rules and the markup they rely on; the second opens the site in real browsers
// (test/e2e/admin_sidebar.py) in every bundled theme, light and dark.
//
// The browser test runs only with SIDEBAR_BROWSER=1 (needs uv and Playwright's
// browsers: `uv run --with playwright playwright install chromium firefox`):
//   SIDEBAR_BROWSER=1 node --test test/admin-sidebar.test.mjs
// Settings: SIDEBAR_BROWSERS=chromium,firefox, SIDEBAR_SHOTS=/dir (screenshots).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

import config from '../plain.config.mjs';
import { createServer } from '../src/core/server.mjs';
import { buildApp } from '../src/main.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const FEATURES = ['administratorOf', 'canSubmit', 'isCommunityAdmin', 'isCollectionAdmin', 'canEditItem', 'canManageGroups'];
const THEMES = ['plain', 'dspace', 'forest', 'iplweb'];

let dspace;
before(async () => {
  dspace = await fakeDSpace();
  dspace.state.person = structuredClone({ ...ANN, metadata: { ...ANN.metadata, 'dspace.agreements.end-user': [{ value: 'true' }] } });
  dspace.state.features = new Set(FEATURES);
});
after(() => dspace.close());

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

test('collapsed sidebar: rail rules in the CSS, icon and label in every entry', async () => {
  const css = await readFile(new URL('../plugins/admin-menu/sidebar.css', import.meta.url), 'utf8');
  const rail = css.slice(css.indexOf('@media (min-width: 801px)'));
  assert.ok(rail.length > 30, 'the rail rules are only for wide screens');
  assert.match(rail, /\.admin-sidebar:not\(\[open\]\)::details-content \{ content-visibility: visible; \}/); // entries shown
  assert.match(rail, /\.admin-sidebar:not\(\[open\]\) > summary, \.admin-sidebar:not\(\[open\]\) :is\(a, \.group summary\) \{ justify-content: center;[^}]*padding-left: 0; padding-right: 0;/);
  // labels hidden visually only: they stay the accessible names
  assert.match(rail, /\.admin-sidebar:not\(\[open\]\) \.label \{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset\(50%\);/);
  assert.doesNotMatch(rail, /\.label \{[^}]*display: none/);
  assert.match(rail, /\.admin-sidebar:not\(\[open\]\) \{ overflow-x: hidden;/);
  const js = await readFile(new URL('../plugins/admin-menu/sidebar.js', import.meta.url), 'utf8');
  assert.match(js, /entry\.title = entry\.querySelector\('\.label'\)/); // tooltips in the rail

  const site = await startSite('plain');
  try {
    const page = await (await fetch(`${site.base}/profile`, { headers: { Cookie: site.cookie } })).text();
    const sidebar = page.slice(page.indexOf('<details class="admin-sidebar"'), page.indexOf('</nav></details>'));
    assert.ok(sidebar.length > 100);
    const header = /<summary title="[^"]+"><span class="icon" aria-hidden="true">≡<\/span><span class="label">[^<]+<\/span><\/summary>/;
    assert.match(sidebar, header);
    // the first level (the rail shows it; the groups' sub-entries wait for the expanded sidebar)
    const nav = sidebar.slice(sidebar.indexOf('<nav')).replace(/<\/summary>\s*<ul>.*?<\/ul><\/details>/gs, '</summary></details>');
    const entries = [...nav.matchAll(/<(?:a [^>]*|summary)>(.*?)<\/(?:a|summary)>/g)].map((m) => m[1]);
    assert.ok(entries.length > 5, `entries: ${entries.length}`);
    for (const entry of entries) {
      assert.match(entry, /^<span class="icon" aria-hidden="true">[^<]+<\/span><span class="label">[^<]+<\/span>$/, entry);
    }
  } finally {
    site.close();
  }
});

const BROWSER = process.env.SIDEBAR_BROWSER === '1';

test('collapsed sidebar in real browsers: whole icons, centred, tooltips, expanding back', { skip: !BROWSER && 'SIDEBAR_BROWSER=1 not set' }, async (t) => {
  const sites = [];
  try {
    for (const theme of THEMES) {
      sites.push({ name: theme, ...await startSite(theme) });
    }
    // the iplweb theme's own layouts: the side header and the high-contrast set
    const { composeTheme } = await import('../contrib/themes/iplweb/engine/schemes.mjs');
    const { presetById } = await import('../contrib/themes/iplweb/engine/presets.mjs');
    const look = {
      'iplweb-side-night': { theme: composeTheme('sidebar', 'night') },
      'iplweb-accessible': { theme: presetById('accessible').theme },
    };
    for (const [name, preview] of Object.entries(look)) {
      sites.push({ name, ...await startSite('iplweb', (app) => {
        app.appearancePreview = () => ({ ...preview, mode: null, admin: true });
      }) });
    }
    const job = {
      sites: sites.map(({ name, base, cookie }) => ({ name, base, cookie })),
      browsers: (process.env.SIDEBAR_BROWSERS ?? 'chromium,firefox').split(',').map((s) => s.trim()).filter(Boolean),
      shots: process.env.SIDEBAR_SHOTS ?? null,
    };
    const results = await new Promise((resolve, reject) => {
      const child = spawn('uv', ['run', '--quiet', '--no-project', '--with', 'playwright', 'python', 'test/e2e/admin_sidebar.py'], {
        cwd: new URL('..', import.meta.url), stdio: ['pipe', 'pipe', 'inherit'],
      });
      let out = '';
      child.stdout.on('data', (chunk) => {
        out += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(`test/e2e/admin_sidebar.py exited with ${code}`));
          return;
        }
        resolve(out.split('\n').filter(Boolean).map((line) => JSON.parse(line)));
      });
      child.stdin.end(JSON.stringify(job));
    });
    assert.equal(results.length, job.sites.length * job.browsers.length * 2, 'every site, browser and scheme was checked');
    const problems = results.flatMap((r) => r.problems.map((p) => `${r.site} ${r.browser} ${r.mode}: ${p}`));
    for (const r of results) {
      t.diagnostic(`${r.site} ${r.browser} ${r.mode}: ${r.problems.length ? r.problems.join('; ') : 'ok'}`);
    }
    assert.deepEqual(problems, []);
  } finally {
    for (const site of sites) {
      site.close();
    }
  }
});
