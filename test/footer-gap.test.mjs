// A gap between the page and the footer. <main> is also a .container, and the
// core's ".container { padding: 0 1rem }" (a class) used to beat
// "main { padding-bottom }" (an element): on themes without a main.container
// rule of their own (plain, forest, iplweb) the last control of the page or its
// sidebar (the search settings' "results per page") lay on the footer.
// Checked here without a browser, on the stylesheets of every theme and every
// iplweb layout scheme: whatever sets main's bottom padding must outrank
// .container and leave at least MIN_REM; nothing may pull the footer up.
// test/e2e/footer_gap.py measures the same in a browser.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { LAYOUTS, PALETTES, composeTheme } from '../contrib/themes/iplweb/engine/schemes.mjs';
import { renderTheme } from '../contrib/themes/iplweb/render.mjs';

const MIN_REM = 1;
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const CORE = read('../src/layout/layout.css');
const THEMES = {
  plain: read('../themes/plain/theme.css'),
  dspace: read('../themes/dspace/theme.css'),
  forest: read('../contrib/themes/forest/theme.css'),
  portal: read('../contrib/plugins/iplweb-portal/portal.css'),
};

/** [selector, declarations] of every style rule, also inside @media/@supports/@container. */
function rules(css) {
  const out = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const walk = (s) => {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf('{', i);
      if (open < 0) {
        break;
      }
      const head = s.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < s.length && depth) {
        depth += s[j] === '{' ? 1 : s[j] === '}' ? -1 : 0;
        j += 1;
      }
      const body = s.slice(open + 1, j - 1);
      if (head.startsWith('@')) {
        if (!/^@(font-face|keyframes)/.test(head)) {
          walk(body);
        }
      } else {
        out.push([head, body]);
      }
      i = j;
    }
  };
  walk(text);
  return out;
}

/** The top or bottom value a rule body gives padding or margin (the last declaration wins), or null. */
function side(body, prop, edge) {
  let value = null;
  for (const decl of body.split(';')) {
    const [rawName, ...rest] = decl.split(':');
    const name = rawName.trim();
    const parts = rest.join(':').replace(/!important/, '').trim().split(/\s+(?![^(]*\))/);
    if (name === `${prop}-${edge}` || name === `${prop}-block-${edge === 'top' ? 'start' : 'end'}`) {
      value = parts[0];
    } else if (name === `${prop}-block`) {
      value = edge === 'top' ? parts[0] : parts[1] ?? parts[0];
    } else if (name === prop) {
      value = edge === 'top' || parts.length < 3 ? parts[0] : parts[2];
    }
  }
  return value;
}
const bottom = (body, prop) => side(body, prop, 'bottom');

/** A length in rem (px at 16 per rem); null for what cannot be read statically. */
function rem(value) {
  const m = /^(-?[\d.]+)(rem|px|em)?$/.exec(value ?? '');
  if (!m) {
    return null;
  }
  return m[2] === 'px' ? Number(m[1]) / 16 : Number(m[1]);
}

/** Selectors (of a list) whose subject is <main> itself. */
const mainSelectors = (head) => head.split(/,(?![^(]*\))/).map((s) => s.trim())
  .filter((s) => /(^|[\s>+~])main(\.[\w-]+|\[[^\]]*\]|:[\w-]+(\([^)]*\))?)*$/.test(s) || /(^|[\s>+~])\.container$/.test(s));

test('the top and bottom values of padding and margin shorthands', () => {
  assert.equal(bottom('padding: 1rem 12px', 'padding'), '1rem');
  assert.equal(bottom('padding: 0 1rem', 'padding'), '0');
  assert.equal(bottom('padding: 1rem 2rem 3rem', 'padding'), '3rem');
  assert.equal(bottom('padding: 1rem 2rem 3rem 4rem', 'padding'), '3rem');
  assert.equal(bottom('padding: 2rem', 'padding'), '2rem');
  assert.equal(bottom('padding: 1rem; padding-bottom: 4rem', 'padding'), '4rem');
  assert.equal(bottom('padding-block: 1rem 2rem', 'padding'), '2rem');
  assert.equal(side('margin: -1rem 0 0', 'margin', 'top'), '-1rem');
});

test('core: main.container keeps a bottom padding that outranks .container', () => {
  const winners = rules(CORE).filter(([head]) => head.split(',').map((s) => s.trim()).includes('main.container'));
  const pad = winners.map(([, body]) => rem(bottom(body, 'padding'))).filter((v) => v !== null);
  assert.ok(pad.length, 'layout.css: no main.container rule with padding-bottom');
  assert.ok(Math.min(...pad) >= MIN_REM, `layout.css: main.container padding-bottom ${pad} < ${MIN_REM}rem`);
});

/** Every rule of a sheet that sets main's bottom padding or the footer's top margin, checked. */
function check(name, css) {
  const problems = [];
  for (const [head, body] of rules(css)) {
    const subject = mainSelectors(head);
    const pad = bottom(body, 'padding');
    if (subject.length && pad !== null) {
      const onlyContainer = subject.every((s) => /\.container$/.test(s) && !/main/.test(s));
      const value = rem(pad);
      // .container alone ranks below the core's main.container: its padding does not reach <main>
      if (!onlyContainer && value !== null && value < MIN_REM && !/apd-page/.test(head)) {
        problems.push(`${name}: "${head}" sets main's bottom padding to ${pad}`);
      }
    }
    if (head.split(/,(?![^(]*\))/).some((sel) => /(^|[\s>])\.site-footer$/.test(sel.trim()))) {
      const top = rem(side(body, 'margin', 'top'));
      if (top !== null && top < 0) {
        problems.push(`${name}: "${head}" pulls the footer up (margin-top ${top}rem)`);
      }
    }
  }
  return problems;
}

test('themes: no rule drops main\'s bottom padding or pulls the footer up', () => {
  const problems = [check('layout.css', CORE)];
  for (const [name, css] of Object.entries(THEMES)) {
    problems.push(check(name, css));
  }
  for (const layout of LAYOUTS) {
    for (const palette of PALETTES.slice(0, 2)) {
      problems.push(check(`iplweb ${layout.id} × ${palette.id}`, renderTheme(composeTheme(layout.id, palette.id)).css));
    }
  }
  assert.deepEqual(problems.flat(), []);
});
