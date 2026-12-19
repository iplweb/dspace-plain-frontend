// plugins/accessibility: the head script that applies the settings before the
// first paint, the panel in plain's header and in iplweb-portal's utility bar
// (against the portal demo backend), the high-contrast colours of the stock
// themes (accessibility.css) and of the iplweb theme: AAA, 7:1 for text.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import vm from 'node:vm';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { FLAGS, HEAD_SCRIPT, statementUrl } from '../plugins/accessibility/index.mjs';
import { contrast } from '../contrib/themes/iplweb/engine/color.mjs';
import { presetById, PRESETS } from '../contrib/themes/iplweb/engine/presets.mjs';
import { LAYOUTS, withLayout } from '../contrib/themes/iplweb/engine/schemes.mjs';
import { contrastPairs, highContrastTheme, renderTheme } from '../contrib/themes/iplweb/render.mjs';
import { portalDemo } from './e2e/portal-demo.mjs';

/** Runs the head script against a fake <html>, storage and media queries; the attributes it sets. */
function runHead({ stored = {}, media = [], blocked = false } = {}) {
  const attrs = {};
  const DOMException = class extends Error {};
  const context = {
    DOMException,
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
    localStorage: {
      getItem: (k) => {
        if (blocked) throw new DOMException('blocked');
        return stored[k] ?? null;
      },
    },
    matchMedia: (q) => ({ matches: media.includes(q) }),
  };
  context.window = context;
  vm.runInNewContext(readFileSync(HEAD_SCRIPT, 'utf8'), context);
  return attrs;
}

test('head script: stored settings, the device\'s defaults, blocked or broken storage', () => {
  assert.deepEqual(runHead(), {});
  assert.deepEqual(runHead({ stored: { 'plain-text-size': '3', 'plain-a11y': '{"spacing":true,"font":true,"links":true,"left":true,"focus":true,"contrast":"high","motion":"reduce"}' } }), {
    'data-text-size': '3', 'data-contrast': 'high', 'data-a11y-motion': '',
    'data-a11y-spacing': '', 'data-a11y-font': '', 'data-a11y-left': '', 'data-a11y-links': '', 'data-a11y-focus': '',
  });
  // the device asks for more contrast and less motion: on until the visitor says otherwise
  const device = ['(prefers-contrast: more)', '(prefers-reduced-motion: reduce)'];
  assert.deepEqual(runHead({ media: device }), { 'data-contrast': 'high', 'data-a11y-motion': '' });
  assert.deepEqual(runHead({ media: device, stored: { 'plain-a11y': '{"contrast":"normal","motion":"normal"}' } }), {});
  assert.deepEqual(runHead({ blocked: true }), {});
  assert.deepEqual(runHead({ stored: { 'plain-a11y': '{not json' } }), {});
  assert.deepEqual(runHead({ stored: { 'plain-a11y': 'null' } }), {});
  // every on/off setting of the panel
  const all = Object.fromEntries(FLAGS.map((k) => [k, true]));
  assert.deepEqual(Object.keys(runHead({ stored: { 'plain-a11y': JSON.stringify(all) } })).sort(), FLAGS.map((k) => `data-a11y-${k}`).sort());
});

test('the statement link takes web and site addresses only', () => {
  assert.equal(statementUrl('https://example.edu.pl/deklaracja'), 'https://example.edu.pl/deklaracja');
  assert.equal(statementUrl(' /news/deklaracja-dostepnosci '), '/news/deklaracja-dostepnosci');
  for (const bad of ['', null, 'javascript:alert(1)', '//evil.example/x', 'deklaracja']) {
    assert.equal(statementUrl(bad), null, String(bad));
  }
});

// ---- pages ----------------------------------------------------------------
let dspace;
let root;
const servers = [];
before(async () => {
  dspace = await portalDemo();
  root = mkdtempSync(path.join(tmpdir(), 'a11y-'));
});
after(async () => {
  for (const s of servers) s.close();
  await dspace.close();
  rmSync(root, { recursive: true, force: true });
});

