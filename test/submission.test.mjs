// Submission plugin: the model and JSON Patch builders, and the pages against
// a fake DSpace (the REST calls dspace-angular makes for the same actions).

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import {
  joinDate, parseForm, readField, sectionVisibility, typeBound,
} from '../plugins/submission/model.mjs';
import {
  accessConditions, formSectionOps, metadataOps, primaryOps,
} from '../plugins/submission/patch.mjs';
import { matchRelationshipType } from '../plugins/submission/lookup.mjs';
import { clearConfigCache } from '../plugins/submission/rest.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const COLLECTION = '22222222-2222-2222-2222-222222222222';
const FILE = '33333333-3333-3333-3333-333333333333';

const FORM = {
  rows: [
    { fields: [{ input: { type: 'name' }, label: 'Author', repeatable: true, selectableMetadata: [{ metadata: 'dc.contributor.author' }] }] },
    { fields: [{ input: { type: 'onebox' }, label: 'Title', mandatory: true, mandatoryMessage: 'You must enter a main title for this item.', selectableMetadata: [{ metadata: 'dc.title' }] }] },
    { fields: [{ input: { type: 'date' }, label: 'Date of Issue', mandatory: true, selectableMetadata: [{ metadata: 'dc.date.issued' }] }] },
    { fields: [{ input: { type: 'dropdown' }, label: 'Type', selectableMetadata: [{ metadata: 'dc.type', controlledVocabulary: 'common_types', closed: true }] }] },
    { fields: [{ input: { type: 'textarea' }, label: 'Abstract', typeBind: ['Article'], selectableMetadata: [{ metadata: 'dc.description.abstract' }] }] },
    { fields: [{ input: { type: 'onebox' }, label: 'Identifiers', repeatable: true, selectableMetadata: [{ metadata: 'dc.identifier.issn', label: 'ISSN' }, { metadata: 'dc.identifier.isbn', label: 'ISBN' }] }] },
    { fields: [{ input: { type: 'onebox' }, label: 'Internal', visibility: { submission: 'hidden' }, selectableMetadata: [{ metadata: 'dc.note' }] }] },
  ],
};

const UPLOAD_CONFIG = {
  required: true,
  accessConditionOptions: [
    { name: 'openaccess', hasStartDate: false, hasEndDate: false },
    { name: 'embargo', hasStartDate: true, hasEndDate: false, maxStartDate: '2029-01-01T00:00:00.000Z' },
    { name: 'lease', hasStartDate: false, hasEndDate: true, maxEndDate: '2027-06-01T00:00:00.000Z' },
  ],
  _embedded: {
    metadata: {
      rows: [
        { fields: [{ input: { type: 'onebox' }, label: 'Title', mandatory: true, selectableMetadata: [{ metadata: 'dc.title' }] }] },
        { fields: [{ input: { type: 'textarea' }, label: 'Description', selectableMetadata: [{ metadata: 'dc.description' }] }] },
      ],
    },
  },
};

const link = (path) => ({ href: `http://dspace.example/server${path}` });

function workspaceItem() {
  return {
    id: 7,
    type: 'workspaceitem',
    lastModified: '2026-12-01T10:00:00Z',
    errors: [{ message: 'error.validation.required', paths: ['/sections/one/dc.date.issued'] }],
    sections: {
      one: {
        'dc.title': [{ value: 'Old title', language: null, authority: null, confidence: -1, place: 0 }],
        'dc.contributor.author': [{ value: 'Lee, Ann', language: null, authority: null, confidence: -1, place: 0 }],
        'dc.type': [{ value: 'Book', language: null, authority: null, confidence: -1, place: 0 }],
        'dc.description.abstract': [{ value: 'An abstract', language: null, authority: null, confidence: -1, place: 0 }],
      },
      upload: {
        primary: null,
        files: [{
          uuid: FILE, metadata: { 'dc.title': [{ value: 'paper.pdf' }] }, accessConditions: [],
          format: { shortDescription: 'Adobe PDF', mimetype: 'application/pdf' }, sizeBytes: 2048,
          checkSum: { checkSumAlgorithm: 'MD5', value: 'abc' },
        }],
      },
      license: { granted: false, url: null, acceptanceDate: null },
    },
    _links: { self: link('/api/submission/workspaceitems/7') },
    _embedded: {
      item: { uuid: '44444444-4444-4444-4444-444444444444', metadata: { 'dc.title': [{ value: 'Old title' }] }, inArchive: false },
      collection: { uuid: COLLECTION, name: 'Theses' },
      submissionDefinition: {
        id: 'traditional',
        _embedded: {
          sections: {
            _embedded: {
              sections: [
                { id: 'collection', header: 'submit.progressbar.collection', mandatory: true, sectionType: 'collection', _links: {} },
                { id: 'one', header: 'submit.progressbar.describe.stepone', mandatory: true, sectionType: 'submission-form', _links: { config: link('/api/config/submissionforms/one') } },
                { id: 'upload', header: 'submit.progressbar.upload', mandatory: true, sectionType: 'upload', _links: { config: link('/api/config/submissionuploads/upload') } },
                { id: 'license', header: 'submit.progressbar.license', mandatory: true, sectionType: 'license', visibility: { main: null, other: 'READONLY' }, _links: {} },
              ],
            },
          },
        },
      },
    },
  };
}

