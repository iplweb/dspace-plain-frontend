// Registries, as dspace-angular 10.1's admin/admin-registries:
//
//   /admin/registries/metadata                  metadata schemas: list, create/edit form, delete selected
//   /admin/registries/metadata/:prefix          fields of a schema: list, create/edit form, delete selected
//   /admin/registries/bitstream-formats         bitstream formats: list, delete selected
//   /admin/registries/bitstream-formats/add     new format
//   /admin/registries/bitstream-formats/:id/edit
//
// REST as Angular's MetadataSchemaDataService, MetadataFieldDataService and
// BitstreamFormatDataService: POST to create, PUT of the whole object to
// edit, one DELETE per selected row. Angular edits a schema/field in the form
// above the list after a click on its row; here the row has an "Edit" link
// (?edit=<id>). Angular deletes the selection without asking; here the
// "Delete selected" button asks first (a browser dialog, or a confirmation
// page without JavaScript).

import { html } from '../../src/core/html.mjs';
import { confirmed, validate } from '../../src/ui/forms.mjs';
import { keepSelection } from '../../src/ui/index.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import { useAdminCommon } from '../admin-common/index.mjs';
import {
  ADMIN, adminHeader, embeddedList, getOrFail, idParam, pageOf,
} from '../admin-common/lib.mjs';
import messages from './messages.mjs';

const NAME_PATTERN = /^[^. ,]*$/;
const SCHEMAS = '/admin/registries/metadata';
const FORMATS = '/admin/registries/bitstream-formats';
const SUPPORT_LEVELS = ['KNOWN', 'UNKNOWN', 'SUPPORTED'];
const FIELD_SIZES = [25, 50, 100, 200];
const FORMAT_SIZES = [20, 40, 60, 80, 100];

/** 0-based page from ?page=N (1-based). */
function pageNumber(query) {
  return Math.max(0, (Number.parseInt(query.get('page') ?? '1', 10) || 1) - 1);
}

/** Page size from ?size, one of `sizes` (else the first). */
function pageSize(query, sizes) {
  const asked = Number.parseInt(query.get('size') ?? '', 10);
  return sizes.includes(asked) ? asked : sizes[0];
}

/** "Results per page" (a GET form; the select submits itself with JavaScript). */
function sizeForm(ctx, sizes, size) {
  const keep = [...ctx.query].filter(([k]) => k !== 'size' && k !== 'page' && k !== 'edit');
  return html`<form method="get" class="admin-search">${keep.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
${ctx.c.uiSelect({
    name: 'size', label: ctx.t('ng:pagination.results-per-page'), value: String(size), options: sizes.map(String), attrs: { 'data-autosubmit': true },
  })}<noscript><button type="submit" class="button secondary">${ctx.t('ng:form.submit')}</button></noscript></form>`;
}

/** Deletes every id in parallel (as Angular); returns { ok, failed } counts. */
async function deleteAll(ctx, base, ids) {
  const results = await Promise.all(ids.map((id) => ctx.api.del(`${base}/${encodeURIComponent(id)}`)));
  const ok = results.filter((r) => r.ok).length;
  return { ok, failed: results.length - ok };
}

/** Selected ids of a "delete selected" form (numbers only). */
function selectedIds(form) {
  return form.getAll('id').filter((v) => /^\d+$/.test(v));
}

/** Confirmation page for deleting the selection (posts without JavaScript). */
function confirmDelete(ctx, form, count, back) {
  return ctx.c.uiConfirm({
    title: ctx.t('registries.delete.title'),
    message: ctx.t('registries.delete.confirm', { count }),
    fields: form,
    cancel: back,
  });
}

/** Flashes "n deleted" / "n failed" with the given message keys. */
function flashDeleted(ctx, { ok, failed }, okText, failedText) {
  if (ok) {
    ctx.flash(okText(ok), 'success');
  }
  if (failed) {
    ctx.flash(failedText(failed), 'error');
  }
}