async function startSite({ portal = null, theme = null, colorScheme = 'auto', statement = '', facts = undefined, panel = true } = {}) {
  const dir = mkdtempSync(path.join(root, 'site-'));
  if (portal) {
    writeFileSync(path.join(dir, 'portal.json'), JSON.stringify(portal));
  }
  if (theme) {
    mkdirSync(path.join(dir, 'appearance'));
    writeFileSync(path.join(dir, 'appearance/theme.json'), JSON.stringify(theme));
  }
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'Repozytorium', languages: ['pl', 'en'],
    colorScheme, cache: { max: 0, ttlMs: 1, staleMs: 1 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false, siteDir: dir, publicUrl: 'https://repo.example.edu.pl',
    accessibility: { statementUrl: statement, ...(facts === undefined ? {} : { statement: facts }) },
  });
  const plugins = ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/home/index.mjs', '../plugins/info/index.mjs',
    ...(panel ? ['../plugins/accessibility/index.mjs'] : []),
    ...(portal ? ['../contrib/plugins/iplweb-portal/index.mjs'] : []),
    ...(theme ? ['../contrib/themes/iplweb/index.mjs'] : [])];
  for (const p of plugins) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
const page = async (base, url = '/') => (await fetch(`${base}${url}`)).text();
const panels = (text) => text.match(/<div class="a11y a11y-[a-z]+" data-a11y hidden>/g) ?? [];

test('the panel in plain\'s header: hidden until its script runs, controls without ids', async () => {
  const base = await startSite({ statement: '/news/deklaracja' });
  const text = await page(base);
  assert.deepEqual(panels(text), ['<div class="a11y a11y-header" data-a11y hidden>']);
  assert.ok(!text.includes('data-scheme-toggle'), 'the plain switch is replaced');
  assert.match(text, /<button type="button" class="scheme a11y-toggle" aria-expanded="false" title="Ułatwienia dostępu" aria-label="Ułatwienia dostępu">/);
  assert.match(text, /<form class="a11y-panel" hidden aria-label="Ułatwienia dostępu">/);
  assert.match(text, /<input type="radio" name="scheme" value="dark"> <span>Ciemne<\/span>/);
  assert.match(text, /<input type="checkbox" name="contrast"> <span>Wysoki kontrast<\/span>/);
  assert.match(text, /<input type="radio" name="size" value="1"> <span class="a11y-a" aria-hidden="true">A<\/span><span>112,5 %<\/span>/);
  for (const name of ['spacing', 'font', 'left', 'links', 'focus', 'motion']) {
    assert.match(text, new RegExp(`<input type="checkbox" name="${name}">`));
  }
  assert.match(text, /<a href="\/news\/deklaracja">Deklaracja dostępności<\/a>/);
  const head = /<script src="(\/_plain\/head\.[^"]+\.js)"><\/script>\n<\/head>/.exec(text);
  assert.ok(head, 'the head bundle, last in <head>');
  assert.match(await page(base, head[1]), /localStorage\.getItem\('plain-a11y'\)/, 'the head script');
  const panel = /<div class="a11y a11y-header"[\s\S]*?<\/form>/.exec(text)[0];
  assert.ok(!/\bid="/.test(panel), 'no ids: the portal copies the tools into its phone menu');
});

test('a fixed colour scheme: no light/dark choice in the panel; no statement link without the setting', async () => {
  const text = await page(await startSite({ colorScheme: 'light' }));
  assert.equal(panels(text).length, 1);
  assert.ok(!text.includes('name="scheme"'));
  assert.match(text, /name="contrast"/);
  assert.ok(!text.includes('Deklaracja dostępności'));
});

test('without the plugin the header keeps the light/dark switch', async () => {
  const text = await page(await startSite({ panel: false }));
  assert.equal(panels(text).length, 0);
  assert.match(text, /class="scheme" data-scheme-toggle/);
});