let dspace;
let site;
let item;
let patchResponse;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    angularUrl: 'http://ng.example', endUserAgreement: false,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/info/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/account/index.mjs', '../plugins/submission/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };

  dspace.on('GET /api/submission/workspaceitems/7', () => ({ json: item }));
  dspace.on('PATCH /api/submission/workspaceitems/7', () => ({ json: patchResponse ?? item }));
  dspace.on('DELETE /api/submission/workspaceitems/7', () => ({ status: 204 }));
  dspace.on('POST /api/submission/workspaceitems/7', () => ({ status: 201, json: item }));
  dspace.on('POST /api/submission/workspaceitems', () => ({ status: 201, json: { id: 8 } }));
  dspace.on('POST /api/workflow/workflowitems', () => ({ status: 201, json: { id: 9 } }));
  dspace.on('GET /api/config/submissionforms/one', () => ({ json: FORM }));
  dspace.on('GET /api/config/submissionuploads/upload', () => ({ json: UPLOAD_CONFIG }));
  dspace.on(`GET /api/core/collections/${COLLECTION}/license`, () => ({ json: { text: 'THE LICENSE TEXT' } }));
  dspace.on('GET /api/submission/vocabularies/common_types', () => ({ json: { name: 'common_types', hierarchical: false } }));
  dspace.on('GET /api/submission/vocabularies/common_types/entries', () => ({
    json: { _embedded: { entries: ['Article', 'Book'].map((v) => ({ display: v, value: v, authority: null })) }, page: { totalElements: 2 } },
  }));
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  item = workspaceItem();
  patchResponse = null;
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['canSubmit']);
  dspace.state.requests.length = 0;
  clearConfigCache();
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}

const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const requests = (method, path) => dspace.state.requests.filter((r) => r.method === method && r.path === path);

/** The edit form's fields as the browser would post them (inputs with values, checked boxes, selected options). */
function formFields(page) {
  const form = page.slice(page.indexOf('<form class="subm-form"'), page.indexOf('</form>', page.indexOf('<form class="subm-form"')));
  const out = [];
  for (const m of form.matchAll(/<input ([^>]*)>/g)) {
    const attrs = m[1];
    const name = /name="([^"]+)"/.exec(attrs)?.[1];
    const type = /type="([^"]+)"/.exec(attrs)?.[1] ?? 'text';
    if (!name || type === 'file' || / disabled/.test(attrs)) {
      continue;
    }
    if ((type === 'checkbox' || type === 'radio') && !/ checked/.test(attrs)) {
      continue;
    }
    out.push([name, (/value="([^"]*)"/.exec(attrs)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")]);
  }
  for (const m of form.matchAll(/<select ([^>]*)>([\s\S]*?)<\/select>/g)) {
    const name = /name="([^"]+)"/.exec(m[1])?.[1];
    if (!name || name === '_add') {
      continue;
    }
    const options = [...m[2].matchAll(/<option value="([^"]*)"([^>]*)>/g)];
    const chosen = options.find((o) => / selected/.test(o[2])) ?? options[0];
    out.push([name, chosen ? chosen[1] : '']);
  }
  for (const m of form.matchAll(/<textarea ([^>]*)>([\s\S]*?)<\/textarea>/g)) {
    const name = /name="([^"]+)"/.exec(m[1])?.[1];
    if (name) {
      out.push([name, m[2]]);
    }
  }
  return out;
}

