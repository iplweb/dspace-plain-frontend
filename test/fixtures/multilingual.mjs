// A repository whose metadata is in two languages, as on the APOŻ
// repository: communities and collections titled in Polish and English, an
// item with its original (Polish) title, an English translation of it in
// dc.title.alternative, abstracts and keywords in both languages and a
// discipline from a hierarchical vocabulary tagged pl.
//
// serveMultilingual(dspace) answers on a fakeDSpace as DSpace 10 does:
// without projection=allLanguages a field that has values in the default
// locale (pl here) comes with those values only, and an object's `name` is
// its first dc.title.

const v = (value, language = null, place = 0) => ({ value, language, authority: null, confidence: -1, place });
const titled = (pl, en) => [v(pl, 'pl', 0), v(en, 'en', 1)];

export const COMMUNITY = '7761cb93-0000-4000-8000-000000000001';
export const COLLECTION = '63e144cc-0000-4000-8000-000000000002';
export const ITEM = '0ce95c8a-0000-4000-8000-000000000003';
export const OTHER_COMMUNITY = '7761cb93-0000-4000-8000-000000000004';

export const COMMUNITY_TITLES = { pl: 'Wydawnictwo Akademii Pożarniczej', en: 'Fire University Press' };
export const OTHER_COMMUNITY_TITLES = { pl: 'Publikacje pracowników', en: 'Staff publications' };
export const COLLECTION_TITLES = { pl: 'Monografie', en: 'Monographs' };

export const TITLE = 'Lokalni liderzy bezpieczeństwa. Dynamiczne sieci współdziałania';
export const ENGLISH_TITLE = 'Local security leaders. Dynamic networks of cooperation';
export const ABSTRACT = { pl: 'Monografia koncentruje się na lokalnych liderach bezpieczeństwa.', en: 'The monograph focuses on local security leaders.' };
export const KEYWORDS = { pl: ['przywództwo lokalne', 'ochrona ludności'], en: ['local leadership', 'civil protection'] };
export const DISCIPLINE = 'Dziedzina nauk społecznych::nauki o bezpieczeństwie';
export const UNTAGGED_KEYWORD = 'SILVANUS';

export function community(uuid = COMMUNITY, titles = COMMUNITY_TITLES) {
  return {
    uuid, id: uuid, type: 'community', handle: '123456789/1', name: titles.pl, archivedItemsCount: 1,
    metadata: {
      'dc.title': titled(titles.pl, titles.en),
      'dc.description.abstract': [v(`Opis: ${titles.pl}`, 'pl', 0), v(`About: ${titles.en}`, 'en', 1)],
      'dc.identifier.uri': [v('https://repo.example/handle/123456789/1')],
    },
  };
}

export function collection() {
  return {
    uuid: COLLECTION, id: COLLECTION, type: 'collection', handle: '123456789/2', name: COLLECTION_TITLES.pl, archivedItemsCount: 1,
    metadata: {
      'dc.title': titled(COLLECTION_TITLES.pl, COLLECTION_TITLES.en),
      'dc.description': [v('<p>Monografie naukowe Akademii.</p>', 'pl', 0), v('<p>Scholarly monographs of the Academy.</p>', 'en', 1)],
      'dc.description.abstract': [v('')],
      'dc.identifier.uri': [v('https://repo.example/handle/123456789/2')],
    },
    _embedded: { parentCommunity: community() },
  };
}

