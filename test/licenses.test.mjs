// The licence chosen from a list (plugins/common/licenses.mjs): recognising
// stored values, the configuration file, the item metadata tab (one choice
// sets dc.rights and dc.rights.uri) and the submission form field.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import {
  DEFAULT_LICENSES, OTHER, chosenValues, entryText, licensesFromEnv, normalizeUri, parseLicenses, recognize,
} from '../plugins/common/licenses.mjs';
import { itemTabs } from '../plugins/edit-item/common.mjs';
import { applyLicense } from '../plugins/edit-item/license.mjs';
import { buildPatch, parseForm as parseMetadataForm } from '../plugins/edit-item/patch.mjs';
import { renderField } from '../plugins/submission/fields.mjs';
import { parseForm, readField } from '../plugins/submission/model.mjs';
import { formSectionOps } from '../plugins/submission/patch.mjs';
import { SECTION_TYPES } from '../plugins/submission/sections.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const LIST = parseLicenses(DEFAULT_LICENSES);
const ITEM = '44444444-4444-4444-4444-444444444444';
const BY_NC_ND = 'https://creativecommons.org/licenses/by-nc-nd/4.0/';

test('licences: the default list, addresses written another way, names', () => {
  assert.deepEqual(LIST.map((e) => e.id), [
    'cc-by-4.0', 'cc-by-sa-4.0', 'cc-by-nc-4.0', 'cc-by-nc-sa-4.0', 'cc-by-nd-4.0', 'cc-by-nc-nd-4.0', 'cc-by-nc-nd-3.0-pl', 'cc0-1.0', 'in-copyright',
  ]);
  assert.equal(LIST[6].name, 'CC BY-NC-ND 3.0 PL');
  assert.equal(LIST[6].uri, 'https://creativecommons.org/licenses/by-nc-nd/3.0/pl/');
  for (const uri of ['http://creativecommons.org/licenses/by-nc-nd/4.0', 'https://www.creativecommons.org/licenses/by-nc-nd/4.0/',
    'https://creativecommons.org/licenses/by-nc-nd/4.0/legalcode', 'https://creativecommons.org/licenses/by-nc-nd/4.0/deed.pl',
    'https://creativecommons.org/licenses/by-nc-nd/4.0/legalcode.pl', 'https://creativecommons.org/licenses/BY-NC-ND/4.0/']) {
    assert.equal(normalizeUri(uri), 'creativecommons.org/licenses/by-nc-nd/4.0', uri);
  }
  assert.equal(normalizeUri('CC BY'), 'cc by', 'not an address: as text');
  // what APOŻ has: name and address, 4.0 and 3.0 PL
  assert.equal(recognize(LIST, ['CC BY-NC-ND 4.0'], [BY_NC_ND]).entry.id, 'cc-by-nc-nd-4.0');
  assert.equal(recognize(LIST, ['CC BY-NC-ND 3.0 PL'], ['https://creativecommons.org/licenses/by-nc-nd/3.0/pl/']).entry.id, 'cc-by-nc-nd-3.0-pl');
  assert.equal(recognize(LIST, ['CC BY-SA 4.0'], ['https://creativecommons.org/licenses/by-sa/4.0/']).entry.id, 'cc-by-sa-4.0');
  assert.deepEqual(recognize(LIST, [], []), { kind: 'none' });
  assert.deepEqual(recognize(LIST, [' '], ['']), { kind: 'none' });
  // only one of the two
  assert.equal(recognize(LIST, ['cc  by-nc-nd 4.0'], []).entry.id, 'cc-by-nc-nd-4.0', 'name: case and spaces do not matter');
  assert.equal(recognize(LIST, [], ['http://creativecommons.org/licenses/by/4.0']).entry.id, 'cc-by-4.0');
  assert.equal(recognize(LIST, ['Wszelkie prawa zastrzeżone'], []).entry.id, 'in-copyright', 'a name in any of its languages');
  assert.equal(recognize(LIST, ['All rights reserved'], ['http://rightsstatements.org/vocab/InC/1.0/']).entry.id, 'in-copyright');
  // the address decides; a free text name with it is fine, another entry's name is not
  assert.equal(recognize(LIST, ['Creative Commons Uznanie autorstwa'], ['https://creativecommons.org/licenses/by/4.0/']).entry.id, 'cc-by-4.0');
  assert.deepEqual(recognize(LIST, ['CC BY 4.0'], [BY_NC_ND]), { kind: 'other', name: 'CC BY 4.0', uri: BY_NC_ND });
  // not on the list, several values
  assert.deepEqual(recognize(LIST, ['CC BY 3.0'], ['https://creativecommons.org/licenses/by/3.0/']),
    { kind: 'other', name: 'CC BY 3.0', uri: 'https://creativecommons.org/licenses/by/3.0/' });
  assert.equal(recognize(LIST, ['CC BY 4.0', 'CC0 1.0'], []).kind, 'other');
  // what a choice stores: the name in the repository's language
  assert.deepEqual(chosenValues(LIST, 'in-copyright', 'pl'), { name: 'Wszelkie prawa zastrzeżone', uri: 'http://rightsstatements.org/vocab/InC/1.0/' });
  assert.deepEqual(chosenValues(LIST, 'in-copyright', 'en').name, 'All rights reserved');
  assert.deepEqual(chosenValues(LIST, '', 'pl'), { name: null, uri: null });
  assert.equal(chosenValues(LIST, OTHER, 'pl'), null);
  assert.equal(chosenValues(LIST, 'gone', 'pl'), null);
  assert.equal(entryText(LIST[0], 'pl'), 'CC BY 4.0 — Uznanie autorstwa');
  assert.equal(entryText(LIST[0], 'en'), 'CC BY 4.0 — Attribution');
  assert.equal(entryText(LIST[8], 'pl'), 'Wszelkie prawa zastrzeżone', 'the label alone when it is the name');
});

