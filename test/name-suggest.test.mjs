// iplweb-name-suggest: settings, merging and ranking, the JSON endpoint and the
// page without JavaScript against a fake DSpace, the markup hooks, and the
// browser script (ns.js) in node:vm on a small fake DOM.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { clearConfigCache } from '../plugins/submission/rest.mjs';
import { placeValue } from '../contrib/plugins/iplweb-name-suggest/index.mjs';
import {
  browseFor, cleanQuery, createCache, createRateLimiter, fold, mergeNames, namesOf, sourcePath, splitName,
} from '../contrib/plugins/iplweb-name-suggest/model.mjs';
import { DEFAULT_FIELDS, nameSuggestSettings } from '../contrib/plugins/iplweb-name-suggest/settings.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';
import { MiniEvent, createDocument } from './helpers/mini-dom.mjs';

// ---- settings and model ----------------------------------------------------------

test('settings: defaults, overrides, problems', () => {
  const d = nameSuggestSettings({}, {});
  assert.deepEqual(d.fields, DEFAULT_FIELDS);
  assert.deepEqual(d.sources.get('dc.contributor.author'), [{ type: 'facet', name: 'author' }, { type: 'browse', name: 'author' }]);
  assert.deepEqual([d.limit, d.cacheMs, d.ratePerMinute], [10, 60000, 120]);
  assert.deepEqual(d.problems, []);

  const s = nameSuggestSettings({}, {
    NAME_SUGGEST_FIELDS: 'dc.contributor.author, dc.creator ,dc.contributor.other',
    NAME_SUGGEST_SOURCES: 'dc.creator=browse;dc.contributor.author=facet:person|browse:author;dc.contributor.other=',
    NAME_SUGGEST_LIMIT: '500',
    NAME_SUGGEST_RATE: '0',
  });
  assert.deepEqual(s.fields, ['dc.contributor.author', 'dc.creator'], 'a field with no sources gets nothing');
  assert.deepEqual(s.sources.get('dc.creator'), [{ type: 'browse', name: null }]);
  assert.deepEqual(s.sources.get('dc.contributor.author'), [{ type: 'facet', name: 'person' }, { type: 'browse', name: 'author' }]);
  assert.equal(s.limit, 50);
  assert.equal(s.ratePerMinute, 0);

  const own = nameSuggestSettings({ nameSuggest: { fields: ['dc.creator'], sources: { 'dc.creator': ['facet:author'] }, limit: 5 } }, { NAME_SUGGEST_LIMIT: '7' });
  assert.deepEqual(own.fields, ['dc.creator']);
  assert.deepEqual(own.sources.get('dc.creator'), [{ type: 'facet', name: 'author' }]);
  assert.equal(own.limit, 5, 'the configuration file wins');

  const bad = nameSuggestSettings({}, { NAME_SUGGEST_FIELDS: 'author,dc.creator', NAME_SUGGEST_SOURCES: 'dc.creator=solr:x;nonsense;dc.title=browse' });
  assert.deepEqual(bad.fields, [], 'dc.creator lost its only source');
  assert.equal(bad.problems.length, 4, bad.problems.join('\n'));
});

