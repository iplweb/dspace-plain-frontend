// Shared parts of editing communities and collections (dspace-angular
// shared/comcol/comcol-forms and the edit-community/edit-collection pages),
// with Angular's REST calls:
//
//   create     POST /api/core/communities[?parent=<id>] or /api/core/collections?parent=<id> { metadata }
//   metadata   PATCH /api/core/<kind>/<id> [{op: replace, path: /metadata/<field>, value: {value, language: null}}]
//   logo       POST /api/core/<kind>/<id>/logo (multipart "file"); delete: DELETE the logo bitstream
//   delete     the "object-deletion" script (-i <uuid>), then the process page
//   roles      GET/POST(create)/DELETE /api/core/<kind>/<id>/adminGroup (collections also submittersGroup,
//              itemReadGroup, bitstreamReadGroup, workflowGroups/<role>); the group page links to
//              /access-control/groups/<id>
//   curate, access control: plugins/edit-item/tasks.mjs; authorizations: plugins/resource-policies
//
// Edit pages need administratorOf on the object (Angular's *PageAdministratorGuard).
//
// Text fields: Angular edits them all in plain textareas. The introductory
// text (dc.description), news (dc.description.tableofcontents) and copyright
// (dc.rights) are shown on the community/collection page as HTML
// (ds-comcol-page-content [hasInnerHtml]), so here they get the shared HTML
// editor; the short description (dc.description.abstract, shown as text in
// lists) and the collection licence (dc.rights.license, the deposit licence:
// text with line breaks, also copied into the licence file of every item)
// stay textareas. Values are saved as posted (trimmed, as Angular): the
// editor only rewrites a text that was edited in the visual mode, and the
// pages sanitize what they render.

import { list, meta } from '../../src/core/api.mjs';
import { objectFeatures } from '../../src/core/authz.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../src/layout/util.mjs';
import { confirmed } from '../../src/ui/forms.mjs';
import { fieldId } from '../../src/ui/index.mjs';
import { htmlEditor, useHtmlEditor } from '../common/html-editor/index.mjs';
import { failure, groupHref, processHref, runScript } from '../edit-item/common.mjs';
import { accessForm, curateForm, runAccessControl, runCurate } from '../edit-item/tasks.mjs';

export const KINDS = {
  community: { path: 'communities', rest: 'core.communities', tabs: ['metadata', 'roles', 'curate', 'access-control', 'authorizations'] },
  collection: { path: 'collections', rest: 'core.collections', tabs: ['metadata', 'roles', 'source', 'curate', 'access-control', 'authorizations', 'mapper'] },
};

/** The form fields of comcol-form (community-form.component.ts, collection-form.models.ts). */
const FIELDS = {
  community: [['title', 'dc.title'], ['description', 'dc.description'], ['abstract', 'dc.description.abstract'],
    ['rights', 'dc.rights'], ['tableofcontents', 'dc.description.tableofcontents']],
  collection: [['title', 'dc.title'], ['description', 'dc.description'], ['abstract', 'dc.description.abstract'],
    ['rights', 'dc.rights'], ['tableofcontents', 'dc.description.tableofcontents'], ['license', 'dc.rights.license']],
};
/** Fields shown as HTML on the community/collection page: the HTML editor. */
export const HTML_FIELDS = new Set(['dc.description', 'dc.description.tableofcontents', 'dc.rights']);
const COMCOL_FEATURES = ['administratorOf', 'canEditMetadata', 'canDelete', 'canManagePolicies'];

/** comcol-form onSubmit: a replace operation for each field whose value differs from the first value. */
export function comcolOperations(dso, values) {
  const ops = [];
  for (const [field, value] of Object.entries(values)) {
    if (value !== (meta(dso, field) || '') && !(value === '' && !meta(dso, field))) {
      ops.push({ op: 'replace', path: `/metadata/${field}`, value: { value, language: null } });
    }
  }
  return ops;
}

