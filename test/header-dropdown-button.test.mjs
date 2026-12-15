// A button inside a header drop-down keeps the button colours.
//
// The bug this guards against: on the APOŻ site the login menu's
// "Zaloguj za pomocą OIDC" (a.button.external-login) was navy text on its navy
// fill in light mode, so it could not be seen. Two rules painted it with a
// header or menu text colour: plain's ".site-header a" (outweighs ".button")
// and the iplweb theme's ".site-header .dropdown :is(label, p, a)".

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { LAYOUTS, PALETTES, composeTheme } from '../contrib/themes/iplweb/engine/schemes.mjs';
import { renderTheme } from '../contrib/themes/iplweb/render.mjs';

const LAYOUT_CSS = readFileSync(new URL('../src/layout/layout.css', import.meta.url), 'utf8');
const DSPACE_CSS = readFileSync(new URL('../themes/dspace/theme.css', import.meta.url), 'utf8');

/** [selector list, declarations] of every top-level and nested style rule. */
function rules(css) {
  const out = [];
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(flat); m; m = re.exec(flat)) {
    out.push([m[1].trim().replace(/^@[^{]*$/, ''), m[2]]);
  }
  return out;
}

const setsColor = (decls) => /(^|;)\s*color\s*:/.test(decls);

test('plain and the dspace theme give header buttons the button text colour', () => {
  for (const [name, css] of [['layout.css', LAYOUT_CSS], ['themes/dspace/theme.css', DSPACE_CSS]]) {
    const found = rules(css).find(([sel, decls]) => sel.split(',').some((s) => s.trim() === '.site-header a.button')
      && /color\s*:\s*var\(--primary-text\)/.test(decls));
    assert.ok(found, `${name}: no ".site-header a.button { color: var(--primary-text) }"`);
  }
});

test('iplweb: drop-down text colours leave buttons alone, in every layout × palette', () => {
  const bad = new Set();
  for (const layout of LAYOUTS) {
    for (const palette of PALETTES) {
      const { css } = renderTheme(composeTheme(layout.id, palette.id));
      for (const [sel, decls] of rules(css)) {
        if (!setsColor(decls) || !sel.includes('.dropdown')) {
          continue;
        }
        for (const one of sel.split(/,(?![^(]*\))/)) {
          // a link selector in a drop-down that does not exclude buttons
          if (/(\ba\b|:is\([^)]*\ba\b)/.test(one) && !one.includes(':not(.button)') && !one.includes('.button')) {
            bad.add(one.trim());
          }
        }
      }
    }
  }
  assert.deepEqual([...bad], []);
});