test('licences: LICENSES_FILE, checked at start', () => {
  assert.equal(licensesFromEnv({}).length, 9);
  const file = (text) => () => text;
  const own = licensesFromEnv({ LICENSES_FILE: '/site/licenses.json' }, file(JSON.stringify([
    { name: 'CC BY 4.0', uri: 'https://creativecommons.org/licenses/by/4.0/', label: { pl: 'Uznanie autorstwa', en: 'Attribution' } },
    { id: 'own', name: 'Licencja uczelni' },
  ])));
  assert.deepEqual(own.map((e) => [e.id, e.uri]), [['cc-by-4.0', 'https://creativecommons.org/licenses/by/4.0/'], ['own', null]]);
  assert.throws(() => licensesFromEnv({ LICENSES_FILE: '/x.json' }, file('{')), /LICENSES_FILE \/x\.json: /);
  assert.throws(() => licensesFromEnv({ LICENSES_FILE: '/x.json' }, file('{}')), /must be a JSON array/);
  assert.throws(() => licensesFromEnv({ LICENSES_FILE: '/x.json' }, file('[{"uri":"https://a"}]')), /entry 1: "name"/);
  assert.throws(() => licensesFromEnv({ LICENSES_FILE: '/x.json' }, file('[{"name":"A","uri":"javascript:alert(1)"}]')), /entry 1: "uri"/);
  assert.throws(() => licensesFromEnv({ LICENSES_FILE: '/x.json' }, file('[{"name":"A"},{"name":"a"}]')), /appears twice/);
  assert.throws(() => licensesFromEnv({ LICENSES_FILE: '/x.json' }, () => {
    throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
  }), /LICENSES_FILE \/x\.json: ENOENT/);
});