/** The posted form as { metadata field: value }, checked; collections add their selects. */
export function readComcolForm(kind, form, { entityTypes = [], definitions = [], current = null } = {}) {
  const values = {};
  for (const [, field] of FIELDS[kind]) {
    // browsers post line breaks as CRLF; Angular (JSON) sends the textarea's LF
    values[field] = (form.get(field) ?? '').replace(/\r\n?/g, '\n').trim();
  }
  const errors = {};
  if (!values['dc.title']) {
    errors['dc.title'] = kind === 'collection' ? 'ng:collection.form.errors.title.required' : 'ng:community.form.errors.title.required';
  }
  if (kind === 'collection') {
    // Angular's selects start with nothing chosen when the collection has no
    // value and are not required: an empty choice leaves the field unset
    // (comcolOperations skips it), so saving the description of a collection
    // without an entity type does not give it one. A value must be on the list.
    const fixed = meta(current, 'dspace.entity.type');
    const entity = fixed || (form.get('dspace.entity.type') ?? '');
    if (entity && entityTypes.length && !entityTypes.includes(entity)) {
      errors['dspace.entity.type'] = 'ng:collection.form.errors.entityType.required';
    }
    if (entityTypes.length) {
      values['dspace.entity.type'] = entity;
    }
    const definition = form.get('dspace.submission.definition') ?? '';
    if (definition && definitions.length && !definitions.includes(definition)) {
      errors['dspace.submission.definition'] = 'ng:collection.form.errors.submissionDefinition.required';
    }
    if (definitions.length) {
      values['dspace.submission.definition'] = definition;
    }
    values['dspace.workspace.shared'] = form.get('dspace.workspace.shared') === 'on' ? 'true' : 'false';
  }
  return { values, errors };
}

/** The object and its features (one authorizations request). */
export async function loadComcol(ctx, kind, { need = ['administratorOf'] } = {}) {
  ctx.requireLogin();
  const id = ctx.params.id;
  if (!isUuid(id)) {
    ctx.fail(404);
  }
  const conf = KINDS[kind];
  const [found, can] = await Promise.all([
    ctx.api.get(`/api/core/${conf.path}/${id}?embed=logo&embed=parentCommunity`),
    objectFeatures(ctx.api, conf.rest, id, COMCOL_FEATURES),
  ]);
  if (found.status === 401 || found.status === 403) {
    ctx.fail(403);
  }
  if (!found.ok || !found.body) {
    ctx.fail(404);
  }
  if (need.length && !need.some((f) => can.has(f))) {
    ctx.fail(403);
  }
  return { dso: found.body, can };
}

/** Breadcrumbs: parent communities (embedded), the object, then the page. */
function crumbs(ctx, kind, dso, extra) {
  const parent = dso._embedded?.parentCommunity;
  return ctx.c.breadcrumbs([
    ...(parent ? [{ href: dsoUrl(parent), label: parent.name }] : []),
    { href: dsoUrl(dso), label: dso.name },
    ...extra,
  ]);
}

/** The edit frame: heading, "Delete this …" button, tabs and "Back". */
export function comcolEditPage(ctx, kind, dso, can, o) {
  const { t } = ctx;
  const conf = KINDS[kind];
  const base = `/${conf.path}/${dso.uuid}`;
  return {
    title: `${t(o.titleKey ?? `ng:${kind}.edit.tabs.${o.tab}.title`)}: ${dso.name}`,
    status: o.status,
    bodyClass: 'page-edit-comcol',
    scripts: o.scripts,
    body: html`${crumbs(ctx, kind, dso, [{ label: t(`ng:${kind}.edit.head`) }])}
<div class="comcol-edit-head"><h1>${t(`ng:${kind}.edit.head`)}</h1>
<a class="button danger" href="${base}/delete" data-test="delete-button">🗑 ${t(`ng:${kind}.edit.delete`)}</a></div>
<nav class="ui-tabs edit-tabs" aria-label="${t(`ng:${kind}.edit.head`)}"><ul>
${conf.tabs.map((tab) => html`<li><a href="${base}/edit/${tab}" data-tab="${tab}"${tab === o.tab ? raw(' aria-current="page"') : ''}>${t(`ng:${kind}.edit.tabs.${tab}.head`)}</a></li>`)}
</ul></nav>
<div class="edit-tab-pane" data-tab-pane="${o.tab}">${o.body}</div>
<p class="edit-return"><a class="button secondary" href="${dsoUrl(dso)}"><span aria-hidden="true">←</span> ${t(`ng:${kind}.edit.return`)}</a></p>`,
  };
}

