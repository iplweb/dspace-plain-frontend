// A fake DSpace REST API with the content of a repository portal mock-up
// (six communities, recent items, counters), for screenshots of
// contrib/plugins/iplweb-portal without a real DSpace. Read-only; nothing
// to log in to.
//
//   node test/e2e/portal-demo.mjs 4499          # REST on http://127.0.0.1:4499/server
//   REST=http://127.0.0.1:4499/server PUBLIC_REST=… SITE_DIR=… THEME=iplweb \
//     PLUGINS=iplweb-site,iplweb-portal node src/main.mjs
//   PLAIN_URL=http://localhost:4400 SHOTS=/tmp/portal uv run python -I test/e2e/portal_shots.py
//
// The fake answers what the home page asks; other pages get empty lists.

import { fakeDSpace } from '../helpers/fake-dspace.mjs';

// search events of the last 90 days (the query facet of the statistics core):
// spellings that differ only in case, spaces or diacritics count together;
// one-off, short and wildcard queries and one that finds nothing are left out
export const SEARCH_QUERIES = [
  ['ewakuacja', 14], ['pożary lasów', 9], ['Ewakuacja', 4], ['wentylacja pożarowa', 6], ['pozary lasow', 2],
  ['xyzzy', 5], ['*', 30], ['ab', 7], ['ochrona  ludności', 3], ['jednorazowe zapytanie', 1],
];
export const NO_RESULTS = ['xyzzy'];
// [value, count, language] of the subject facet (the facet has no language;
// the items' values are tagged pl or en, or untagged); "::": a discipline of
// the vocabulary, indexed by its last part only
export const SUBJECTS = [
  ['Dziedzina nauk inżynieryjno-technicznych::inżynieria bezpieczeństwa', 41, null], ['ewakuacja', 30, 'pl'], ['fire tactics', 25, 'en'],
  ['taktyka gaśnicza', 22, 'pl'], ['Dziedzina nauk społecznych::nauki o bezpieczeństwie', 19, null], ['evacuation', 15, 'en'],
  ['ratownictwo medyczne', 12, 'pl'], ['wentylacja pożarowa', 11, 'pl'], ['fire ventilation', 10, 'en_US'], ['symulacje CFD', 8, null],
];

const md = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).map((value, place) => ({ value, place, language: null }))]));

export const COMMUNITIES = [
  ['Wydawnictwo Akademii Pożarniczej', 'Podręczniki, skrypty i publikacje książkowe wydane przez Akademię.', 412],
  ['Monografie', 'Monografie naukowe pracowników i zespołów badawczych Akademii.', 186],
  ['Materiały konferencyjne', 'Referaty, abstrakty i prezentacje z konferencji organizowanych przez Akademię.', 94],
  ['Zeszyty Naukowe SGSP', 'Artykuły z czasopisma naukowego Szkoły Głównej Służby Pożarniczej.', 1238],
  ['Publikacje pracowników', 'Artykuły, rozdziały i raporty autorstwa pracowników Akademii.', 2547],
  ['Zbiory archiwalne (LoCloud)', 'Zdigitalizowane fotografie, dokumenty i druki z historii pożarnictwa.', 3105],
].map(([name, abstract, count], i) => ({
  uuid: `c0000000-0000-4000-8000-00000000000${i + 1}`,
  id: `c0000000-0000-4000-8000-00000000000${i + 1}`,
  handle: `123456789/${i + 1}`,
  type: 'community',
  name,
  archivedItemsCount: count,
  metadata: md({ 'dc.title': name, 'dc.description.abstract': abstract }),
}));

export const ITEMS = [
  ['Problematyka ochrony przeciwpożarowej. Wybrane zagadnienia teoretyczne i praktyczne', 'Book', '2026', [],
    ['Nowak, Anna', 'Wiśniewski, Piotr'], 'Wydawnictwo Akademii Pożarniczej', 'open.access'],
  ['Blackout. Odporność infrastruktury krytycznej na długotrwały brak zasilania', 'Book', '2026', ['Zieliński, Tomasz'], [],
    'Wydawnictwo Akademii Pożarniczej', 'open.access'],
  ['Abstrakty 2025. Aktualne problemy bezpieczeństwa pożarowego', 'Conference proceedings', '2025', ['Akademia Pożarnicza'], [],
    'Warszawa', 'open.access'],
  ['SILVANUS. Zintegrowane technologie zapobiegania pożarom lasów — wyniki projektu', 'Technical Report', '2025',
    ['Zespół projektu SILVANUS'], [], 'Akademia Pożarnicza', 'metadata.only'],
].map(([title, type, date, authors, editors, publisher, access], i) => ({
  uuid: `d0000000-0000-4000-8000-00000000000${i + 1}`,
  id: `d0000000-0000-4000-8000-00000000000${i + 1}`,
  handle: `123456789/10${i}`,
  type: 'item',
  name: title,
  access,
  metadata: md({
    'dc.title': title, 'dc.type': type, 'dc.date.issued': date, 'dc.publisher': publisher,
    ...(authors.length ? { 'dc.contributor.author': authors } : {}),
    ...(editors.length ? { 'dc.contributor.editor': editors } : {}),
  }),
}));