test('model: requests, answers, merging and ranking', () => {
  assert.equal(sourcePath({ type: 'facet', name: 'author' }, 'nowak, j', 10), '/api/discover/facets/author?prefix=nowak%2C%20j&size=10');
  assert.equal(sourcePath({ type: 'browse', name: 'author' }, 'Żak', 5), '/api/discover/browses/author/entries?sort=default,ASC&startsWith=%C5%BBak&size=5');
  assert.deepEqual(namesOf({ type: 'facet' }, { _embedded: { values: [{ label: 'Nowak, Jan', count: 3 }, { label: ' ' }, { count: 1 }] } }), [{ value: 'Nowak, Jan', count: 3 }]);
  assert.deepEqual(namesOf({ type: 'browse' }, { _embedded: { entries: [{ value: 'Nowak, Anna ', count: 2 }] } }), [{ value: 'Nowak, Anna', count: 2 }]);
  assert.deepEqual(namesOf({ type: 'browse' }, null), []);

  const browses = [
    { id: 'dateissued', browseType: 'flatBrowse', metadata: ['dc.date.issued'] },
    { id: 'author', browseType: 'valueList', metadata: ['dc.contributor.*', 'dc.creator'] },
    { id: 'subject', browseType: 'valueList', metadata: ['dc.subject.*'] },
  ];
  assert.equal(browseFor(browses, 'dc.contributor.editor'), 'author');
  assert.equal(browseFor(browses, 'dc.creator'), 'author');
  assert.equal(browseFor(browses, 'dc.date.issued'), null, 'not a value list');
  assert.equal(browseFor(browses, 'dc.publisher'), null);

  const facet = [{ value: 'Kowalska-Nowak, Ewa', count: 9 }, { value: 'Nowak, Jan', count: 2 }, { value: 'nowak, jan', count: 5 }];
  const browse = [{ value: 'Nowak', count: 1 }, { value: 'Nowakowski, Piotr', count: 4 }, { value: 'Nowak, Jan', count: 3 }];
  assert.deepEqual(mergeNames([facet, browse], 'nowak', 10), [
    { value: 'Nowak', count: 1 }, // the query itself
    { value: 'Nowak, Jan', count: 5 }, // starts with it; one entry, the larger count
    { value: 'Nowakowski, Piotr', count: 4 },
    { value: 'Kowalska-Nowak, Ewa', count: 9 }, // a word starts with it
  ]);
  assert.equal(mergeNames([facet, browse], 'nowak', 2).length, 2);
  assert.equal(fold('Łódź Żółć'), 'lodz zolc');
  assert.equal(cleanQuery('  Nowak,\n  Jan  '), 'Nowak, Jan');
  assert.deepEqual(splitName('Nowak, Jan Maria'), ['Nowak', 'Jan Maria']);
  assert.deepEqual(splitName('Nowak'), ['Nowak', '']);
});

test('model: the cache keeps complete answers for a while, joins running ones', async () => {
  let t = 0;
  let runs = 0;
  const cache = createCache({ max: 2, ttlMs: 100, now: () => t });
  const produce = (complete = true) => async () => {
    runs += 1;
    return { names: [], complete };
  };
  const [a, b] = await Promise.all([cache.get('k', produce()), cache.get('k', produce())]);
  assert.deepEqual([a.state, b.state, runs], ['miss', 'joined', 1]);
  assert.equal((await cache.get('k', produce())).state, 'hit');
  t = 150;
  assert.equal((await cache.get('k', produce())).state, 'miss');
  await cache.get('x', produce(false));
  assert.equal((await cache.get('x', produce())).state, 'miss', 'an incomplete answer is not kept');
  await cache.get('y', produce());
  assert.equal(cache.size(), 2);
});

test('model: the rate limit counts per key in a sliding minute', () => {
  let t = 0;
  const limiter = createRateLimiter({ perMinute: 2, now: () => t });
  assert.equal(limiter.allow('a').ok, true);
  assert.equal(limiter.allow('a').ok, true);
  const over = limiter.allow('a');
  assert.deepEqual(over, { ok: false, retryAfterS: 60 });
  assert.equal(limiter.allow('b').ok, true, 'another session');
  t = 60001;
  assert.equal(limiter.allow('a').ok, true);
  assert.equal(createRateLimiter({ perMinute: 0 }).allow('a').ok, true);
});

test('placeValue: replaces the value at its position, appends past the end', () => {
  const plain = [{ value: 'A, B', language: 'en', authority: 'x', confidence: 600 }, { value: 'C' }];
  assert.deepEqual(placeValue({ repeatable: true }, plain, 1, 'Nowak, Jan').map((v) => v.value), ['A, B', 'Nowak, Jan']);
  assert.deepEqual(placeValue({ repeatable: true }, plain, 0, 'X')[0], {
    value: 'X', language: 'en', authority: null, confidence: -1, securityLevel: null,
  });
  assert.equal(placeValue({ repeatable: true }, plain, 0, 'A, B')[0].authority, 'x', 'the same value keeps its authority');
  assert.deepEqual(placeValue({ repeatable: true }, plain, 2, 'New').map((v) => v.value), ['A, B', 'C', 'New']);
  assert.deepEqual(placeValue({ repeatable: false }, [{ value: 'Old' }], 1, 'New').map((v) => v.value), ['New']);
  assert.deepEqual(placeValue({ repeatable: false }, [], 0, 'New').map((v) => v.value), ['New']);
});

// ---- pages ---------------------------------------------------------------------

const COLLECTION = '22222222-2222-2222-2222-222222222222';
const ITEM = '44444444-4444-4444-4444-444444444444';
const link = (path) => ({ href: `http://dspace.example/server${path}` });

