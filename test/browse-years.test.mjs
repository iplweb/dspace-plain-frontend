// Browse by date with a year filter (plugins/browse, plugins/common/years.mjs)
// and the year lists of the search's date filter (plugins/search), against a
// fake DSpace whose date facet behaves as DSpace's: without a date filter it
// answers with ranges of ten years (never single years), with a range filter
// [a TO b] with that one range, with [y TO y] with the year y.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { LINKS } from '../plugins/item/index.mjs';
import { MAX_PROBES } from '../plugins/common/years.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const COLLECTION = '30563fc3-2e7b-4680-9a39-ed735e7a7fa3';
let dspace;
let site;
/** year → number of items */
let data;
let dateFilter;

const item = (year, n) => ({
  uuid: `00000000-0000-4000-8000-${String(year * 100 + n).padStart(12, '0')}`, type: 'item', name: `Book ${year}/${n}`,
  metadata: { 'dc.title': [{ value: `Book ${year}/${n}` }], 'dc.date.issued': [{ value: String(year) }] },
});
const itemsOf = (from, to) => Object.entries(data).flatMap(([y, n]) => (Number(y) >= from && Number(y) <= to
  ? Array.from({ length: n }, (_, i) => item(Number(y), i)) : []));
const RANGE = /^\[(\S+) TO (\S+)\],equals$/;

/** DSpace's FacetYearRange: the gap is a multiple of ten unless the range is one year. */
function facet(query) {
  const years = Object.keys(data).map(Number).filter((y) => data[y] > 0).sort((a, b) => a - b);
  const filtered = RANGE.exec(query.get('f.dateIssued') ?? '');
  const values = [];
  if (filtered) {
    const [from, to] = [filtered[1] === '*' ? 0 : Number(filtered[1]), filtered[2] === '*' ? 9999 : Number(filtered[2])];
    const count = itemsOf(from, to).length;
    if (count) {
      values.push({ label: from === to ? String(from) : `${from} - ${to}`, count });
    }
  } else if (years.length) {
    const [oldest, newest] = [years[0], years.at(-1)];
    for (let top = Math.ceil(newest / 10) * 10; top > oldest; top -= 10) {
      const from = Math.max(top - 10, oldest);
      const to = top === Math.ceil(newest / 10) * 10 ? newest : top - 1;
      const count = itemsOf(from, to).length;
      if (count) {
        values.unshift({ label: `${from} - ${to}`, count });
      }
    }
  }
  // DSpace's link of a value: the range as a filter
  for (const v of values) {
    const [from, to = from] = v.label.split(' - ');
    v._links = { search: { href: `${dspace.rest}/api/discover/search/objects?f.dateIssued=${encodeURIComponent(`[${from} TO ${to}]`)},equals` } };
  }
  return { name: 'dateIssued', facetType: 'date', _embedded: { values }, page: { number: 0, size: 100 } };
}

before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/discover/search', () => ({
    json: {
      filters: dateFilter ? [{ filter: 'dateIssued', hasFacets: true, type: 'date', openByDefault: true }] : [],
      sortOptions: [{ name: 'dc.date.issued', sortOrder: 'DESC' }],
    },
  }));
  dspace.on('GET /api/discover/facets/dateIssued', (req, { query }) => ({ json: facet(query) }));
  dspace.on('GET /api/discover/search/objects', (req, { query }) => {
    const m = RANGE.exec(query.get('f.dateIssued') ?? '');
    const from = m && m[1] !== '*' ? Number(m[1]) : 0;
    const to = m && m[2] !== '*' ? Number(m[2]) : 9999;
    const found = itemsOf(from, to);
    if (query.get('sort')?.endsWith(',DESC')) {
      found.reverse();
    }
    const size = Number(query.get('size') ?? 10);
    const page = Number(query.get('page') ?? 0);
    return {
      json: {
        _embedded: {
          searchResult: {
            _embedded: { objects: found.slice(page * size, (page + 1) * size).map((o) => ({ _embedded: { indexableObject: o } })) },
            page: { number: page, size, totalElements: found.length, totalPages: Math.ceil(found.length / size) },
          },
        },
      },
    };
  });
  dspace.on('GET /api/discover/browses/dateissued', () => ({
    json: {
      id: 'dateissued', browseType: 'flatBrowse', dataType: 'date', order: 'ASC', metadata: ['dc.date.issued'],
      sortOptions: [{ name: 'title', metadata: 'dc.title' }, { name: 'dateissued', metadata: 'dc.date.issued' }],
    },
  }));
  dspace.on('GET /api/discover/browses/dateissued/items', () => {
    const all = itemsOf(0, 9999);
    return { json: { _embedded: { items: all.slice(0, 10) }, page: { number: 0, size: 10, totalElements: all.length, totalPages: Math.ceil(all.length / 10) } } };
  });
  dspace.on(`GET /api/core/collections/${COLLECTION}`, () => ({
    json: { uuid: COLLECTION, id: COLLECTION, type: 'collection', name: 'Monografie', metadata: { 'dc.title': [{ value: 'Monografie' }] } },
  }));
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs', '../plugins/browse/index.mjs', '../plugins/communities/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.requests.length = 0;
  // the collection "Monografie" of APOŻ (15.12.2026): twelve years, 2015–2026
  data = { 2015: 1, 2016: 4, 2017: 6, 2018: 10, 2019: 4, 2020: 14, 2021: 10, 2022: 6, 2023: 4, 2024: 8, 2025: 7, 2026: 8 };
  dateFilter = true;
});

