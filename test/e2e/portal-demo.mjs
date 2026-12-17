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

// search events of the last 90 days (the query facet of the statistics core).
// The portal never shows visitors' queries (they were once a source of the
// "Popular:" chips): the core answers them here so that test/portal.test.mjs
// can check nobody asks for them and none reaches the page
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
  ['Wydawnictwo Akademii Pożarniczej', 'Podręczniki, skrypty i publikacje książkowe wydane przez Akademię.', 412, 'Fire University Press'],
  ['Monografie', 'Monografie naukowe pracowników i zespołów badawczych Akademii.', 186, 'Monographs'],
  ['Materiały konferencyjne', 'Referaty, abstrakty i prezentacje z konferencji organizowanych przez Akademię.', 94, 'Conference materials'],
  ['Zeszyty Naukowe SGSP', 'Artykuły z czasopisma naukowego Szkoły Głównej Służby Pożarniczej.', 1238, 'SGSP Scientific Journal'],
  ['Publikacje pracowników', 'Artykuły, rozdziały i raporty autorstwa pracowników Akademii.', 2547, 'Staff publications'],
  ['Zbiory archiwalne (LoCloud)', 'Zdigitalizowane fotografie, dokumenty i druki z historii pożarnictwa.', 3105, 'Archival collections (LoCloud)'],
].map(([name, abstract, count, en], i) => ({
  uuid: `c0000000-0000-4000-8000-00000000000${i + 1}`,
  id: `c0000000-0000-4000-8000-00000000000${i + 1}`,
  handle: `123456789/${i + 1}`,
  type: 'community',
  name,
  archivedItemsCount: count,
  // the title in both languages, as on the APOŻ server (plain names it in the page's)
  metadata: { ...md({ 'dc.description.abstract': abstract }), 'dc.title': [{ value: name, language: 'pl', place: 0 }, { value: en, language: 'en', place: 1 }] },
}));

