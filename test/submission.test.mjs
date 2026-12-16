// Submission plugin: the model and JSON Patch builders, and the pages against
// a fake DSpace (the REST calls dspace-angular makes for the same actions).

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import {
  joinDate, labelParts, parseForm, readField, sectionVisibility, typeBound,
} from '../plugins/submission/model.mjs';
import { formTexts } from '../plugins/submission/form-texts.mjs';
import {
  accessConditions, formSectionOps, metadataOps, primaryOps,
} from '../plugins/submission/patch.mjs';
import {
  PLACEHOLDER, groupOps, readGroup, storedRows,
} from '../plugins/submission/group.mjs';
import { initialSecurityLevel, securityLevelsFor, switchOptions } from '../plugins/common/metadata-security.mjs';
import { matchRelationshipType } from '../plugins/submission/lookup.mjs';
import { clearConfigCache } from '../plugins/submission/rest.mjs';
import { autosaveSettings, isCustomError } from '../plugins/submission/autosave.mjs';
import { SECTION_TYPES } from '../plugins/submission/sections.mjs';
import { useAngularMessages } from '../plugins/common/i18n.mjs';
import { DEFAULT_LICENSES, parseLicenses } from '../plugins/common/licenses.mjs';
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

const AUTHOR_GROUP = {
  input: { type: 'inline-group' }, label: 'Authors', mandatory: true, repeatable: true,
  selectableMetadata: [{ metadata: 'dc.contributor.author' }],
  rows: [{
    fields: [
      { input: { type: 'onebox' }, label: 'Author', mandatory: true, selectableMetadata: [{ metadata: 'dc.contributor.author' }] },
      { input: { type: 'onebox' }, label: 'Affiliation', selectableMetadata: [{ metadata: 'oairecerif.author.affiliation' }] },
    ],
  }],
};
const GROUP_FORM = {
  rows: [
    { fields: [AUTHOR_GROUP] },
    { fields: [{ input: { type: 'onebox' }, label: 'Subject', repeatable: true, selectableMetadata: [{ metadata: 'dc.subject' }] }] },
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
let patchFailure;
let security;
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
  dspace.on('PATCH /api/submission/workspaceitems/7', () => patchFailure ?? { json: patchResponse ?? item });
  dspace.on('DELETE /api/submission/workspaceitems/7', () => ({ status: 204 }));
  dspace.on('POST /api/submission/workspaceitems/7', () => ({ status: 201, json: item }));
  dspace.on('POST /api/submission/workspaceitems', () => ({ status: 201, json: { id: 8 } }));
  dspace.on('POST /api/workflow/workflowitems', () => ({ status: 201, json: { id: 9 } }));
  dspace.on('GET /api/config/submissionforms/one', () => ({ json: FORM }));
  dspace.on('GET /api/config/submissionforms/two', () => ({ json: GROUP_FORM }));
  dspace.on('GET /api/core/securitysettings/Publication', () => (security ? { json: security } : { status: 404, json: {} }));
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
  patchFailure = null;
  site.app.config.submission = undefined;
  security = null;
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

/** The edit form as the browser posts it, with some fields changed. */
async function editForm(cookie, change = {}) {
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
  return body;
}

async function postEdit(cookie, change = {}, { action = 'save', file = null, confirm = false } = {}) {
  const body = await editForm(cookie, change);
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

test('form texts: the label, hint and messages are their own keys in the UI language, no fallback', () => {
  const app = createApp({ languages: ['pl', 'en'] });
  app.messages({ pl: { 'ng:Title': 'Tytuł', 'ng:Enter the main title.': 'Wpisz główny tytuł.', 'ng:ISSN': 'ISSN (czasopismo)' } });
  const pl = formTexts({ t: app.translator('pl') });
  const form = { rows: [{ fields: [{
    input: { type: 'onebox' }, label: 'Title', hints: 'Enter the main title.', mandatory: true, mandatoryMessage: 'You must enter a title.',
    selectableMetadata: [{ metadata: 'dc.title' }],
  }] }, FORM.rows[5]] };
  const [title, ids] = parseForm(form, { translate: pl }).fields;
  assert.equal(title.label, 'Tytuł');
  assert.equal(title.hints, 'Wpisz główny tytuł.');
  assert.equal(title.mandatoryMessage, 'You must enter a title.', 'no translation: the REST text');
  assert.deepEqual(ids.selectable.map((o) => o.label), ['ISSN (czasopismo)', 'ISBN']);
  // English is not the default language here, but the REST text wins over the Polish fallback
  const en = parseForm(form, { translate: formTexts({ t: app.translator('en') }) }).fields[0];
  assert.equal(en.label, 'Title');
  assert.equal(en.hints, 'Enter the main title.');
  assert.equal(parseForm(form).fields[0].label, 'Title', 'without translate: as before');
  assert.equal(formTexts({ t: (k) => k })('Title'), 'Title', 'a translator without lookup');
  // "Series/Report No.": each part on its own (Angular's ConcatFieldParser), else the whole label's parts
  app.messages({ pl: { 'ng:Series': 'Seria', 'ng:Other/Number': 'Inne/Numer' } });
  const t = formTexts({ t: app.translator('pl') });
  assert.deepEqual(labelParts('Series/Report No.', t), ['Seria', 'Report No.']);
  assert.deepEqual(labelParts('Other/Number', t), ['Inne', 'Numer']);
  assert.equal(labelParts('Title', t), null);
});

test('form texts: dspace-iplweb\'s Polish texts of the stock form are in the catalogue', () => {
  const app = createApp({ languages: ['en', 'pl'] });
  useAngularMessages(app);
  const pl = formTexts({ t: app.translator('pl') });
  // the rows dspace-iplweb adds
  assert.equal(pl('Journal or book'), 'Czasopismo lub książka');
  assert.equal(pl('Editor'), 'Redaktor');
  assert.equal(pl('First page'), 'Pierwsza strona');
  // upstream's form (traditionalpageone/two, bitstream-metadata) and its value pairs
  assert.equal(pl('Author'), 'Autor');
  assert.equal(pl('Title'), 'Tytuł');
  assert.equal(pl('Date of Issue'), 'Data wydania');
  assert.equal(pl('You must enter at least the year.'), 'Musisz podać co najmniej rok.');
  assert.equal(pl('Subject Keywords'), 'Słowa kluczowe');
  assert.equal(pl('Enter the name of the file.'), 'Wpisz nazwę pliku.');
  assert.deepEqual(labelParts('Series/Report No.', pl), ['Seria', 'Nr raportu']);
  assert.equal(pl('Book chapter'), 'Rozdział w książce');
  assert.equal(pl('German'), 'Niemiecki');
  assert.equal(pl("Gov't Doc #"), 'Nr dokumentu urzędowego');
  // a hint with a line break, as REST serves it (trimmed, the break and indentation kept)
  assert.match(pl("Please give the date of previous publication or public distribution.\n                        You can leave out the day and/or month if they aren't applicable."), /^Podaj datę/);
  assert.equal(pl('ISBN'), 'ISBN', 'acronyms: no entry');
  assert.equal(formTexts({ t: app.translator('en') })('Journal or book'), 'Journal or book');
  assert.equal(formTexts({ t: app.translator('en') })('Date of Issue'), 'Date of Issue');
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

test('edit page in Polish: the stock form\'s labels, hints, required messages and value pairs from the catalogue, a site\'s keys over them', async () => {
  site.app.messages({ pl: { 'ng:ISSN': 'ISSN czasopisma' } });
  const title = FORM.rows[1].fields[0];
  title.hints = 'Enter the main title of the item.';
  const langField = { fields: [{ input: { type: 'dropdown' }, label: 'Language', selectableMetadata: [{ metadata: 'dc.language.iso', controlledVocabulary: 'common_iso_languages', closed: true }] }] };
  FORM.rows.push(langField);
  dspace.on('GET /api/submission/vocabularies/common_iso_languages', () => ({ json: { name: 'common_iso_languages', hierarchical: false } }));
  dspace.on('GET /api/submission/vocabularies/common_iso_languages/entries', () => ({
    json: { _embedded: { entries: [['English', 'en'], ['German', 'de']].map(([d, v]) => ({ display: d, value: v, authority: null })) }, page: { totalElements: 2 } },
  }));
  item.errors.push({ message: 'error.validation.required', paths: ['/sections/one/dc.title'] });
  try {
    const cookie = await login();
    const page = await (await fetch(`${site.base}/workspaceitems/7/edit`, { headers: { Cookie: cookie, 'Accept-Language': 'pl' } })).text();
    assert.match(page, /<span class="subm-label" id="[^"]*-label">Autor</);
    assert.match(page, /<span class="subm-label" id="[^"]*-label">Tytuł <span class="ui-req"/);
    assert.match(page, /<span class="subm-label" id="[^"]*-label">Data wydania </);
    assert.match(page, /<span class="subm-label" id="[^"]*-label">Język</);
    assert.match(page, /<span class="ui-hint">Wpisz główny tytuł pozycji\.<\/span>/);
    assert.match(page, /<span class="ui-error">Musisz podać główny tytuł tej pozycji\.<\/span>/);
    assert.match(page, /<option value="\u001fBook" selected>Książka<\/option>/, 'the stored value keeps its option');
    assert.match(page, /<option value="\u001fArticle">Artykuł<\/option>/);
    assert.match(page, /<option value="\u001fde">Niemiecki<\/option>/, 'a language name in Polish, the ISO code stored');
    assert.match(page, />ISSN czasopisma<\/option>/, 'a site\'s own key');
    assert.match(page, />ISBN<\/option>/, 'no translation: the REST text');
    assert.match(page, />Dodaj<\/button>/, 'Angular\'s "Add more" in Polish');
    const english = await (await fetch(`${site.base}/workspaceitems/7/edit`, { headers: { Cookie: cookie, 'Accept-Language': 'en' } })).text();
    assert.match(english, /-label">Title </);
    assert.match(english, /-label">Date of Issue </);
    assert.match(english, /<option value="\u001fBook" selected>Book<\/option>/);
    assert.match(english, /<option value="\u001fde">German<\/option>/);
    assert.match(english, /<span class="ui-error">You must enter a main title for this item\.<\/span>/);
    assert.equal(requests('GET', '/api/config/submissionforms/one').length, 1, 'one (cached) form configuration for both languages: no extra REST call');
  } finally {
    delete title.hints;
    FORM.rows.splice(FORM.rows.indexOf(langField), 1);
  }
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
  assert.equal(r.headers.get('location'), '/');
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
  assert.equal(r.headers.get('location'), '/');
  const [dep] = requests('POST', '/api/workflow/workflowitems');
  assert.match(dep.headers['content-type'], /text\/uri-list/);
  assert.match(dep.text.trim(), /\/api\/submission\/workspaceitems\/7$/);
});

test('start: /submit asks, its form creates the workspace item in the collection', async () => {
  const cookie = await login();
  dspace.on(`GET /api/core/collections/${COLLECTION}`, () => ({ json: { uuid: COLLECTION, type: 'collection', name: 'Articles' } }));
  const before = requests('POST', '/api/submission/workspaceitems').length;
  // opening the address (a link, also from another site) creates nothing
  const ask = await get(`/submit?collection=${COLLECTION}&entityType=Publication`, cookie);
  assert.equal(ask.status, 200);
  const page = await ask.text();
  assert.match(page, /Start a new submission in the collection Articles\?/);
  assert.match(page, new RegExp(`<form class="ui-form [^"]*" method="post" action="/submit\\?collection=${COLLECTION}&amp;entityType=Publication">`));
  assert.equal(requests('POST', '/api/submission/workspaceitems').length, before);
  // a post from another site, or without the token, creates nothing either
  for (const [origin, token] of [['https://evil.example', tokenOf(page)], [site.base, 'forged']]) {
    const refused = await fetch(`${site.base}/submit?collection=${COLLECTION}&entityType=Publication`, {
      method: 'POST', redirect: 'manual', headers: { Origin: origin, Cookie: cookie }, body: new URLSearchParams({ _token: token }),
    });
    await refused.arrayBuffer();
    assert.equal(refused.status, 403, origin);
  }
  assert.equal(requests('POST', '/api/submission/workspaceitems').length, before);
  const r = await fetch(`${site.base}/submit?collection=${COLLECTION}&entityType=Publication`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: new URLSearchParams({ _token: tokenOf(page) }),
  });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/workspaceitems/8/edit?new=1');
  const [create] = requests('POST', '/api/submission/workspaceitems').slice(before);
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

test('access conditions: labels in the page\'s language, a name without one as DSpace sends it', async () => {
  const options = [...UPLOAD_CONFIG.accessConditionOptions, { name: 'administrator' }, { name: 'restricted' }, { name: 'campus-only' }];
  dspace.on('GET /api/config/submissionuploads/upload', () => ({ json: { ...UPLOAD_CONFIG, accessConditionOptions: options } }));
  clearConfigCache();
  item.sections.upload.files[0].accessConditions = [{ name: 'openaccess' }, { name: 'campus-only' }];
  try {
    const cookie = await login();
    const path = `/workspaceitems/7/edit/files/${FILE}?section=upload`;
    const page = async (lang) => (await fetch(`${site.base}${path}`, { headers: { Cookie: cookie, 'Accept-Language': lang } })).text();
    const labels = (html) => Object.fromEntries([...html.matchAll(/<option value="([^"]+)"[^>]*>([^<]*)<\/option>/g)]
      .filter(([, value]) => options.some((o) => o.name === value)).map(([, value, label]) => [value, label]));
    assert.deepEqual(labels(await page('pl')), {
      openaccess: 'Dostęp otwarty', embargo: 'Embargo (od daty)', lease: 'Dostęp czasowy (do daty)',
      administrator: 'Tylko administrator', restricted: 'Dostęp ograniczony', 'campus-only': 'campus-only',
    });
    assert.deepEqual(labels(await page('en')), {
      openaccess: 'Open access', embargo: 'Embargo (from date)', lease: 'Lease (until date)',
      administrator: 'Administrator only', restricted: 'Restricted', 'campus-only': 'campus-only',
    });
    // the badges of the file list on the edit page
    const edit = await (await fetch(`${site.base}/workspaceitems/7/edit`, { headers: { Cookie: cookie, 'Accept-Language': 'pl' } })).text();
    assert.match(edit, /<span class="subm-badge">Dostęp otwarty  <\/span>/);
    assert.match(edit, /<span class="subm-badge">campus-only  <\/span>/);
  } finally {
    dspace.on('GET /api/config/submissionuploads/upload', () => ({ json: UPLOAD_CONFIG }));
    clearConfigCache();
  }
});

test('anonymous pages stay as they were: no submission script or style', async () => {
  const page = await (await get('/')).text();
  assert.doesNotMatch(page, /subm-|_subm\//);
});

// ---- group / inline-group fields and metadata security ----------------------------

/** The workspace item with a second form section "two" holding an author group. */
function withGroupSection(data) {
  const out = workspaceItem();
  out.sections.two = data;
  out._embedded.collection.metadata = { 'dspace.entity.type': [{ value: 'Publication' }] };
  out._embedded.submissionDefinition._embedded.sections._embedded.sections.splice(2, 0, {
    id: 'two', header: 'submit.progressbar.describe.steptwo', mandatory: true, sectionType: 'submission-form',
    _links: { config: link('/api/config/submissionforms/two') },
  });
  return out;
}

const mv = (value, place, extra = {}) => ({ value, language: null, authority: null, confidence: -1, place, ...extra });

test('group: parsed as Angular\'s RelationGroupFieldParser (mandatory and related metadata)', () => {
  const { fields } = parseForm(GROUP_FORM);
  const [group] = fields;
  assert.equal(group.kind, 'inline-group');
  assert.equal(group.mandatoryField, 'dc.contributor.author');
  assert.deepEqual(group.relationFields, ['oairecerif.author.affiliation']);
  assert.deepEqual(group.metadata, ['dc.contributor.author', 'oairecerif.author.affiliation']);
  assert.deepEqual(group.group.map((f) => f.key), ['dc.contributor.author/dc.contributor.author', 'dc.contributor.author/oairecerif.author.affiliation']);
  assert.equal(group.readOnly, false);
  // without nested rows Angular refuses the configuration: read-only here
  assert.equal(parseForm({ rows: [{ fields: [{ ...AUTHOR_GROUP, rows: [] }] }] }).fields[0].kind, 'disabled');
});

test('group: rows aligned by place, placeholders for missing related values', () => {
  const [group] = parseForm(GROUP_FORM).fields;
  const data = {
    'dc.contributor.author': [mv('Lee, Ann', 0), mv('Roe, Bob', 1)],
    'oairecerif.author.affiliation': [mv(PLACEHOLDER, 0), mv('Uni', 1)],
  };
  const rows = storedRows(group, data);
  assert.deepEqual(rows.map((r) => [r.cells['dc.contributor.author'].value, r.cells['oairecerif.author.affiliation']?.value ?? null]),
    [['Lee, Ann', null], ['Roe, Bob', 'Uni']]);

  const k = (m, part) => `m.two.dc.contributor.author/${m}.${part}`;
  const post = (ids, authors, affs) => new URLSearchParams([
    ...ids.map((id) => ['m.two.dc.contributor.author.row', id]),
    ...authors.map((a) => [k('dc.contributor.author', 'v'), a]),
    ...affs.map((a) => [k('oairecerif.author.affiliation', 'v'), a]),
  ]);
  // unchanged: nothing to send
  assert.deepEqual(groupOps('two', group, data, readGroup(group, 'two', post(['0', '1', ''], ['Lee, Ann', 'Roe, Bob', ''], ['', 'Uni', ''])).rows), []);

  // a new row and an affiliation for the first: both lists again, placeholder where a row has none
  const changed = readGroup(group, 'two', post(['0', '1', ''], ['Lee, Ann', 'Roe, Bob', 'Doe, Cy'], ['Lab', 'Uni', '']));
  assert.equal(changed.invalid, false);
  const ops = groupOps('two', group, data, changed.rows);
  assert.deepEqual(ops.map((o) => [o.op, o.path, o.value.map((v) => v.value)]), [
    ['add', '/sections/two/dc.contributor.author', ['Lee, Ann', 'Roe, Bob', 'Doe, Cy']],
    ['add', '/sections/two/oairecerif.author.affiliation', ['Lab', 'Uni', PLACEHOLDER]],
  ]);
  assert.deepEqual(ops[1].value[2], {
    value: PLACEHOLDER, language: null, authority: null, display: PLACEHOLDER, confidence: -1, place: 2, otherInformation: null,
  });

  // move the second row up / remove the first: the rows move together
  const up = readGroup(group, 'two', post(['0', '1', ''], ['Lee, Ann', 'Roe, Bob', ''], ['', 'Uni', '']), { op: 'up', row: '1' });
  assert.deepEqual(groupOps('two', group, data, up.rows).map((o) => o.value.map((v) => v.value)),
    [['Roe, Bob', 'Lee, Ann'], ['Uni', PLACEHOLDER]]);
  const removed = readGroup(group, 'two', post(['0', '1', ''], ['Lee, Ann', 'Roe, Bob', ''], ['', 'Uni', '']), { op: 'remove', row: '0' });
  assert.deepEqual(groupOps('two', group, data, removed.rows).map((o) => o.value.map((v) => v.value)), [['Roe, Bob'], ['Uni']]);

  // all rows emptied: every metadata of the group removed
  assert.deepEqual(groupOps('two', group, data, readGroup(group, 'two', post(['0', '1'], ['', ''], ['', ''])).rows), [
    { op: 'remove', path: '/sections/two/dc.contributor.author' },
    { op: 'remove', path: '/sections/two/oairecerif.author.affiliation' },
  ]);
  // also a related metadata without stored values (DSpace clears a missing field without error)
  assert.deepEqual(groupOps('two', group, { 'dc.contributor.author': [mv('Lee, Ann', 0)] }, []), [
    { op: 'remove', path: '/sections/two/dc.contributor.author' },
    { op: 'remove', path: '/sections/two/oairecerif.author.affiliation' },
  ]);
  // an affiliation without its author is not saved
  assert.equal(readGroup(group, 'two', post(['0'], [''], ['Lab'])).invalid, true);
});

test('metadata security: levels per field, initial level, security-only changes replace the value', () => {
  const settings = { metadataSecurityDefault: [0, 1], metadataCustomSecurity: { 'dc.subject': [1, 2] } };
  assert.deepEqual(securityLevelsFor(settings, 'dc.title'), [0, 1]);
  assert.deepEqual(securityLevelsFor(settings, 'dc.subject'), [1, 2]);
  assert.deepEqual(securityLevelsFor(null, 'dc.title'), []);
  // the first level of the environment is always offered (filterSecurityLevelsMap)
  assert.deepEqual(switchOptions([1, 2]).map((l) => l.value), [0, 1, 2]);
  assert.deepEqual(switchOptions([0, 1]).map((l) => l.value), [0, 1]);
  // a value gets the first level, an empty field the most restricted (initSecurityValue)
  assert.equal(initialSecurityLevel([1, 2], { value: 'x' }), 1);
  assert.equal(initialSecurityLevel([1, 2], { value: '' }), 2);
  assert.equal(initialSecurityLevel([1, 2], { value: 'x', securityLevel: 2 }), 2);

  const stored = [mv('A', 0, { securityLevel: 0 }), mv('B', 1, { securityLevel: 0 })];
  assert.deepEqual(metadataOps('one', 'dc.subject', stored, [{ value: 'A', securityLevel: 0 }, { value: 'B', securityLevel: 1 }]), [{
    op: 'replace', path: '/sections/one/dc.subject/1',
    value: { value: 'B', language: null, authority: null, display: 'B', confidence: -1, place: 1, otherInformation: null, securityLevel: 1 },
  }]);
  // with other changes the whole list goes, each value with its level
  const [op] = metadataOps('one', 'dc.subject', stored, [{ value: 'A', securityLevel: 1 }]);
  assert.equal(op.op, 'add');
  assert.deepEqual(op.value.map((v) => v.securityLevel), [1]);
});

test('edit page: an inline group is edited in rows; one PATCH keeps the lists aligned', async () => {
  item = withGroupSection({
    'dc.contributor.author': [mv('Lee, Ann', 0)],
    'oairecerif.author.affiliation': [mv(PLACEHOLDER, 0)],
  });
  const cookie = await login();
  const page = await (await get('/workspaceitems/7/edit', cookie)).text();
  assert.match(page, /name="m\.two\.dc\.contributor\.author\/dc\.contributor\.author\.v"[^>]*value="Lee, Ann"/);
  assert.doesNotMatch(page, /value="#PLACEHOLDER/, 'the placeholder is never shown');
  assert.match(page, /data-repeat-template/);

  const r = await postEdit(cookie, {
    'm.two.dc.contributor.author.row': ['0', ''],
    'm.two.dc.contributor.author/dc.contributor.author.v': ['Lee, Ann', 'Roe, Bob'],
    'm.two.dc.contributor.author/oairecerif.author.affiliation.v': ['', 'Uni'],
  });
  assert.equal(r.status, 303);
  const ops = JSON.parse(requests('PATCH', '/api/submission/workspaceitems/7')[0].text);
  const two = ops.filter((o) => o.path.startsWith('/sections/two/'));
  assert.deepEqual(two.map((o) => [o.op, o.path, o.value.map((v) => v.value)]), [
    ['add', '/sections/two/dc.contributor.author', ['Lee, Ann', 'Roe, Bob']],
    ['add', '/sections/two/oairecerif.author.affiliation', [PLACEHOLDER, 'Uni']],
  ]);
});

test('edit page: a row button moves the row (no JavaScript needed)', async () => {
  item = withGroupSection({
    'dc.contributor.author': [mv('Lee, Ann', 0), mv('Roe, Bob', 1)],
    'oairecerif.author.affiliation': [mv('Lab', 0), mv(PLACEHOLDER, 1)],
  });
  const cookie = await login();
  const page = await (await get('/workspaceitems/7/edit', cookie)).text();
  assert.match(page, /value="grp:two:dc\.contributor\.author:down:0"/);
  const r = await postEdit(cookie, {}, { action: 'grp:two:dc.contributor.author:down:0' });
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location'), /#section_two$/);
  const ops = JSON.parse(requests('PATCH', '/api/submission/workspaceitems/7')[0].text).filter((o) => o.path.startsWith('/sections/two/'));
  assert.deepEqual(ops.map((o) => o.value.map((v) => v.value)), [['Roe, Bob', 'Lee, Ann'], [PLACEHOLDER, 'Lab']]);
});

test('edit page: metadata security switch from /api/core/securitysettings/<entity type>', async () => {
  security = { metadataSecurityDefault: [0], metadataCustomSecurity: { 'dc.subject': [0, 1, 2] } };
  item = withGroupSection({ 'dc.subject': [mv('Cats', 0, { securityLevel: 0 })] });
  const cookie = await login();
  const page = await (await get('/workspaceitems/7/edit', cookie)).text();
  assert.equal(requests('GET', '/api/core/securitysettings/Publication').length, 1);
  assert.match(page, /<select name="m\.two\.dc\.subject\.s" class="md-security"/);
  assert.doesNotMatch(page, /<select name="m\.one\.dc\.title\.s"/, 'one level only: no switch');
  const r = await postEdit(cookie, { 'm.two.dc.subject.s': ['2', '2'] });
  assert.equal(r.status, 303);
  const ops = JSON.parse(requests('PATCH', '/api/submission/workspaceitems/7')[0].text);
  const subject = ops.filter((o) => o.path.startsWith('/sections/two/dc.subject'));
  assert.deepEqual(subject.map((o) => [o.op, o.path, o.value.value, o.value.securityLevel]), [['replace', '/sections/two/dc.subject/0', 'Cats', 2]]);
  // values without a level are not touched only because the form shows the default one
  assert.equal(ops.filter((o) => o.path === '/sections/one/dc.title').length, 0);
  // nor a stored value without a level whose switch was left as shown
  security = { metadataSecurityDefault: [0], metadataCustomSecurity: { 'dc.subject': [0, 1] } };
  item = withGroupSection({ 'dc.subject': [mv('Cats', 0)] });
  dspace.state.requests.length = 0;
  await postEdit(cookie, {});
  const again = requests('PATCH', '/api/submission/workspaceitems/7').map((x) => JSON.parse(x.text)).flat();
  assert.equal(again.filter((o) => o.path.startsWith('/sections/two/') || o.path === '/sections/one/dc.title').length, 0);
});

test('relation lookup: an external entry can be related to a local match instead of a new entity', async () => {
  const PERSON = '55555555-5555-5555-5555-555555555555';
  const REL_FORM = {
    rows: [{ fields: [{ label: 'Author', selectableRelationship: { relationshipType: 'isAuthorOfPublication', searchConfiguration: 'person', externalSources: ['orcid'] } }] }],
  };
  dspace.on('GET /api/config/submissionforms/two', () => ({ json: REL_FORM }));
  try {
    item = withGroupSection({});
    item._embedded.item.metadata['dspace.entity.type'] = [{ value: 'Publication' }];
    dspace.on('GET /api/core/relationshiptypes', () => ({
      json: {
        _embedded: {
          relationshiptypes: [{
            id: 5, leftwardType: 'isAuthorOfPublication', rightwardType: 'isPublicationOfAuthor',
            _links: { leftType: link('/api/core/entitytypes/1'), rightType: link('/api/core/entitytypes/2') },
          }],
        },
      },
    }));
    dspace.on('GET /api/core/entitytypes/1', () => ({ json: { id: 1, label: 'Publication' } }));
    dspace.on('GET /api/core/entitytypes/2', () => ({ json: { id: 2, label: 'Person' } }));
    dspace.on('GET /api/integration/externalsources/orcid/entries', () => ({
      json: { _embedded: { externalSourceEntries: [{ id: 'o-1', value: 'Lee, Ann', display: 'Lee, Ann', metadata: { 'dc.identifier.uri': [{ value: 'https://orcid.org/0000-0001' }] } }] }, page: { number: 0, totalPages: 1 } },
    }));
    dspace.on('GET /api/discover/search/objects', () => ({
      json: { _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: { uuid: PERSON, name: 'Lee, Ann', metadata: { 'dc.title': [{ value: 'Lee, Ann' }] } } } }] }, page: { number: 0, totalPages: 1 } } } },
    }));
    dspace.on('GET /api/core/collections/search/findSubmitAuthorizedByEntityType', () => ({ json: { _embedded: { collections: [{ uuid: COLLECTION, name: 'People' }] } } }));
    dspace.on(`GET /api/core/items/${PERSON}`, () => ({ json: { uuid: PERSON, metadata: { 'dspace.entity.type': [{ value: 'Person' }] } } }));
    dspace.on('POST /api/core/relationships', () => ({ status: 201, json: { id: 99 } }));
    const cookie = await login();
    const base = '/workspaceitems/7/edit/lookup?section=two&field=relation.isAuthorOfPublication';
    const list = await (await get(`${base}&tab=orcid&query=Lee`, cookie)).text();
    const href = /href="([^"]*entry=o-1[^"]*)"/.exec(list)[1].replace(/&amp;/g, '&');
    const choice = await (await get(href, cookie)).text();
    const search = requests('GET', '/api/discover/search/objects').at(-1);
    assert.equal(search.query.get('query'), 'Lee, Ann', 'local matches are searched by the entry value');
    assert.equal(search.query.get('size'), '5');
    assert.equal(search.query.get('configuration'), 'person');
    assert.match(choice, new RegExp(`value="local:${PERSON}"`));
    assert.match(choice, /value="new"/);
    assert.match(choice, /https:\/\/orcid\.org\/0000-0001/);
    const r = await fetch(`${site.base}${href}`, {
      method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
      body: new URLSearchParams({
        _token: tokenOf(choice), source: 'orcid', import: 'o-1', query: 'Lee', choice: `local:${PERSON}`, collection: COLLECTION, done: '1',
      }),
    });
    assert.equal(r.status, 303);
    assert.equal(requests('POST', '/api/core/items').length, 0, 'no new entity');
    const [rel] = requests('POST', '/api/core/relationships');
    assert.equal(rel.query.get('relationshipType'), '5');
    assert.match(rel.text, new RegExp(`items/${PERSON}`));
  } finally {
    dspace.on('GET /api/config/submissionforms/two', () => ({ json: GROUP_FORM }));
  }
});

test('relation lookup: name variants of a Person (nameVariants on), saved as the relationship value', async () => {
  const PERSON = '55555555-5555-5555-5555-555555555555';
  const REL_FORM = {
    rows: [{ fields: [{ label: 'Author', selectableRelationship: { relationshipType: 'isAuthorOfPublication', searchConfiguration: 'person', nameVariants: 'true' } }] }],
  };
  const person = {
    uuid: PERSON, name: 'Lee, Ann',
    metadata: { 'dspace.entity.type': [{ value: 'Person' }], 'person.familyName': [{ value: 'Lee' }], 'person.givenName': [{ value: 'Ann' }], 'dc.title.alternative': [{ value: 'A. Lee' }] },
  };
  dspace.on('GET /api/config/submissionforms/two', () => ({ json: REL_FORM }));
  try {
    item = withGroupSection({});
    item._embedded.item.metadata['dspace.entity.type'] = [{ value: 'Publication' }];
    dspace.on('GET /api/core/relationshiptypes', () => ({
      json: { _embedded: { relationshiptypes: [{ id: 5, leftwardType: 'isAuthorOfPublication', rightwardType: 'isPublicationOfAuthor', _links: { leftType: link('/api/core/entitytypes/1'), rightType: link('/api/core/entitytypes/2') } }] } },
    }));
    dspace.on('GET /api/core/entitytypes/1', () => ({ json: { id: 1, label: 'Publication' } }));
    dspace.on('GET /api/core/entitytypes/2', () => ({ json: { id: 2, label: 'Person' } }));
    dspace.on('GET /api/discover/search/objects', () => ({
      json: { _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: person } }] }, page: { number: 0, totalPages: 1 } } } },
    }));
    dspace.on(`GET /api/core/items/${PERSON}`, () => ({ json: person }));
    dspace.on(`PATCH /api/core/items/${PERSON}`, () => ({ json: person }));
    dspace.on('POST /api/core/relationships', () => ({ status: 201, json: { id: 99 } }));
    const cookie = await login();
    const base = '/workspaceitems/7/edit/lookup?section=two&field=relation.isAuthorOfPublication';
    const page = await (await get(`${base}&tab=local&query=Lee`, cookie)).text();
    assert.match(page, new RegExp(`name="variant\\.${PERSON}" value="Lee, Ann" list="variant-${PERSON}"`));
    assert.match(page, /<option value="A\. Lee"><\/option>/);
    assert.match(page, /name="saveVariants"/);
    const post = (fields) => fetch(`${site.base}${base}&tab=local`, {
      method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
      body: new URLSearchParams({ _token: tokenOf(page), entity: PERSON, done: '1', ...fields }),
    });
    // the default name: nothing extra is sent
    assert.equal((await post({ [`variant.${PERSON}`]: 'Lee, Ann' })).status, 303);
    assert.equal(requests('POST', '/api/core/relationships').at(-1).query.get('rightwardValue'), null);
    // a suggestion: the relationship's value on the related (right) side
    await post({ [`variant.${PERSON}`]: 'A. Lee' });
    assert.equal(requests('POST', '/api/core/relationships').at(-1).query.get('rightwardValue'), 'A. Lee');
    assert.equal(requests('PATCH', `/api/core/items/${PERSON}`).length, 0);
    // a typed name, saved in the person's record when asked
    await post({ [`variant.${PERSON}`]: 'Ann Lee', saveVariants: 'on' });
    assert.equal(requests('POST', '/api/core/relationships').at(-1).query.get('rightwardValue'), 'Ann Lee');
    assert.deepEqual(JSON.parse(requests('PATCH', `/api/core/items/${PERSON}`).at(-1).text),
      [{ op: 'add', path: '/metadata/dc.title.alternative/-', value: { value: 'Ann Lee', language: null } }]);
  } finally {
    dspace.on('GET /api/config/submissionforms/two', () => ({ json: GROUP_FORM }));
  }
});