const FORM = {
  rows: [
    { fields: [{ input: { type: 'onebox' }, label: 'Author', repeatable: true, selectableMetadata: [{ metadata: 'dc.contributor.author' }] }] },
    { fields: [{ input: { type: 'name' }, label: 'Editor', repeatable: false, selectableMetadata: [{ metadata: 'dc.contributor.editor' }] }] },
    { fields: [{ input: { type: 'onebox' }, label: 'Advisor', selectableMetadata: [{ metadata: 'dc.contributor.advisor', controlledVocabulary: 'people' }] }] },
    { fields: [{ input: { type: 'onebox' }, label: 'Title', mandatory: true, selectableMetadata: [{ metadata: 'dc.title' }] }] },
  ],
};

function submission(id, data) {
  return {
    id,
    type: 'workspaceitem',
    errors: [],
    sections: { one: data },
    _links: { self: link(`/api/submission/workspaceitems/${id}`) },
    _embedded: {
      item: { uuid: ITEM, metadata: {}, inArchive: false },
      collection: { uuid: COLLECTION, name: 'Articles', metadata: {} },
      submissionDefinition: {
        id: 'traditional',
        _embedded: {
          sections: {
            _embedded: {
              sections: [
                { id: 'collection', header: 'submit.progressbar.collection', mandatory: true, sectionType: 'collection', _links: {} },
                { id: 'one', header: 'submit.progressbar.describe.stepone', mandatory: true, sectionType: 'submission-form', _links: { config: link('/api/config/submissionforms/one') } },
              ],
            },
          },
        },
      },
    },
  };
}

const value = (v, place) => ({
  value: v, language: null, authority: null, confidence: -1, place,
});

let dspace;
let site;
let items;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false,
    nameSuggest: { limit: 3, cacheMs: 60000, ratePerMinute: 8 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/info/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/account/index.mjs', '../plugins/mydspace/index.mjs', '../plugins/workflow/index.mjs',
    '../plugins/submission/index.mjs', '../plugins/edit-item/index.mjs',
    '../contrib/plugins/iplweb-name-suggest/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };

  dspace.on('GET /api/submission/workspaceitems/7', () => ({ json: items[7] }));
  dspace.on('PATCH /api/submission/workspaceitems/7', () => ({ json: items[7] }));
  dspace.on('GET /api/config/submissionforms/one', () => ({ json: FORM }));
  dspace.on('GET /api/submission/vocabularies/people', () => ({ json: { name: 'people', hierarchical: false } }));
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({
    json: {
      uuid: ITEM, id: ITEM, type: 'item', name: 'Paper', inArchive: true, metadata: { 'dc.title': [{ value: 'Paper' }], 'dc.contributor.author': [{ value: 'Nowak, Jan' }] }, _links: {},
    },
  }));
});
after(async () => {
  site.server.close();
  await dspace.close();
});
/** The author facet and browse index of the fake repository. */
function nameSources() {
  dspace.on('GET /api/discover/facets/author', (req, r) => ({
    json: {
      _embedded: {
        values: [{ label: 'Kowalska-Nowak, Ewa', count: 9 }, { label: 'Nowak, Jan', count: 2 }, { label: `Nowak, ${r.query.get('prefix')}`, count: 1 }],
      },
    },
  }));
  dspace.on('GET /api/discover/browses/author/entries', () => ({
    json: { _embedded: { entries: [{ value: 'Nowak, Jan', count: 4 }, { value: 'Nowakowski, Piotr', count: 1 }] } },
  }));
}

beforeEach(() => {
  nameSources();
  items = { 7: submission(7, { 'dc.contributor.author': [value('Kowalski, Jan', 0), value('nowak', 1)], 'dc.title': [value('A title', 0)] }) };
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['canEditMetadata', 'canEditItem']);
  dspace.state.requests.length = 0;
  site.app.nameSuggestCache.clear();
  clearConfigCache();
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  return r.headers.get('set-cookie').split(';')[0];
}

