// plugins/iiif: the IIIF viewer of item pages (dspace-angular 10.1
// mirador-viewer): its rules, the Mirador installer's tar and integrity
// handling, the item page against the fake DSpace, and the Mirador page.
//
// The Mirador page needs Mirador in plugins/iiif/node_modules (`make deps`);
// without it those tests are skipped.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';

import { checkIntegrity, extractPackage, installedVersion, KEEP, readTar, VERSION } from '../plugins/iiif/install-mirador.mjs';
import {
  iiifImages, imageCount, isIiifBundle, isIiifEnabled, isIiifSearchEnabled, manifestUrl, miradorPolicy, typeHasViewer, viewerUrl,
} from '../plugins/iiif/model.mjs';
import { actsSite, md } from './helpers/acts-site.mjs';

const miradorInstalled = installedVersion() !== null;
const needsMirador = miradorInstalled ? {} : { skip: 'Mirador not installed (npm ci in plugins/iiif)' };

const ITEM = '7a7a7a7a-0000-4000-8000-000000000001';
const PUBLIC_REST = 'https://repo.example/server';
const MANIFEST = `${PUBLIC_REST}/iiif/${ITEM}/manifest`;
const file = (uuid, mimetype) => ({ uuid, name: `${uuid}.${mimetype.split('/')[1]}`, mimetype });