test('group: a cell with a vocabulary has its lookup page; the chosen entry goes into that row', async () => {
  const VOCAB_GROUP = {
    ...AUTHOR_GROUP,
    rows: [{
      fields: [
        AUTHOR_GROUP.rows[0].fields[0],
        { input: { type: 'onebox' }, label: 'Affiliation', selectableMetadata: [{ metadata: 'oairecerif.author.affiliation', controlledVocabulary: 'orgs' }] },
      ],
    }],
  };
  dspace.on('GET /api/config/submissionforms/two', () => ({ json: { rows: [{ fields: [VOCAB_GROUP] }] } }));
  dspace.on('GET /api/submission/vocabularies/orgs', () => ({ json: { name: 'orgs', hierarchical: false } }));
  dspace.on('GET /api/submission/vocabularies/orgs/entries', () => ({
    json: { _embedded: { entries: [{ value: 'Org X', display: 'Org X', authority: 'org-x' }] }, page: { number: 0, totalPages: 1 } },
  }));
  clearConfigCache();
  try {
    item = withGroupSection({
      'dc.contributor.author': [mv('Lee, Ann', 0), mv('Kim, Bo', 1)],
      'oairecerif.author.affiliation': [mv('Org A', 0), mv('#PLACEHOLDER_PARENT_METADATA_VALUE#', 1)],
    });
    const cookie = await login();
    const page = await (await get('/workspaceitems/7/edit', cookie)).text();
    const value = 'vocab:two:dc.contributor.author|dc.contributor.author/oairecerif.author.affiliation|1';
    assert.match(page, new RegExp(`name="_action" value="${value.replace(/[|.]/g, '\\$&')}"`));
    const field = encodeURIComponent(value.split(':')[2]);
    const lookup = await (await get(`/workspaceitems/7/edit/vocabulary?section=two&field=${field}&filter=Org`, cookie)).text();
    assert.match(lookup, /type="radio"/, 'one value per cell');
    // the search and the links keep the cell (group|inner|row)
    assert.match(lookup, new RegExp(`name="field" value="${value.split(':')[2].replace(/[|.]/g, '\\$&')}"`));
    // a new row has no lookup (it is stored only by the form)
    assert.doesNotMatch(page, /\|"/);
    dspace.state.requests.length = 0;
    const r = await fetch(`${site.base}/workspaceitems/7/edit/vocabulary?section=two&field=${field}`, {
      method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
      body: new URLSearchParams({ _token: tokenOf(lookup), entry: 'org-x\u001fOrg X' }),
    });
    assert.equal(r.status, 303);
    const ops = JSON.parse(requests('PATCH', '/api/submission/workspaceitems/7')[0].text);
    const aff = ops.find((o) => o.path === '/sections/two/oairecerif.author.affiliation');
    assert.deepEqual(aff.value.map((v) => [v.value, v.authority ?? null]), [['Org A', null], ['Org X', 'org-x']]);
    // a row that does not exist: no page
    assert.equal((await get(`/workspaceitems/7/edit/vocabulary?section=two&field=${encodeURIComponent('dc.contributor.author|dc.contributor.author/oairecerif.author.affiliation|9')}`, cookie)).status, 404);
  } finally {
    dspace.on('GET /api/config/submissionforms/two', () => ({ json: GROUP_FORM }));
    clearConfigCache();
  }
});

// ---- autosave ----------------------------------------------------------------

const autosave = (body, cookie, headers = {}) => fetch(`${site.base}/_subm/save/workspaceitems/7`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, ...(cookie ? { Cookie: cookie } : {}), ...headers }, body,
});

