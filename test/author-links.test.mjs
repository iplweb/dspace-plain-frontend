// Authors with a BPP / ORCID authority key (plugins/item/author-links.mjs):
// bpp:<id>, orcid:<iD> or both joined with "|". On the item page the name keeps
// its link to the author index and gets a small "in BPP" link (when BPP_URL is
// set) and the ORCID iD icon. Other keys add nothing. The icon's fixed colours
// must stand out (3:1) from every theme's backgrounds, light and dark.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';

import { LAYOUTS, PALETTES, composeTheme } from '../contrib/themes/iplweb/engine/schemes.mjs';
import { contrast } from '../contrib/themes/iplweb/engine/color.mjs';
import { contrastPairs } from '../contrib/themes/iplweb/render.mjs';
import { ORCID_GREEN, ORCID_RING, bppBaseUrl, parseAuthorKey } from '../plugins/item/author-links.mjs';
import { actsSite } from './helpers/acts-site.mjs';
import { ITEM, asDSpace, item, serveMultilingual } from './fixtures/multilingual.mjs';

const ORCID = '0000-0002-1825-0097';

describe('parseAuthorKey', () => {
  test('bpp, orcid, both in any order', () => {
    assert.deepEqual(parseAuthorKey('bpp:1'), { bpp: '1' });
    assert.deepEqual(parseAuthorKey(`bpp:1234|orcid:${ORCID}`), { bpp: '1234', orcid: ORCID });
    assert.deepEqual(parseAuthorKey(`orcid:${ORCID}|bpp:1234`), { bpp: '1234', orcid: ORCID });
    assert.deepEqual(parseAuthorKey(`orcid:0000-0001-5109-370X`), { orcid: '0000-0001-5109-370X' });
  });

  test('anything else is not ours', () => {
    for (const key of [null, undefined, '', 'bpp:', 'bpp:abc', 'bpp:01', 'bpp:1 ', 'bpp:-1', 'bpp:1/../x',
      'orcid:0000-0002-1825-009', 'orcid:0000-0002-1825-0097x', 'orcid:https://orcid.org/0000-0002-1825-0097',
      'virtual::abc', '9a1b2c3d-0000-4000-8000-000000000000', 'bpp:1|bpp:2', 'bpp:1|', 'bpp:1|scopus:2',
      'BPP:1', 'will be generated::bpp:1', 42]) {
      assert.equal(parseAuthorKey(key), null, String(key));
    }
  });
});

describe('bppBaseUrl', () => {
  test('http(s) without the trailing slash; empty: none', () => {
    const warnings = [];
    const warn = (m) => warnings.push(m);
    assert.equal(bppBaseUrl('https://bpp.example.edu.pl/', warn), 'https://bpp.example.edu.pl');
    assert.equal(bppBaseUrl(' https://bpp.example.edu.pl ', warn), 'https://bpp.example.edu.pl');
    assert.equal(bppBaseUrl('http://bpp.local:8000/sub/', warn), 'http://bpp.local:8000/sub');
    assert.equal(bppBaseUrl('', warn), '');
    assert.equal(bppBaseUrl(undefined, warn), '');
    assert.deepEqual(warnings, []);
  });

  test('not an http(s) address: none, with a warning', () => {
    for (const bad of ['bpp.example.edu.pl', 'javascript:alert(1)', 'ftp://bpp.example', 'https://bpp.example/?a=1',
      'https://u:p@bpp.example']) {
      const warnings = [];
      assert.equal(bppBaseUrl(bad, (m) => warnings.push(m)), '', bad);
      assert.equal(warnings.length, 1, bad);
    }
  });
});

const AUTHORS = [
  { value: 'Kowalski, Jan', authority: `bpp:1234|orcid:${ORCID}`, confidence: 600, place: 0 },
  { value: 'Nowak, Anna', authority: 'bpp:77', confidence: 600, place: 1 },
  { value: 'Lee, Ann', authority: `orcid:${ORCID}`, confidence: 600, place: 2 },
  { value: 'Smith, <b>Bob</b>', authority: null, confidence: -1, place: 3 },
  { value: 'Other, Key', authority: 'scopus:5', confidence: 600, place: 4 },
];

async function siteWith(extraConfig) {
  const site = await actsSite([], extraConfig);
  serveMultilingual(site.dspace);
  site.dspace.on(`GET /api/core/items/${ITEM}`, (req, { query }) => {
    const it = item();
    it.metadata['dc.contributor.author'] = structuredClone(AUTHORS);
    return { json: asDSpace(it, query) };
  });
  return site;
}