test('item metadata: a changed licence replaces both fields, removes the rest; unchanged leaves the table alone', () => {
  const metadata = {
    'dc.rights': [{ value: 'CC BY-NC-ND 3.0 PL', language: null }],
    'dc.rights.uri': [{ value: 'https://creativecommons.org/licenses/by-nc-nd/3.0/pl/', language: null },
      { value: 'https://example.org/second', language: null }],
    'dc.title': [{ value: 'Paper', language: 'pl' }],
  };
  const form = (extra) => new URLSearchParams({
    'm.dc.rights.0.value': 'CC BY-NC-ND 3.0 PL',
    'm.dc.rights.uri.0.value': 'https://creativecommons.org/licenses/by-nc-nd/3.0/pl/',
    'm.dc.rights.uri.1.value': 'https://example.org/second',
    'm.dc.title.0.value': 'Paper',
    'm.dc.title.0.language': 'pl',
    ...extra,
  });
  const ops = (f) => buildPatch(metadata, applyLicense(parseMetadataForm(f), LIST, f, 'pl')).operations;
  assert.deepEqual(ops(form({ license: 'cc-by-4.0', license0: OTHER })), [
    { op: 'replace', path: '/metadata/dc.rights/0', value: { value: 'CC BY 4.0', language: null, authority: null, confidence: -1 } },
    { op: 'replace', path: '/metadata/dc.rights.uri/0', value: { value: 'https://creativecommons.org/licenses/by/4.0/', language: null, authority: null, confidence: -1 } },
    { op: 'remove', path: '/metadata/dc.rights.uri/1' },
  ]);
  // "none": both fields go
  assert.deepEqual(ops(form({ license: '', license0: OTHER })), [
    { op: 'remove', path: '/metadata/dc.rights/0' },
    { op: 'remove', path: '/metadata/dc.rights.uri/1' },
    { op: 'remove', path: '/metadata/dc.rights.uri/0' },
  ]);
  // unchanged choice: what the table says, also a raw change
  assert.deepEqual(ops(form({ license: OTHER, license0: OTHER, 'm.dc.rights.0.value': 'CC BY-NC-ND 3.0' })), [
    { op: 'replace', path: '/metadata/dc.rights/0', value: { value: 'CC BY-NC-ND 3.0', language: null, authority: null, confidence: -1 } },
  ]);
  // the choice wins over the table and its new rows for the two fields
  assert.deepEqual(ops(form({
    license: 'cc0-1.0', license0: OTHER, 'm.dc.rights.0.value': 'typed', 'n.0.field': 'dc.rights', 'n.0.value': 'added',
  })).slice(0, 2).map((o) => o.value.value), ['CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/']);
  // an item without a licence: added
  const bare = { 'dc.title': [{ value: 'Paper', language: 'pl' }] };
  const f = new URLSearchParams({ 'm.dc.title.0.value': 'Paper', 'm.dc.title.0.language': 'pl', license: 'in-copyright', license0: '' });
  assert.deepEqual(buildPatch(bare, applyLicense(parseMetadataForm(f), LIST, f, 'pl')).operations, [
    { op: 'add', path: '/metadata/dc.rights/-', value: { value: 'Wszelkie prawa zastrzeżone', language: null, authority: null, confidence: -1 } },
    { op: 'add', path: '/metadata/dc.rights.uri/-', value: { value: 'http://rightsstatements.org/vocab/InC/1.0/', language: null, authority: null, confidence: -1 } },
  ]);
});

// ---- the metadata tab against a fake DSpace ----------------------------------

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['pl', 'en'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    licenses: LIST,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/info/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/edit-item/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['canEditMetadata', 'canEditItem']);
  dspace.state.requests.length = 0;
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: { Cookie: cookie, 'Accept-Language': 'pl' } });
const item = (metadata) => ({
  uuid: ITEM, id: ITEM, type: 'item', name: 'Paper', handle: '123/4', inArchive: true, discoverable: true, withdrawn: false, metadata,
});

const choicesOf = (page) => [...page.matchAll(/<input type="radio" name="license" value="([^"]*)"( checked)?>/g)].map((m) => [m[1], Boolean(m[2])]);
async function postLicense(cookie, page, license) {
  const token = /name="_token" value="([^"]+)"/.exec(page)[1];
  const version = /name="version" value="([^"]+)"/.exec(page)[1];
  return fetch(`${site.base}/items/${ITEM}/edit/license`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams({ _token: token, version, license }),
  });
}
const patches = () => dspace.state.requests.filter((q) => q.method === 'PATCH' && q.path === `/api/core/items/${ITEM}`)
  .map((q) => JSON.parse(q.text).map((o) => [o.op, o.path, o.value?.value]));