async function collectionOptions(ctx) {
  const [types, defs] = await Promise.all([
    ctx.api.get('/api/core/entitytypes?size=100'),
    ctx.api.get('/api/config/submissiondefinitions?size=100'),
  ]);
  return {
    entityTypes: list(types.body, 'entitytypes').map((e) => e.label).sort((a, b) => a.localeCompare(b)),
    // definitions whose id contains "-edit" are for editing, not for new submissions
    definitions: list(defs.body, 'submissiondefinitions').filter((d) => !String(d.id).includes('-edit')).map((d) => d.name),
  };
}

/** The comcol form (metadata fields, collection selects, logo). */
async function comcolForm(ctx, kind, { dso = null, values = {}, errors = {}, error, action, submit, cancel }) {
  const { t } = ctx;
  const v = (field) => values[field] ?? meta(dso, field) ?? '';
  const e = (field) => (errors[field] ? t(errors[field]) : null);
  const textarea = (id) => id !== 'title';
  let extra = '';
  if (kind === 'collection') {
    const { entityTypes, definitions } = await collectionOptions(ctx);
    const fixedType = meta(dso, 'dspace.entity.type');
    extra = html`${entityTypes.length ? ctx.c.uiSelect({
      name: 'dspace.entity.type', label: t('ng:collection.form.entityType'), value: fixedType || v('dspace.entity.type'),
      options: entityTypes, empty: true, disabled: Boolean(fixedType), error: e('dspace.entity.type'),
    }) : ''}
${ctx.c.uiSelect({
    name: 'dspace.submission.definition', label: t('ng:collection.form.submissionDefinition'), value: v('dspace.submission.definition'),
    options: definitions, empty: true, error: e('dspace.submission.definition'),
  })}
${ctx.c.uiCheckbox({ name: 'dspace.workspace.shared', label: t('ng:collection.form.sharedWorkspace'), checked: v('dspace.workspace.shared') === 'true' })}`;
  }
  const logo = dso?._embedded?.logo;
  return ctx.c.uiForm({
    upload: true,
    action,
    error,
    class: 'comcol-form',
    body: html`${!dso || !logo ? html`${ctx.c.uiFile({ name: 'logo', label: t(`ng:${kind}.edit.logo.label`), accept: 'image/*', maxBytes: ctx.limits.fileBytes, hint: t(`ng:${kind}.edit.logo.upload`) })}` : html`<div class="comcol-logo"><span class="ui-label">${t(`ng:${kind}.edit.logo.label`)}</span>
<img src="/bitstreams/${logo.uuid}/content" alt="${t(`ng:${kind}.logo`)}" height="80">
<a class="button small danger" href="${ctx.url.pathname.replace(/\/edit\/metadata$/, '')}/edit/logo/delete">${t(`ng:${kind}.edit.logo.delete.title`)}</a></div>`}
${FIELDS[kind].map(([id, field]) => (HTML_FIELDS.has(field)
    ? html`<div class="ui-field">${htmlEditor(ctx, { name: field, id: fieldId(field), label: t(`ng:${kind}.form.${id}`), value: v(field), rows: 6 })}</div>`
    : textarea(id)
    ? ctx.c.uiTextarea({ name: field, label: t(`ng:${kind}.form.${id}`), value: v(field), rows: id === 'license' ? 6 : 4 })
    : ctx.c.uiText({ name: field, label: t(`ng:${kind}.form.${id}`), value: v(field), required: true, error: e(field) })))}
${extra}`,
    submit: submit ?? t('ng:form.save'),
    cancel,
  });
}