const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const requests = (method, path) => dspace.state.requests.filter((r) => r.method === method && r.path === path);
const unescape = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('endpoint: logged in only, configured fields only', async () => {
  const anon = await get('/_iplweb/name-suggest?field=dc.contributor.author&q=nowak');
  assert.equal(anon.status, 403);
  const cookie = await login();
  assert.equal((await get('/_iplweb/name-suggest?field=dc.title&q=nowak', cookie)).status, 404);
  const short = await (await get('/_iplweb/name-suggest?field=dc.contributor.author&q=n', cookie)).json();
  assert.deepEqual(short.names, []);
  assert.equal(dspace.state.requests.filter((r) => r.path.startsWith('/api/discover')).length, 0, 'no REST for one letter');
});

test('endpoint: both sources asked as the user, names merged, ranked and cut to the limit, then cached', async () => {
  const cookie = await login();
  const r = await get('/_iplweb/name-suggest?field=dc.contributor.author&q=%20Nowak%20', cookie);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  const body = await r.json();
  assert.equal(body.query, 'Nowak');
  assert.deepEqual(body.names, [
    { value: 'Nowak, Jan', count: 4 },
    { value: 'Nowak, Nowak', count: 1 },
    { value: 'Nowakowski, Piotr', count: 1 },
  ]);
  assert.equal(body.status, 'Names found: 3. The last option adds what you typed.');
  const [facet] = requests('GET', '/api/discover/facets/author');
  assert.equal(facet.query.get('prefix'), 'Nowak');
  assert.equal(facet.query.get('size'), '3');
  assert.equal(facet.user, ANN.uuid, 'with the user\'s token');
  const [browse] = requests('GET', '/api/discover/browses/author/entries');
  assert.equal(browse.query.get('startsWith'), 'Nowak');
  assert.equal(browse.query.get('sort'), 'default,ASC');
  assert.equal(browse.user, ANN.uuid);
  // again, another case: from the cache
  const again = await get('/_iplweb/name-suggest?field=dc.contributor.author&q=nowak', cookie);
  assert.equal(again.headers.get('x-name-suggest-cache'), 'hit');
  assert.equal(requests('GET', '/api/discover/facets/author').length, 1);
  // Polish texts
  const pl = await (await fetch(`${site.base}/_iplweb/name-suggest?field=dc.contributor.editor&q=nowak`, { headers: { Cookie: cookie, 'Accept-Language': 'pl' } })).json();
  assert.equal(pl.names.length, 3);
});

test('endpoint: a source the repository does not have gives no names; a failing one is not cached', async () => {
  const cookie = await login();
  dspace.on('GET /api/discover/facets/author', () => ({ status: 400, json: { message: 'no such facet' } }));
  dspace.on('GET /api/discover/browses/author/entries', () => ({ status: 500, json: { message: 'boom' } }));
  const body = await (await get('/_iplweb/name-suggest?field=dc.contributor.advisor&q=zz', cookie)).json();
  assert.deepEqual(body.names, []);
  assert.equal(body.status, 'No names found. Enter adds what you typed.');
  assert.equal((await get('/_iplweb/name-suggest?field=dc.contributor.advisor&q=zz', cookie)).headers.get('x-name-suggest-cache'), 'miss');
});

test('endpoint: at most NAME_SUGGEST_RATE requests a minute per session', async () => {
  const cookie = await login();
  const statuses = [];
  for (let i = 0; i < 9; i += 1) {
    const r = await get(`/_iplweb/name-suggest?field=dc.contributor.author&q=ab${i}`, cookie);
    statuses.push(r.status);
    if (r.status === 429) {
      assert.ok(Number(r.headers.get('retry-after')) > 0);
    }
  }
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 200, 200, 429]);
});

test('submission form: hooks and "Find" only on configured plain name fields', async () => {
  const cookie = await login();
  const page = await (await get('/workspaceitems/7/edit', cookie)).text();
  assert.match(page, /data-ns-config data-ns-endpoint="\/_iplweb\/name-suggest" data-ns-script="\/_plain\/page\/iplweb-name-suggest\.[^"]+\.js"/);
  const hooks = [...page.matchAll(/data-ns="([^"]+)" data-ns-kind="([^"]+)"/g)].map((m) => `${m[1]}:${m[2]}`);
  // author: two values, one empty row, the template; editor (a name pair): one row
  assert.deepEqual(hooks, ['dc.contributor.author:onebox', 'dc.contributor.author:onebox', 'dc.contributor.author:onebox', 'dc.contributor.author:onebox', 'dc.contributor.editor:name']);
  const finds = [...page.matchAll(/name="_action" value="(open:name-suggest:[^"]+)"/g)].map((m) => unescape(m[1]));
  assert.deepEqual(finds, [
    'open:name-suggest:section=one&field=dc.contributor.author&index=0',
    'open:name-suggest:section=one&field=dc.contributor.author&index=1',
    'open:name-suggest:section=one&field=dc.contributor.author&index=2',
    'open:name-suggest:section=one&field=dc.contributor.author&index=N',
    'open:name-suggest:section=one&field=dc.contributor.editor&index=0',
  ]);
  assert.match(page, /class="button small secondary ns-find js-hide"/);
  assert.doesNotMatch(page, /data-ns="dc\.contributor\.advisor"/, 'a field with a vocabulary has its own suggestions');
  assert.doesNotMatch(page, /data-ns="dc\.title"/);
});