async function postEdit(cookie, change = {}, { action = 'save', file = null, confirm = false } = {}) {
  const page = await (await get('/workspaceitems/7/edit', cookie)).text();
  const fields = formFields(page).filter(([k]) => !(k in change));
  const body = new FormData();
  body.append('_token', tokenOf(page));
  for (const [k, v] of fields) {
    if (k !== '_token') {
      body.append(k, v);
    }
  }
  for (const [k, v] of Object.entries(change)) {
    for (const x of [v].flat()) {
      body.append(k, x);
    }
  }
  body.append('_action', action);
  if (confirm) {
    body.append('_confirm', '1');
  }
  if (file) {
    body.append('file', new Blob([file.data], { type: 'text/plain' }), file.name);
  }
  return fetch(`${site.base}/workspaceitems/7/edit`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body,
  });
}

// ---- model -------------------------------------------------------------------

test('model: field kinds and keys as Angular parses the form', () => {
  const { fields } = parseForm(FORM);
  assert.deepEqual(fields.map((f) => [f.key, f.kind]), [
    ['dc.contributor.author', 'name'], ['dc.title', 'onebox'], ['dc.date.issued', 'date'], ['dc.type', 'dropdown'],
    ['dc.description.abstract', 'textarea'], ['dc.identifier', 'qualdrop'],
  ]);
  assert.equal(fields[3].vocabulary, 'common_types');
  assert.equal(sectionVisibility({ visibility: { main: null, other: 'READONLY' }, scope: 'SUBMISSION' }, 'workflow'), 'readonly');
  assert.equal(sectionVisibility({ visibility: { main: null, other: 'READONLY' }, scope: 'SUBMISSION' }, 'submission'), null);
  assert.equal(typeBound(fields[4], ['Book']), false);
  assert.equal(typeBound(fields[4], ['Article']), true);
  assert.equal(joinDate('2026', '3', ''), '2026-03');
  assert.equal(joinDate('2026', '13', ''), null);
});

test('model: posted parts become metadata values', () => {
  const { fields } = parseForm(FORM);
  const form = new URLSearchParams([
    ['m.one.dc.contributor.author.p1', 'Lee'], ['m.one.dc.contributor.author.p2', 'Ann'],
    ['m.one.dc.contributor.author.p1', ''], ['m.one.dc.contributor.author.p2', ''],
    ['m.one.dc.identifier.q', 'dc.identifier.isbn'], ['m.one.dc.identifier.v', '978-1'],
    ['m.one.dc.type.v', '\u001fArticle'],
  ]);
  assert.deepEqual(readField(fields[0], 'one', form).values.map((v) => v.value), ['Lee, Ann']);
  assert.deepEqual(readField(fields[5], 'one', form).values.map((v) => [v.metadata, v.value]), [['dc.identifier.isbn', '978-1']]);
  assert.deepEqual(readField(fields[3], 'one', form).values.map((v) => v.value), ['Article']);
  assert.deepEqual(readField(fields[3], 'one', new URLSearchParams([['m.one.dc.type.v', '\u001f']])).values, []);
});

test('patch: metadata replaced as a whole list, removed when emptied', () => {
  const stored = [{ value: 'A', place: 0 }];
  assert.deepEqual(metadataOps('one', 'dc.title', stored, [{ value: 'A' }]), []);
  assert.deepEqual(metadataOps('one', 'dc.title', stored, [{ value: 'B' }]), [{
    op: 'add', path: '/sections/one/dc.title',
    value: [{ value: 'B', language: null, authority: null, display: 'B', confidence: -1, place: 0, otherInformation: null }],
  }]);
  assert.deepEqual(metadataOps('one', 'dc.title', stored, []), [{ op: 'remove', path: '/sections/one/dc.title' }]);
  const { fields } = parseForm(FORM);
  // the abstract is bound to Article: with Book it is removed
  const ops = formSectionOps('one', fields, item?.sections?.one ?? workspaceItem().sections.one,
    new Map([['dc.description.abstract', [{ value: 'An abstract' }]]]), ['Book']);
  assert.deepEqual(ops, [{ op: 'remove', path: '/sections/one/dc.description.abstract' }]);
});

