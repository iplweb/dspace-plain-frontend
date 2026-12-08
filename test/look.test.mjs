// dspace-iplweb appearance (themes/iplweb): the engine ported from
// dspace-iplweb, the renderer (every ready-made set and every layout ×
// palette readable in light and dark), and the theme plugin against a fake
// DSpace — attributes on <html>, the hashed, precompressed stylesheet
// rendered once per published version, the seed theme, safe mode, the logo.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { FONTS } from '../contrib/themes/iplweb/engine/fonts.mjs';
import { PRESETS, presetById } from '../contrib/themes/iplweb/engine/presets.mjs';
import { LAYOUTS, PALETTES, composeTheme } from '../contrib/themes/iplweb/engine/schemes.mjs';
import { checkCustomCss } from '../contrib/themes/iplweb/engine/sanitize.mjs';
import { parseThemeJson, validateTheme } from '../contrib/themes/iplweb/engine/validate.mjs';
import { pageKind, withHtmlAttributes } from '../contrib/themes/iplweb/index.mjs';
import { contrastPairs, initialMode, renderTheme, renderedModes } from '../contrib/themes/iplweb/render.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

// ---- engine (ported verbatim from dspace-iplweb) ------------------------------

test('the engine has what dspace-iplweb offers: 16 sets, 13 layouts, 16 palettes, 22 bundled fonts', () => {
  assert.equal(PRESETS.length, 16);
  assert.equal(LAYOUTS.length, 13);
  assert.equal(PALETTES.length, 16);
  assert.equal(FONTS.filter((f) => f.pkg).length, 22);
});

test('validation: version 1 documents round-trip, bad values are replaced and reported', () => {
  const theme = presetById('avantgarde').theme;
  const again = parseThemeJson(JSON.stringify(theme));
  assert.deepEqual(again.errors, []);
  assert.deepEqual(again.theme, validateTheme(theme).theme);
  const bad = validateTheme({ ...theme, header: { ...theme.header, variant: 'sideways' }, colors: { ...theme.colors, text: 'red; x' } });
  assert.equal(bad.theme.header.variant, 'classic');
  assert.ok(bad.errors.length >= 1);
  assert.equal(parseThemeJson('{nope').theme, null);
});

test('custom CSS: no scripts, no foreign addresses unless allowed', () => {
  assert.equal(checkCustomCss('a { color: red }').ok, true);
  assert.equal(checkCustomCss('a { background: url(https://evil.example/x.png) }').ok, false);
  assert.equal(checkCustomCss('</style><script>').ok, false);
  const { theme, errors } = validateTheme({ ...presetById('dspace').theme, customCss: '@import url(https://x.example/a.css);' });
  assert.ok(errors.some((e) => e.startsWith('customCss:')));
  assert.ok(!renderTheme(theme).css.includes('x.example'));
  const own = validateTheme({ ...presetById('dspace').theme, customCss: '.x { color: red }' }).theme;
  assert.ok(renderTheme(own).css.includes('/* custom CSS */\n.x { color: red }'));
});

// ---- renderer ------------------------------------------------------------------

test('every ready-made set renders without contrast warnings in every rendered mode', () => {
  for (const preset of PRESETS) {
    const theme = validateTheme(preset.theme).theme;
    const { warnings, css, attrs } = renderTheme(theme);
    assert.deepEqual(warnings, [], preset.id);
    assert.equal(attrs['data-ap'], preset.id);
    assert.ok(css.includes('html[data-ap]:root'), preset.id);
  }
});