test('licence tab: shows the stored licence as radio buttons and saves a new one; the metadata tab has no licence box', async () => {
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({
    json: item({ 'dc.title': [{ value: 'Paper' }], 'dc.rights': [{ value: 'CC BY-NC-ND 4.0' }], 'dc.rights.uri': [{ value: BY_NC_ND }] }),
  }));
  dspace.on(`PATCH /api/core/items/${ITEM}`, () => ({ json: item({}) }));
  const cookie = await login();
  const page = await (await get(`/items/${ITEM}/edit/license`, cookie)).text();
  assert.match(page, /<a href="\/items\/[^"]+\/edit\/license" data-tab="license" aria-current="page">Licencja<\/a>/);
  assert.match(page, /<legend>Licencja<\/legend>/);
  assert.match(page, /Jeden wybór ustawia oba pola: <code>dc\.rights<\/code> \(nazwę\) i <code>dc\.rights\.uri<\/code> \(adres\)\.<\/p>/);
  assert.doesNotMatch(page, /tabeli/);
  const choices = choicesOf(page);
  assert.equal(choices.length, LIST.length + 1, 'the list and "no licence"; no "other" for a known licence');
  assert.deepEqual(choices.filter(([, c]) => c), [['cc-by-nc-nd-4.0', true]]);
  assert.match(page, /CC BY-NC-ND 4\.0 — Uznanie autorstwa – Użycie niekomercyjne – Bez utworów zależnych<br><code>https:\/\/creativecommons\.org\/licenses\/by-nc-nd\/4\.0\/<\/code>/);
  assert.match(page, /Zapisane teraz: <code>CC BY-NC-ND 4\.0<\/code>/);
  const r = await postLicense(cookie, page, 'cc-by-sa-4.0');
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), `/items/${ITEM}/edit/license`);
  assert.deepEqual(patches(), [[
    ['replace', '/metadata/dc.rights/0', 'CC BY-SA 4.0'],
    ['replace', '/metadata/dc.rights.uri/0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
  ]]);
  // the same choice again: nothing sent
  dspace.state.requests.length = 0;
  assert.equal((await postLicense(cookie, page, 'cc-by-nc-nd-4.0')).status, 303);
  assert.deepEqual(patches(), []);
  const metadata = await (await get(`/items/${ITEM}/edit/metadata`, cookie)).text();
  assert.doesNotMatch(metadata, /edit-license|name="license/);
  assert.match(metadata, /data-tab="license">Licencja<\/a>/);
});

test('licence tab: an item without a licence gets both fields added', async () => {
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item({ 'dc.title': [{ value: 'Paper' }] }) }));
  dspace.on(`PATCH /api/core/items/${ITEM}`, () => ({ json: item({}) }));
  const cookie = await login();
  const page = await (await get(`/items/${ITEM}/edit/license`, cookie)).text();
  assert.deepEqual(choicesOf(page).filter(([, c]) => c), [['', true]]);
  assert.match(page, /Pozycja nie ma teraz licencji; wybór doda oba pola\./);
  assert.equal((await postLicense(cookie, page, 'in-copyright')).status, 303);
  assert.deepEqual(patches(), [[
    ['add', '/metadata/dc.rights/-', 'Wszelkie prawa zastrzeżone'],
    ['add', '/metadata/dc.rights.uri/-', 'http://rightsstatements.org/vocab/InC/1.0/'],
  ]]);
});

test('licence tab: a licence not on the list is shown as "other" and kept; "none" removes both', async () => {
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({
    json: item({ 'dc.title': [{ value: 'Paper' }], 'dc.rights': [{ value: 'CC BY 3.0 <b>' }], 'dc.rights.uri': [{ value: 'https://creativecommons.org/licenses/by/3.0/' }] }),
  }));
  dspace.on(`PATCH /api/core/items/${ITEM}`, () => ({ json: item({}) }));
  const cookie = await login();
  const page = await (await get(`/items/${ITEM}/edit/license`, cookie)).text();
  assert.deepEqual(choicesOf(page).filter(([, c]) => c), [['!other', true]]);
  assert.match(page, /Inna: CC BY 3\.0 &lt;b&gt; \(https:\/\/creativecommons\.org\/licenses\/by\/3\.0\/\)/);
  assert.equal((await postLicense(cookie, page, '!other')).status, 303);
  assert.deepEqual(patches(), []);
  assert.equal((await postLicense(cookie, page, '')).status, 303);
  assert.deepEqual(patches(), [[['remove', '/metadata/dc.rights/0', undefined], ['remove', '/metadata/dc.rights.uri/0', undefined]]]);
});