/** Reads the multipart comcol form: fields as URLSearchParams and the logo upload (kept as a Buffer). */
async function readComcolMultipart(ctx) {
  const form = new URLSearchParams();
  let logo = null;
  for await (const part of ctx.readMultipart()) {
    if (part.filename === undefined) {
      form.append(part.name, part.value);
      continue;
    }
    if (!part.filename || logo) {
      await part.skip();
      continue;
    }
    const chunks = [];
    for await (const chunk of part.stream) {
      chunks.push(chunk);
    }
    logo = { filename: part.filename, type: part.type, data: Buffer.concat(chunks) };
  }
  return { form, logo };
}

async function uploadLogo(ctx, kind, uuid, logo) {
  const r = await ctx.api.upload(`/api/core/${KINDS[kind].path}/${uuid}/logo`, [{ name: 'file', ...logo }]);
  if (r.ok) {
    ctx.flash(ctx.t(`ng:${kind}.edit.logo.notifications.add.success`), 'success');
  } else {
    ctx.flash(failure(ctx, r, `ng:${kind}.edit.logo.notifications.add.error`), 'error');
  }
}

function toMetadata(values) {
  const metadata = {};
  for (const [field, value] of Object.entries(values)) {
    if (value !== '') {
      metadata[field] = [{ value, language: null }];
    }
  }
  return metadata;
}

/** /communities/create[?parent=], /collections/create?parent= */
export async function createPage(ctx, kind) {
  ctx.requireLogin();
  const { t } = ctx;
  const parentId = ctx.query.get('parent');
  if (kind === 'collection' && !isUuid(parentId)) {
    ctx.fail(404);
  }
  let parent = null;
  if (parentId) {
    if (!isUuid(parentId)) {
      ctx.fail(404);
    }
    const [found, can] = await Promise.all([
      ctx.api.get(`/api/core/communities/${parentId}`),
      objectFeatures(ctx.api, 'core.communities', parentId, ['isCommunityAdmin', 'administratorOf']),
    ]);
    if (!found.ok) {
      ctx.fail(404);
    }
    if (!can.size) {
      ctx.fail(403);
    }
    parent = found.body;
  } else {
    const site = await ctx.can('administratorOf');
    if (!site) {
      ctx.fail(403);
    }
  }
  const page = async (o = {}) => ({
    title: t(`ng:${kind}.create.head`),
    status: o.status,
    bodyClass: 'page-edit-comcol',
    body: html`${ctx.c.breadcrumbs([...(parent ? [{ href: dsoUrl(parent), label: parent.name }] : []), { label: t(`ng:${kind}.create.head`) }])}
<h1>${parent ? t(`ng:${kind}.create.sub-head`, { parent: parent.name }) : t(`ng:${kind}.create.head`)}</h1>
${await comcolForm(ctx, kind, { ...o, action: ctx.url.pathname + ctx.url.search, cancel: parent ? dsoUrl(parent) : '/' })}`,
  });
  if (ctx.req.method !== 'POST') {
    return page();
  }
  const { form, logo } = await readComcolMultipart(ctx);
  const options = kind === 'collection' ? await collectionOptions(ctx) : {};
  const { values, errors } = readComcolForm(kind, form, options);
  if (Object.keys(errors).length) {
    return page({ values, errors, status: 422 });
  }
  const path = `/api/core/${KINDS[kind].path}${parent ? `?parent=${parent.uuid}` : ''}`;
  const r = await ctx.api.post(path, { metadata: toMetadata(values), type: kind });
  if (!r.ok || !r.body?.uuid) {
    return page({ values, error: failure(ctx, r, 'ng:error.default'), status: 422 });
  }
  if (logo) {
    await uploadLogo(ctx, kind, r.body.uuid, logo);
  }
  ctx.app.invalidate({ site: true });
  ctx.flash(t(`ng:${kind}.create.notifications.success`), 'success');
  ctx.redirect(dsoUrl(r.body));
  return null;
}

/** Extra content above the metadata form, per kind (collections: the template item buttons). */
export const metadataTops = {};