/** The authors' field of the item page. */
async function authorsField(site, lang = 'en') {
  const res = await site.get(`/items/${ITEM}`, { 'Accept-Language': lang, Cookie: `lang=${lang}` });
  assert.equal(res.status, 200);
  const page = await res.text();
  const start = page.indexOf('>Kowalski, Jan</a>');
  assert.ok(start > 0, 'the authors are shown');
  const field = page.slice(page.lastIndexOf('<div class="field">', start), page.indexOf('</div></div>', start) + 12);
  return field;
}

describe('item page with BPP_URL', () => {
  let site;
  before(async () => {
    site = await siteWith({ bpp: { url: 'https://bpp.example.edu.pl' } });
  });
  after(() => site.close());

  test('the name links to the author index, then "in BPP" and the ORCID iD', async () => {
    const field = await authorsField(site);
    assert.match(field, /<a href="\/browse\/author\?startsWith=Kowalski%2C%20Jan">Kowalski, Jan<\/a> <a class="author-bpp" href="https:\/\/bpp\.example\.edu\.pl\/bpp\/autor\/1234\/" rel="noopener" aria-label="Kowalski, Jan in BPP">in BPP<\/a> <a class="author-orcid" href="https:\/\/orcid\.org\/0000-0002-1825-0097" rel="noopener" aria-label="ORCID iD: 0000-0002-1825-0097"/);
    assert.match(field, /href="https:\/\/bpp\.example\.edu\.pl\/bpp\/autor\/77\/"/);
    assert.equal((field.match(/class="author-bpp"/g) ?? []).length, 2);
    assert.equal((field.match(/class="author-orcid"/g) ?? []).length, 2, 'Kowalski and Lee');
    assert.doesNotMatch(field, /target=/);
    // no key, another key: the name only; the value escaped
    assert.match(field, /Smith, &lt;b&gt;Bob&lt;\/b&gt;<\/a><\/div>/);
    assert.match(field, />Other, Key<\/a><\/div>/);
    assert.doesNotMatch(field, /scopus/);
  });

  test('Polish labels', async () => {
    const field = await authorsField(site, 'pl');
    assert.match(field, /aria-label="Kowalski, Jan w BPP">w BPP<\/a>/);
    assert.match(field, /aria-label="ORCID iD: 0000-0002-1825-0097"/);
  });
});

describe('item page without BPP_URL', () => {
  let site;
  before(async () => {
    site = await siteWith({});
  });
  after(() => site.close());

  test('no BPP links, the ORCID iD stays', async () => {
    const field = await authorsField(site);
    assert.doesNotMatch(field, /author-bpp|\/bpp\/autor\//);
    assert.equal((field.match(/class="author-orcid"/g) ?? []).length, 2);
  });
});

describe('ORCID iD icon contrast', () => {
  const edge = (bg) => Math.max(contrast(ORCID_GREEN, bg), contrast(ORCID_RING, bg));

  test('iplweb: every layout × palette, light and dark (contrastPairs)', () => {
    const failures = [];
    let checked = 0;
    for (const layout of LAYOUTS) {
      for (const palette of PALETTES) {
        for (const mode of ['light', 'dark']) {
          for (const p of contrastPairs(composeTheme(layout.id, palette.id), mode).filter((x) => x.what.startsWith('ORCID'))) {
            checked += 1;
            if (p.ratio < p.min) {
              failures.push(`${layout.id}/${palette.id}/${mode}: ${p.what} ${p.ratio.toFixed(2)}`);
            }
          }
        }
      }
    }
    assert.ok(checked > 0);
    assert.deepEqual(failures, []);
  });

  test('plain, dspace and forest themes: --bg and --surface of both modes', () => {
    const sheets = ['../themes/plain/theme.css', '../themes/dspace/theme.css', '../contrib/themes/forest/theme.css'];
    const failures = [];
    let checked = 0;
    for (const sheet of sheets) {
      const css = readFileSync(new URL(sheet, import.meta.url), 'utf8');
      for (const [, name, color] of css.matchAll(/--(bg|surface):\s*(#[0-9a-f]{3,8})\b/gi)) {
        checked += 1;
        if (edge(color) < 3) {
          failures.push(`${sheet} --${name} ${color}: ${edge(color).toFixed(2)}`);
        }
      }
    }
    assert.ok(checked >= 8, `${checked} backgrounds`);
    assert.deepEqual(failures, []);
  });
});