test('without JavaScript: "Find" saves, the page lists names, "Use" puts the name at its position', async () => {
  const cookie = await login();
  const form = await (await get('/workspaceitems/7/edit', cookie)).text();
  const body = new FormData();
  body.append('_token', tokenOf(form));
  body.append('sec.one.shown', '1');
  for (const v of ['Kowalski, Jan', 'nowak', '']) {
    body.append('m.one.dc.contributor.author.v', v);
  }
  body.append('m.one.dc.title.v', 'A title');
  body.append('_action', 'open:name-suggest:section=one&field=dc.contributor.author&index=1');
  const r = await fetch(`${site.base}/workspaceitems/7/edit`, { method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body });
  assert.equal(r.status, 303);
  const lookup = r.headers.get('location');
  assert.equal(lookup, '/workspaceitems/7/edit/name-suggest?section=one&field=dc.contributor.author&index=1');

  const page = await (await get(lookup, cookie)).text();
  assert.match(page, /<h1>Find a name: Author<\/h1>/);
  assert.match(page, /name="q" value="nowak"/, 'the value as saved is the query');
  const uses = [...page.matchAll(/name="value" value="([^"]+)" aria-label="Use/g)].map((m) => unescape(m[1]));
  assert.deepEqual(uses, ['Nowak, Jan', 'Nowak, nowak', 'Nowakowski, Piotr']);
  assert.match(page, /name="value" value="nowak">Add as new: “nowak”<\/button>/);
  assert.match(page, /href="\/workspaceitems\/7\/edit#section_one"/);

  dspace.state.requests.length = 0;
  const chosen = await fetch(`${site.base}${lookup}`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams({ _token: tokenOf(page), value: 'Nowak, Jan' }),
  });
  assert.equal(chosen.status, 303);
  assert.equal(chosen.headers.get('location'), '/workspaceitems/7/edit#section_one');
  const [patch] = requests('PATCH', '/api/submission/workspaceitems/7');
  const ops = JSON.parse(patch.text);
  assert.deepEqual(ops.map((o) => [o.op, o.path, o.value.map((v) => v.value)]), [
    ['add', '/sections/one/dc.contributor.author', ['Kowalski, Jan', 'Nowak, Jan']],
  ]);

  // "Add as new" of the text as saved: nothing to send
  dspace.state.requests.length = 0;
  const same = await fetch(`${site.base}${lookup}`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams({ _token: tokenOf(page), value: 'nowak' }),
  });
  assert.equal(same.status, 303);
  assert.equal(requests('PATCH', '/api/submission/workspaceitems/7').length, 0);

  // the empty row (index past the stored values): appended
  const added = await (await get('/workspaceitems/7/edit/name-suggest?section=one&field=dc.contributor.author&index=N&q=Nowakowski', cookie)).text();
  assert.match(added, /name="index" value="2"/);
  await fetch(`${site.base}/workspaceitems/7/edit/name-suggest?section=one&field=dc.contributor.author&index=2`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams({ _token: tokenOf(added), value: 'Nowakowski, Piotr' }),
  });
  const [append] = requests('PATCH', '/api/submission/workspaceitems/7');
  assert.deepEqual(JSON.parse(append.text)[0].value.map((v) => v.value), ['Kowalski, Jan', 'nowak', 'Nowakowski, Piotr']);

  // only configured, plain name fields; not logged in: the login page
  assert.equal((await get('/workspaceitems/7/edit/name-suggest?section=one&field=dc.title&index=0', cookie)).status, 404);
  assert.equal((await get('/workspaceitems/7/edit/name-suggest?section=one&field=dc.contributor.advisor&index=0', cookie)).status, 404);
  assert.match((await get(lookup)).headers.get('location'), /^\/login/);
});