test('iplweb-portal: the panel in the utility bar instead of A+ and the light/dark button, also in the phone menu', async () => {
  const theme = { ...presetById('university').theme, home: { ...presetById('university').theme.home, banner: 'plain' } };
  const base = await startSite({ portal: { topbar: { links: [] }, nav: { phone: 'menu' } }, theme });
  const text = await page(base);
  assert.match(text, /<div class="portal-topbar[^"]* with-scheme">/);
  assert.ok(!text.includes('data-text-size-toggle'));
  assert.ok(!text.includes('data-scheme-toggle'));
  assert.ok(!text.includes('data-head-text-size'), 'the portal\'s own A+ script does nothing');
  // header, utility bar, phone menu
  assert.deepEqual(panels(text).sort(), ['<div class="a11y a11y-header" data-a11y hidden>', '<div class="a11y a11y-topbar" data-a11y hidden>', '<div class="a11y a11y-topbar" data-a11y hidden>']);
  assert.match(text, /class="portal-chip portal-round scheme a11y-toggle"/);
  // the iplweb theme's high contrast
  const css = /<link rel="stylesheet" id="ap-theme" href="([^"]+)">/.exec(text)[1];
  assert.match(await page(base, css), /html\[data-ap\]\[data-contrast="high"\]/);
});

// ---- colours --------------------------------------------------------------
/** The custom properties of each high-contrast block of accessibility.css: { light, dark (media), dark } */
function stockBlocks() {
  const css = readFileSync(new URL('../plugins/accessibility/accessibility.css', import.meta.url), 'utf8');
  const blocks = [...css.matchAll(/:root\[data-contrast="high"\]:not\(\[data-ap\]\)[^{\s]*\s*\{([^}]*)\}/g)].map((m) => Object.fromEntries(
    [...m[1].matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]),
  ));
  return blocks;
}

test('high contrast of the stock themes: AAA text, 3:1 for borders and focus, both modes', () => {
  const blocks = stockBlocks();
  assert.equal(blocks.length, 3, 'light, dark (device), dark (chosen)');
  assert.deepEqual(blocks[1], blocks[2], 'the two dark blocks are the same');
  const pairs = [
    ['text', '--text', '--bg'], ['text on cards', '--text', '--surface'], ['text on grey', '--text', '--muted-bg'],
    ['text on facets', '--text', '--light-bg'], ['headings', '--heading', '--bg'],
    ['muted text', '--muted', '--bg'], ['muted on cards', '--muted', '--surface'], ['muted on grey', '--muted', '--muted-bg'],
    ['links', '--link', '--bg'], ['links on cards', '--link', '--surface'], ['links on grey', '--link', '--muted-bg'],
    ['links (hover)', '--link-hover', '--bg'], ['buttons', '--primary-text', '--primary'], ['badges', '--accent-text', '--accent-bg'],
    ['marked text', '--text', '--mark'], ['header', '--header-text', '--header-bg'], ['header search', '--header-text', '--header-input-bg'],
    ['breadcrumbs', '--breadcrumb-link', '--breadcrumb-bg'], ['breadcrumbs (current)', '--breadcrumb-active', '--breadcrumb-bg'],
    ['footer', '--footer-text', '--footer-bg'], ['notices', '--alert-text', '--alert-bg'], ['secondary', '--secondary', '--bg'],
    ['form fields', '--text', '--input-bg'],
  ];
  const ui = [['borders', '--border', '--bg'], ['borders on cards', '--border', '--surface'], ['focus', '--focus', '--bg'],
    ['primary as a colour (bars, links)', '--primary', '--bg'], ['notice edge', '--alert-border', '--alert-bg']];
  for (const [mode, vars] of [['light', blocks[0]], ['dark', blocks[1]]]) {
    for (const [what, fg, bg, min] of [...pairs.map((p) => [...p, 7]), ...ui.map((p) => [...p, 3])]) {
      assert.ok(vars[fg] && vars[bg], `${mode}: ${fg} and ${bg} are set`);
      const ratio = contrast(vars[fg], vars[bg]);
      assert.ok(ratio >= min, `${mode}: ${what} ${ratio.toFixed(2)}:1 < ${min}:1`);
    }
  }
});

