// Abstracts left out of result lists (HIDE_RESULT_ABSTRACTS, config.results.hideAbstracts).
// A result card shows the title, authors, date and publisher and, by default,
// a few lines of the item's abstract (dc.description.abstract, or the Solr
// highlight of it). A repository may want the lists shorter:
//
//   off          the abstract is shown (default, as dspace-angular)
//   collections  not on community and collection pages (their search and
//                browse tabs: /communities/<id>…, /collections/<id>…)
//   all          not in any result list: also /search, /browse, the home
//                page's recent submissions and the related-items tabs
//
// The item page keeps its abstract, and so do MyDSpace, the workflow and the
// admin search (editors' lists with their own cards). The descriptions of
// communities and collections in a list are not abstracts and stay.
//
// The core resultList and resultGrid components (src/layout) hand the cards
// items without the abstract, so every theme's itemCard and gridCard leaves
// it out without knowing of this setting.

export const HIDE_ABSTRACTS = ['off', 'collections', 'all'];

const OFF = new Set(['', 'off', '0', 'false', 'no', 'none']);
const ALL = new Set(['all', '1', 'true', 'yes', 'on']);

/**
 * HIDE_RESULT_ABSTRACTS read: off, collections or all; any case, spaces
 * ignored; 0/false/no mean off and 1/true/yes/on mean all. Anything else: a
 * warning at start, and off.
 * @param {unknown} value
 * @param {(message: string) => void} [warn]
 * @returns {'off'|'collections'|'all'}
 */
export function hideAbstractsSetting(value, warn = console.warn) {
  const text = String(value ?? '').trim().toLowerCase();
  if (OFF.has(text)) {
    return 'off';
  }
  if (ALL.has(text)) {
    return 'all';
  }
  if (text === 'collections') {
    return 'collections';
  }
  warn(`HIDE_RESULT_ABSTRACTS=${JSON.stringify(String(value))}: not off, collections or all; abstracts are shown`);
  return 'off';
}

const COMCOL_PAGE = /^\/(?:communities|collections)\/[^/]+(?:\/|$)/;

/** Whether the result lists of this request leave the abstracts out. */
export function abstractsHidden(ctx) {
  const mode = ctx?.config?.results?.hideAbstracts;
  if (mode === 'all') {
    return true;
  }
  return mode === 'collections' && COMCOL_PAGE.test(ctx?.url?.pathname ?? '');
}

const FIELD = 'dc.description.abstract';

/** A copy of a result without its abstract (metadata and Solr highlight); other objects as they are. */
export function withoutAbstract(dso) {
  if (dso?.type !== 'item' || !(dso.metadata?.[FIELD] || dso.hitHighlights?.[FIELD])) {
    return dso;
  }
  const { [FIELD]: _metadata, ...metadata } = dso.metadata ?? {};
  const copy = { ...dso, metadata };
  if (dso.hitHighlights) {
    const { [FIELD]: _highlight, ...hitHighlights } = dso.hitHighlights;
    copy.hitHighlights = hitHighlights;
  }
  return copy;
}

/** The results a list shows: without abstracts when this request hides them. */
export function resultsForList(ctx, objects) {
  return abstractsHidden(ctx) ? objects.map(withoutAbstract) : objects;
}
