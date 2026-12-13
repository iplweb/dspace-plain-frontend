// The full item page (/items/<id>/full): a table of field name | value | language.
// The core gives every table.meta cell overflow-wrap: anywhere; in an automatic table
// layout that makes each cell's min-content width one character, and a long value
// (an abstract) squeezed the field-name column to ~3 characters a line
// ("dc.c / ontr / ibut / or.a / uth / or"). plugins/item/item.css keeps the field
// name on one line on wide screens and stacks name above value on narrow ones.
// Checked here without a browser, on the item stylesheet, the core and every theme
// and iplweb layout scheme: the field name must not wrap on a wide screen, nothing
// may make it wrap again (or fix the table layout), and the value must be allowed
// to wrap (long URLs). test/e2e/full_record.py measures the same in a browser.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { LAYOUTS, PALETTES, composeTheme } from '../contrib/themes/iplweb/engine/schemes.mjs';
import { renderTheme } from '../contrib/themes/iplweb/render.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const ITEM = read('../plugins/item/item.css');
const SHEETS = {
  'layout.css': read('../src/layout/layout.css'),
  'ui.css': read('../src/ui/ui.css'),
  plain: read('../themes/plain/theme.css'),
  dspace: read('../themes/dspace/theme.css'),
  forest: read('../contrib/themes/forest/theme.css'),
  portal: read('../contrib/plugins/iplweb-portal/portal.css'),
};

/** { media, selector, body } of every style rule; media: the enclosing @media conditions, joined. */
function rules(css) {
  const out = [];
  const walk = (s, media) => {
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
          walk(body, [media, head].filter(Boolean).join(' '));
        }
      } else {
        for (const selector of head.split(/,(?![^(]*\))/)) {
          out.push({ media, selector: selector.trim(), body });
        }
      }
      i = j;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''), '');
  return out;
}

/** The value a rule body gives a property (the last declaration wins), or null. */
function prop(body, name) {
  let value = null;
  for (const decl of body.split(';')) {
    const [raw, ...rest] = decl.split(':');
    if (raw.trim() === name) {
      value = rest.join(':').replace(/!important/, '').trim();
    }
  }
  return value;
}

/** Only on narrow screens (a max-width media query of 600px or less). */
const narrow = (media) => {
  const m = /max-width:\s*([\d.]+)(px|rem|em)/.exec(media);
  return Boolean(m) && (m[2] === 'px' ? Number(m[1]) : Number(m[1]) * 16) <= 600;
};
/** Applies on a wide screen (1024px and up): no media query, or one that does not exclude it. */
const wide = (media) => !media || (!/max-width/.test(media) && !/print/.test(media));

/** The selector's subject is the field-name cell (or every cell) of the full-record table. */
const fieldCell = (sel) => /(td\.field-name|\.field-name|full-meta td(:first-child|:nth-child\(1\))?)$/.test(sel)
  && /(full-meta|field-name)/.test(sel);
const fullTable = (sel) => /table\.full-meta$|\.full-meta$/.test(sel);

test('the selector and media helpers', () => {
  assert.ok(fieldCell('table.full-meta td.field-name'));
  assert.ok(fieldCell('.item-page.full .field-name'));
  assert.ok(fieldCell('table.full-meta td'));
  assert.ok(!fieldCell('table.full-meta td:nth-child(2)'));
  assert.ok(!fieldCell('table.meta td'));
  assert.ok(narrow('@media (max-width: 600px)'));
  assert.ok(!narrow('@media (max-width: 800px)'));
  assert.ok(wide('') && wide('@media (min-width: 1200px)') && !wide('@media (max-width: 600px)'));
  assert.equal(prop('width: 1%; white-space: nowrap', 'white-space'), 'nowrap');
});