test('high contrast of the iplweb theme: every preset × layout, both modes, AAA text', () => {
  for (const preset of PRESETS) {
    for (const layout of LAYOUTS) {
      const theme = highContrastTheme(withLayout(preset.theme, layout));
      for (const mode of ['light', 'dark']) {
        for (const p of contrastPairs(theme, mode)) {
          const min = p.min >= 4.5 ? 7 : p.min;
          assert.ok(p.ratio >= min, `${preset.id} × ${layout.id}, ${mode}: ${p.what} ${p.ratio.toFixed(2)}:1 < ${min}:1`);
        }
      }
    }
  }
});

test('iplweb theme CSS: high contrast for each mode the theme shows, outranking its own', () => {
  const both = renderTheme(presetById('university').theme);
  assert.deepEqual(both.warnings, []);
  assert.match(both.css, /html\[data-ap\]\[data-contrast="high"\]:not\(\[data-scheme="dark"\]\):root \{/);
  assert.match(both.css, /html\[data-ap\]\[data-contrast="high"\]\[data-scheme="dark"\]:root \{/);
  const fixed = renderTheme({ ...presetById('university').theme, scheme: { default: 'light', toggle: false, alternate: {} } });
  assert.match(fixed.css, /html\[data-ap\]\[data-contrast="high"\]:root \{/);
  assert.ok(!fixed.css.includes('data-scheme="dark"'));
  // the theme's own colours are untouched by the high-contrast palette
  assert.equal(highContrastTheme(presetById('university').theme).highContrast, true);
  assert.equal(presetById('university').theme.highContrast, undefined);
});

test('/info/accessibility: the settings open in the page (the footer\'s link)', async () => {
  const base = await startSite();
  const text = await page(base, '/info/accessibility');
  assert.match(text, /<div class="a11y a11y-page" data-a11y hidden>\s*<form class="a11y-panel" aria-label="Ułatwienia dostępu">/);
  assert.ok(!/a11y-page[\s\S]*?a11y-toggle[\s\S]*?<\/form>/.test(/<div class="a11y a11y-page"[\s\S]*?<\/form>/.exec(text)[0]), 'no button in the page');
  assert.match(text, /<noscript><p>Te ustawienia wymagają JavaScriptu\./);
});

test('the built-in statement: its page, linked from the footer and the panel; without it, the URL or nothing', async () => {
  const facts = { entity: 'Akademia', contact: { email: 'dostepnosc@example.edu.pl' }, status: 'partial' };
  const base = await startSite({ facts, statement: '/news/deklaracja' });
  const text = await page(base, '/info/accessibility-statement');
  assert.match(text, /<h1>Deklaracja dostępności<\/h1>/);
  assert.match(text, /<span id="a11y-podmiot">Akademia<\/span>/);
  assert.match(text, /<a href="https:\/\/repo\.example\.edu\.pl\/" id="a11y-url">repo\.example\.edu\.pl<\/a>/);
  const home = await page(base, '/');
  assert.match(home, /<nav class="footer-links">\s*<a href="\/info\/accessibility-statement">Deklaracja dostępności<\/a>/, 'the footer');
  assert.match(home, /data-a11y-reset>Przywróć domyślne<\/button><a href="\/info\/accessibility-statement">Deklaracja dostępności<\/a>/, 'the panel: the built-in page wins over the URL');
  const elsewhere = await page(await startSite({ facts: null, statement: '/news/deklaracja' }), '/');
  assert.match(elsewhere, /<nav class="footer-links">\s*<a href="\/news\/deklaracja">Deklaracja dostępności<\/a>/);
  const none = await startSite({ facts: null });
  assert.ok(!(await page(none, '/')).includes('Deklaracja dostępności'));
  assert.equal((await fetch(`${none}/info/accessibility-statement`)).status, 404);
});