/** A ustar archive of { name: text } (enough for readTar). */
function tar(entries) {
  const blocks = [];
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(name, 0, 'utf8');
    header.write(data.length.toString(8).padStart(11, '0'), 124, 'utf8');
    header.write('0', 156, 'utf8');
    header.write('ustar', 257, 'utf8');
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

describe('rules (item-iiif-utils.ts, mirador-viewer.service/component)', () => {
  it('dspace.iiif.enabled and iiif.search.enabled: the first value, "true" in any case', () => {
    assert.equal(isIiifEnabled({ metadata: md({ 'dspace.iiif.enabled': ' TRUE ' }) }), true);
    assert.equal(isIiifEnabled({ metadata: md({ 'dspace.iiif.enabled': ['false', 'true'] }) }), false);
    assert.equal(isIiifEnabled({ metadata: md({ 'dspace.iiif.enabled': 'yes' }) }), false);
    assert.equal(isIiifEnabled({ metadata: {} }), false);
    assert.equal(isIiifSearchEnabled({ metadata: md({ 'iiif.search.enabled': 'true' }) }), true);
    assert.equal(isIiifSearchEnabled({ metadata: {} }), false);
  });
  it('entity types with their own page have no viewer', () => {
    for (const t of [undefined, 'none', 'Publication', 'Dataset', 'Image']) {
      assert.equal(typeHasViewer(t), true, t);
    }
    for (const t of ['Person', 'OrgUnit', 'Project', 'Journal', 'JournalVolume', 'JournalIssue']) {
      assert.equal(typeHasViewer(t), false, t);
    }
  });
  it('images: the first 5 files of every IIIF bundle are counted', () => {
    assert.equal(isIiifBundle('ORIGINAL'), true);
    assert.equal(isIiifBundle('IIIF'), true);
    assert.equal(isIiifBundle('THUMBNAIL'), false);
    const bundles = {
      ORIGINAL: [file('a', 'application/pdf'), file('b', 'image/jpeg'), ...['c', 'd', 'e', 'f'].map((u) => file(u, 'image/png'))],
      THUMBNAIL: [file('t', 'image/jpeg')],
      IIIF: [file('g', 'image/tiff')],
    };
    assert.equal(imageCount(bundles), 5, '4 of the first 5 in ORIGINAL, 1 in IIIF, none in THUMBNAIL');
    assert.deepEqual(iiifImages(bundles).map((f) => f.uuid), ['b', 'c', 'd', 'e', 'f', 'g']);
    assert.equal(imageCount({}), 0);
  });
  it('iframe address: manifest, searchable, multi (setURL)', () => {
    assert.equal(manifestUrl('https://repo.example/server/', ITEM), MANIFEST);
    const one = new URL(viewerUrl({ manifest: MANIFEST, searchable: false, images: 1 }), 'http://x');
    assert.equal(one.pathname, '/iiif/mirador/index.html');
    assert.deepEqual([...one.searchParams], [['manifest', MANIFEST]]);
    const many = new URL(viewerUrl({ manifest: MANIFEST, searchable: false, images: 2 }), 'http://x');
    assert.equal(many.searchParams.get('multi'), 'true');
    const search = new URL(viewerUrl({ manifest: MANIFEST, searchable: true, images: 0 }), 'http://x');
    assert.deepEqual([...search.searchParams.keys()], ['manifest', 'searchable', 'multi']);
  });
  it('the Mirador page policy allows inline styles, the REST API and CSP_EXTRA', () => {
    const policy = miradorPolicy({ frameAncestors: "'self'", cspExtra: 'img-src http://localhost:8182; connect-src http://localhost:8182' }, 'http://localhost:8080');
    assert.match(policy, /style-src 'self' 'unsafe-inline'/);
    assert.match(policy, /script-src 'self';/);
    assert.match(policy, /connect-src 'self' https: http:\/\/localhost:8080 http:\/\/localhost:8182/);
    assert.match(policy, /img-src [^;]*http:\/\/localhost:8182/);
    assert.match(policy, /frame-ancestors 'self'/);
  });
});

describe('Mirador installer (install-mirador.mjs)', () => {
  it('reads tar entries, ustar prefixes and pax paths', () => {
    const long = `${'d'.repeat(120)}/file.txt`;
    const pax = (() => {
      const record = ` path=${long}\n`;
      let length = record.length + 3;
      length = `${length}${record}`.length;
      return `${length}${record}`;
    })();
    const archive = Buffer.concat([tar({ 'package/a.txt': 'A' }).subarray(0, -1024), (() => {
      const header = Buffer.alloc(512);
      header.write('PaxHeader', 0);
      header.write(Buffer.byteLength(pax).toString(8).padStart(11, '0'), 124);
      header.write('x', 156);
      const data = Buffer.from(pax);
      return Buffer.concat([header, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
    })(), tar({ 'short-name': 'B' })]);
    const files = readTar(archive);
    assert.equal(files.get('package/a.txt').toString(), 'A');
    assert.equal(files.get(long).toString(), 'B');
    assert.equal(files.has('short-name'), false);
  });
  it('keeps package.json, LICENSE and the dist bundle; checks integrity', () => {
    const tgz = gzipSync(tar({
      'package/package.json': JSON.stringify({ version: VERSION }),
      'package/LICENSE': 'Apache-2.0',
      'package/README.md': 'not kept',
      'package/dist/mirador.min.js': 'window.Mirador={};',
      'package/dist/mirador.min.js.LICENSE.txt': 'notices',
    }));
    const dir = mkdtempSync(path.join(os.tmpdir(), 'plain-iiif-test-'));
    try {
      extractPackage(tgz, dir);
      assert.equal(installedVersion(dir), VERSION);
      assert.equal(readFileSync(path.join(dir, 'dist', 'mirador.min.js'), 'utf8'), 'window.Mirador={};');
      assert.throws(() => readFileSync(path.join(dir, 'README.md')), { code: 'ENOENT' });
      assert.throws(() => extractPackage(gzipSync(tar({ 'package/package.json': '{}' })), dir), /LICENSE is missing/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    assert.deepEqual(KEEP.slice(0, 2), ['package.json', 'LICENSE']);
    checkIntegrity(tgz, `sha512-${createHash('sha512').update(tgz).digest('base64')}`);
    assert.throws(() => checkIntegrity(tgz, 'sha512-AAAA'), /integrity mismatch/);
  });
});

describe('item pages (untyped-item.component.html)', () => {
  let site;
  let iiifEnabled = 'true';
  const item = (metadata, entityType) => ({ uuid: ITEM, id: ITEM, type: 'item', name: 'Atlas', entityType, metadata: md(metadata) });
  let current = item({ 'dc.title': 'Atlas', 'dspace.iiif.enabled': 'true' });
  const bundles = {
    _embedded: {
      bundles: [{
        uuid: 'b1', name: 'ORIGINAL', _embedded: {
          bitstreams: {
            _embedded: {
              bitstreams: ['p1', 'p2'].map((u) => ({
                uuid: u, name: `${u}.jpg`, sizeBytes: 1, _embedded: { format: { mimetype: 'image/jpeg' } }, _links: { content: { href: `x/${u}/content` } },
              })),
            },
          },
        },
      }],
    },
  };
  const configRequests = () => site.dspace.state.requests.filter((r) => r.path === '/api/config/properties/iiif.enabled').length;

  async function start(config) {
    site = await actsSite(['../../plugins/iiif/index.mjs', '../../plugins/ops/index.mjs'], config);
    site.dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: current }));
    site.dspace.on(`GET /api/core/items/${ITEM}/bundles`, () => ({ json: bundles }));
    site.dspace.on('GET /api/config/properties/iiif.enabled', () => ({ json: { name: 'iiif.enabled', values: [iiifEnabled] } }));
  }
  const page = async (p = `/items/${ITEM}`) => {
    site.app.invalidate({ all: true });
    const r = await site.get(p);
    return { status: r.status, text: await r.text(), csp: r.headers.get('content-security-policy') };
  };

  describe('IIIF_VIEWER=mirador', () => {
    before(() => start({ publicRest: PUBLIC_REST }));
    after(() => site.close());

    it('the viewer (or, without Mirador, the links) above the title', async () => {
      const { text } = await page();
      assert.ok(text.indexOf('id="iiif-viewer"') < text.indexOf('<h1'), 'above the heading');
      if (miradorInstalled) {
        const src = /<iframe title="Mirador Viewer" id="mirador-viewer" data-src="([^"]+)"/.exec(text)?.[1];
        assert.ok(src, 'iframe');
        const url = new URL(src.replaceAll('&amp;', '&'), 'http://x');
        assert.equal(url.pathname, '/iiif/mirador/index.html');
        assert.equal(url.searchParams.get('manifest'), MANIFEST);
        assert.equal(url.searchParams.get('multi'), 'true', 'two images');
        assert.equal(url.searchParams.get('searchable'), null);
        assert.match(text, /Use full screen for better viewing\./);
        assert.match(text, /<div data-iiif-viewer hidden>/);
        assert.match(text, /<noscript><div class="iiif-links"/);
        assert.match(text, /\/_plain\/page\/iiif-viewer\.[^"]+\.js/);
      } else {
        assert.doesNotMatch(text, /<iframe/);
        assert.match(text, /data-test="iiif-links"/);
      }
      assert.ok(text.includes(`href="${MANIFEST}"`), 'manifest link');
      assert.match(text, /href="\/bitstreams\/p2\/download">p2\.jpg/);
    });
    it('searchable items mark the viewer for the search query', { ...needsMirador }, async () => {
      current = item({ 'dc.title': 'Atlas', 'dspace.iiif.enabled': 'true', 'iiif.search.enabled': 'true' });
      const { text } = await page();
      assert.match(text, /<div data-iiif-viewer data-searchable hidden>/);
      assert.match(text, /searchable=true&amp;multi=true/);
    });
    it('nothing when the backend has iiif.enabled=false, the item is not enabled, it is a Person, or on the full page', async () => {
      current = item({ 'dc.title': 'Atlas', 'dspace.iiif.enabled': 'true' });
      iiifEnabled = 'false';
      assert.doesNotMatch((await page()).text, /iiif-viewer/);
      iiifEnabled = 'true';
      const before = configRequests();
      current = item({ 'dc.title': 'Atlas', 'dspace.iiif.enabled': 'false' });
      assert.doesNotMatch((await page()).text, /iiif-viewer/);
      current = item({ 'dc.title': 'Atlas', 'dspace.iiif.enabled': 'true' }, 'Person');
      assert.doesNotMatch((await page(`/entities/person/${ITEM}`)).text, /iiif-viewer/);
      current = item({ 'dc.title': 'Atlas', 'dspace.iiif.enabled': 'true' });
      assert.doesNotMatch((await page(`/items/${ITEM}/full`)).text, /id="iiif-viewer"/);
      assert.equal(configRequests(), before, 'iiif.enabled is only asked for items that have the viewer');
    });
    it('the Mirador page: Mirador, the configuration, its own CSP', { ...needsMirador }, async () => {
      const r = await site.get('/iiif/mirador/index.html?manifest=x');
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.match(text, /<div id="mirador" data-manifest-prefix="https:\/\/repo\.example\/server\/iiif\/"/);
      const scripts = [...text.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
      assert.deepEqual(scripts.map((s) => s.split('?')[0]), ['/iiif/mirador/mirador.js', '/iiif/mirador/config.js']);
      const csp = r.headers.get('content-security-policy');
      assert.match(csp, /style-src 'self' 'unsafe-inline'/);
      assert.match(csp, /connect-src 'self' https: https:\/\/repo\.example/);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      const js = await site.get(scripts[0]);
      assert.equal(js.status, 200);
      assert.match(js.headers.get('cache-control'), /immutable/);
      assert.match(await js.text(), /Mirador/);
      assert.equal((await site.get('/iiif/mirador/LICENSE.txt')).status, 200);
      assert.equal((await site.get('/iiif/mirador/mirador.min.js.LICENSE.txt')).status, 200);
    });
  });

  describe('IIIF_VIEWER=links and off', () => {
    after(() => site.close());
    it('links: the manifest and the images, no iframe, no Mirador page', async () => {
      current = item({ 'dc.title': 'Atlas', 'dspace.iiif.enabled': 'true' });
      await start({ publicRest: PUBLIC_REST, iiif: { viewer: 'links' } });
      const { text } = await page();
      assert.doesNotMatch(text, /<iframe/);
      assert.doesNotMatch(text, /<noscript>/);
      assert.ok(text.includes(`href="${MANIFEST}"`));
      assert.equal((await site.get('/iiif/mirador/index.html')).status, 404);
      await site.close();
    });
    it('off: nothing', async () => {
      await start({ publicRest: PUBLIC_REST, iiif: { viewer: 'off' } });
      assert.doesNotMatch((await page()).text, /iiif/i);
    });
  });
});