// the collections of the first community (as on the APOŻ server)
export const COLLECTIONS = [
  ['Monografie', 'Monografie naukowe.', 120, 'Monographs'],
  ['Podręczniki i skrypty', '', 214, 'Textbooks'],
  ['Inne publikacje', '', 78, 'Other publications'],
].map(([name, abstract, count, en], i) => ({
  uuid: `f0000000-0000-4000-8000-00000000000${i + 1}`,
  id: `f0000000-0000-4000-8000-00000000000${i + 1}`,
  handle: `123456789/${i + 11}`,
  type: 'collection',
  name,
  archivedItemsCount: count,
  metadata: { ...(abstract ? md({ 'dc.description.abstract': abstract }) : {}), 'dc.title': [{ value: name, language: 'pl', place: 0 }, { value: en, language: 'en', place: 1 }] },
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
    // the publication's record in BPP (the bibliography of the institution's output)
    'dc.identifier.bpp': 'https://bpp.example.org/bpp/rekord/problematyka-ochrony-przeciwpozarowej-wybrane-zagadnienia-teoretyczne-i-praktyczne/',
    // disciplines as DSpace's hierarchical vocabulary stores them (field::discipline), and a plain keyword
    'dc.subject': [SUBJECTS[0][0], SUBJECTS[4][0], SUBJECTS[1][0]],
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

/** Usage events of the statistics core: downloads (type:0) or item views (type:2), this year (a time range) or in total. */
const solrCount = (q) => {
  const views = /\btype:2\b/.test(q);
  const year = /\btime:\[/.test(q);
  return views ? (year ? 52140 : 391022) : (year ? 184300 : 1203554);
};

const page = (totalElements, size = 1) => ({ number: 0, size, totalElements, totalPages: Math.ceil(totalElements / size) });
const result = (objects, total) => ({
  // as DSpace: the page only in the search result
  _embedded: { searchResult: { _embedded: { objects: objects.map((o) => ({ _embedded: { indexableObject: o } })) }, page: page(total, objects.length || 1) } },
});

/**
 * Starts the fake on a port (0: any); returns fakeDSpace's handle.
 * empty: a repository just installed (communities, no items yet); single:
 * one top community (the first), with COLLECTIONS.
 */
export async function portalDemo(port = 0, { empty = false, single = false } = {}) {
  const dspace = await fakeDSpace(port);
  const n = (count) => (empty ? 0 : count);
  const items = empty ? [] : ITEMS;
  // the Site's metadata: tests set dspace.siteMetadata (e.g. dspace.cms.portal)
  dspace.siteMetadata = {};
  dspace.on('GET /api/core/sites', () => ({
    json: { _embedded: { sites: [{ uuid: 'site-1', id: 'site-1', type: 'site', name: 'Repozytorium', metadata: dspace.siteMetadata }] } },
  }));
  dspace.on('GET /api/discover/browses', () => ({ json: { _embedded: { browses: BROWSES }, page: page(BROWSES.length, 20) } }));
  dspace.on('GET /api/discover/browses/author/entries', () => ({ json: { _embedded: { entries: [] }, page: page(n(1946)) } }));
  dspace.on('GET /api/discover/browses/subject/entries', () => ({
    json: { _embedded: { entries: empty ? [] : SUBJECTS.map(([value, count]) => ({ value, count, type: 'browseEntry' })) }, page: page(n(5310), 20) },
  }));
  // the search page: one filter, subject (values: the facet below)
  dspace.on('GET /api/discover/search', () => ({
    json: { filters: [{ filter: 'subject', hasFacets: true, type: 'text', openByDefault: true, pageSize: 5 }], sortOptions: [] },
  }));
  dspace.on('GET /api/discover/browses/title/items', () => ({ json: { _embedded: { items: items.slice(0, 1) }, page: page(n(7582)) } }));
  dspace.on('GET /api/discover/browses/dateissued/items', (req, { query }) => ({
    json: { _embedded: { items: items.slice(0, 1).map((i) => ({ ...i, metadata: md({ 'dc.date.issued': query.get('sort')?.endsWith('ASC') ? '1979' : '2026' }) })) }, page: page(n(7582)) },
  }));
  dspace.on('GET /api/core/communities/search/top', (req, { query }) => {
    const size = Number(query.get('size') ?? 5);
    const top = single ? COMMUNITIES.slice(0, 1) : COMMUNITIES;
    const shown = top.slice(0, size).map((c) => ({ ...c, archivedItemsCount: n(c.archivedItemsCount) }));
    return { json: { _embedded: { communities: shown }, page: { number: 0, size, totalElements: top.length, totalPages: Math.ceil(top.length / size) } } };
  });
  // the first community has COLLECTIONS (DSpace lists them by title: ?sort=dc.title,ASC)
  dspace.on('GET /api/core/communities/*', (req, { path }) => {
    const shown = path.endsWith(`/${COMMUNITIES[0].uuid}/collections`)
      ? [...COLLECTIONS].sort((a, b) => a.name.localeCompare(b.name, 'pl')).map((c) => ({ ...c, archivedItemsCount: n(c.archivedItemsCount) })) : [];
    return { json: { _embedded: { collections: shown }, page: { number: 0, size: 20, totalElements: shown.length, totalPages: 1 } } };
  });
  dspace.on('GET /api/discover/search/objects', (req, { query }) => {
    if (query.get('sort')?.startsWith('dc.date.accessioned')) {
      return { json: result(items.slice(0, Number(query.get('size') ?? 5)), n(7582)) };
    }
    if (query.get('f.has_content_in_original_bundle')) {
      return { json: result([], n(6412)) };
    }
    // new items (the "newThisYear" and "new30" counters): accessioned since a date
    const accessioned = /^dc\.date\.accessioned_dt:\[(\S+) TO \*\]$/.exec(query.get('query') ?? '');
    if (accessioned) {
      return { json: result([], n(accessioned[1].startsWith('NOW') ? 23 : 318)) };
    }
    // the subject filter (the "Popular:" chips look up the language of a value)
    const subject = SUBJECTS.find(([v]) => v === query.get('f.subject')?.replace(/,equals$/, '') || v.split('::').pop() === query.get('f.subject')?.replace(/,equals$/, ''));
    if (subject) {
      const [value, count, language] = subject;
      const other = language === 'en' ? ['pożary', 'pl'] : ['fires', 'en'];
      const item = { ...items[0], metadata: { ...items[0]?.metadata, 'dc.subject': [{ value: other[0], language: other[1], place: 0 }, { value, language, place: 1 }] } };
      return { json: result(empty ? [] : [item], n(count)) };
    }
    // the collections as search results (query "kolekcje"): as DSpace, without their item counts (-1) and logos
    if (query.get('query') === 'kolekcje') {
      return { json: result(COLLECTIONS.map((c) => ({ ...c, archivedItemsCount: -1, _embedded: { logo: null } })), COLLECTIONS.length) };
    }
    if (NO_RESULTS.includes(query.get('query'))) {
      return { json: result([], 0) };
    }
    const scope = [...COMMUNITIES, ...COLLECTIONS].find((c) => c.uuid === query.get('scope'));
    return { json: result([], n(scope ? scope.archivedItemsCount : 7582)) };
  });
  // all collections (the "collections" counter)
  dspace.on('GET /api/core/collections', () => ({ json: { _embedded: { collections: [] }, page: page(n(57)) } }));
  dspace.on('GET /api/core/items/*', (req, { path }) => {
    const item = ITEMS.find((i) => path.includes(i.uuid));
    if (path.endsWith('/accessStatus')) {
      return { json: { status: item?.access ?? 'unknown', type: 'accessStatus' } };
    }
    if (path.endsWith('/thumbnail')) {
      return { status: 204 };
    }
    if (!item) {
      return { status: 404, json: { message: 'Not found' } };
    }
    // the first item has a cover as DSpace makes them (600 × 800, the item page's thumbnail)
    return { json: item === ITEMS[0] ? { ...item, _embedded: { ...item._embedded, thumbnail: { uuid: 'b0000000-0000-4000-8000-000000000001', type: 'bitstream', _links: { content: { href: `${dspace.rest}/api/core/bitstreams/b0000000-0000-4000-8000-000000000001/content` } } } } } : item };
  });
  dspace.on('GET /api/core/bitstreams/b0000000-0000-4000-8000-000000000001/content', () => ({
    headers: { 'Content-Type': 'image/svg+xml' },
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><rect width="600" height="800" fill="#12203d"/>'
      + '<rect x="40" y="40" width="520" height="720" fill="none" stroke="#b99a4b" stroke-width="6"/>'
      + '<text x="300" y="380" fill="#ffffff" font-family="sans-serif" font-size="44" text-anchor="middle">Problematyka</text>'
      + '<text x="300" y="440" fill="#b99a4b" font-family="sans-serif" font-size="28" text-anchor="middle">ochrony przeciwpożarowej</text></svg>',
  }));
  // as on a stock DSpace: everybody may see usage statistics (the header's "Statistics" entry)
  dspace.on('GET /api/authz/authorizations/search/object', (req, { query }) => ({
    json: { _embedded: { authorizations: [] }, page: { totalElements: query.get('feature') === 'canViewUsageStatistics' ? 1 : 0 } },
  }));
  // DSpace's statistics Solr core (the "downloads" counter): "stats": { "solr": "<REST without /server>/solr" }
  // and its search events (the query facet, as Solr's flat list; never to be asked for)
  dspace.on('GET /solr/statistics/select', (req, { query }) => (query.get('facet.field') === 'query'
    ? { json: { response: { numFound: 0, start: 0, docs: [] }, facet_counts: { facet_fields: { query: empty ? [] : SEARCH_QUERIES.flat() } } } }
    : { json: { response: { numFound: n(solrCount(query.get('q') ?? '')), start: 0, docs: [] } } }));
  // the subject facet. The portal's "Popular:" chips (no configuration): no language, a
  // discipline by its last part. The search sidebar (configuration=…): the stored values, a
  // discipline with its path as the APOŻ repository shows them ("Field::Discipline",
  // test/hierarchy.test.mjs), each with DSpace's link that filters by it.
  dspace.on('GET /api/discover/facets/subject', (req, { query }) => {
    if (!query.get('configuration')) {
      return { json: { name: 'subject', facetType: 'hierarchical', _embedded: { values: empty ? [] : SUBJECTS.map(([v, count]) => ({ label: v.split('::').pop(), count, type: 'discover' })) }, page: { number: 0, size: 100 } } };
    }
    const link = (label) => {
      const search = new URL(`${dspace.rest}/api/discover/search/objects`);
      search.searchParams.append('f.subject', `${label},equals`);
      return { search: { href: search.href } };
    };
    return { json: { name: 'subject', facetType: 'hierarchical', _embedded: { values: empty ? [] : SUBJECTS.map(([label, count]) => ({ label, count, type: 'discover', _links: link(label) })) }, page: { number: 0, size: 20 } } };
  });
  return dspace;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // node test/e2e/portal-demo.mjs 4499 [empty]
  const dspace = await portalDemo(Number(process.argv[2] ?? 4499), { empty: process.argv[3] === 'empty' });
  console.log(`portal demo REST: ${dspace.rest}`);
}