test('autosave settings: Angular defaults (off), custom server errors', () => {
  assert.deepEqual(autosaveSettings({}), { metadata: [], timer: 0 });
  assert.deepEqual(autosaveSettings({ submission: { autosave: { metadata: ['dc.title'], timer: 300000 } } }),
    { metadata: ['dc.title'], timer: 300000 });
  assert.equal(autosaveSettings({ submission: { autosave: { timer: -5 } } }).timer, 0);
  assert.equal(isCustomError('error.validation.required'), false);
  assert.equal(isCustomError('error.validation.regex'), false);
  assert.equal(isCustomError('error.validation.license.notgranted'), true);
});

test('autosave: the edit page carries the settings and marks the fields that save on change', async () => {
  const cookie = await login();
  let page = await (await get('/workspaceitems/7/edit', cookie)).text();
  assert.match(page, /data-autosave-url="\/_subm\/save\/workspaceitems\/7"/);
  assert.match(page, /data-autosave-timer="0"/);
  assert.match(page, /data-autosave-error="There was an issue when saving the item/);
  assert.match(page, /data-autosave-notice/);
  assert.doesNotMatch(page, /data-autosave="/, 'Angular default: no field saves on change');

  site.app.config.submission = { autosave: { metadata: ['dc.title', 'dc.identifier.isbn'], timer: 60000 } };
  item.errors.push({ message: 'error.validation.custom', paths: ['/sections/one/dc.contributor.author'] });
  page = await (await get('/workspaceitems/7/edit', cookie)).text();
  assert.match(page, /data-autosave-timer="60000"/);
  assert.match(page, /data-field="dc\.title"[^>]*data-autosave="value"/);
  assert.match(page, /data-field="dc\.identifier"[^>]*data-autosave="value"/, 'a qualdrop field with one of the metadata');
  assert.match(page, /data-field="dc\.contributor\.author"[^>]*data-autosave="always"/, 'a custom server error');
  assert.doesNotMatch(page, /data-field="dc\.date\.issued"[^>]*data-autosave/, 'a required error is checked in the browser');
  // before the first save Angular shows no errors, so none triggers
  const fresh = await (await get('/workspaceitems/7/edit?new=1', cookie)).text();
  assert.doesNotMatch(fresh, /data-autosave="always"/);
});

test('autosave: the form saved in the background, answered with JSON', async () => {
  const cookie = await login();
  const body = await editForm(cookie, { 'm.one.dc.title.v': 'Autosaved title' });
  body.append('_action', 'deposit'); // a button is never part of the post; ignored if it were
  body.append('file', new Blob(['x'], { type: 'text/plain' }), 'x.txt');
  const r = await autosave(body, cookie);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await r.json(), { saved: true, warnings: [] });
  const patches = requests('PATCH', '/api/submission/workspaceitems/7').map((p) => JSON.parse(p.text));
  assert.equal(patches.length, 1);
  assert.ok(patches[0].some((o) => o.op === 'add' && o.path === '/sections/one/dc.title' && o.value[0].value === 'Autosaved title'));
  assert.equal(requests('POST', '/api/submission/workspaceitems/7').length, 0, 'no file uploaded');
  assert.equal(requests('POST', '/api/workflow/workflowitems').length, 0, 'not deposited');
  // the same form again against the saved state: nothing to send
  item.sections.one['dc.title'] = [{ value: 'Autosaved title', place: 0 }];
  dspace.state.requests.length = 0;
  const again = await editForm(cookie, { 'm.one.dc.title.v': 'Autosaved title' });
  const r2 = await autosave(again, cookie);
  assert.equal((await r2.json()).saved, true, 'the rest of the form still differs from the fixture');
  const second = requests('PATCH', '/api/submission/workspaceitems/7').map((p) => JSON.parse(p.text))[0] ?? [];
  assert.ok(!second.some((o) => o.path === '/sections/one/dc.title'), 'the saved title is not sent again');
});

test('autosave: warnings for values that were not saved', async () => {
  const cookie = await login();
  const body = await editForm(cookie, { 'm.one.dc.date.issued.y': '2026', 'm.one.dc.date.issued.mo': '13' });
  const answer = await (await autosave(body, cookie)).json();
  assert.equal(answer.warnings.length, 1);
  assert.match(answer.warnings[0], /Date of Issue/);
});

test('autosave: a failed PATCH answers with Angular\'s texts', async () => {
  const cookie = await login();
  patchFailure = { status: 422, json: { errors: [{ message: 'error.validation.required', paths: ['/sections/one/dc.title'] }] } };
  let r = await autosave(await editForm(cookie, { 'm.one.dc.title.v': 'X' }), cookie);
  assert.equal(r.status, 422);
  let answer = await r.json();
  assert.equal(answer.level, 'warning');
  assert.match(answer.error, /Cannot save current changes/);
  patchFailure = { status: 500, json: { message: 'boom' } };
  r = await autosave(await editForm(cookie, { 'm.one.dc.title.v': 'Y' }), cookie);
  assert.equal(r.status, 502);
  answer = await r.json();
  assert.equal(answer.level, 'error');
  assert.match(answer.error, /There was an issue when saving the item/);
});

test('autosave: login and form token required, only submission objects', async () => {
  const cookie = await login();
  const body = await editForm(cookie, { 'm.one.dc.title.v': 'Z' });
  const anon = await autosave(new FormData(), null);
  assert.equal(anon.status, 403);
  assert.match((await anon.json()).error, /There was an issue/);
  body.set('_token', 'forged');
  assert.equal((await autosave(body, cookie)).status, 403);
  assert.equal((await autosave(await editForm(cookie), cookie, { Origin: 'http://evil.example' })).status, 403);
  const other = await fetch(`${site.base}/_subm/save/items/7`, { method: 'POST', headers: { Origin: site.base, Cookie: cookie }, body: new FormData() });
  assert.equal(other.status, 404);
  assert.equal(requests('PATCH', '/api/submission/workspaceitems/7').length, 0);
});

test('autosave: removals of previous custom URLs (by index) wait for a button', () => {
  const s = { id: 'url', readOnly: false, data: { url: 'new', 'redirected-urls': ['a', 'b'] } };
  const form = new URLSearchParams([['url.url.shown', '1'], ['url.url.url', 'new'], ['url.url.remove', '1']]);
  const ops = (background) => SECTION_TYPES['custom-url'].ops({}, { background }, s, form);
  assert.deepEqual(ops(false), [{ op: 'remove', path: '/sections/url/redirected-urls/1' }]);
  assert.deepEqual(ops(true), []);
});

test('import-external: without an entity type, the one with sources, else "none" (as Angular)', async () => {
  const cookie = await login();
  let types = [{ label: 'Publication' }, { label: 'none' }];
  dspace.on('GET /api/core/entitytypes/search/findAllByAuthorizedExternalSource', () => ({ json: { _embedded: { entitytypes: types } } }));
  let r = await get('/import-external', cookie);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/import-external?entity=none');
  types = [{ label: 'Publication' }];
  r = await get('/import-external', cookie);
  assert.equal(r.headers.get('location'), '/import-external?entity=Publication');
});

test('upload: the collection policy notice, with or without access options (as Angular)', async () => {
  const cookie = await login();
  let page = await (await get('/workspaceitems/7/edit', cookie)).text();
  assert.match(page, /class="subm-alert warning">Please note that uploaded files in the [^<]* collection will be accessible, in addition/);
  dspace.on('GET /api/config/submissionuploads/upload', () => ({ json: { ...UPLOAD_CONFIG, accessConditionOptions: [] } }));
  clearConfigCache();
  page = await (await get('/workspaceitems/7/edit', cookie)).text();
  assert.match(page, /class="subm-alert warning">Uploaded files in the [^<]* collection will be accessible according to the following group\(s\):</);
  dspace.on('GET /api/config/submissionuploads/upload', () => ({ json: UPLOAD_CONFIG }));
  clearConfigCache();
});

test('licence: dc.rights and dc.rights.uri of the form are one choice from the list; a change sends both', async () => {
  const rights = {
    fields: [
      { input: { type: 'onebox' }, label: 'Licence', selectableMetadata: [{ metadata: 'dc.rights' }] },
      { input: { type: 'onebox' }, label: 'Licence URL', selectableMetadata: [{ metadata: 'dc.rights.uri' }] },
    ],
  };
  dspace.on('GET /api/config/submissionforms/one', () => ({ json: { ...FORM, rows: [...FORM.rows, rights] } }));
  site.app.config.licenses = parseLicenses(DEFAULT_LICENSES);
  try {
    item.sections.one['dc.rights'] = [{ value: 'CC BY-NC-ND 4.0', language: null, authority: null, confidence: -1, place: 0 }];
    item.sections.one['dc.rights.uri'] = [{ value: 'https://creativecommons.org/licenses/by-nc-nd/4.0/', language: null, authority: null, confidence: -1, place: 0 }];
    const cookie = await login();
    const page = await (await get('/workspaceitems/7/edit', cookie)).text();
    assert.match(page, /<select name="m\.one\.dc\.rights\.lic"[^>]*>[\s\S]*<option value="cc-by-nc-nd-4\.0" selected>/);
    assert.doesNotMatch(page, /name="m\.one\.dc\.rights\.uri\./, 'no box of its own for the address');
    // unchanged: the two fields are not in the PATCH
    await postEdit(cookie, {});
    const unchanged = JSON.parse(requests('PATCH', '/api/submission/workspaceitems/7')[0]?.text ?? '[]');
    assert.equal(unchanged.filter((o) => o.path.includes('dc.rights')).length, 0);
    dspace.state.requests.length = 0;
    await postEdit(cookie, { 'm.one.dc.rights.lic': 'cc-by-4.0' });
    const ops = JSON.parse(requests('PATCH', '/api/submission/workspaceitems/7')[0].text).filter((o) => o.path.includes('dc.rights'));
    assert.deepEqual(ops.map((o) => [o.op, o.path, o.value[0].value]), [
      ['add', '/sections/one/dc.rights', 'CC BY 4.0'],
      ['add', '/sections/one/dc.rights.uri', 'https://creativecommons.org/licenses/by/4.0/'],
    ]);
  } finally {
    dspace.on('GET /api/config/submissionforms/one', () => ({ json: FORM }));
    site.app.config.licenses = undefined;
  }
});
