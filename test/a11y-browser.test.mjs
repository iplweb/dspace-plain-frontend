// The accessibility audit's browser checks (tools/a11y/browser.py,
// docs/accessibility-audit.md) on pages made faulty on purpose: each check
// must find its fault, and must stay quiet on a page without it. Keeps the
// audit honest: a check that finds nothing is only worth something if it can
// find something.
//
// Only with A11Y_BROWSER=1 (it starts Chromium):
//   A11Y_BROWSER=1 node --test test/a11y-browser.test.mjs
// Needs uv and the browser, as `make a11y`.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { PYTHON_DEPS, readerBundle } from '../tools/a11y/audit.mjs';

const skip = process.env.A11Y_BROWSER === '1' ? false : 'A11Y_BROWSER=1 not set';

const GOOD = `<!doctype html><html lang="pl"><head><title>Dobra strona</title>
<style>a:focus-visible, button:focus-visible { outline: 3px solid #000; } a { display: inline-block; padding: 6px; }
  .card:focus-within { outline: 3px solid #000; } .card a:focus-visible { outline: none; }
  label { display: inline-block; padding: 6px; }</style></head><body>
<a href="#main">Przejdź do treści</a>
<header><nav aria-label="Menu"><a href="/a">Pierwszy</a> <a href="/b">Drugi</a></nav></header>
<main id="main"><h1>Tytuł</h1><h2>Część</h2><p>Tekst.</p><button type="button">Przycisk</button>
<article class="card"><h3><a class="card-link" href="/c">Karta, której fokus pokazuje ramka karty</a></h3></article>
<fieldset><legend>Pola wyboru w rzędzie</legend><label><input type="checkbox"> Jeden</label>
<label><input type="checkbox"> Dwa</label><label><input type="checkbox"> Trzy</label></fieldset></main>
</body></html>`;

const FAULTY = `<!doctype html><html lang="pl"><head><title>Zła strona</title>
<style>
  * { outline: none !important; }
  .wide { width: 900px; }
  .clip { height: 1.3em; overflow: hidden; width: 52em; }
</style></head><body>
<main>
<h2>Bez nagłówka pierwszego poziomu</h2><h4>Przeskok poziomu</h4>
<a href="/x">Link bez widocznego fokusu</a>
<div class="wide">Szeroki blok, który nie mieści się na telefonie</div>
<p class="clip">Tekst, który przy odstępach WCAG 1.4.12 przestaje się mieścić w pudełku.</p>
<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
<input id="trap" aria-label="Pułapka">
<a href="/y">Za pułapką</a>
<a href="/z"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt=""></a>
</main>
<script>document.getElementById('trap').addEventListener('keydown', (e) => { if (e.key === 'Tab') e.preventDefault(); });</script>
</body></html>`;

let server;
let base;
let out;

before(() => {
  if (skip) {
    return undefined;
  }
  out = mkdtempSync(path.join(tmpdir(), 'a11y-test-'));
  server = http.createServer((req, res) => {
    const body = req.url === '/faulty' ? FAULTY : req.url === '/good' ? GOOD : null;
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' }).end(body ?? 'not found');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    base = `http://127.0.0.1:${server.address().port}`;
    resolve();
  }));
});
after(() => {
  server?.close();
  if (out) {
    rmSync(out, { recursive: true, force: true });
  }
});

function browse(pages, variants) {
  return new Promise((resolve, reject) => {
    const child = spawn('uv', ['run', '--quiet', '--no-project', ...PYTHON_DEPS, 'python', '-I', 'tools/a11y/browser.py'], {
      cwd: new URL('..', import.meta.url), stdio: ['pipe', 'pipe', 'inherit'],
    });
    let text = '';
    child.stdout.on('data', (chunk) => {
      text += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0
      ? resolve(text.split('\n').filter(Boolean).map((l) => JSON.parse(l)))
      : reject(new Error(`browser.py exited with ${code}`))));
    child.stdin.end(JSON.stringify({ base, profile: 'test', pages, variants, out, reader: readerBundle() }));
  });
}

const rules = (r) => [...r.checks.map((c) => c.rule), ...r.axe.map((v) => v.id)];

test('every check finds its fault on a faulty page', { skip, timeout: 120000 }, async () => {
  const results = await browse([{ url: '/faulty', kind: '/faulty', auth: 'anonymous' }], ['light', 'mobile']);
  const light = results.find((r) => r.variant === 'light');
  const mobile = results.find((r) => r.variant === 'mobile');
  assert.equal(light.error, null);
  assert.equal(mobile.error, null);
  for (const rule of ['no-h1', 'heading-level-skipped', 'focus-not-visible', 'focus-trap', 'no-skip-link-first',
    'text-spacing-clipped', 'image-alt', 'reader-unnamed']) {
    assert.ok(rules(light).includes(rule), `${rule} in ${rules(light).join(', ')}`);
  }
  assert.ok(rules(mobile).includes('reflow-horizontal-scroll'), rules(mobile).join(', '));
  assert.ok(light.aria && light.tabOrder.length >= 2);
  // what the virtual screen reader said, top to bottom
  const speech = readFileSync(path.join(out, light.reader), 'utf8').split('\n');
  assert.ok(speech.includes('heading, Bez nagłówka pierwszego poziomu, level 2'), speech.join(' | '));
  assert.ok(speech.indexOf('link, Link bez widocznego fokusu') > speech.indexOf('heading, Przeskok poziomu, level 4'));
});

test('a good page gives no findings', { skip, timeout: 120000 }, async () => {
  const results = await browse([{ url: '/good', kind: '/good', auth: 'anonymous' }], ['light', 'dark', 'mobile']);
  for (const r of results) {
    assert.equal(r.error, null);
    assert.deepEqual(rules(r), [], `${r.variant}: ${rules(r).join(', ')}`);
  }
});