test('the open:<name>:<query> action keeps other plugins\' open:<name>', async () => {
  const cookie = await login();
  const form = await (await get('/workspaceitems/7/edit', cookie)).text();
  for (const [action, location] of [
    ['open:pdf', '/workspaceitems/7/edit/pdf'],
    ['open:name-suggest:section=one&field=a%26b&x', '/workspaceitems/7/edit/name-suggest?section=one&field=a%26b&x='],
  ]) {
    const r = await fetch(`${site.base}/workspaceitems/7/edit`, {
      method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
      body: new URLSearchParams({ _token: tokenOf(form), _action: action }),
    });
    assert.equal(r.headers.get('location'), location);
  }
});

test('item metadata editor: the fields for the script', async () => {
  const cookie = await login();
  const page = await (await get(`/items/${ITEM}/edit/metadata`, cookie)).text();
  assert.match(page, /data-ns-config [^>]*data-ns-fields="dc\.contributor\.author,dc\.contributor\.editor,dc\.contributor\.advisor"/);
  assert.match(page, /name="m\.dc\.contributor\.author\.0\.value"/);
});

// ---- the browser script ---------------------------------------------------------------

const SCRIPT = readFileSync(new URL('../contrib/plugins/iplweb-name-suggest/ns.js', import.meta.url), 'utf8');
const LOADER = readFileSync(new URL('../contrib/plugins/iplweb-name-suggest/ns-loader.js', import.meta.url), 'utf8');

const NAMES = [{ value: 'Nowak, Jan', count: 4 }, { value: 'Nowakowski, Piotr', count: 1 }];

/** A page with the settings, a submission form (author onebox, editor name pair) and an edit-item table. */
function browserPage() {
  const { document, window, make } = createDocument();
  const config = make('span', {
    hidden: '', 'data-ns-config': '', 'data-ns-endpoint': '/_iplweb/name-suggest', 'data-ns-script': '/ns.js',
    'data-ns-new': 'Add new: “{text}”', 'data-ns-list': 'Names', 'data-ns-count': 'Items: {count}', 'data-ns-failed': 'Failed', 'data-ns-fields': 'dc.contributor.author',
  });
  const author = make('input', { type: 'text', name: 'm.one.dc.contributor.author.v', id: 'author' });
  const p1 = make('input', { type: 'text', name: 'm.one.dc.contributor.editor.p1' });
  const p2 = make('input', { type: 'text', name: 'm.one.dc.contributor.editor.p2' });
  const title = make('input', { type: 'text', name: 'm.one.dc.title.v' });
  const form = make('form', { 'data-submission': '' },
    make('div', { 'data-repeat-row': '' }, author, make('span', { 'data-ns': 'dc.contributor.author', 'data-ns-kind': 'onebox' })),
    make('div', { 'data-repeat-row': '' }, make('span', { class: 'subm-pair' }, p1, p2), make('span', { 'data-ns': 'dc.contributor.editor', 'data-ns-kind': 'name' })),
    make('div', { 'data-repeat-row': '' }, title));
  const existing = make('textarea', { name: 'm.dc.contributor.author.0.value' });
  const newField = make('input', { name: 'n.0.field', value: '' });
  const newValue = make('textarea', { name: 'n.0.value' });
  const table = make('form', { 'data-edit-metadata': '' }, make('table', {}, make('tr', {}, make('td', {}, existing)), make('tr', {}, make('td', {}, newField), make('td', {}, newValue))));
  document.body.append(config, form, table);

  const fetches = [];
  const timers = [];
  const events = [];
  for (const type of ['input', 'change']) {
    form.addEventListener(type, (e) => events.push(`${type}:${e.target.name}`));
  }
  let answer = () => ({ ok: true, status: 200, json: async () => ({ names: NAMES, status: `Names found: ${NAMES.length}.` }) });
  const context = {
    window,
    document,
    console,
    Event: MiniEvent,
    AbortController,
    TypeError,
    SyntaxError,
    setTimeout: (fn, ms, ...args) => timers.push(() => fn(...args)),
    clearTimeout: () => { timers.length = 0; },
    fetch: async (url, init) => {
      fetches.push(url);
      if (init.signal.aborted) {
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      }
      return answer();
    },
  };
  context.window.plainNameSuggest = undefined;
  vm.createContext(context);
  const flush = async () => {
    while (timers.length) {
      timers.shift()();
    }
    for (let i = 0; i < 5; i += 1) {
      await new Promise((r) => { setImmediate(r); });
    }
  };
  const type = async (input, text) => {
    input.focus();
    input.value = text;
    input.dispatchEvent(new MiniEvent('input', { bubbles: true }));
    await flush();
  };
  const key = (input, k) => input.dispatchEvent(new MiniEvent('keydown', { bubbles: true, key: k }));
  return {
    document, window, context, author, p1, p2, title, existing, newField, newValue, fetches, events, type, key, flush,
    setAnswer: (fn) => { answer = fn; },
    run: (source = SCRIPT) => vm.runInContext(source, context),
    panel: () => document.querySelector('.ns-panel'),
    options: () => document.querySelectorAll('[role=option]'),
  };
}