const get = (path, lang = 'en') => fetch(`${site.base}${path}`, { headers: { 'Accept-Language': lang }, redirect: 'manual' });
async function page(path, lang) {
  const res = await get(path, lang);
  assert.equal(res.status, 200, path);
  return (await res.text()).replaceAll('&amp;', '&');
}
const yearLinks = (body) => [...body.slice(body.indexOf('<p class="year-links">')).split('</p>')[0]
  .matchAll(/<a href="([^"]*)"( class="selected")?[^>]*>([^<]*)<span class="count">(\d+)<\/span><\/a>/g)]
  .map(([, href, sel, label, count]) => ({ href, selected: Boolean(sel), label, count: Number(count) }));
const options = (body, name) => [...body.slice(body.indexOf(`<select name="${name}"`)).split('</select>')[0]
  .matchAll(/<option value="([^"]*)"( selected)?>/g)].map(([, v, sel]) => (sel ? `*${v}` : v));
const titles = (body) => [...body.matchAll(/Book (\d{4})\/\d+/g)].map(([, y]) => Number(y));

test('the year links and the "from–to" lists offer only the years that have items, with counts', async () => {
  data[2019] = 0;
  const body = await page(`/collections/${COLLECTION}/browse/dateissued`);
  const links = yearLinks(body);
  assert.deepEqual(links.map((l) => l.label), ['2026', '2025', '2024', '2023', '2022', '2021', '2020', '2018', '2017', '2016', '2015']);
  assert.equal(links.find((l) => l.label === '2021').count, 10);
  assert.equal(new URL(links[0].href, 'http://x').search, '?from=2026&to=2026');
  assert.deepEqual(options(body, 'from'), ['*', '2015', '2016', '2017', '2018', '2020', '2021', '2022', '2023', '2024', '2025', '2026']);
  assert.deepEqual(options(body, 'to'), options(body, 'from'));
  assert.doesNotMatch(body, /name="startsWith"/, 'no field to type a year in');
  assert.doesNotMatch(body, /Jump to/);
});

test('a year lists only the items of that year, from discovery, in the chosen order', async () => {
  const body = await page(`/collections/${COLLECTION}/browse/dateissued?from=2021&to=2021&sortDirection=DESC`);
  assert.deepEqual([...new Set(titles(body))], [2021]);
  assert.match(body, /Items from 2021: 10/);
  assert.ok(yearLinks(body).find((l) => l.label === '2021').selected);
  const call = dspace.state.requests.find((r) => r.path === '/api/discover/search/objects');
  assert.equal(call.query.get('f.dateIssued'), '[2021 TO 2021],equals');
  assert.equal(call.query.get('scope'), COLLECTION);
  assert.equal(call.query.get('sort'), 'dc.date.issued,DESC');
  assert.equal(call.query.get('dsoType'), 'ITEM');
  assert.ok(!dspace.state.requests.some((r) => r.path.endsWith('/browses/dateissued/items')), 'not the browse endpoint: it only jumps');
  // the form keeps the order; "all years" drops the filter
  assert.match(body, /<input type="hidden" name="sortDirection" value="DESC">/);
  assert.match(body, /<a href="\/collections\/[^"?]+\/browse\/dateissued\?sortDirection=DESC">× all years<\/a>/);
});