test('licence tab: a stale form is refused; without a list there is no tab', async () => {
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item({ 'dc.title': [{ value: 'Paper' }] }) }));
  const cookie = await login();
  const page = (await (await get(`/items/${ITEM}/edit/license`, cookie)).text()).replace(/name="version" value="[^"]+"/, 'name="version" value="old"');
  assert.equal((await postLicense(cookie, page, 'cc-by-4.0')).status, 409);
  assert.deepEqual(patches(), []);
  const tabs = (licenses) => String(itemTabs({ t: (k) => k, config: { licenses } }, { uuid: ITEM }, new Set(['canEditMetadata']), 'metadata'));
  assert.match(tabs(LIST), /data-tab="license">license\.label</);
  assert.doesNotMatch(tabs([]), /license/);
});

// ---- the submission form ----------------------------------------------------

const RIGHTS_FORM = {
  rows: [
    { fields: [{ input: { type: 'onebox' }, label: 'Title', selectableMetadata: [{ metadata: 'dc.title' }] }] },
    { fields: [{ input: { type: 'onebox' }, label: 'Licence', mandatory: true, selectableMetadata: [{ metadata: 'dc.rights' }] },
      { input: { type: 'onebox' }, label: 'Licence URI', selectableMetadata: [{ metadata: 'dc.rights.uri' }] }] },
  ],
};

test('submission form: dc.rights with dc.rights.uri become one licence field', () => {
  const plain = parseForm(RIGHTS_FORM);
  assert.deepEqual(plain.fields.map((f) => f.kind), ['onebox', 'onebox', 'onebox'], 'without a list: as before');
  const parsed = parseForm(RIGHTS_FORM, { licenses: LIST, licenseLanguage: 'pl' });
  assert.deepEqual(parsed.fields.map((f) => [f.key, f.kind]), [['dc.title', 'onebox'], ['dc.rights', 'license']]);
  assert.deepEqual(parsed.rows.map((r) => r.length), [1, 1], 'the address field is gone from its row');
  const field = parsed.fields[1];
  assert.deepEqual(field.metadata, ['dc.rights', 'dc.rights.uri']);
  // only one of the two in the form: left alone (DSpace would refuse the other)
  assert.equal(parseForm({ rows: [RIGHTS_FORM.rows[1].fields.slice(0, 1)].map((fields) => ({ fields })) }, { licenses: LIST }).fields[0].kind, 'onebox');

  const data = { 'dc.rights': [{ value: 'CC BY-NC-ND 3.0 PL', place: 0 }], 'dc.rights.uri': [{ value: 'https://creativecommons.org/licenses/by-nc-nd/3.0/pl/', place: 0 }] };
  const app = createApp({ languages: ['pl', 'en'] });
  const ctx = { t: app.translator('pl'), lang: 'pl', config: {} };
  const html = String(renderField(ctx, 'traditionalpagetwo', field, { values: [] }));
  assert.match(html, /<select name="[^"]+" id="[^"]+" required/);
  const shown = String(renderField(ctx, 'traditionalpagetwo', field, {
    values: Object.entries(data).flatMap(([metadata, list]) => list.map((v) => ({ ...v, metadata }))),
  }));
  assert.match(shown, /<option value="cc-by-nc-nd-3\.0-pl" selected>/);

  const name = /<select name="([^"]+)"/.exec(shown)[1];
  const ops = (choice) => {
    const { values } = readField(field, 'traditionalpagetwo', new URLSearchParams({ [name]: choice }));
    return values === null ? null : formSectionOps('traditionalpagetwo', [field], data, new Map([[field.key, values]]));
  };
  assert.deepEqual(ops('cc-by-nc-nd-3.0-pl'), [], 'the same licence: nothing to send');
  assert.deepEqual(ops('cc-by-4.0').map((o) => [o.op, o.path, o.value.map((v) => v.value)]), [
    ['add', '/sections/traditionalpagetwo/dc.rights', ['CC BY 4.0']],
    ['add', '/sections/traditionalpagetwo/dc.rights.uri', ['https://creativecommons.org/licenses/by/4.0/']],
  ]);
  assert.deepEqual(ops(''), [
    { op: 'remove', path: '/sections/traditionalpagetwo/dc.rights' },
    { op: 'remove', path: '/sections/traditionalpagetwo/dc.rights.uri' },
  ]);
  assert.equal(ops(OTHER), null, '"other": the stored values stay');
  // the section reader skips a kept licence instead of emptying it
  const s = { id: 'traditionalpagetwo', parsed: { fields: [field] } };
  SECTION_TYPES['submission-form'].read({}, {}, s, new URLSearchParams({ [name]: OTHER }));
  assert.equal(s.posted.has(field.key), false);
});