/** A table whose rows can be selected for deletion: the form around it posts action=delete. */
function selectableTable(ctx, {
  action, columns, rows, page, empty, selectLabel, buttons,
}) {
  return html`<form method="post" action="${action}" class="registry-list"${keepSelection(ctx, String(action).split("?")[0])}>
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="action" value="delete">
${ctx.c.uiTable({
    columns: [
      {
        key: 'select',
        class: 'check',
        label: html`<span class="visually-hidden">${selectLabel.head}</span>`,
        render: (row) => html`<input type="checkbox" name="id" value="${row.id}" aria-label="${selectLabel.row(row)}">`,
      },
      ...columns,
    ],
    rows,
    page,
    empty,
  })}
${rows.length ? html`<div class="admin-actions">${buttons}</div>` : ''}
</form>`;
}

/** Error text of a failed write, with a heading. */
function failure(ctx, head, r) {
  return `${head}: ${r.error.formMessage(ctx.t)}`;
}

const writeStatus = (r) => (r.status >= 500 ? 502 : 422);

export default {
  name: 'admin-registries',
  setup(app) {
    useAdminCommon(app);
    app.messages(messages);
    app.style(new URL('./registries.css', import.meta.url), { scope: 'user' });
    app.menu('admin', { id: 'registries_metadata', href: SCHEMAS });
    app.menu('admin', { id: 'registries_format', href: FORMATS });

    // ---- metadata schemas ---------------------------------------------------

    async function schemasPage(ctx, {
      editing = null, values, errors = {}, error = '', status,
    } = {}) {
      const { t } = ctx;
      const page = pageNumber(ctx.query);
      const r = await ctx.api.get(`/api/core/metadataschemas?page=${page}&size=25`);
      const schemas = embeddedList(r.body);
      const v = values ?? { namespace: editing?.namespace ?? '', name: editing?.prefix ?? '' };
      const link = (s, text) => html`<a href="${SCHEMAS}/${encodeURIComponent(s.prefix)}">${text}</a>`;
      return {
        title: t('ng:admin.registries.metadata.title'),
        status,
        body: html`${adminHeader(ctx, t('ng:admin.registries.metadata.head'))}
<p>${t('ng:admin.registries.metadata.description')}</p>
<section class="ui-card">
<h2>${t(editing ? 'ng:admin.registries.metadata.form.edit' : 'ng:admin.registries.metadata.form.create')}</h2>
${ctx.c.uiForm({
    action: withQuery(ctx.url, { edit: editing ? String(editing.id) : null }),
    error,
    errors,
    submit: t('ng:form.submit'),
    cancel: editing ? withQuery(ctx.url, { edit: null }) : null,
    body: html`<input type="hidden" name="action" value="save">
${editing ? html`<input type="hidden" name="id" value="${editing.id}">` : ''}
${ctx.c.uiText({ name: 'namespace', label: t('ng:admin.registries.metadata.form.namespace'), value: v.namespace, required: true, error: errors.namespace })}
${ctx.c.uiText({
    name: 'name', label: t('ng:admin.registries.metadata.form.name'), value: v.name, required: !editing, disabled: Boolean(editing), error: errors.name,
  })}`,
  })}
</section>
${selectableTable(ctx, {
    action: withQuery(ctx.url, { edit: null }),
    selectLabel: {
      head: t('ng:admin.registries.metadata.schemas.table.selected'),
      row: (s) => `${t('ng:admin.registries.metadata.schemas.select')} ${s.prefix}`,
    },
    columns: [
      { key: 'id', label: t('ng:admin.registries.metadata.schemas.table.id'), render: (s) => link(s, s.id) },
      { key: 'namespace', label: t('ng:admin.registries.metadata.schemas.table.namespace'), render: (s) => link(s, s.namespace) },
      { key: 'prefix', label: t('ng:admin.registries.metadata.schemas.table.name'), render: (s) => link(s, s.prefix) },
      {
        key: 'edit',
        label: html`<span class="visually-hidden">${t('ng:form.edit')}</span>`,
        render: (s) => html`<a class="button small secondary" href="${withQuery(ctx.url, { edit: String(s.id) })}" aria-label="${t('ng:form.edit')} ${s.prefix}">${t('ng:form.edit')}</a>`,
      },
    ],
    rows: schemas,
    page: pageOf(r.body, 25),
    empty: t('ng:admin.registries.metadata.schemas.no-items'),
    buttons: ctx.c.uiDangerButton({ label: t('ng:admin.registries.metadata.schemas.table.delete'), confirm: t('registries.delete.question') }),
  })}`,
      };
    }

    /** The schema or field being edited (?edit=<id> on GET, the posted id on POST). */
    async function editingObject(ctx, path, id) {
      return id && /^\d+$/.test(id) ? getOrFail(ctx, `${path}/${id}`) : null;
    }

    app.route(SCHEMAS, async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const { t } = ctx;
      if (ctx.req.method !== 'POST') {
        return schemasPage(ctx, { editing: await editingObject(ctx, '/api/core/metadataschemas', ctx.query.get('edit')) });
      }
      const back = withQuery(ctx.url, { edit: null });
      const form = await ctx.readForm();
      if (form.get('action') === 'delete') {
        const ids = selectedIds(form);
        if (ids.length && !confirmed(form)) {
          return confirmDelete(ctx, form, ids.length, back);
        }
        flashDeleted(ctx, await deleteAll(ctx, '/api/core/metadataschemas', ids),
          (n) => t('ng:admin.registries.schema.notification.deleted.success', { amount: n }),
          (n) => t('ng:admin.registries.schema.notification.deleted.failure', { amount: n }));
        ctx.redirect(back);
      }
      const editing = await editingObject(ctx, '/api/core/metadataschemas', form.get('id'));
      const { values, errors } = validate(form, { namespace: { required: true }, name: { required: !editing } }, t);
      if (values.namespace.length > 256) {
        errors.namespace = t('ng:error.validation.metadata.namespace.max-length');
      }
      if (editing) {
        values.name = editing.prefix; // the prefix cannot change
      } else if (values.name && !NAME_PATTERN.test(values.name)) {
        errors.name = t('ng:error.validation.metadata.name.invalid-pattern');
      } else if (values.name.length > 32) {
        errors.name = t('ng:error.validation.metadata.name.max-length');
      }
      if (Object.keys(errors).length) {
        return schemasPage(ctx, {
          editing, values, errors, status: 422,
        });
      }
      const r = editing
        ? await ctx.api.put(`/api/core/metadataschemas/${editing.id}`, {
          id: editing.id, type: 'metadataschema', prefix: editing.prefix, namespace: values.namespace,
        })
        : await ctx.api.post('/api/core/metadataschemas', { prefix: values.name, namespace: values.namespace });
      if (!r.ok) {
        return schemasPage(ctx, {
          editing, values, error: failure(ctx, t('ng:admin.registries.schema.notification.failure'), r), status: writeStatus(r),
        });
      }
      ctx.flash(t(editing ? 'ng:admin.registries.schema.notification.edited' : 'ng:admin.registries.schema.notification.created', { prefix: values.name }), 'success');
      ctx.redirect(back);
      return null;
    }, { methods: ['POST'], cache: false });

    // ---- fields of one schema -----------------------------------------------

    async function findSchema(ctx, prefix) {
      // as Angular: all schemas, the one with this prefix
      const r = await ctx.api.get('/api/core/metadataschemas?size=10000');
      const schema = embeddedList(r.body).find((s) => s.prefix === prefix);
      if (!schema) {
        ctx.fail(404);
      }
      return schema;
    }

    const fieldName = (schema, f) => [schema.prefix, f.element, f.qualifier].filter(Boolean).join('.');

    async function fieldsPage(ctx, schema, {
      editing = null, values, errors = {}, error = '', status,
    } = {}) {
      const { t } = ctx;
      const page = pageNumber(ctx.query);
      const size = pageSize(ctx.query, FIELD_SIZES);
      const r = await ctx.api.get(`/api/core/metadatafields/search/bySchema?schema=${encodeURIComponent(schema.prefix)}&page=${page}&size=${size}`);
      const fields = embeddedList(r.body);
      const v = values ?? { element: editing?.element ?? '', qualifier: editing?.qualifier ?? '', scopeNote: editing?.scopeNote ?? '' };
      return {
        title: t('ng:admin.registries.schema.title'),
        status,
        body: html`${ctx.c.breadcrumbs([{ href: SCHEMAS, label: t('ng:admin.registries.metadata.breadcrumbs') }, { label: schema.prefix }])}
<h1>${t('ng:admin.registries.schema.head')}: "${schema.prefix}"</h1>
<p>${t('ng:admin.registries.schema.description', { namespace: schema.namespace })}</p>
<section class="ui-card">
<h2>${t(editing ? 'ng:admin.registries.schema.form.edit' : 'ng:admin.registries.schema.form.create')}</h2>
${ctx.c.uiForm({
    action: withQuery(ctx.url, { edit: editing ? String(editing.id) : null }),
    error,
    errors,
    submit: t('ng:form.submit'),
    cancel: editing ? withQuery(ctx.url, { edit: null }) : null,
    body: html`<input type="hidden" name="action" value="save">
${editing ? html`<input type="hidden" name="id" value="${editing.id}">` : ''}
${ctx.c.uiText({
    name: 'element', label: t('ng:admin.registries.schema.form.element'), value: v.element, required: !editing, disabled: Boolean(editing), error: errors.element,
  })}
${ctx.c.uiText({
    name: 'qualifier', label: t('ng:admin.registries.schema.form.qualifier'), value: v.qualifier ?? '', disabled: Boolean(editing), error: errors.qualifier,
  })}
${ctx.c.uiTextarea({ name: 'scopeNote', label: t('ng:admin.registries.schema.form.scopenote'), value: v.scopeNote ?? '', rows: 5 })}`,
  })}
</section>
<h2>${t('ng:admin.registries.schema.fields.head')}</h2>
${sizeForm(ctx, FIELD_SIZES, size)}
${selectableTable(ctx, {
    action: withQuery(ctx.url, { edit: null }),
    selectLabel: {
      head: t('ng:admin.registries.schema.fields.table.selected'),
      row: (f) => `${t('ng:admin.registries.schema.fields.select')} ${fieldName(schema, f)}`,
    },
    columns: [
      { key: 'id', label: t('ng:admin.registries.schema.fields.table.id') },
      { key: 'field', label: t('ng:admin.registries.schema.fields.table.field'), render: (f) => fieldName(schema, f) },
      { key: 'scopeNote', label: t('ng:admin.registries.schema.fields.table.scopenote'), render: (f) => f.scopeNote ?? '' },
      {
        key: 'edit',
        label: html`<span class="visually-hidden">${t('ng:form.edit')}</span>`,
        render: (f) => html`<a class="button small secondary" href="${withQuery(ctx.url, { edit: String(f.id) })}" aria-label="${t('ng:form.edit')} ${fieldName(schema, f)}">${t('ng:form.edit')}</a>`,
      },
    ],
    rows: fields,
    page: pageOf(r.body, size),
    empty: t('ng:admin.registries.schema.fields.no-items'),
    buttons: ctx.c.uiDangerButton({ label: t('ng:admin.registries.schema.fields.table.delete'), confirm: t('registries.delete.question') }),
  })}
<p><a class="button secondary" href="${SCHEMAS}">${t('ng:admin.registries.schema.return')}</a></p>`,
      };
    }

    app.route(`${SCHEMAS}/:prefix`, async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const schema = await findSchema(ctx, ctx.params.prefix);
      if (ctx.req.method !== 'POST') {
        return fieldsPage(ctx, schema, { editing: await editingObject(ctx, '/api/core/metadatafields', ctx.query.get('edit')) });
      }
      const { t } = ctx;
      const back = withQuery(ctx.url, { edit: null });
      const form = await ctx.readForm();
      if (form.get('action') === 'delete') {
        const ids = selectedIds(form);
        if (ids.length && !confirmed(form)) {
          return confirmDelete(ctx, form, ids.length, back);
        }
        flashDeleted(ctx, await deleteAll(ctx, '/api/core/metadatafields', ids),
          (n) => t('ng:admin.registries.schema.notification.field.deleted.success', { amount: n }),
          (n) => t('ng:admin.registries.schema.notification.field.deleted.failure', { amount: n }));
        ctx.redirect(back);
      }
      const editing = await editingObject(ctx, '/api/core/metadatafields', form.get('id'));
      const { values, errors } = validate(form, { element: { required: !editing }, qualifier: {}, scopeNote: {} }, t);
      if (editing) {
        values.element = editing.element; // element and qualifier cannot change
        values.qualifier = editing.qualifier ?? '';
      } else {
        for (const name of ['element', 'qualifier']) {
          if (values[name] && !NAME_PATTERN.test(values[name])) {
            errors[name] = t(`ng:error.validation.metadata.${name}.invalid-pattern`);
          } else if (values[name].length > 64) {
            errors[name] = t(`ng:error.validation.metadata.${name}.max-length`);
          }
        }
      }
      if (Object.keys(errors).length) {
        return fieldsPage(ctx, schema, {
          editing, values, errors, status: 422,
        });
      }
      const qualifier = values.qualifier || null;
      const r = editing
        ? await ctx.api.put(`/api/core/metadatafields/${editing.id}`, {
          id: editing.id, type: 'metadatafield', element: editing.element, qualifier: editing.qualifier ?? null, scopeNote: values.scopeNote,
        })
        : await ctx.api.post(`/api/core/metadatafields?schemaId=${schema.id}`, { element: values.element, qualifier, scopeNote: values.scopeNote });
      if (!r.ok) {
        return fieldsPage(ctx, schema, {
          editing, values, error: failure(ctx, t('ng:admin.registries.schema.notification.failure'), r), status: writeStatus(r),
        });
      }
      const field = [values.element, qualifier].filter(Boolean).join('.');
      ctx.flash(t(editing ? 'ng:admin.registries.schema.notification.field.edited' : 'ng:admin.registries.schema.notification.field.created', { field }), 'success');
      ctx.redirect(back);
      return null;
    }, { methods: ['POST'], cache: false });

    // ---- bitstream formats ----------------------------------------------------

    app.route(FORMATS, async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const { t } = ctx;
      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        const ids = selectedIds(form);
        if (ids.length && !confirmed(form)) {
          return confirmDelete(ctx, form, ids.length, withQuery(ctx.url, {}));
        }
        flashDeleted(ctx, await deleteAll(ctx, '/api/core/bitstreamformats', ids),
          (n) => `${t('ng:admin.registries.bitstream-formats.delete.success.head')}: ${t('ng:admin.registries.bitstream-formats.delete.success.amount', { amount: n })}`,
          (n) => `${t('ng:admin.registries.bitstream-formats.delete.failure.head')}: ${t('ng:admin.registries.bitstream-formats.delete.failure.amount', { amount: n })}`);
        ctx.redirect(withQuery(ctx.url, { page: null })); // Angular goes back to the first page
      }
      const page = pageNumber(ctx.query);
      const size = pageSize(ctx.query, FORMAT_SIZES);
      const r = await ctx.api.get(`/api/core/bitstreamformats?page=${page}&size=${size}`);
      const edit = (f) => `${FORMATS}/${f.id}/edit`;
      const link = (f, text) => html`<a href="${edit(f)}">${text}</a>`;
      return {
        title: t('ng:admin.registries.bitstream-formats.title'),
        body: html`${adminHeader(ctx, t('ng:admin.registries.bitstream-formats.head'))}
<p>${t('ng:admin.registries.bitstream-formats.description')}</p>
<p><a class="button" href="${FORMATS}/add">${t('ng:admin.registries.bitstream-formats.create.new')}</a></p>
${sizeForm(ctx, FORMAT_SIZES, size)}
${selectableTable(ctx, {
    action: withQuery(ctx.url, {}),
    selectLabel: {
      head: t('ng:admin.registries.bitstream-formats.table.selected'),
      row: (f) => `${t('ng:admin.registries.bitstream-formats.select')} ${f.shortDescription}`,
    },
    columns: [
      { key: 'id', label: t('ng:admin.registries.bitstream-formats.table.id'), render: (f) => link(f, f.id) },
      { key: 'name', label: t('ng:admin.registries.bitstream-formats.table.name'), render: (f) => link(f, f.shortDescription) },
      {
        key: 'mimetype',
        label: t('ng:admin.registries.bitstream-formats.table.mimetype'),
        render: (f) => link(f, `${f.mimetype ?? ''}${f.internal ? ` (${t('ng:admin.registries.bitstream-formats.table.internal')})` : ''}`),
      },
      {
        key: 'supportLevel',
        label: t('ng:admin.registries.bitstream-formats.table.supportLevel.head'),
        render: (f) => link(f, t(`ng:admin.registries.bitstream-formats.table.supportLevel.${f.supportLevel}`)),
      },
    ],
    rows: embeddedList(r.body),
    page: pageOf(r.body, size),
    empty: t('ng:admin.registries.bitstream-formats.no-items'),
    buttons: html`<button type="reset" class="button secondary">${t('ng:admin.registries.bitstream-formats.table.deselect-all')}</button>
${ctx.c.uiDangerButton({ label: t('ng:admin.registries.bitstream-formats.table.delete'), confirm: t('registries.delete.question') })}`,
  })}`,
      };
    }, { methods: ['POST'], cache: false });

    function formatPage(ctx, {
      format, values, errors = {}, error = '', status, action,
    }) {
      const { t } = ctx;
      const v = values ?? {
        shortDescription: format?.shortDescription ?? '',
        mimetype: format?.mimetype ?? '',
        description: format?.description ?? '',
        supportLevel: format?.supportLevel ?? 'KNOWN',
        internal: Boolean(format?.internal),
        extensions: format?.extensions ?? [],
      };
      const title = format
        ? t('ng:admin.registries.bitstream-formats.edit.head', { format: format.shortDescription })
        : t('ng:admin.registries.bitstream-formats.create.new');
      const crumb = format ? 'ng:admin.registries.bitstream-formats.edit.breadcrumbs' : 'ng:admin.registries.bitstream-formats.create.breadcrumbs';
      const hint = (name) => {
        const key = `ng:admin.registries.bitstream-formats.edit.${name}.hint`;
        const text = t(key);
        return text !== key && text.trim() ? text : null;
      };
      const label = (name) => t(`ng:admin.registries.bitstream-formats.edit.${name}.label`);
      return {
        title,
        status,
        body: html`${ctx.c.breadcrumbs([{ href: FORMATS, label: t('ng:admin.registries.bitstream-formats.breadcrumbs') }, { label: t(crumb) }])}
<h1>${title}</h1>
${ctx.c.uiForm({
    action,
    error,
    errors,
    submit: t('ng:form.submit'),
    cancel: FORMATS,
    body: html`${ctx.c.uiText({
      name: 'shortDescription', label: label('shortDescription'), hint: hint('shortDescription'), value: v.shortDescription, required: true, error: errors.shortDescription,
    })}
${ctx.c.uiText({ name: 'mimetype', label: label('mimetype'), hint: hint('mimetype'), value: v.mimetype })}
${ctx.c.uiTextarea({ name: 'description', label: label('description'), hint: hint('description'), value: v.description })}
${ctx.c.uiSelect({
      name: 'supportLevel', label: label('supportLevel'), hint: hint('supportLevel'), value: v.supportLevel, options: SUPPORT_LEVELS, error: errors.supportLevel,
    })}
${ctx.c.uiCheckbox({
      name: 'internal', label: label('internal'), hint: hint('internal'), checked: v.internal, value: 'true',
    })}
${ctx.c.uiRepeatable({
      name: 'extensions',
      label: label('extensions'),
      hint: hint('extensions'),
      values: v.extensions,
      field: (c, f) => html`<input type="text" name="${f.name}" id="${f.id}" value="${f.value}" aria-label="${label('extensions')}" placeholder="${t('ng:admin.registries.bitstream-formats.edit.extensions.placeholder')}">`,
    })}`,
  })}`,
      };
    }

    function formatValues(ctx, form) {
      const { values, errors } = validate(form, {
        shortDescription: { required: true, message: 'registries.format.name.required' },
        mimetype: {},
        description: {},
        supportLevel: { check: (value) => (SUPPORT_LEVELS.includes(value) ? null : 'ui.error.pattern') },
        extensions: { multiple: true },
      }, ctx.t);
      values.internal = form.get('internal') === 'true';
      return { values, errors };
    }

    /** The body Angular sends (a serialized BitstreamFormat; no id when creating). */
    const formatBody = (values, id) => ({
      ...(id === undefined ? {} : { id }),
      shortDescription: values.shortDescription,
      description: values.description,
      mimetype: values.mimetype,
      supportLevel: values.supportLevel,
      internal: values.internal,
      extensions: values.extensions,
      type: 'bitstreamformat',
    });

    app.route(`${FORMATS}/add`, async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const action = `${FORMATS}/add`;
      if (ctx.req.method !== 'POST') {
        return formatPage(ctx, { action });
      }
      const { t } = ctx;
      const { values, errors } = formatValues(ctx, await ctx.readForm());
      if (Object.keys(errors).length) {
        return formatPage(ctx, {
          action, values, errors, status: 422,
        });
      }
      const r = await ctx.api.post('/api/core/bitstreamformats', formatBody(values));
      if (!r.ok) {
        return formatPage(ctx, {
          action, values, status: writeStatus(r), error: failure(ctx, t('ng:admin.registries.bitstream-formats.create.failure.content'), r),
        });
      }
      ctx.flash(`${t('ng:admin.registries.bitstream-formats.create.success.head')}: ${t('ng:admin.registries.bitstream-formats.create.success.content')}`, 'success');
      ctx.redirect(FORMATS);
      return null;
    }, { methods: ['POST'], cache: false });

    app.route(`${FORMATS}/:id/edit`, async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const id = idParam(ctx);
      const format = await getOrFail(ctx, `/api/core/bitstreamformats/${id}`);
      const action = `${FORMATS}/${id}/edit`;
      if (ctx.req.method !== 'POST') {
        return formatPage(ctx, { format, action });
      }
      const { t } = ctx;
      const { values, errors } = formatValues(ctx, await ctx.readForm());
      if (Object.keys(errors).length) {
        return formatPage(ctx, {
          format, action, values, errors, status: 422,
        });
      }
      const r = await ctx.api.put(`/api/core/bitstreamformats/${id}`, formatBody(values, format.id));
      if (!r.ok) {
        return formatPage(ctx, {
          format, action, values, status: writeStatus(r), error: failure(ctx, t('ng:admin.registries.bitstream-formats.edit.failure.content'), r),
        });
      }
      ctx.flash(`${t('ng:admin.registries.bitstream-formats.edit.success.head')}: ${t('ng:admin.registries.bitstream-formats.edit.success.content')}`, 'success');
      ctx.redirect(FORMATS);
      return null;
    }, { methods: ['POST'], cache: false });
  },
};