test('browser: typing shows names and "Add new"; arrows, Enter, Escape; ARIA combobox', async () => {
  const p = browserPage();
  p.run();
  await p.type(p.author, 'n');
  assert.equal(p.fetches.length, 0, 'one character: nothing asked');
  await p.type(p.author, 'nowak');
  assert.deepEqual(p.fetches, ['/_iplweb/name-suggest?field=dc.contributor.author&q=nowak']);
  assert.equal(p.author.getAttribute('role'), 'combobox');
  assert.equal(p.author.getAttribute('aria-autocomplete'), 'list');
  assert.equal(p.author.getAttribute('aria-controls'), 'ns-list');
  assert.equal(p.author.getAttribute('aria-expanded'), 'true');
  const panel = p.panel();
  assert.equal(panel.hidden, false);
  assert.equal(panel.parentNode, p.author.parentNode, 'under the field, in its row');
  assert.equal(p.document.querySelector('#ns-list').getAttribute('role'), 'listbox');
  assert.deepEqual(p.options().map((o) => o.textContent), ['Nowak, Jan4', 'Nowakowski, Piotr1', 'Add new: “nowak”']);
  assert.equal(p.document.querySelector('.ns-count').title, 'Items: 4');
  assert.equal(p.document.querySelector('[role=status]').textContent, 'Names found: 2.');

  p.key(p.author, 'ArrowDown');
  assert.equal(p.author.getAttribute('aria-activedescendant'), 'ns-opt-0');
  p.key(p.author, 'ArrowUp');
  assert.equal(p.author.getAttribute('aria-activedescendant'), 'ns-opt-2', 'wraps around');
  p.key(p.author, 'ArrowDown');
  assert.equal(p.options()[0].getAttribute('aria-selected'), 'true');
  assert.ok(p.options()[0].classList.contains('active'));
  const enter = p.key(p.author, 'Enter');
  assert.equal(enter, false, 'Enter does not submit the form');
  assert.equal(p.author.value, 'Nowak, Jan');
  assert.equal(panel.hidden, true);
  assert.equal(p.author.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(p.events.slice(-2), ['input:m.one.dc.contributor.author.v', 'change:m.one.dc.contributor.author.v'], 'autosave sees a change');
  assert.equal(p.fetches.length, 1, 'setting the value does not search again');

  // Escape closes; Enter without a highlighted option keeps the text and does not submit
  await p.type(p.author, 'kowal');
  assert.equal(panel.hidden, false);
  assert.equal(p.key(p.author, 'Escape'), false);
  assert.equal(panel.hidden, true);
  assert.equal(p.key(p.author, 'Enter'), true, 'closed: the form\'s own Enter');
  p.key(p.author, 'ArrowDown');
  assert.equal(panel.hidden, false, '↓ opens the list again');
  assert.equal(p.key(p.author, 'Enter'), false);
  assert.equal(p.author.value, 'kowal');
  assert.equal(panel.hidden, true);
});

test('browser: "Add new" keeps the text; a click chooses; leaving the field closes', async () => {
  const p = browserPage();
  p.run();
  await p.type(p.author, 'Zielińska, Ola');
  const before = p.events.length;
  p.key(p.author, 'ArrowUp'); // the last option: Add new
  assert.match(p.options()[2].textContent, /Add new: “Zielińska, Ola”/);
  p.key(p.author, 'Enter');
  assert.equal(p.author.value, 'Zielińska, Ola');
  assert.equal(p.events.length, before, 'nothing changed');

  await p.type(p.author, 'nowa');
  const down = new MiniEvent('mousedown', { bubbles: true });
  p.options()[1].dispatchEvent(down);
  assert.equal(down.defaultPrevented, true, 'the field keeps the focus');
  p.options()[1].querySelector('.ns-name').dispatchEvent(new MiniEvent('click', { bubbles: true }));
  assert.equal(p.author.value, 'Nowakowski, Piotr');

  await p.type(p.author, 'nowak');
  p.title.focus();
  assert.equal(p.panel().hidden, true);
  await p.type(p.title, 'nowak');
  assert.equal(p.fetches.length, 3, 'the title has no suggestions');
});

test('browser: a name pair gets both parts; the first-name box searches the whole name', async () => {
  const p = browserPage();
  p.run();
  await p.type(p.p1, 'nowak');
  assert.match(p.fetches.at(-1), /field=dc\.contributor\.editor&q=nowak$/);
  p.key(p.p1, 'ArrowDown');
  p.key(p.p1, 'Enter');
  assert.deepEqual([p.p1.value, p.p2.value], ['Nowak', 'Jan']);
  assert.deepEqual(p.events.slice(-4), ['input:m.one.dc.contributor.editor.p1', 'change:m.one.dc.contributor.editor.p1', 'input:m.one.dc.contributor.editor.p2', 'change:m.one.dc.contributor.editor.p2']);
  await p.type(p.p2, 'J');
  assert.match(p.fetches.at(-1), /q=Nowak%2C%20J$/);
  assert.match(p.options().at(-1).textContent, /Add new: “Nowak, J”/);
});

test('browser: item metadata editor values of the listed fields, new rows by their field', async () => {
  const p = browserPage();
  p.run();
  await p.type(p.existing, 'nowak');
  assert.match(p.fetches.at(-1), /field=dc\.contributor\.author&q=nowak$/);
  assert.equal(p.panel().parentNode.tagName, 'TD');
  p.key(p.existing, 'ArrowDown');
  p.key(p.existing, 'Enter');
  assert.equal(p.existing.value, 'Nowak, Jan');
  await p.type(p.newValue, 'nowak');
  assert.equal(p.fetches.length, 1, 'a new row without a listed field');
  p.newField.value = 'dc.contributor.author';
  await p.type(p.newValue, 'nowak');
  assert.equal(p.fetches.length, 2);
});

test('browser: failures show only "Add new"; stale answers are dropped', async () => {
  const p = browserPage();
  p.run();
  p.setAnswer(() => ({ ok: false, status: 429, json: async () => ({}) }));
  await p.type(p.author, 'nowak');
  assert.deepEqual(p.options().map((o) => o.textContent), ['Add new: “nowak”']);
  assert.equal(p.document.querySelector('[role=status]').textContent, 'Failed');
  p.setAnswer(() => { throw new TypeError('Failed to fetch'); });
  await p.type(p.author, 'nowakowski');
  assert.equal(p.document.querySelector('[role=status]').textContent, 'Failed');
  // an answer for what is no longer typed
  let release;
  p.setAnswer(() => new Promise((r) => { release = () => r({ ok: true, status: 200, json: async () => ({ names: NAMES, status: 'x' }) }); }));
  await p.type(p.author, 'kowal');
  p.author.value = 'kowalski';
  release();
  await p.flush();
  assert.deepEqual(p.options().map((o) => o.textContent), ['Add new: “nowakowski”'], 'the list of the earlier query stays');
});

test('browser: idempotent, loads once, starts again on plain:load', async () => {
  const p = browserPage();
  p.run(LOADER);
  const script = p.document.querySelector('script[data-ns-script]');
  assert.equal(script.src, '/ns.js');
  p.run(LOADER);
  p.document.dispatchEvent(new MiniEvent('plain:load', { bubbles: true }));
  assert.equal(p.document.querySelectorAll('script').length, 1, 'one script element');
  p.run();
  p.run(); // a second copy does nothing but start again
  await p.type(p.author, 'nowak');
  assert.equal(p.fetches.length, 1, 'one set of listeners');
  assert.equal(p.document.querySelectorAll('.ns-panel').length, 1);
  // the page content is swapped: the list goes with it, a new one is made
  p.panel().remove();
  p.document.dispatchEvent(new MiniEvent('plain:load', { bubbles: true }));
  await p.type(p.author, 'nowako');
  assert.equal(p.panel().hidden, false);
  assert.equal(p.document.querySelectorAll('.ns-panel').length, 1);
});