test('every layout × palette is readable in light and dark (plain markup pairs)', () => {
  const failures = [];
  for (const layout of LAYOUTS) {
    for (const palette of PALETTES) {
      const theme = composeTheme(layout.id, palette.id);
      for (const mode of ['light', 'dark']) {
        for (const p of contrastPairs(theme, mode)) {
          if (p.ratio < p.min) {
            failures.push(`${layout.id}/${palette.id}/${mode}: ${p.what} ${p.ratio.toFixed(2)}`);
          }
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('modes: both while visitors may switch or the device decides, else only the default', () => {
  const base = validateTheme(presetById('dspace').theme).theme;
  const t = (scheme, mode = 'light') => ({ ...base, mode, scheme: { ...base.scheme, ...scheme } });
  assert.deepEqual(renderedModes(t({ default: 'dark', toggle: false })), ['dark']);
  assert.deepEqual(renderedModes(t({ default: 'theme', toggle: true })), ['light', 'dark']);
  assert.deepEqual(renderedModes(t({ default: 'system', toggle: false }, 'dark')), ['dark', 'light']);
  assert.equal(initialMode(t({ default: 'system' }, 'dark')), 'dark');
  const system = renderTheme(t({ default: 'system', toggle: false })).css;
  assert.ok(system.includes('@media (prefers-color-scheme: dark)'));
  assert.ok(system.includes('html[data-ap][data-scheme="dark"]:root'));
  const fixed = renderTheme(t({ default: 'light', toggle: false }));
  assert.ok(!fixed.css.includes('data-scheme="dark"'));
  assert.equal('data-ap-toggle' in fixed.attrs, false);
});

test('only the selected variants are emitted, all scoped to html[data-ap…]', () => {
  const css = renderTheme(validateTheme(presetById('avantgarde').theme).theme).css;
  assert.ok(css.includes('html[data-ap-header="side"]'));
  assert.ok(!css.includes('html[data-ap-header="bottom"]'));
  const rules = css.replace(/@font-face\s*{[^}]*}/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const selector of rules.match(/(^|})\s*([^{}@]+){/g) ?? []) {
    const s = selector.replace(/^}?\s*/, '');
    if (/^(from|to|\d)/.test(s)) continue;
    assert.ok(s.includes('html[data-ap'), `unscoped rule: ${s}`);
  }
});

test('page kinds and <html> attributes', () => {
  assert.equal(pageKind('/'), 'home');
  assert.equal(pageKind('/search'), 'search');
  assert.equal(pageKind('/browse/author'), 'search');
  assert.equal(pageKind('/collections/abc'), 'search');
  assert.equal(pageKind('/items/abc'), 'item');
  assert.equal(pageKind('/entities/person/abc'), 'item');
  assert.equal(pageKind('/items/abc/edit'), 'other');
  assert.equal(withHtmlAttributes('<html lang="en" data-scheme="dark">', { a: 'x"y', b: '', 'data-scheme': 'light' }),
    '<html lang="en" a="x&#34;y" b data-scheme="light">');
});

// ---- the theme plugin ----------------------------------------------------------

let dspace;
let siteMetadata;
let siteDir;
before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/core/sites', () => ({ json: { _embedded: { sites: [{ uuid: 'site-1', type: 'site', metadata: siteMetadata }] } } }));
  siteDir = mkdtempSync(path.join(tmpdir(), 'look-'));
});
const servers = [];
after(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
  await dspace.close();
  rmSync(siteDir, { recursive: true, force: true });
});
beforeEach(() => {
  siteMetadata = {};
});

async function startSite(env = {}) {
  const saved = {};
  for (const [k, v] of Object.entries(env)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'auto', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false,
  });
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/home/index.mjs', '../contrib/themes/iplweb/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return { app, server, base: `http://127.0.0.1:${server.address().port}` };
}

const publish = (theme) => {
  siteMetadata = { 'dspace.cms.theme': [{ value: JSON.stringify(theme), language: null, place: 0 }] };
};

test('no published theme: plain\'s look, no attributes, no stylesheet link', async () => {
  const site = await startSite({ IPLWEB_SITE_DIR: siteDir });
  const page = await (await fetch(`${site.base}/`)).text();
  assert.ok(!/<html[^>]*data-ap/.test(page));
  assert.ok(!page.includes('/_plugin/iplweb/theme/'));
});