// the first item as a real record looks on its full page (/items/<id>/full): long field
// names, a long abstract, a long URL and values with a language (test/e2e/full_record.py)
Object.assign(ITEMS[0].metadata, {
  ...md({
    'dc.date.accessioned': '2026-12-13T18:46:16Z',
    'dc.date.available': '2026-12-13T18:46:16Z',
    'dc.description.provenance': 'Submitted by Anna Nowak (anna.nowak@example.org) on 2026-12-13T18:40:02Z workflow start=Step: reviewstep - action:claimaction. No. of bitstreams: 1 Nowak_Problematyka-ochrony-przeciwpozarowej_2026.pdf: 4931012 bytes, checksum: 3f1c2a0b9e8d7c6b5a4f3e2d1c0b9a8f (MD5)',
    'dc.identifier.uri': 'https://repozytorium.example.org/handle/123456789/100',
    'dc.identifier.doi': 'https://doi.org/10.70402/apoz.2026.mw.9788398070416-problematyka-ochrony-przeciwpozarowej',
    'dc.identifier.isbn': '978-83-980704-1-6',
    'oaire.citation.startPage': '1',
    'oaire.citation.endPage': '312',
  }),
  'dc.description.abstract': [{ value: 'Monografia koncentruje się na problematyce ochrony przeciwpożarowej oraz na dynamicznych sieciach jako mechanizmie organizującym współdziałanie w warunkach zmienności, nieciągłości i niepewności. Uwaga zostaje przesunięta z pytania „jak działa instytucja?” na pytanie „jak działa układ relacji i procesów współpracy?”. Celem monografii jest opracowanie i uzasadnienie konceptualnego modelu w całym cyklu zarządzania bezpieczeństwem (od zapobiegania i przygotowania, przez reagowanie, po odbudowę i doskonalenie).', place: 0, language: 'pl' }],
  'dc.language.iso': [{ value: 'pl', place: 0, language: 'en_US' }],
});

const BROWSES = [
  { id: 'dateissued', browseType: 'flatBrowse', dataType: 'date', type: 'browse' },
  { id: 'author', browseType: 'valueList', dataType: 'text', type: 'browse' },
  { id: 'title', browseType: 'flatBrowse', dataType: 'title', type: 'browse' },
  { id: 'subject', browseType: 'valueList', dataType: 'text', type: 'browse' },
];

const page = (totalElements, size = 1) => ({ number: 0, size, totalElements, totalPages: Math.ceil(totalElements / size) });
const result = (objects, total) => ({
  _embedded: { searchResult: { _embedded: { objects: objects.map((o) => ({ _embedded: { indexableObject: o } })) }, page: page(total, objects.length || 1) } },
  page: page(total, objects.length || 1),
});

/**
 * Starts the fake on a port (0: any); returns fakeDSpace's handle.
 * empty: a repository just installed (communities, no items yet).
 */
