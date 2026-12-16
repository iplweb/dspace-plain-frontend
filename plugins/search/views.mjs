// Which view modes the search pages offer, and the covers view's columns
// (config.results.views, config.results.coverColumns; plain.config.mjs):
//
//   SEARCH_VIEWS=list,cards,grid,covers   the modes of the view switch, in
//                                   this order; the first is the default (a
//                                   page without ?view=, an unknown or a
//                                   switched off ?view=). Default: all four,
//                                   list first. One mode alone: no switch.
//   COVERS_COLUMNS=2-5              how many covers a row may have, the
//                                   visitor's choice (?cols=): a range "2-5"
//                                   or a list "3,4,5", from 2 to 6; one
//                                   number: no choice. Default 2-5.
//   COVERS_COLUMNS_DEFAULT=4        the columns without ?cols=; one of the
//                                   allowed (else the nearest). Default 4.
//
// A row has fewer columns than chosen when the page is too narrow for them
// (a cover is at least 8rem wide): on a phone two.
//
// Modes added by plugins (the geospatial map) are not affected.

export const VIEW_IDS = ['list', 'cards', 'grid', 'covers'];
export const DEFAULT_VIEWS = [...VIEW_IDS];
export const MIN_COLUMNS = 2;
export const MAX_COLUMNS = 6;
export const DEFAULT_COLUMNS = [2, 3, 4, 5];
export const DEFAULT_COLUMN = 4;

/**
 * SEARCH_VIEWS read: known modes, in order, each once; empty or none known:
 * all four. Unknown names warn at start.
 * @param {unknown} value
 * @param {(message: string) => void} [warn]
 * @returns {string[]}
 */
export function searchViewsSetting(value, warn = console.warn) {
  const names = String(value ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
  const unknown = names.filter((n) => !VIEW_IDS.includes(n));
  if (unknown.length) {
    warn(`SEARCH_VIEWS: unknown ${unknown.map((n) => JSON.stringify(n)).join(', ')} (known: ${VIEW_IDS.join(', ')})`);
  }
  const views = [...new Set(names.filter((n) => VIEW_IDS.includes(n)))];
  return views.length ? views : [...DEFAULT_VIEWS];
}

/**
 * COVERS_COLUMNS read: "2-5" or "3,4,5" (both may be mixed: "2,4-6"), numbers
 * from 2 to 6, sorted; empty or nothing usable: 2-5, with a warning when
 * something was given.
 * @param {unknown} value
 * @param {(message: string) => void} [warn]
 * @returns {number[]}
 */
export function coverColumnsSetting(value, warn = console.warn) {
  const text = String(value ?? '').trim();
  if (!text) {
    return [...DEFAULT_COLUMNS];
  }
  const out = new Set();
  let bad = false;
  for (const part of text.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!m) {
      bad = true;
      continue;
    }
    const [from, to] = [Number(m[1]), Number(m[2] ?? m[1])].sort((a, b) => a - b);
    for (let n = from; n <= to; n += 1) {
      if (n >= MIN_COLUMNS && n <= MAX_COLUMNS) {
        out.add(n);
      } else {
        bad = true;
      }
    }
  }
  if (bad || !out.size) {
    warn(`COVERS_COLUMNS=${JSON.stringify(text)}: numbers or ranges from ${MIN_COLUMNS} to ${MAX_COLUMNS}, e.g. 2-5 or 3,4,5${out.size ? '' : `; using ${MIN_COLUMNS}-5`}`);
  }
  return out.size ? [...out].sort((a, b) => a - b) : [...DEFAULT_COLUMNS];
}

/**
 * COVERS_COLUMNS_DEFAULT read: one of the allowed columns; another number:
 * the nearest allowed (the smaller of two); empty: 4 or the nearest allowed.
 * @param {unknown} value
 * @param {number[]} allowed  coverColumnsSetting's result
 * @param {(message: string) => void} [warn]
 * @returns {number}
 */
export function coverColumnDefaultSetting(value, allowed, warn = console.warn) {
  const text = String(value ?? '').trim();
  let wanted = DEFAULT_COLUMN;
  if (text) {
    if (/^\d+$/.test(text)) {
      wanted = Number(text);
    } else {
      warn(`COVERS_COLUMNS_DEFAULT=${JSON.stringify(text)}: not a number; using ${DEFAULT_COLUMN}`);
    }
  }
  const nearest = [...allowed].sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted) || a - b)[0];
  if (text && nearest !== wanted && /^\d+$/.test(text)) {
    warn(`COVERS_COLUMNS_DEFAULT=${text}: not one of COVERS_COLUMNS (${allowed.join(',')}); using ${nearest}`);
  }
  return nearest;
}

/** The covers view's columns of the request: ?cols= when allowed, else the default. */
export function currentCoverColumns(ctx) {
  const allowed = ctx.config?.results?.coverColumns ?? DEFAULT_COLUMNS;
  const fallback = ctx.config?.results?.coverColumnDefault ?? DEFAULT_COLUMN;
  const wanted = Number(ctx.query.get('cols'));
  return allowed.includes(wanted) ? wanted : (allowed.includes(fallback) ? fallback : allowed[allowed.length - 1]);
}