test('a range of years, given the wrong way round, is put in order', async () => {
  const body = await page(`/collections/${COLLECTION}/browse/dateissued?from=2021&to=2018`, 'pl');
  assert.match(body, /Pozycje z lat 2018–2021: 38/);
  assert.deepEqual([...new Set(titles(body))].sort(), [2018]); // the first page, oldest first
  assert.deepEqual(options(body, 'from').filter((o) => o.startsWith('*')), ['*2018']);
  assert.deepEqual(options(body, 'to').filter((o) => o.startsWith('*')), ['*2021']);
});

test('an old "jump to" year link shows that year alone', async () => {
  const res = await get(`/collections/${COLLECTION}/browse/dateissued?startsWith=2006&sortDirection=DESC`);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), `/collections/${COLLECTION}/browse/dateissued?sortDirection=DESC&from=2006&to=2006`);
  const global = await get('/browse/dateissued?startsWith=2021-05');
  assert.equal(global.headers.get('location'), '/browse/dateissued?from=2021&to=2021');
});

test('the item page links a date to the items of its year', () => {
  assert.equal(LINKS.date('2021-05-04'), '/browse/dateissued?from=2021&to=2021');
  assert.equal(LINKS.date('styczeń'), `/browse/dateissued?startsWith=${encodeURIComponent('styczeń')}`);
});

test('too many years to ask for: decades, and the years of the decade chosen', async () => {
  data = {};
  for (let y = 1950; y <= 1950 + MAX_PROBES + 5; y++) {
    data[y] = 1;
  }
  const body = await page('/browse/dateissued');
  const links = yearLinks(body);
  assert.deepEqual(links.map((l) => l.label), ['1990–1995', '1980–1989', '1970–1979', '1960–1969', '1950–1959']);
  assert.equal(links[1].count, 10);
  // the lists: every year from the oldest to the newest (counts per year unknown)
  assert.equal(options(body, 'from').length, 1 + 46);
  const decade = await page('/browse/dateissued?from=1980&to=1989');
  assert.ok(yearLinks(decade).find((l) => l.label === '1980–1989').selected);
  const inner = [...decade.slice(decade.indexOf('<p class="year-links year-links-inner">')).split('</p>')[0].matchAll(/>(\d{4})<span/g)].map(([, y]) => y);
  assert.deepEqual(inner, ['1989', '1988', '1987', '1986', '1985', '1984', '1983', '1982', '1981', '1980']);
  const asked = dspace.state.requests.filter((r) => r.path === '/api/discover/facets/dateIssued').length;
  assert.ok(asked <= 2 + 10 + 1, `${asked} facet requests`);
});

test('without a date filter in discovery the index keeps "Jump to"', async () => {
  dateFilter = false;
  const body = await page('/browse/dateissued');
  assert.match(body, /Jump to/);
  assert.match(body, /name="startsWith"/);
});

test('the search\'s date filter offers the years that have items instead of text fields', async () => {
  data[2019] = 0;
  const body = await page(`/search?scope=${COLLECTION}&f.dateIssued.min=2018`);
  const form = body.slice(body.indexOf('<form class="facet-range"'), body.indexOf('</form>', body.indexOf('<form class="facet-range"')));
  assert.doesNotMatch(form, /<input name="f\.dateIssued/);
  assert.deepEqual(options(form, 'f.dateIssued.min'), ['', '2015', '2016', '2017', '*2018', '2020', '2021', '2022', '2023', '2024', '2025', '2026']);
  assert.deepEqual(options(form, 'f.dateIssued.max'), ['*', '2015', '2016', '2017', '2018', '2020', '2021', '2022', '2023', '2024', '2025', '2026']);
  // a value from a link that is not a year with items stays as it is
  const odd = await page('/search?f.dateIssued.min=1990');
  assert.ok(options(odd, 'f.dateIssued.min').includes('*1990'));
});