test('published theme: attributes, hashed precompressed stylesheet rendered once, fonts preloaded', async () => {
  publish(presetById('avantgarde').theme);
  const site = await startSite({ IPLWEB_SITE_DIR: siteDir });
  const page = await (await fetch(`${site.base}/`)).text();
  assert.match(page, /<html lang="en"[^>]* data-ap="avantgarde" data-ap-header="side"[^>]* data-ap-page="home">/);
  const url = /href="(\/_plugin\/iplweb\/theme\/[\w-]+\.css)"/.exec(page)[1];
  assert.match(page, /rel="preload" href="\/_plugin\/iplweb\/fonts\/files\/[\w-]+\.woff2\?v=[\w-]+" as="font"/);
  const second = await (await fetch(`${site.base}/search`)).text();
  assert.ok(second.includes(url), 'same version, same stylesheet');
  assert.ok(second.includes('data-ap-page="search"'));

  const br = await fetch(`${site.base}${url}`, { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(br.status, 200);
  assert.equal(br.headers.get('content-encoding'), 'br');
  assert.match(br.headers.get('cache-control'), /immutable/);
  const css = await br.text(); // fetch decompresses
  assert.ok(Number(br.headers.get('content-length')) < css.length / 3);
  assert.ok(css.includes('html[data-ap-header="side"]'));
  assert.ok(css.includes('@font-face'));
  const plain = await fetch(`${site.base}${url}`, { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(await plain.text(), css);
  assert.equal((await fetch(`${site.base}/_plugin/iplweb/theme/nope.css`)).status, 404);

  // a new version gets a new address; the old one is still served
  publish({ ...presetById('avantgarde').theme, name: 'Other' });
  const site2 = await startSite({ IPLWEB_SITE_DIR: siteDir });
  const page2 = await (await fetch(`${site2.base}/`)).text();
  const url2 = /href="(\/_plugin\/iplweb\/theme\/[\w-]+\.css)"/.exec(page2)[1];
  assert.notEqual(url2, url);
  // another process: the stylesheet is rendered from the published theme on demand
  assert.equal((await fetch(`${site.base}${url2}`)).status, 200);
});

test('seed theme while nothing is published; the published one wins', async () => {
  const dir = path.join(siteDir, 'seed');
  mkdirSync(path.join(dir, 'appearance'), { recursive: true });
  writeFileSync(path.join(dir, 'appearance/theme.json'), JSON.stringify(presetById('night').theme));
  const site = await startSite({ IPLWEB_SITE_DIR: dir });
  assert.ok((await (await fetch(`${site.base}/`)).text()).includes('data-ap="night"'));
  publish(presetById('library').theme);
  assert.ok((await (await fetch(`${site.base}/search`)).text()).includes('data-ap="library"'));
});

test('safe mode, the switch hidden when the theme has none, the logo from the site directory', async () => {
  const dir = path.join(siteDir, 'logo');
  mkdirSync(path.join(dir, 'branding'), { recursive: true });
  writeFileSync(path.join(dir, 'branding/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const theme = presetById('dspace').theme;
  publish({ ...theme, scheme: { ...theme.scheme, toggle: false, default: 'light' } });
  const site = await startSite({ IPLWEB_SITE_DIR: dir });
  const safe = await (await fetch(`${site.base}/?appearance=safe`)).text();
  assert.ok(!safe.includes('data-ap='));
  assert.ok(safe.includes('dspace-appearance-safe'));
  const page = await (await fetch(`${site.base}/`)).text();
  assert.ok(!page.includes('data-ap-toggle'));
  assert.ok(page.includes('d.removeAttribute("data-scheme")'));
  assert.match(page, /<a class="brand" href="\/"><img class="ap-logo" src="\/_plugin\/iplweb\/branding\/logo\.svg\?v=[\w-]+" alt="T"><\/a>/);
});