/** The "Edit metadata" tab, with the logo. */
export async function metadataTab(ctx, kind) {
  const { dso, can } = await loadComcol(ctx, kind);
  const { t } = ctx;
  const show = async (o = {}) => comcolEditPage(ctx, kind, dso, can, {
    tab: 'metadata',
    status: o.status,
    body: html`${metadataTops[kind] ? await metadataTops[kind](ctx, dso) : ''}
${await comcolForm(ctx, kind, { dso, ...o, action: ctx.url.pathname, cancel: dsoUrl(dso) })}`,
  });
  if (ctx.req.method !== 'POST') {
    return show();
  }
  const { form, logo } = await readComcolMultipart(ctx);
  const options = kind === 'collection' ? await collectionOptions(ctx) : {};
  const { values, errors } = readComcolForm(kind, form, { ...options, current: dso });
  if (Object.keys(errors).length) {
    return show({ values, errors, status: 422 });
  }
  if (logo) {
    await uploadLogo(ctx, kind, dso.uuid, logo);
  }
  const ops = comcolOperations(dso, values);
  if (ops.length) {
    const r = await ctx.api.patch(`/api/core/${KINDS[kind].path}/${dso.uuid}`, ops);
    if (!r.ok) {
      return show({ values, error: failure(ctx, r, 'ng:error.default'), status: 422 });
    }
    ctx.flash(t(`ng:${kind}.edit.notifications.success`), 'success');
  } else if (!logo) {
    ctx.flash(t('edit.nochanges'));
  }
  ctx.app.invalidate({ site: true });
  ctx.redirect(ctx.url.pathname);
  return null;
}

/** Deleting the logo (confirmation page without JavaScript). */
export async function deleteLogoPage(ctx, kind) {
  const { dso } = await loadComcol(ctx, kind);
  const { t } = ctx;
  const back = `/${KINDS[kind].path}/${dso.uuid}/edit/metadata`;
  const logo = dso._embedded?.logo;
  if (!logo) {
    ctx.redirect(back);
  }
  if (ctx.req.method === 'POST') {
    await ctx.readForm();
    // REST does not delete through the /logo link: the logo bitstream itself
    const r = await ctx.api.del(`/api/core/bitstreams/${logo.uuid}`);
    if (r.ok) {
      ctx.flash(`${t(`ng:${kind}.edit.logo.notifications.delete.success.title`)}: ${t(`ng:${kind}.edit.logo.notifications.delete.success.content`)}`, 'success');
    } else {
      ctx.flash(failure(ctx, r, `ng:${kind}.edit.logo.notifications.delete.error.title`), 'error');
    }
    ctx.app.invalidate({ site: true });
    ctx.redirect(back);
  }
  return ctx.c.uiConfirm({
    title: t(`ng:${kind}.edit.logo.delete.title`),
    message: t('ng:confirmation-modal.delete-community-collection-logo.info'),
    confirm: t(`ng:${kind}.edit.logo.delete.title`),
    cancel: back,
  });
}

/** /<kind>/<id>/delete: Angular's delete-comcol-page with the object-deletion script. */
export async function deletePage(ctx, kind) {
  const { dso } = await loadComcol(ctx, kind, { need: ['canDelete', 'administratorOf'] });
  const { t } = ctx;
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    if (!confirmed(form) && form.get('confirm') !== '1') {
      ctx.redirect(dsoUrl(dso));
    }
    const r = await runScript(ctx, 'object-deletion', [{ name: '-i', value: dso.uuid }]);
    if (!r.ok || r.body?.processId === undefined) {
      ctx.flash(failure(ctx, r, `ng:${kind}.delete.notification.fail`), 'error');
      ctx.redirect(ctx.url.pathname);
    }
    ctx.app.invalidate({ site: true });
    ctx.flash(t(`ng:${kind}.delete.notification.success`), 'success');
    ctx.redirect(processHref(ctx, r.body.processId));
  }
  return {
    title: t(`ng:${kind}.delete.head`),
    bodyClass: 'page-edit-comcol',
    body: html`${crumbs(ctx, kind, dso, [{ label: t(`ng:${kind}.delete.head`) }])}
<section class="ui-confirm"><h1>${t(`ng:${kind}.delete.head`)}</h1>
<p>${t(`ng:${kind}.delete.text`, { dso: dso.name })}</p>
<form method="post" action="${ctx.url.pathname}"><input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="_confirm" value="1">
<div class="ui-actions"><a class="button secondary" href="${dsoUrl(dso)}">${t(`ng:${kind}.delete.cancel`)}</a>
<button type="submit" class="button danger">${t(`ng:${kind}.delete.confirm`)}</button></div></form></section>`,
  };
}

