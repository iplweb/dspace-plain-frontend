// Generator of acts-citations.json (test/acts-citation.test.mjs): runs
// dspace-iplweb's OWN citation code (citation.model.ts, citation-render.ts,
// citation-js 0.9.0) on item metadata and writes what it produces, so that the
// plain port can be compared with the original.
//
// Regenerate: in a scratch directory copy dspace-iplweb's
// images/frontend/citation/package{,-lock}.json, `npm ci`, copy
// images/frontend/overlay/src/app/iplweb-citation/citation{.model,-render}.ts
// and this file there, then
//   npx tsx acts-citations.make.ts items.json acts-citations.json
// where items.json is [{ uuid, metadata }] (REST /api/core/items/<uuid>
// metadata of a few items of the demo data; provenance and accession dates
// dropped, values cut at 200 characters). Then write one item per line.
import { readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as core from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import '@citation-js/plugin-csl';
import '@citation-js/plugin-ris';
import { renderCitation } from './citation-render';
import { CITATION_STYLES, itemToCsl, missingFields, citationFilename } from './citation.model';

const ASSETS = process.env.HOME + '/Programowanie/dspace-iplweb/images/frontend/citation/assets';
const read = (p: string) => readFile(join(ASSETS, p), 'utf8');
const md = (o: Record<string, string | string[]>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).map((value) => ({ value }))]));
const synthetic = [
  { uuid: 'syn-article', metadata: md({
    'dc.title': 'Ochrona danych osobowych w praktyce', 'dc.contributor.author': ['Kowalska, Anna', 'Nowak, Jan'],
    'dc.date.issued': '2023-05-10', 'dc.relation.ispartof': 'Przegląd Prawniczy', 'oaire.citation.volume': '12',
    'oaire.citation.issue': '3', 'oaire.citation.startPage': '45', 'oaire.citation.endPage': '67',
    'dc.identifier.doi': 'https://doi.org/10.1234/pp.2023.003', 'dc.identifier.issn': '1234-5678',
    'dc.identifier.uri': 'https://repository.example.org/handle/123456789/42', 'dc.language.iso': 'pl', 'dc.type': 'Article',
    'dc.description.abstract': 'Streszczenie artykułu.', 'dc.subject': ['RODO', 'prywatność'] }) },
  { uuid: 'syn-edited-book', metadata: md({
    'dc.title': 'Studia nad prawem', 'dc.contributor.editor': ['Wiśniewski, Piotr', 'Zielińska, Ewa'], 'dc.date.issued': '2020',
    'dc.publisher': 'Wydawnictwo Przykładowe', 'dc.identifier.isbn': '978-83-0000-000-0', 'dc.type': 'Book',
    'dc.relation.ispartofseries': 'Biblioteka Prawa;7' }) },
  { uuid: 'syn-chapter', metadata: md({
    'dc.title': 'Łódzkie źródła', 'dc.contributor.author': ['Żółć, Gęślą', 'World Health Organization'],
    'dc.contributor.editor': 'Editor, Ed', 'dc.date.issued': '2019-11', 'dc.relation.ispartof': 'Księga pamiątkowa',
    'dc.publisher': 'PWN', 'dc.type': 'Book chapter', 'dc.citation.spage': '10', 'dc.citation.epage': '20' }) },
  { uuid: 'syn-thesis', metadata: md({
    'dc.title': 'A thesis & <i>things</i>', 'dc.contributor.author': 'Smith, John, Jr.', 'dc.date.issued': '2021-02-30',
    'dc.type': 'Doctoral thesis', 'dc.publisher': 'University of Example', 'dc.identifier': 'doi:10.5555/abc%2Fdef.' }) },
  { uuid: 'syn-empty', metadata: md({ 'dc.identifier.uri': 'http://hdl.handle.net/20.500.1/2' }) },
  { uuid: 'syn-dataset', metadata: md({ 'dc.title': 'Measurements', 'dc.creator': 'Lab, The', 'dc.date.created': 'circa 1999',
    'dspace.entity.type': 'Dataset', 'dc.identifier.other': 'https://doi.org/10.7777/xyz' }) },
];
async function main() {
const items = [...JSON.parse(readFileSync(process.argv[2], 'utf8')), ...synthetic];
const out: unknown[] = [];
for (const item of items) {
  const url = `http://plain.example/items/${item.uuid}`;
  const csl = itemToCsl(item.metadata, item.uuid, url);
  const results: Record<string, unknown> = {};
  for (const style of CITATION_STYLES) {
    for (const locale of ['en-US', 'pl-PL']) {
      if (style.kind !== 'csl' && locale === 'pl-PL') continue; // files do not depend on the locale
      results[`${style.key}|${locale}`] = await renderCitation(core as any, csl, style, locale, read);
    }
    results[`filename|${style.key}`] = citationFilename(csl.title, style);
  }
  out.push({ uuid: item.uuid, url, metadata: item.metadata, csl, missing: missingFields(csl), results });
}
writeFileSync(process.argv[3], JSON.stringify(out, null, 1) + '\n');
console.log('items', out.length);
}
main();