export function item() {
  return {
    uuid: ITEM, id: ITEM, type: 'item', handle: '123456789/3', name: TITLE, inArchive: true, discoverable: true,
    withdrawn: false, entityType: null,
    metadata: {
      'dc.title': [v(TITLE)],
      'dc.title.alternative': [v(ENGLISH_TITLE, 'en')],
      'dc.contributor.author': [v('Nowak, Anna')],
      'dc.date.issued': [v('2025')],
      'dc.description.abstract': [v(ABSTRACT.pl, 'pl', 0), v(ABSTRACT.en, 'en', 1)],
      'dc.subject': [
        v(DISCIPLINE, 'pl', 0),
        ...KEYWORDS.pl.map((k, i) => v(k, 'pl', i + 1)),
        ...KEYWORDS.en.map((k, i) => v(k, 'en', i + 3)),
        v(UNTAGGED_KEYWORD, null, 5),
      ],
      'dc.identifier.uri': [v('https://repo.example/handle/123456789/3')],
    },
    _embedded: { owningCollection: collection(), thumbnail: null },
  };
}

/** An object as DSpace sends it: without projection=allLanguages, the default locale's values (when a field has some). */
export function asDSpace(dso, query, defaultLocale = 'pl') {
  if (!dso || typeof dso !== 'object') {
    return dso;
  }
  if (Array.isArray(dso)) {
    return dso.map((x) => asDSpace(x, query, defaultLocale));
  }
  const all = query.getAll('projection').includes('allLanguages');
  const out = { ...dso };
  if (dso.metadata && !all) {
    out.metadata = Object.fromEntries(Object.entries(dso.metadata).map(([field, values]) => {
      const local = values.filter((x) => x.language === defaultLocale);
      return [field, local.length ? local : values];
    }));
  }
  if (dso._embedded) {
    out._embedded = Object.fromEntries(Object.entries(dso._embedded).map(([k, x]) => [k, asDSpace(x, query, defaultLocale)]));
  }
  return out;
}

const pageOf = (n) => ({ number: 0, size: 20, totalElements: n, totalPages: n ? 1 : 0 });

/** Registers the repository's answers on a fakeDSpace. */
export function serveMultilingual(dspace) {
  const top = () => [community(), community(OTHER_COMMUNITY, OTHER_COMMUNITY_TITLES)]
    .map((c) => ({ ...c, _embedded: { subcommunities: { _embedded: { subcommunities: [] } }, collections: { _embedded: { collections: c.uuid === COMMUNITY ? [collection()] : [] } } } }));
  dspace.on('GET /api/core/communities/search/top', (req, { query }) => ({
    json: { _embedded: { communities: asDSpace(top(), query) }, page: pageOf(2) },
  }));
  dspace.on(`GET /api/core/communities/${COMMUNITY}`, (req, { query }) => ({ json: asDSpace(community(), query) }));
  dspace.on(`GET /api/core/communities/${COMMUNITY}/subcommunities`, () => ({ json: { _embedded: { subcommunities: [] }, page: pageOf(0) } }));
  dspace.on(`GET /api/core/communities/${COMMUNITY}/collections`, (req, { query }) => ({
    json: { _embedded: { collections: asDSpace([collection()], query) }, page: pageOf(1) },
  }));
  dspace.on(`GET /api/core/collections/${COLLECTION}`, (req, { query }) => ({ json: asDSpace(collection(), query) }));
  dspace.on(`GET /api/core/items/${ITEM}`, (req, { query }) => ({ json: asDSpace(item(), query) }));
  dspace.on(`GET /api/core/items/${ITEM}/bundles`, () => ({ json: { _embedded: { bundles: [] }, page: pageOf(0) } }));
  dspace.on(`GET /api/core/items/${ITEM}/mappedCollections`, () => ({ json: { _embedded: { mappedCollections: [] }, page: pageOf(0) } }));
  dspace.on(`GET /api/core/items/${ITEM}/version`, () => ({ status: 204 }));
  dspace.on(`GET /signposting/links/${ITEM}`, () => ({ json: [] }));
  dspace.on('GET /api/discover/search/objects', (req, { query }) => ({
    json: {
      _embedded: {
        searchResult: {
          _embedded: { objects: [{ _embedded: { indexableObject: asDSpace(item(), query) } }, { _embedded: { indexableObject: asDSpace(collection(), query) } }] },
          page: pageOf(2),
        },
      },
    },
  }));
}