test('item.css: the field name stays on one line on a wide screen, the value wraps', () => {
  const all = rules(ITEM);
  const key = all.filter((r) => wide(r.media) && /full-meta td\.field-name$/.test(r.selector));
  assert.ok(key.some((r) => prop(r.body, 'white-space') === 'nowrap'), 'no "white-space: nowrap" on the field-name cell');
  assert.ok(key.some((r) => prop(r.body, 'width') === '1%'), 'the field-name column is not shrunk to its content (width: 1%)');
  const value = all.filter((r) => wide(r.media) && /full-meta td:nth-child\(2\)$/.test(r.selector));
  assert.ok(value.some((r) => prop(r.body, 'overflow-wrap') === 'anywhere'), 'the value cell must wrap long URLs');
  const lang = all.filter((r) => wide(r.media) && /full-meta td:(nth-child\(3\)|last-child)$/.test(r.selector));
  assert.ok(lang.some((r) => prop(r.body, 'white-space') === 'nowrap' && prop(r.body, 'width') === '1%'), 'the language column is not compact');
  assert.ok(!all.some((r) => fullTable(r.selector) && prop(r.body, 'table-layout') === 'fixed'), 'a fixed table layout ignores content widths');
});

test('item.css: on a narrow screen a row is stacked, the name above the value', () => {
  const small = rules(ITEM).filter((r) => narrow(r.media));
  assert.ok(small.some((r) => /full-meta tr$/.test(r.selector) && prop(r.body, 'display') === 'block'), 'rows are not stacked below 600px');
  const cells = small.filter((r) => /full-meta td(\.field-name)?$/.test(r.selector));
  assert.ok(cells.some((r) => prop(r.body, 'display') === 'block'), 'cells are not stacked below 600px');
  assert.ok(cells.filter((r) => /field-name$/.test(r.selector)).some((r) => prop(r.body, 'width') === 'auto'),
    'a stacked field name must take the full width (width: auto beats the desktop width: 1%)');
});

/** Rules of a sheet that would make the field name wrap again on a wide screen. */
function check(name, css) {
  const problems = [];
  for (const { media, selector, body } of rules(css)) {
    if (!wide(media)) {
      continue;
    }
    if (fullTable(selector) && prop(body, 'table-layout') === 'fixed') {
      problems.push(`${name}: "${selector}" fixes the table layout`);
    }
    if (!fieldCell(selector)) {
      continue;
    }
    const ws = prop(body, 'white-space');
    if (ws && !/^(nowrap|pre)$/.test(ws)) {
      problems.push(`${name}: "${selector}" lets the field name wrap (white-space: ${ws})`);
    }
    const wrap = prop(body, 'overflow-wrap') ?? prop(body, 'word-wrap');
    if (wrap && wrap !== 'normal') {
      problems.push(`${name}: "${selector}" breaks the field name (overflow-wrap: ${wrap})`);
    }
    if (/break-all|break-word/.test(prop(body, 'word-break') ?? '')) {
      problems.push(`${name}: "${selector}" breaks the field name (word-break)`);
    }
    const max = prop(body, 'max-width');
    if (max && max !== 'none') {
      problems.push(`${name}: "${selector}" caps the field-name column (max-width: ${max})`);
    }
  }
  return problems;
}

test('themes: nothing makes the field name wrap on a wide screen again', () => {
  const problems = [check('item.css', ITEM)];
  for (const [name, css] of Object.entries(SHEETS)) {
    problems.push(check(name, css));
  }
  for (const layout of LAYOUTS) {
    for (const palette of PALETTES.slice(0, 2)) {
      problems.push(check(`iplweb ${layout.id} × ${palette.id}`, renderTheme(composeTheme(layout.id, palette.id)).css));
    }
  }
  assert.deepEqual(problems.flat(), []);
});

test('a probe: the check catches the old squeeze', () => {
  assert.deepEqual(check('probe', '.item-page.full .field-name { overflow-wrap: anywhere }'),
    ['probe: ".item-page.full .field-name" breaks the field name (overflow-wrap: anywhere)']);
  assert.deepEqual(check('probe', '@media (max-width: 600px) { table.full-meta td.field-name { white-space: normal } }'), []);
  assert.equal(check('probe', 'table.full-meta { table-layout: fixed }').length, 1);
});
