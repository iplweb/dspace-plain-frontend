// The collection's template item (collection-metadata "Template item" buttons
// and edit-item-template-page), with Angular's REST calls:
//   find     GET /api/core/collections/<id>/itemtemplate
//   create   POST /api/core/collections/<id>/itemtemplate (an empty item)
//   edit     PATCH /api/core/itemtemplates/<id> (the metadata editor's JSON Patch)
//   delete   DELETE /api/core/itemtemplates/<id>

import { html } from '../../src/core/html.mjs';
import { dsoUrl } from '../../src/layout/util.mjs';
import { confirmed } from '../../src/ui/forms.mjs';
import { failure, sortedMetadata } from '../edit-item/common.mjs';
import { createRegistry, mergeVirtual, metadataForm, rowsFromItem } from '../edit-item/metadata.mjs';
import { buildPatch, metadataVersion, parseForm } from '../edit-item/patch.mjs';
import { loadComcol } from '../edit-community/comcol.mjs';

/** The template item of a collection, or null. */
export async function templateOf(ctx, uuid) {
  const r = await ctx.api.get(`/api/core/collections/${uuid}/itemtemplate?projection=allLanguages`);
  return r.ok && r.body?.uuid ? r.body : null;
}

/** The "Template item" buttons above the collection form. */
export function templateControls(ctx, collection, template) {
  const { t } = ctx;
  const base = `/collections/${collection.uuid}/itemtemplate`;
  const post = (action, label, cls) => html`<form method="post" action="${action}" class="inline-form">
<input type="hidden" name="_token" value="${ctx.session.formToken}"><button type="submit" class="button ${cls}">${label}</button></form>`;
  return html`<div class="template-controls"><span class="ui-label">${t('ng:collection.edit.template.label')}</span>
<div class="ui-actions">${template
    ? html`${post(`${base}/delete`, html`🗑 ${t('ng:collection.edit.template.delete-button')}`, 'danger')}
<a class="button" href="${base}"><span aria-hidden="true">✎</span> ${t('ng:collection.edit.template.edit-button')}</a>`
    : post(`${base}/create`, html`+ ${t('ng:collection.edit.template.add-button')}`, '')}</div></div>`;
}

export function registerTemplate(app) {
  const fieldNames = createRegistry(app.config);
  const opts = { methods: ['POST'], cache: false };

  app.route('/collections/:id/itemtemplate/create', async (ctx) => {
    const { dso } = await loadComcol(ctx, 'collection');
    await ctx.readForm();
    const r = await ctx.api.post(`/api/core/collections/${dso.uuid}/itemtemplate`, { metadata: {}, type: 'item' });
    if (!r.ok) {
      ctx.flash(failure(ctx, r, 'ng:collection.edit.template.error'), 'error');
      ctx.redirect(`/collections/${dso.uuid}/edit/metadata`);
    }
    ctx.redirect(`/collections/${dso.uuid}/itemtemplate`);
  }, { methods: ['POST'], cache: false });

  app.route('/collections/:id/itemtemplate/delete', async (ctx) => {
    const { dso } = await loadComcol(ctx, 'collection');
    const { t } = ctx;
    const back = `/collections/${dso.uuid}/edit/metadata`;
    const form = ctx.req.method === 'POST' ? await ctx.readForm() : new URLSearchParams();
    const template = await templateOf(ctx, dso.uuid);
    if (!template) {
      ctx.redirect(back);
    }
    if (!confirmed(form)) {
      return ctx.c.uiConfirm({
        title: t('ng:collection.edit.template.delete-button'),
        message: `${t('ng:collection.edit.template.label')}: ${dso.name}`,
        fields: form,
        confirm: t('ng:collection.edit.template.delete-button'),
        cancel: back,
      });
    }
    const r = await ctx.api.del(`/api/core/itemtemplates/${template.uuid}`);
    if (r.ok) {
      ctx.flash(t('ng:collection.edit.template.notifications.delete.success'), 'success');
    } else {
      ctx.flash(failure(ctx, r, 'ng:collection.edit.template.notifications.delete.error'), 'error');
    }
    ctx.redirect(back);
    return null;
  }, opts);

  app.route('/collections/:id/itemtemplate', async (ctx) => {
    const { dso } = await loadComcol(ctx, 'collection');
    const { t } = ctx;
    const template = await templateOf(ctx, dso.uuid);
    if (!template) {
      ctx.fail(404);
    }
    template.metadata = sortedMetadata(template.metadata);
    const show = async (rows, o = {}) => ({
      title: t('ng:collection.edit.template.title'),
      status: o.status,
      bodyClass: 'page-edit-comcol',
      scripts: ['edit-metadata'],
      body: html`${ctx.c.breadcrumbs([{ href: dsoUrl(dso), label: dso.name }, { label: t('ng:collection.edit.template.breadcrumbs') }])}
<h1>${t('ng:collection.edit.template.head', { collection: dso.name })}</h1>
${metadataForm(ctx, template, rows, { version: metadataVersion(template.metadata), fieldNames: await fieldNames(), error: o.error })}
<p><a class="button secondary" href="/collections/${dso.uuid}/edit/metadata">${t('ng:collection.edit.template.cancel')}</a></p>`,
    });
    if (ctx.req.method !== 'POST') {
      return show(rowsFromItem(template));
    }
    const form = await ctx.readForm();
    if (form.get('version') !== metadataVersion(template.metadata)) {
      return show(rowsFromItem(template), { error: t('edit.error.conflict'), status: 409 });
    }
    const rows = parseForm(form);
    const { operations, errors } = buildPatch(template.metadata, rows);
    if (errors.length) {
      const text = errors.map((e) => t(`edit.error.${e.message}`, { field: e.field })).join(' ');
      return show({ ...rows, existing: mergeVirtual(template, rows.existing) }, { error: text, status: 422 });
    }
    if (!operations.length) {
      ctx.flash(t('edit.nochanges'));
      ctx.redirect(ctx.url.pathname);
    }
    const r = await ctx.api.patch(`/api/core/itemtemplates/${template.uuid}`, operations);
    if (!r.ok) {
      return show({ ...rows, existing: mergeVirtual(template, rows.existing) }, { error: failure(ctx, r, 'ng:item.edit.metadata.notifications.error.title'), status: 422 });
    }
    ctx.flash(t('ng:item.edit.metadata.notifications.saved.content'), 'success');
    ctx.redirect(ctx.url.pathname);
    return null;
  }, opts);
}
