// Batch import and export, as dspace-angular's admin pages and export modals:
//   /admin/metadata-import   metadata CSV (script metadata-import, -v to validate only)
//   /admin/batch-import      Simple Archive Format zip, upload or URL (script import)
//   /admin/export/metadata   choose a community/collection, confirm (script metadata-export)
//   /admin/export/batch      choose a collection, confirm (script export)
// Angular's "choose an object" modals (dso-selector) search discovery with
// the object types; here they are pages with the same search.
// Every successful start goes to the new process page, as in Angular.

import { html, raw } from '../../src/core/html.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import { ADMIN, adminHeader, processIdOf, startScript, tokenField } from '../admin-common/lib.mjs';
import { readScriptForm } from './upload.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Discovery search of the DSO selector (shared/dso-selector): types, query, page of 10, dc.title without a query. */
async function selectorSearch(ctx, types, query, page) {
  const params = new URLSearchParams();
  if (query) {
    params.set('query', query);
  }
  for (const type of types) {
    params.append('dsoType', type);
  }
  params.set('page', String(page));
  params.set('size', '10');
  if (!query) {
    params.set('sort', 'dc.title,ASC');
  }
  const r = await ctx.api.get(`/api/discover/search/objects?${params}`);
  const result = r.body?._embedded?.searchResult;
  return {
    ok: r.ok,
    objects: (result?._embedded?.objects ?? []).map((o) => o._embedded?.indexableObject).filter(Boolean),
    page: result?.page ?? { number: 0, totalPages: 0 },
  };
}

/** A "choose a community/collection" page whose results link to target(dso). */
async function selectorPage(ctx, { title, types, target, crumbs = [] }) {
  const { t } = ctx;
  const query = (ctx.query.get('query') ?? '').trim();
  const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
  const found = await selectorSearch(ctx, types, query, page);
  const typeName = types.map((type) => t(`ng:dso-selector.placeholder.type.${type.toLowerCase()}`)).join(' / ');
  return {
    title,
    body: html`${adminHeader(ctx, title, crumbs)}
<form class="search-form" method="get" role="search">
${[...ctx.query].filter(([k]) => k !== 'query' && k !== 'page').map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<input type="search" name="query" value="${query}" placeholder="${t('ng:dso-selector.placeholder', { type: typeName })}" aria-label="${t('ng:dso-selector.placeholder', { type: typeName })}">
<button type="submit">${t('search')}</button></form>
${found.ok ? '' : html`<p class="ui-errors" role="alert">${t('ng:dso-selector.error.title', { type: typeName })}</p>`}
${found.objects.length ? html`<ul class="ui-select-list">${found.objects.map((dso) => html`<li><span class="badge">${t(`ng:dso-selector.placeholder.type.${dso.type}`)}</span> <a href="${target(dso)}">${dso.name || dso.uuid}</a></li>`)}</ul>`
    : html`<p class="empty">${t('ng:dso-selector.no-results', { type: typeName })}</p>`}
${ctx.c.pagination({ page: found.page.number, totalPages: found.page.totalPages })}`,
  };
}

/** Flash + redirect to the process page after a start (or the error, then back). */
function afterStart(ctx, r, back) {
  const { t } = ctx;
  if (r.ok) {
    ctx.flash(`${t('ng:process.new.notification.success.title')}: ${t('ng:process.new.notification.success.content')}`, 'success');
    ctx.redirect(`/processes/${processIdOf(r)}`);
  }
  const content = r.status === 413 ? t('ng:process.new.notification.error.max-upload.content') : t('ng:process.new.notification.error.content');
  ctx.flash(`${t('ng:process.new.notification.error.title')}: ${content}${r.error ? ` ${r.error.formMessage(t)}` : ''}`, 'error');
  ctx.redirect(back);
}

// ---- metadata import --------------------------------------------------------