export async function portalDemo(port = 0, { empty = false } = {}) {
  const dspace = await fakeDSpace(port);
  const n = (count) => (empty ? 0 : count);
  const items = empty ? [] : ITEMS;
  dspace.on('GET /api/core/sites', () => ({
    json: { _embedded: { sites: [{ uuid: 'site-1', id: 'site-1', type: 'site', name: 'Repozytorium', metadata: {} }] } },
  }));
  dspace.on('GET /api/discover/browses', () => ({ json: { _embedded: { browses: BROWSES }, page: page(BROWSES.length, 20) } }));
  dspace.on('GET /api/discover/browses/author/entries', () => ({ json: { _embedded: { entries: [] }, page: page(n(1946)) } }));
  dspace.on('GET /api/discover/browses/subject/entries', () => ({ json: { _embedded: { entries: [] }, page: page(n(5310)) } }));
  dspace.on('GET /api/discover/browses/title/items', () => ({ json: { _embedded: { items: items.slice(0, 1) }, page: page(n(7582)) } }));
  dspace.on('GET /api/discover/browses/dateissued/items', (req, { query }) => ({
    json: { _embedded: { items: items.slice(0, 1).map((i) => ({ ...i, metadata: md({ 'dc.date.issued': query.get('sort')?.endsWith('ASC') ? '1979' : '2026' }) })) }, page: page(n(7582)) },
  }));
  dspace.on('GET /api/core/communities/search/top', (req, { query }) => {
    const size = Number(query.get('size') ?? 5);
    const shown = COMMUNITIES.slice(0, size).map((c) => ({ ...c, archivedItemsCount: n(c.archivedItemsCount) }));
    return { json: { _embedded: { communities: shown }, page: { number: 0, size, totalElements: COMMUNITIES.length, totalPages: Math.ceil(COMMUNITIES.length / size) } } };
  });
  dspace.on('GET /api/discover/search/objects', (req, { query }) => {
    if (query.get('sort')?.startsWith('dc.date.accessioned')) {
      return { json: result(items.slice(0, Number(query.get('size') ?? 5)), n(7582)) };
    }
    if (query.get('f.has_content_in_original_bundle')) {
      return { json: result([], n(6412)) };
    }
    // the subject filter (the "Popular:" chips look up the language of a value)
    const subject = SUBJECTS.find(([v]) => v === query.get('f.subject')?.replace(/,equals$/, '') || v.split('::').pop() === query.get('f.subject')?.replace(/,equals$/, ''));
    if (subject) {
      const [value, count, language] = subject;
      const other = language === 'en' ? ['pożary', 'pl'] : ['fires', 'en'];
      const item = { ...items[0], metadata: { ...items[0]?.metadata, 'dc.subject': [{ value: other[0], language: other[1], place: 0 }, { value, language, place: 1 }] } };
      return { json: result(empty ? [] : [item], n(count)) };
    }
    if (NO_RESULTS.includes(query.get('query'))) {
      return { json: result([], 0) };
    }
    const scope = COMMUNITIES.find((c) => c.uuid === query.get('scope'));
    return { json: result([], n(scope ? scope.archivedItemsCount : 7582)) };
  });
  dspace.on('GET /api/core/items/*', (req, { path }) => {
    const item = ITEMS.find((i) => path.includes(i.uuid));
    if (path.endsWith('/accessStatus')) {
      return { json: { status: item?.access ?? 'unknown', type: 'accessStatus' } };
    }
    if (path.endsWith('/thumbnail')) {
      return { status: 204 };
    }
    return item ? { json: item } : { status: 404, json: { message: 'Not found' } };
  });
  // as on a stock DSpace: everybody may see usage statistics (the header's "Statistics" entry)
  dspace.on('GET /api/authz/authorizations/search/object', (req, { query }) => ({
    json: { _embedded: { authorizations: [] }, page: { totalElements: query.get('feature') === 'canViewUsageStatistics' ? 1 : 0 } },
  }));
  // DSpace's statistics Solr core (the "downloads" counter): "stats": { "solr": "<REST without /server>/solr" }
  // and its search events (the "Popular:" chips): the query facet, as Solr's flat list
  dspace.on('GET /solr/statistics/select', (req, { query }) => (query.get('facet.field') === 'query'
    ? { json: { response: { numFound: 0, start: 0, docs: [] }, facet_counts: { facet_fields: { query: empty ? [] : SEARCH_QUERIES.flat() } } } }
    : { json: { response: { numFound: n(184300), start: 0, docs: [] } } }));
  // the subject facet of the search sidebar: no language, a discipline by its last part
  dspace.on('GET /api/discover/facets/subject', () => ({
    json: { name: 'subject', facetType: 'hierarchical', _embedded: { values: empty ? [] : SUBJECTS.map(([v, count]) => ({ label: v.split('::').pop(), count, type: 'discover' })) }, page: { number: 0, size: 100 } },
  }));
  return dspace;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // node test/e2e/portal-demo.mjs 4499 [empty]
  const dspace = await portalDemo(Number(process.argv[2] ?? 4499), { empty: process.argv[3] === 'empty' });
  console.log(`portal demo REST: ${dspace.rest}`);
}