/** The roles of the object: [{ name, link }] (collection-roles / community-roles). */
function rolesOf(kind, dso) {
  const href = (name) => dso._links?.[name]?.href;
  if (kind === 'community') {
    return [{ name: 'community-admin', link: href('adminGroup') }];
  }
  const workflow = [dso._links?.workflowGroups ?? []].flat();
  return [
    { name: 'collection-admin', link: href('adminGroup') },
    { name: 'submitters', link: href('submittersGroup') },
    { name: 'item_read', link: href('itemReadGroup') },
    { name: 'bitstream_read', link: href('bitstreamReadGroup') },
    ...workflow.map((w) => ({ name: w.name, link: w.href })),
  ].filter((r) => r.link);
}

/** The REST path of a role link (links carry the backend's host). */
function restPath(link) {
  const i = link.indexOf('/api/');
  return i >= 0 ? link.slice(i) : link;
}

export async function rolesTab(ctx, kind) {
  const { dso, can } = await loadComcol(ctx, kind);
  const { t } = ctx;
  const roles = rolesOf(kind, dso);
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    const role = roles.find((r) => r.name === form.get('role'));
    if (!role) {
      ctx.fail(400);
    }
    const roleName = t(`ng:comcol-role.edit.${role.name}.name`);
    if (form.get('op') === 'create') {
      // groupService.createComcolGroup: the group's description names the object and role
      const r = await ctx.api.post(restPath(role.link), { metadata: { 'dc.description': [{ value: `${dso.name} ${role.name} group` }] } });
      if (!r.ok) {
        ctx.flash(failure(ctx, r, 'ng:comcol-role.edit.create.error.title').replace('{role}', roleName), 'error');
      }
    } else if (form.get('op') === 'delete') {
      if (!confirmed(form)) {
        return ctx.c.uiConfirm({
          title: t('ng:comcol-role.edit.delete.modal.header', { dsoName: form.get('groupName') ?? '' }),
          message: t('ng:comcol-role.edit.delete.modal.info', { dsoName: form.get('groupName') ?? '' }),
          fields: form,
          confirm: t('ng:comcol-role.edit.delete.modal.confirm'),
          cancel: ctx.url.pathname,
        });
      }
      const r = await ctx.api.del(restPath(role.link));
      if (!r.ok) {
        ctx.flash(failure(ctx, r, 'ng:comcol-role.edit.delete.error.title').replace('{role}', roleName), 'error');
      }
    }
    ctx.redirect(`${ctx.url.pathname}#role-${role.name}`);
  }
  const groups = await Promise.all(roles.map((r) => ctx.api.get(restPath(r.link)).then((g) => (g.ok && g.body?.id ? g.body : null))));
  const body = roles.map((role, i) => {
    const group = groups[i];
    const anonymous = group?.name === 'Anonymous';
    const form = (op, label, cls) => html`<form method="post" action="${ctx.url.pathname}" class="inline-form">
<input type="hidden" name="_token" value="${ctx.session.formToken}"><input type="hidden" name="role" value="${role.name}">
<input type="hidden" name="op" value="${op}">${group ? html`<input type="hidden" name="groupName" value="${group.name}">` : ''}
<button type="submit" class="button ${cls}"${op === 'delete' ? html` data-confirm="${t('ng:comcol-role.edit.delete.modal.info', { dsoName: group?.name ?? '' })}"` : ''}>${label}</button></form>`;
    return html`<section class="comcol-role ${role.name}" id="role-${role.name}">
<h2 class="h4">${t(`ng:comcol-role.edit.${role.name}.name`)}</h2>
<div class="ui-alert">${t(`ng:comcol-role.edit.${role.name}.description`)}</div>
<div class="comcol-role-row"><div>${!group ? t('ng:comcol-role.edit.no-group') : anonymous
    ? t(`ng:comcol-role.edit.${role.name}.anonymous-group`)
    : html`<a href="${groupHref(ctx, group.id ?? group.uuid)}">${group.name}</a>`}</div>
<div>${!group ? form('create', html`+ ${t('ng:comcol-role.edit.create')}`, '') : anonymous
    ? form('create', t('ng:comcol-role.edit.restrict'), '')
    : form('delete', html`🗑 ${t('ng:comcol-role.edit.delete')}`, 'danger')}</div></div>
</section>`;
  });
  return comcolEditPage(ctx, kind, dso, can, { tab: 'roles', body });
}