function metadataImportPage(ctx, { error = '', validateOnly = true, status } = {}) {
  const { t } = ctx;
  return {
    title: t('ng:admin.metadata-import.title'),
    status,
    body: html`${adminHeader(ctx, t('ng:admin.metadata-import.page.header'))}
<p>${t('ng:admin.metadata-import.page.help')}</p>
${ctx.c.uiForm({
    action: '/admin/metadata-import',
    upload: true,
    error,
    body: html`${ctx.c.uiCheckbox({ name: 'validateOnly', value: 'true', checked: validateOnly, label: t('ng:admin.metadata-import.page.validateOnly'), hint: t('ng:admin.metadata-import.page.validateOnly.hint') })}
${ctx.c.uiFile({ name: 'file', label: t('ng:admin.metadata-import.page.dropMsg'), accept: '.csv,text/csv', required: true, maxBytes: ctx.limits.fileBytes })}`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="/">${t('ng:admin.metadata-import.page.button.return')}</a>
<button type="submit" class="button">${t('ng:admin.metadata-import.page.button.proceed')}</button></div>`,
  })}`,
  };
}

async function metadataImport(ctx) {
  const { t } = ctx;
  if (ctx.req.method !== 'POST') {
    return metadataImportPage(ctx);
  }
  const upload = await readScriptForm(ctx);
  try {
    const validateOnly = upload.fields.get('validateOnly') === 'true';
    const file = upload.files.get('file');
    if (!file) {
      return metadataImportPage(ctx, { error: t('ng:admin.metadata-import.page.error.addFile'), validateOnly, status: 422 });
    }
    const parameters = [{ name: '-f', value: file.filename }];
    if (validateOnly) {
      parameters.push({ name: '-v', value: true });
    }
    const r = await startScript(ctx, 'metadata-import', parameters, [upload.open('file')]);
    afterStart(ctx, r, '/admin/metadata-import');
    return null;
  } finally {
    await upload.cleanup();
  }
}

// ---- batch import (SAF) -------------------------------------------------------

async function collectionOf(ctx, uuid) {
  if (!uuid || !UUID.test(uuid)) {
    return null;
  }
  const r = await ctx.api.get(`/api/core/collections/${uuid}`);
  return r.ok ? r.body : null;
}

async function batchImportPage(ctx, { error = '', values = null, status } = {}) {
  const { t } = ctx;
  const collectionId = values?.get('collection') ?? ctx.query.get('collection') ?? '';
  const collection = await collectionOf(ctx, collectionId);
  const mode = (values?.get('mode') ?? ctx.query.get('mode')) === 'url' ? 'url' : 'upload';
  const validateOnly = values ? values.get('validateOnly') === 'true' : true;
  const chooseHref = withQuery(new URL('/admin/batch-import/select', 'http://x'), { mode: mode === 'url' ? 'url' : null });
  return {
    title: t('ng:admin.batch-import.title'),
    status,
    body: html`${adminHeader(ctx, t('ng:admin.batch-import.page.header'))}
<p>${t('ng:admin.batch-import.page.help')}</p>
<p>${collection
    ? html`${t('admin.batch-import.selected')}: <strong>${collection.name}</strong> (<a href="${withQuery(ctx.url, { collection: null })}">${t('ng:admin.batch-import.page.remove')}</a>)`
    : ''} <a class="button secondary" href="${chooseHref}">${t('ng:admin.metadata-import.page.button.select-collection')}</a></p>