test('patch: access conditions and the primary file', () => {
  const { conditions, errors } = accessConditions([
    { name: 'embargo', startDate: '2030-05-05' }, { name: 'openaccess', startDate: '2026-01-01' }, { name: 'nope' },
  ], UPLOAD_CONFIG.accessConditionOptions);
  assert.deepEqual(errors, []);
  assert.deepEqual(conditions, [{ name: 'embargo', startDate: '2029-01-01T00:00:00Z' }, { name: 'openaccess' }]);
  assert.equal(accessConditions([{ name: 'embargo' }], UPLOAD_CONFIG.accessConditionOptions).errors.length, 1);
  assert.deepEqual(primaryOps('/sections/upload/primary', null, 'x'), [{ op: 'add', path: '/sections/upload/primary', value: 'x' }]);
  assert.deepEqual(primaryOps('/sections/upload/primary', 'x', null), [{ op: 'remove', path: '/sections/upload/primary' }]);
});

test('relationship type: by label and entity types, swapped for the rightward label', () => {
  const types = [
    { id: 1, leftwardType: 'isAuthorOfPublication', rightwardType: 'isPublicationOfAuthor', leftLabel: 'Publication', rightLabel: 'Person' },
  ];
  assert.equal(matchRelationshipType(types, 'isAuthorOfPublication', 'Publication').switched, false);
  assert.equal(matchRelationshipType(types, 'isPublicationOfAuthor', 'Person').switched, true);
  assert.equal(matchRelationshipType(types, 'isAuthorOfPublication', 'Person'), null);
});

// ---- pages -------------------------------------------------------------------

test('edit page: login required, then every section', async () => {
  const anon = await get('/workspaceitems/7/edit');
  assert.equal(anon.status, 303);
  assert.match(anon.headers.get('location'), /^\/login/);
  const cookie = await login();
  const r = await get('/workspaceitems/7/edit', cookie);
  assert.equal(r.status, 200);
  const page = await r.text();
  assert.match(page, /Theses/);
  assert.match(page, /name="m\.one\.dc\.title\.v"[^>]*value="Old title"/);
  assert.match(page, /name="m\.one\.dc\.contributor\.author\.p1"[^>]*value="Lee"/);
  assert.doesNotMatch(page, /dc\.note/, 'a field hidden in the submission scope');
  assert.match(page, /data-type-bind="Article"[^>]*hidden|hidden[^>]*data-type-bind="Article"/);
  assert.match(page, /paper\.pdf/);
  assert.match(page, /THE LICENSE TEXT/);
  assert.match(page, /value="deposit"/);
  assert.match(page, /This field is required/i, 'the error of the date (shown after the first visit)');
  const fresh = await (await get('/workspaceitems/7/edit?new=1', cookie)).text();
  assert.doesNotMatch(fresh, /This field is required/i);
  assert.equal((await get('/workspaceitems/abc/edit', cookie)).status, 404);
});

test('save: one PATCH with what changed, then back to the form', async () => {
  const cookie = await login();
  const r = await postEdit(cookie, {
    'm.one.dc.title.v': 'New title', 'm.one.dc.date.issued.y': '2026', 'm.one.dc.date.issued.mo': '3',
    'lic.license.granted': 'true',
  });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/workspaceitems/7/edit?errors=1');
  const [patch] = requests('PATCH', '/api/submission/workspaceitems/7');
  const ops = JSON.parse(patch.text);
  assert.deepEqual(ops.map((o) => `${o.op} ${o.path}`).sort(), [
    'add /sections/license/granted',
    'add /sections/one/dc.date.issued',
    'add /sections/one/dc.title',
    'remove /sections/one/dc.description.abstract',
  ]);
  assert.equal(ops.find((o) => o.path === '/sections/one/dc.date.issued').value[0].value, '2026-03');
  assert.equal(ops.find((o) => o.path === '/sections/license/granted').value, 'true');
});

test('save with the type Article keeps the bound abstract', async () => {
  const cookie = await login();
  await postEdit(cookie, { 'm.one.dc.type.v': '\u001fArticle' });
  const ops = JSON.parse(requests('PATCH', '/api/submission/workspaceitems/7')[0].text);
  assert.deepEqual(ops.map((o) => `${o.op} ${o.path}`), ['add /sections/one/dc.type']);
});

test('upload: the file goes to DSpace as multipart "file"', async () => {
  const cookie = await login();
  const r = await postEdit(cookie, {}, { action: 'upload', file: { name: 'notes.txt', data: 'hello world' } });
  assert.equal(r.status, 303);
  const [upload] = requests('POST', '/api/submission/workspaceitems/7');
  assert.match(upload.headers['content-type'], /^multipart\/form-data/);
  assert.match(upload.text, /name="file"; filename="notes\.txt"/);
  assert.match(upload.text, /hello world/);
});