export async function curateTab(ctx, kind) {
  const { dso, can } = await loadComcol(ctx, kind);
  if (ctx.req.method === 'POST') {
    return runCurate(ctx, dso, ctx.url.pathname);
  }
  return comcolEditPage(ctx, kind, dso, can, { tab: 'curate', body: await curateForm(ctx, dso) });
}

export async function accessControlTab(ctx, kind) {
  const { dso, can } = await loadComcol(ctx, kind);
  let shown = {};
  if (ctx.req.method === 'POST') {
    shown = await runAccessControl(ctx, dso);
  }
  return comcolEditPage(ctx, kind, dso, can, {
    tab: 'access-control',
    status: shown.error ? 422 : undefined,
    body: await accessForm(ctx, { ...shown, titleKey: `ng:${kind}-access-control-title` }),
  });
}

/** Routes every comcol kind shares. */
export function registerComcol(app, kind) {
  useHtmlEditor(app);
  const base = `/${KINDS[kind].path}`;
  const opts = { methods: ['POST'], cache: false };
  app.route(`${base}/create`, (ctx) => createPage(ctx, kind), opts);
  app.route(`${base}/:id/edit`, (ctx) => ({ redirect: `${base}/${ctx.params.id}/edit/metadata`, cacheable: false }));
  app.route(`${base}/:id/edit/metadata`, (ctx) => metadataTab(ctx, kind), opts);
  app.route(`${base}/:id/edit/logo/delete`, (ctx) => deleteLogoPage(ctx, kind), opts);
  app.route(`${base}/:id/edit/roles`, (ctx) => rolesTab(ctx, kind), opts);
  app.route(`${base}/:id/edit/curate`, (ctx) => curateTab(ctx, kind), opts);
  app.route(`${base}/:id/edit/access-control`, (ctx) => accessControlTab(ctx, kind), opts);
  app.route(`${base}/:id/delete`, (ctx) => deletePage(ctx, kind), opts);

  // Edit context menu on the community/collection page: its features, fetched
  // before the page (logged-in users only), shown at the top of the page.
  const pagePattern = new RegExp(`^${base}/([0-9a-f-]{36})(/(search|browse/[^/]+|subcoms-cols))?/?$`, 'i');
  // started with the page, before the guards (which run one after another)
  app.prefetch((ctx) => {
    const m = ctx.user && ctx.req.method === 'GET' ? pagePattern.exec(ctx.url.pathname) : null;
    return m ? objectFeatures(ctx.api, KINDS[kind].rest, m[1], COMCOL_FEATURES) : null;
  });
  app.guard(async (ctx) => {
    if (!ctx.user || ctx.req.method !== 'GET') {
      return;
    }
    const m = pagePattern.exec(ctx.url.pathname);
    if (m) {
      ctx.comcolActions = { kind, uuid: m[1], can: await objectFeatures(ctx.api, KINDS[kind].rest, m[1], COMCOL_FEATURES) };
    }
  });
}

/** The "Edit" menu entries of a community or collection page (dso-edit-menu). */
export function comcolMenuEntries(ctx) {
  const actions = ctx.comcolActions;
  if (!actions) {
    return [];
  }
  const { kind, uuid, can } = actions;
  const base = `/${KINDS[kind].path}/${uuid}`;
  const entries = [];
  if (can.has('canEditMetadata') || can.has('administratorOf')) {
    entries.push({ id: 'edit-dso', href: `${base}/edit/metadata`, label: ctx.t(`ng:${kind}.page.edit`) });
  }
  return entries;
}
