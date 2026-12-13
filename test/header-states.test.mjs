// The header's controls in every state (hover, keyboard focus, pressed).
//
// The bug this guards against: on the APOŻ site the theme's custom CSS painted
// the login menu as a navy button; the iplweb theme's hover rule for header
// links ("html[data-ap] .site-header :is(.main-nav > a, .menu > summary):hover",
// a link colour) weighed more, so under the mouse the button's text took the
// link colour on its navy fill: navy on navy in light mode, gold on blue in dark.
//
// Checked without a browser: the theme's state rules for header controls weigh
// less than a site's rule for one of them; the portal's login button weighs
// more than the theme's states; the contrast pairs cover the focus rings and
// the button's states, for every set and layout × palette. test/e2e/header_states.py
// measures the same in a browser.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { validatePortal } from '../contrib/plugins/iplweb-portal/config.mjs';
import { LAYOUTS, PALETTES, composeTheme } from '../contrib/themes/iplweb/engine/schemes.mjs';
import { contrastPairs, renderTheme } from '../contrib/themes/iplweb/render.mjs';

const PORTAL_CSS = readFileSync(new URL('../contrib/plugins/iplweb-portal/portal.css', import.meta.url), 'utf8');

/** Selectors of every style rule, also inside @media/@supports/@container, with their declarations. */
function rules(css) {
  const out = [];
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
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  return out;
}

/** Splits at top-level commas (not inside parentheses). */
function splitList(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0;
    if (text[i] === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out;
}

/** CSS specificity [ids, classes, elements] of one selector (:is/:not/:has: the heaviest argument, :where: none). */
export function specificity(selector) {
  const s = [0, 0, 0];
  const add = (x) => { s[0] += x[0]; s[1] += x[1]; s[2] += x[2]; };
  let rest = selector;
  // functional pseudo-classes first
  for (;;) {
    const m = /:(is|not|has|where|matches)\(/.exec(rest);
    if (!m) {
      break;
    }
    let depth = 1;
    let j = m.index + m[0].length;
    while (depth && j < rest.length) {
      depth += rest[j] === '(' ? 1 : rest[j] === ')' ? -1 : 0;
      j += 1;
    }
    const args = rest.slice(m.index + m[0].length, j - 1);
    if (m[1] !== 'where') {
      add(splitList(args).map((a) => specificity(a.replace(/^[>+~]\s*/, '')))
        .reduce((a, b) => (compare(a, b) >= 0 ? a : b), [0, 0, 0]));
    }
    rest = `${rest.slice(0, m.index)} ${rest.slice(j)}`;
  }
  rest = rest.replace(/\[[^\]]*\]/g, () => { s[1] += 1; return ' '; });
  rest = rest.replace(/::[\w-]+(\([^)]*\))?/g, () => { s[2] += 1; return ' '; });
  rest = rest.replace(/#[\w-]+/g, () => { s[0] += 1; return ' '; });
  rest = rest.replace(/\.[\w-]+/g, () => { s[1] += 1; return ' '; });
  rest = rest.replace(/:[\w-]+(\([^)]*\))?/g, () => { s[1] += 1; return ' '; });
  rest.replace(/(^|[\s>+~])([a-z][\w-]*)/gi, () => { s[2] += 1; return ' '; });
  return s;
}

