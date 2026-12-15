// Default order of the item list on community and collection pages
// (COLLECTION_SORT, config.results.collectionSort): "<field>,ASC|DESC", one
// of the sort options of the discovery configuration, e.g. dc.date.issued,DESC
// (publication date, newest first). Default dc.date.accessioned,DESC (date
// added, newest first), as dspace-angular 10.1. A ?sort= in the URL (the sort
// select of the page) still wins.
//
// The value is checked twice: its form at start (a warning and the default
// when it is not "<field>,ASC|DESC"), and on each page against the sort
// options DSpace gives for the configuration (searchView's fallbackSort: the
// default when the field and order are not one of them, so the page never
// asks Solr for a sort it cannot do and the select always shows the order
// the list has).

export const DEFAULT_COLLECTION_SORT = 'dc.date.accessioned,DESC';

const FORM = /^([A-Za-z][\w.]*),(asc|desc)$/i;

/**
 * COLLECTION_SORT read: "<field>,ASC|DESC"; spaces around the value and the
 * comma and the case of the order ignored; empty = the default. Anything
 * else: a warning at start, and the default.
 * @param {unknown} value
 * @param {(message: string) => void} [warn]
 * @returns {string}
 */
export function collectionSortSetting(value, warn = console.warn) {
  const text = String(value ?? '').trim().replace(/\s*,\s*/g, ',');
  if (!text) {
    return DEFAULT_COLLECTION_SORT;
  }
  const m = FORM.exec(text);
  if (!m) {
    warn(`COLLECTION_SORT=${JSON.stringify(String(value))}: not "<field>,ASC" or "<field>,DESC"; using ${DEFAULT_COLLECTION_SORT}`);
    return DEFAULT_COLLECTION_SORT;
  }
  return `${m[1]},${m[2].toUpperCase()}`;
}

/** The default sort of community and collection pages in this configuration. */
export function collectionSort(ctx) {
  return ctx?.config?.results?.collectionSort || DEFAULT_COLLECTION_SORT;
}