test('discard: asks, then DELETE without saving anything', async () => {
  const cookie = await login();
  const ask = await postEdit(cookie, {}, { action: 'discard' });
  assert.equal(ask.status, 200);
  const page = await ask.text();
  assert.match(page, /_confirm/);
  assert.equal(requests('DELETE', '/api/submission/workspaceitems/7').length, 0);
  // the confirmation page posts urlencoded fields only
  const r = await fetch(`${site.base}/workspaceitems/7/edit`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams({ _token: tokenOf(page), _action: 'discard', _confirm: '1' }),
  });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/workspaceitems');
  assert.equal(requests('DELETE', '/api/submission/workspaceitems/7').length, 1);
  assert.equal(requests('PATCH', '/api/submission/workspaceitems/7').length, 0);
});

test('delete a file: the confirmation post touches nothing else', async () => {
  const cookie = await login();
  const page = await (await get('/workspaceitems/7/edit', cookie)).text();
  const r = await fetch(`${site.base}/workspaceitems/7/edit`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams({ _token: tokenOf(page), _action: `filedel:upload:${FILE}`, _confirm: '1' }),
  });
  assert.equal(r.status, 303);
  const patches = requests('PATCH', '/api/submission/workspaceitems/7').map((p) => JSON.parse(p.text));
  assert.deepEqual(patches, [[{ op: 'remove', path: '/sections/upload/files/0' }]]);
});

test('deposit: only without errors, as a uri-list to workflowitems', async () => {
  const cookie = await login();
  patchResponse = { ...workspaceItem(), errors: [{ message: 'error.validation.license.required', paths: ['/sections/license'] }] };
  let r = await postEdit(cookie, {}, { action: 'deposit' });
  assert.equal(r.headers.get('location'), '/workspaceitems/7/edit?errors=1');
  assert.equal(requests('POST', '/api/workflow/workflowitems').length, 0);

  item.errors = [];
  patchResponse = null;
  r = await postEdit(cookie, {}, { action: 'deposit' });
  assert.equal(r.headers.get('location'), '/workspaceitems');
  const [dep] = requests('POST', '/api/workflow/workflowitems');
  assert.match(dep.headers['content-type'], /text\/uri-list/);
  assert.match(dep.text.trim(), /\/api\/submission\/workspaceitems\/7$/);
});

test('start: /submit creates the workspace item in the collection', async () => {
  const cookie = await login();
  const r = await get(`/submit?collection=${COLLECTION}&entityType=Publication`, cookie);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/workspaceitems/8/edit?new=1');
  const [create] = requests('POST', '/api/submission/workspaceitems');
  assert.equal(create.query.get('owningCollection'), COLLECTION);
  assert.equal(create.query.get('entityType'), 'Publication');
  const pick = await get('/submit', cookie);
  assert.equal(pick.headers.get('location'), '/submit/select');
});

test('file edit: metadata, primary and embargo in one PATCH', async () => {
  const cookie = await login();
  const page = await (await get(`/workspaceitems/7/edit/files/${FILE}?section=upload`, cookie)).text();
  assert.match(page, /name="ac\.name"/);
  const r = await fetch(`${site.base}/workspaceitems/7/edit/files/${FILE}?section=upload`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams([
      ['_token', tokenOf(page)], ['primary', 'true'],
      ['m.file0.dc.title.v', 'paper.pdf'], ['m.file0.dc.description.v', 'Full text'],
      ['ac.name', 'embargo'], ['ac.start', '2027-01-01'], ['ac.end', ''],
    ]),
  });
  assert.equal(r.status, 303);
  const ops = JSON.parse(requests('PATCH', '/api/submission/workspaceitems/7')[0].text);
  assert.deepEqual(ops, [
    { op: 'add', path: '/sections/upload/primary', value: FILE },
    {
      op: 'add', path: '/sections/upload/files/0/metadata/dc.description',
      value: [{ value: 'Full text', language: null, authority: null, display: 'Full text', confidence: -1, place: 0, otherInformation: null }],
    },
    { op: 'add', path: '/sections/upload/files/0/accessConditions', value: [{ name: 'embargo', startDate: '2027-01-01T00:00:00Z' }] },
  ]);
});

test('anonymous pages stay as they were: no submission script or style', async () => {
  const page = await (await get('/')).text();
  assert.doesNotMatch(page, /subm-|_subm\//);
});