function compare(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

test('specificity as browsers count it', () => {
  assert.deepEqual(specificity('html[data-ap] .site-header .login-menu > summary'), [0, 3, 2]);
  assert.deepEqual(specificity('html[data-ap] .site-header :is(.main-nav > a, .menu > summary):hover'), [0, 4, 2]);
  assert.deepEqual(specificity('html[data-ap] .site-header :where(.main-nav > a, .menu > summary):hover'), [0, 3, 1]);
  assert.deepEqual(specificity(':root .site-header .login-menu.portal-login-button > summary:hover'), [0, 5, 1]);
  assert.deepEqual(specificity('a::after'), [0, 0, 2]);
});

// what a site writes to restyle one header control (the APOŻ theme's custom CSS)
const SITE_RULE = 'html[data-ap] .site-header .login-menu > summary';

/** The theme's rules that colour a header control under the mouse, focused or pressed. */
function headerStateRules(css) {
  return rules(css).flatMap(([head, body]) => splitList(head)
    .filter((sel) => /\.site-header/.test(sel) && /:(hover|active|focus|focus-visible)\b/.test(sel) && !/\.menu ul|\.dropdown/.test(sel))
    .filter(() => /(^|;)\s*(color|background(-color)?)\s*:/.test(body))
    .map((sel) => sel));
}

/** Can the selector match the login menu's summary (in the header's tools, outside the menu bar)? */
function reachesLogin(sel) {
  const outside = sel.replace(/:(is|where|not|has)\((?:[^()]|\([^()]*\))*\)/g, '');
  return /summary/.test(sel) && !/\.main-nav/.test(outside);
}

test('the rule that coloured the APOŻ login button under the mouse is caught', () => {
  const before = 'html[data-ap] .site-header :is(.main-nav > a, .menu > summary):hover';
  assert.ok(reachesLogin(before) && compare(specificity(before), specificity(SITE_RULE)) > 0);
  assert.ok(!reachesLogin('html[data-ap-header="centered"] .site-header .main-nav :where(> a, .menu > summary):hover'));
});

test('iplweb: hover and pressed colours of header links weigh less than a site\'s rule for a header control', () => {
  const heavy = [];
  for (const layout of LAYOUTS) {
    for (const palette of PALETTES.slice(0, 2)) {
      const { css } = renderTheme(composeTheme(layout.id, palette.id));
      for (const sel of headerStateRules(css)) {
        if (reachesLogin(sel) && compare(specificity(sel), specificity(SITE_RULE)) >= 0) {
          heavy.push(`${layout.id}: ${sel} ${specificity(sel)}`);
        }
      }
    }
  }
  assert.deepEqual([...new Set(heavy)], []);
});

test('portal nav.login "button": its states outweigh the theme\'s header states', () => {
  const own = rules(PORTAL_CSS).flatMap(([head]) => splitList(head)).filter((s) => s.includes('.portal-login-button'));
  const hover = own.filter((s) => s.endsWith('summary:hover'));
  assert.equal(hover.length, 1);
  const { css } = renderTheme(composeTheme(LAYOUTS[0].id, PALETTES[0].id));
  for (const sel of headerStateRules(css)) {
    assert.ok(compare(specificity(hover[0]), specificity(sel)) > 0, `${hover[0]} vs ${sel}`);
  }
  // the colours: the theme's primary button states, plain's --primary elsewhere
  const body = rules(PORTAL_CSS).find(([head]) => head.includes('portal-login-button > summary:hover'))[1];
  assert.match(body, /background: var\(--ap-primary-hover, var\(--primary\)\)/);
  assert.match(body, /color: var\(--ap-primary-hover-text, var\(--primary-text\)\)/);
});

test('portal nav.login: "link" (default) or "button"', () => {
  assert.equal(validatePortal({ nav: {} }).config.nav.login, 'link');
  assert.equal(validatePortal({ nav: { login: 'button' } }).config.nav.login, 'button');
  const bad = validatePortal({ nav: { login: 'pill' } });
  assert.ok(bad.errors.some((e) => e.includes('nav.login')), bad.errors.join('; '));
});

test('contrast pairs cover focus rings and the header\'s button states in every layout × palette and mode', () => {
  const failures = [];
  const wanted = ['focus ring on the page', 'focus ring in the header', 'focus ring in drop-down menus',
    'header login button (portal nav.login "button") (hover)', 'header login button (portal nav.login "button") (active)',
    'utility bar buttons (hover)', 'utility bar focus ring', 'banner-coloured parts: focus ring (portal)'];
  for (const layout of LAYOUTS) {
    for (const palette of PALETTES) {
      const theme = composeTheme(layout.id, palette.id);
      for (const mode of ['light', 'dark']) {
        const pairs = contrastPairs(theme, mode);
        for (const what of wanted) {
          const p = pairs.find((x) => x.what === what);
          assert.ok(p, `${what} missing`);
          if (p.ratio < p.min) {
            failures.push(`${layout.id}/${palette.id}/${mode}: ${what} ${p.ratio.toFixed(2)}`);
          }
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('the focus ring is a solid colour, set per region (header, menus, footer)', () => {
  const { css } = renderTheme(composeTheme(LAYOUTS[0].id, PALETTES[0].id));
  assert.match(css, /--ap-focus: #[0-9a-f]{6};/i);
  assert.ok(css.includes('html[data-ap] .site-header { --ap-focus: var(--ap-focus-header); }'));
  assert.ok(css.includes('html[data-ap] .site-header :is(.menu ul, .dropdown) { --ap-focus: var(--ap-focus-nav); }'));
  assert.ok(css.includes('html[data-ap] .site-footer { --ap-focus: currentColor; }'));
});