${ctx.c.uiForm({
    action: '/admin/batch-import',
    upload: true,
    error,
    body: html`<input type="hidden" name="collection" value="${collection?.uuid ?? ''}">
${ctx.c.uiCheckbox({ name: 'validateOnly', value: 'true', checked: validateOnly, label: t('ng:admin.metadata-import.page.validateOnly'), hint: t('ng:admin.batch-import.page.validateOnly.hint') })}
<fieldset class="ui-field"><legend>${t('admin.batch-import.source')}</legend>
<label><input type="radio" name="mode" value="upload"${mode === 'upload' ? raw(' checked') : ''}> ${t('ng:admin.metadata-import.page.toggle.upload')}</label>
<label><input type="radio" name="mode" value="url"${mode === 'url' ? raw(' checked') : ''}> ${t('ng:admin.metadata-import.page.toggle.url')}</label>
<div class="ui-note"><span class="ui-hint">${t('ng:admin.batch-import.page.toggle.help')}</span></div></fieldset>
${ctx.c.uiText({ name: 'url', type: 'url', label: t('ng:admin.metadata-import.page.toggle.url'), placeholder: t('ng:admin.metadata-import.page.urlMsg'), value: values?.get('url') ?? '' })}
${ctx.c.uiFile({ name: 'file', label: t('ng:admin.batch-import.page.dropMsg'), accept: '.zip,application/zip', maxBytes: ctx.limits.fileBytes })}`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="/">${t('ng:admin.metadata-import.page.button.return')}</a>
<button type="submit" class="button">${t('ng:admin.metadata-import.page.button.proceed')}</button></div>`,
  })}`,
  };
}

async function batchImport(ctx) {
  const { t } = ctx;
  if (ctx.req.method !== 'POST') {
    return batchImportPage(ctx);
  }
  const upload = await readScriptForm(ctx);
  try {
    const { fields } = upload;
    const mode = fields.get('mode') === 'url' ? 'url' : 'upload';
    const url = (fields.get('url') ?? '').trim();
    const file = upload.files.get('file');
    if (mode === 'upload' && !file) {
      return await batchImportPage(ctx, { error: t('ng:admin.metadata-import.page.error.addFile'), values: fields, status: 422 });
    }
    if (mode === 'url' && !url) {
      return await batchImportPage(ctx, { error: t('ng:admin.metadata-import.page.error.addFileUrl'), values: fields, status: 422 });
    }
    // BatchImportPageComponent: --add, then --zip or --url, --collection, -v
    const parameters = [{ name: '--add' }];
    parameters.push(mode === 'upload' ? { name: '--zip', value: file.filename } : { name: '--url', value: url });
    const collection = fields.get('collection') ?? '';
    if (UUID.test(collection)) {
      parameters.push({ name: '--collection', value: collection });
    }
    if (fields.get('validateOnly') === 'true') {
      parameters.push({ name: '-v', value: true });
    }
    const r = await startScript(ctx, 'import', parameters, mode === 'upload' ? [upload.open('file')] : []);
    afterStart(ctx, r, withQuery(new URL('/admin/batch-import', 'http://x'), { collection: UUID.test(collection) ? collection : null }));
    return null;
  } finally {
    await upload.cleanup();
  }
}

// ---- exports ----------------------------------------------------------------

const EXPORTS = {
  metadata: {
    script: 'metadata-export',
    types: ['COMMUNITY', 'COLLECTION'],
    head: 'ng:dso-selector.export-metadata.dspaceobject.head',
    confirm: 'ng:confirmation-modal.export-metadata',
    // ExportMetadataSelectorComponent: -i <uuid>, plus -a for site administrators
    parameters: (dso, isAdmin) => [{ name: '-i', value: dso.uuid }, ...(isAdmin ? [{ name: '-a' }] : [])],
  },
  batch: {
    script: 'export',
    types: ['COLLECTION'],
    head: 'ng:dso-selector.export-batch.dspaceobject.head',
    confirm: 'ng:confirmation-modal.export-batch',
    parameters: (dso) => [{ name: '--id', value: dso.uuid }, { name: '--type', value: 'COLLECTION' }],
  },
};

async function exportDso(ctx, def, uuid) {
  if (!UUID.test(uuid)) {
    ctx.fail(404);
  }
  for (const type of def.types) {
    const r = await ctx.api.get(`/api/core/${type.toLowerCase() === 'community' ? 'communities' : 'collections'}/${uuid}`);
    if (r.ok) {
      return r.body;
    }
  }
  ctx.fail(404);
  return null;
}

export function registerBatch(app) {
  app.menu('admin', { id: 'import_metadata', href: '/admin/metadata-import' });
  app.menu('admin', { id: 'import_batch', href: '/admin/batch-import' });
  app.menu('admin', { id: 'export_metadata', href: '/admin/export/metadata' });
  app.menu('admin', { id: 'export_batch', href: '/admin/export/batch' });

  app.route('/admin/metadata-import', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    return metadataImport(ctx);
  }, { methods: ['POST'], cache: false });

  app.route('/admin/batch-import', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    return batchImport(ctx);
  }, { methods: ['POST'], cache: false });

  app.route('/admin/batch-import/select', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    const { t } = ctx;
    return selectorPage(ctx, {
      title: t('ng:dso-selector.import-batch.dspaceobject.head'),
      types: ['COLLECTION'],
      crumbs: [{ href: '/admin/batch-import', label: t('ng:admin.batch-import.title') }],
      target: (dso) => withQuery(new URL('/admin/batch-import', 'http://x'), { collection: dso.uuid, mode: ctx.query.get('mode') }),
    });
  }, { cache: false });

  app.route('/admin/export/:kind', async (ctx) => {
    const def = EXPORTS[ctx.params.kind];
    if (!def) {
      ctx.fail(404);
    }
    await ctx.requireFeature(ADMIN);
    return selectorPage(ctx, {
      title: ctx.t(def.head),
      types: def.types,
      target: (dso) => `/admin/export/${ctx.params.kind}/${dso.uuid}`,
    });
  }, { cache: false });

  app.route('/admin/export/:kind/:uuid', async (ctx) => {
    const def = EXPORTS[ctx.params.kind];
    if (!def) {
      ctx.fail(404);
    }
    await ctx.requireFeature(ADMIN);
    const { t } = ctx;
    const dso = await exportDso(ctx, def, ctx.params.uuid);
    const back = `/admin/export/${ctx.params.kind}`;
    if (ctx.req.method !== 'POST') {
      const title = t(`${def.confirm}.header`, { dsoName: dso.name });
      return {
        title,
        body: html`${adminHeader(ctx, title, [{ href: back, label: t(def.head) }])}
<p>${t(`${def.confirm}.info`, { dsoName: dso.name })}</p>
<form method="post">${tokenField(ctx)}
<div class="ui-actions"><a class="button secondary" href="${back}">${t(`${def.confirm}.cancel`)}</a>
<button type="submit" class="button">${t(`${def.confirm}.confirm`)}</button></div></form>`,
      };
    }
    await ctx.readForm();
    const r = await startScript(ctx, def.script, def.parameters(dso, await ctx.can(ADMIN)));
    afterStart(ctx, r, `${back}/${dso.uuid}`);
    return null;
  }, { methods: ['POST'], cache: false });
}
