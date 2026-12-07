// LDN services of COAR Notify (dspace-angular admin/admin-ldn-services):
// the directory with enable/disable and delete, and the create/edit form with
// repeatable inbound patterns. REST: /api/ldn/ldnservices.

import { html } from '../../src/core/html.mjs';
import { confirmed, listParams } from '../../src/ui/forms.mjs';
import {
  embeddedList, idParam, pageOf, tokenField,
} from '../admin-common/lib.mjs';

export const SERVICES = '/admin/ldn/services';
/** Angular's ldn-service-coar-patterns.ts. */
export const PATTERNS = ['request-endorsement', 'request-ingest', 'request-review', 'announce-relationship'];
const SCORE = /^0*(\.[0-9]+)?$|^1(\.0+)?$/;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const FIELDS = ['name', 'description', 'url', 'ldnUrl', 'lowerIp', 'upperIp', 'score'];
/** JSON Patch paths of the fields (Angular sends "/ldnurl" in lower case). */
const PATHS = {
  name: '/name', description: '/description', ldnUrl: '/ldnurl', url: '/url', score: '/score', lowerIp: '/lowerIp', upperIp: '/upperIp',
};

// ---- directory -------------------------------------------------------------

async function directory(ctx) {
  const { t } = ctx;
  const p = listParams(ctx.query, { size: 10, maxSize: 10 });
  const r = await ctx.api.get(`/api/ldn/ldnservices?page=${p.page}&size=10`);
  const services = embeddedList(r.body);
  const title = t('ng:ldn-registered-services.title');
  const back = ctx.url.pathname + ctx.url.search;
  return {
    title,
    body: html`${ctx.c.breadcrumbs([{ label: t('ng:ldn-registered-services.new.breadcrumbs') }])}
<h1>${title}</h1>
<p><a class="button" href="${SERVICES}/new">${t('ng:process.overview.new')}</a></p>
${r.ok ? '' : html`<div class="admin-alert danger" role="alert">${r.error.formMessage(t)}</div>`}
${ctx.c.uiTable({
    columns: [
      { key: 'name', label: t('ng:service.overview.table.name') },
      { key: 'description', label: t('ng:service.overview.table.description'), render: (s) => s.description ?? '' },
      {
        key: 'status',
        label: t('ng:service.overview.table.status'),
        render: (s) => html`<form method="post" action="${SERVICES}/${s.id}/toggle" class="inline-form">${tokenField(ctx)}
<input type="hidden" name="field" value="enabled"><input type="hidden" name="value" value="${s.enabled ? 'false' : 'true'}"><input type="hidden" name="next" value="${back}">
<button type="submit" class="button small ${s.enabled ? '' : 'secondary'}" title="${t(s.enabled ? 'ng:ldn-service.overview.table.clickToDisable' : 'ng:ldn-service.overview.table.clickToEnable')}">${t(s.enabled ? 'ng:ldn-service.overview.table.enabled' : 'ng:ldn-service.overview.table.disabled')}</button></form>`,
      },
      {
        key: 'actions',
        label: t('ng:service.overview.table.actions'),
        render: (s) => html`<div class="admin-row-actions">
<a class="button small secondary" href="${SERVICES}/edit/${s.id}" aria-label="${t('ng:ldn-service-overview-select-edit')}">${t('ng:ldn-service-overview-select-edit')}</a>
<form method="post" action="${SERVICES}/${s.id}/delete" class="inline-form">${tokenField(ctx)}
<button type="submit" class="button small danger" aria-label="${t('ng:ldn-service-overview-select-delete')}" data-confirm="${t('ng:service.overview.delete.header')}: ${t('ng:service.overview.delete.body')}">${t('ng:service.overview.delete')}</button></form></div>`,
      },
    ],
    rows: services,
    page: pageOf(r.body, 10),
  })}`,
  };
}

/** Enable/disable and "uses actor e-mail" switches: saved at once, as in Angular. */
async function toggle(ctx) {
  const { t } = ctx;
  const id = idParam(ctx);
  const form = await ctx.readForm();
  const field = form.get('field');
  if (field !== 'enabled' && field !== 'usesActorEmailId') {
    ctx.fail(400);
  }
  const value = form.get('value') === 'true';
  const r = await ctx.api.patch(`/api/ldn/ldnservices/${id}`, [{ op: 'replace', path: `/${field}`, value }]);
  if (field === 'enabled') {
    const kind = r.ok ? 'success' : 'error';
    ctx.flash(`${t(`ng:ldn-enable-service.notification.${kind}.title`)}: ${t(`ng:ldn-enable-service.notification.${kind}.content`)}`, kind);
  } else if (!r.ok) {
    ctx.flash(r.error.formMessage(t), 'error');
  }
  const next = form.get('next') ?? '';
  ctx.redirect(next.startsWith('/admin/ldn/') ? next : SERVICES);
}

async function remove(ctx) {
  const { t } = ctx;
  const id = idParam(ctx);
  const form = await ctx.readForm();
  if (!confirmed(form)) {
    return ctx.c.uiConfirm({
      title: t('ng:service.overview.delete.header'),
      message: t('ng:service.overview.delete.body'),
      fields: form,
      confirm: t('ng:service.overview.delete'),
      cancel: SERVICES,
    });
  }
  const r = await ctx.api.del(`/api/ldn/ldnservices/${id}`);
  const kind = r.ok ? 'success' : 'error';
  ctx.flash(`${t(`ng:ldn-service-delete.notification.${kind}.title`)}: ${t(`ng:ldn-service-delete.notification.${kind}.content`)}`, kind);
  ctx.redirect(SERVICES);
  return null;
}

// ---- form ------------------------------------------------------------------

async function itemFilters(ctx) {
  const r = await ctx.api.get('/api/config/itemfilters?size=1000');
  return embeddedList(r.body).map((f) => f.id);
}

/** Pattern rows of the posted form: p.<i>.pattern / constraint / automatic / remove / existing. */
export function postedPatterns(form) {
  const rows = [];
  const indexes = new Set();
  for (const key of form.keys()) {
    const m = /^p\.(\d+)\./.exec(key);
    if (m) {
      indexes.add(Number(m[1]));
    }
  }
  for (const i of [...indexes].sort((a, b) => a - b)) {
    rows.push({
      index: i,
      existing: form.get(`p.${i}.existing`) === '1',
      pattern: form.get(`p.${i}.pattern`) ?? '',
      constraint: form.get(`p.${i}.constraint`) ?? '',
      automatic: form.get(`p.${i}.automatic`) === 'true',
      remove: form.get(`p.${i}.remove`) === '1',
    });
  }
  return rows;
}

export function validateService(values, t) {
  const errors = {};
  const need = (name, key) => {
    if (!String(values[name] ?? '').trim()) {
      errors[name] = t(key);
    }
  };
  need('name', 'ng:ldn-new-service.form.error.name');
  need('url', 'ng:ldn-new-service.form.error.url');
  need('ldnUrl', 'ng:ldn-new-service.form.error.ldnurl');
  if (!SCORE.test(values.score ?? '') || !String(values.score ?? '').trim()) {
    errors.score = t('ng:ldn-new-service.form.error.score');
  }
  for (const name of ['lowerIp', 'upperIp']) {
    if (!IPV4.test(values[name] ?? '')) {
      errors[name] = t('ng:ldn-new-service.form.error.ipRange');
    }
  }
  return errors;
}

/** The body Angular posts: the whole form value plus enabled: true. */
export function createBody(values, patterns) {
  return {
    id: '',
    name: values.name,
    description: values.description,
    url: values.url,
    ldnUrl: values.ldnUrl,
    lowerIp: values.lowerIp,
    upperIp: values.upperIp,
    score: values.score,
    inboundPattern: '',
    constraintPattern: '',
    enabled: true,
    usesActorEmailId: values.usesActorEmailId,
    type: 'ldnservice',
    notifyServiceInboundPatterns: patterns.filter((p) => !p.remove && p.pattern)
      .map((p) => ({ pattern: p.pattern, constraint: p.constraint, automatic: p.automatic })),
  };
}

/** The JSON Patch Angular sends on edit: changed fields, then patterns, then removed patterns. */
export function editOperations(service, values, patterns) {
  const ops = [];
  for (const name of FIELDS) {
    const before = service[name] === null || service[name] === undefined ? '' : String(service[name]);
    if (values[name] !== before) {
      ops.push({ op: 'replace', path: PATHS[name], value: String(values[name]) });
    }
  }
  const existing = service.notifyServiceInboundPatterns ?? [];
  const removed = [];
  for (const p of patterns) {
    const value = { pattern: p.pattern, constraint: p.constraint, automatic: p.automatic };
    if (p.existing) {
      const old = existing[p.index];
      if (!old) {
        continue;
      }
      if (p.remove) {
        removed.push(p.index);
      } else if (p.pattern && (old.pattern !== p.pattern || (old.constraint ?? '') !== p.constraint
        || Boolean(old.automatic) !== p.automatic)) {
        ops.push({ op: 'replace', path: `notifyServiceInboundPatterns[${p.index}]`, value });
      }
    } else if (p.pattern && !p.remove) {
      ops.push({ op: 'add', path: 'notifyServiceInboundPatterns/-', value });
    }
  }
  // Angular removes from the end, so the indexes stay valid
  for (const i of removed.sort((a, b) => b - a)) {
    ops.push({ op: 'remove', path: `notifyServiceInboundPatterns[${i}]` });
  }
  return ops;
}

function patternRow(ctx, filters, row, i) {
  const { t } = ctx;
  const id = `p-${i}`;
  return html`<tr>
<td>${row.existing ? html`<input type="hidden" name="p.${i}.existing" value="1">` : ''}
<select name="p.${i}.pattern" id="${id}-pattern" aria-label="${t('ng:ldn-service-input-inbound-pattern-dropdown')}">
<option value="">${t('ng:ldn-service.form.label.placeholder.default-select')}</option>
${PATTERNS.map((p) => html`<option value="${p}" title="${t(`ng:ldn-service.form.pattern.${p}.description`)}"${row.pattern === p ? html` selected` : ''}>${t(`ng:ldn-service.form.pattern.${p}.label`)}</option>`)}
</select></td>
<td><select name="p.${i}.constraint" aria-label="${t('ng:ldn-service-input-inbound-item-filter-dropdown')}">
<option value="">${t('ng:ldn-service.control-constaint-select-none')}</option>
${filters.map((f) => html`<option value="${f}"${row.constraint === f ? html` selected` : ''}>${ctx.t(`ng:${f}.label`) === `ng:${f}.label` ? f : ctx.t(`ng:${f}.label`)}</option>`)}
</select></td>
<td><input type="checkbox" name="p.${i}.automatic" value="true" aria-label="${t('ng:ldn-new-service.form.label.automatic')}"${row.automatic ? html` checked` : ''}></td>
<td class="check"><input type="checkbox" name="p.${i}.remove" value="1" aria-label="${t('ng:ldn-service-button-mark-inbound-deletion')}" title="${t('ng:ldn-service-button-mark-inbound-deletion')}"${row.remove ? html` checked` : ''}></td>
</tr>`;
}

async function formPage(ctx, { service = null, values = {}, patterns = null, errors = {}, error = '', status } = {}) {
  const { t } = ctx;
  const isNew = !service;
  const filters = await itemFilters(ctx);
  const v = (name) => values[name] ?? (service ? String(service[name] ?? '') : '');
  let rows = patterns;
  if (!rows) {
    rows = (service?.notifyServiceInboundPatterns ?? []).map((p, index) => ({
      index, existing: true, pattern: p.pattern, constraint: p.constraint ?? '', automatic: Boolean(p.automatic), remove: false,
    }));
  }
  const extra = Math.max(1, Number.parseInt(ctx.query.get('rows') ?? '1', 10) || 1);
  const next = rows.reduce((m, r) => Math.max(m, r.index + 1), 0);
  const blank = Array.from({ length: extra }, (_, k) => ({
    index: next + k, existing: false, pattern: '', constraint: '', automatic: false, remove: false,
  }));
  const title = t(isNew ? 'ng:ldn-create-service.title' : 'ng:ldn-edit-registered-service.title');
  const text = (name, label, placeholder, o = {}) => ctx.c.uiText({
    name, label: label ? t(label) : '', value: v(name), placeholder: t(placeholder), error: errors[name], required: o.required, hint: o.hint,
  });
  const here = isNew ? `${SERVICES}/new` : `${SERVICES}/edit/${service.id}`;
  const toggles = isNew ? '' : html`<div class="admin-actions">
${[['enabled', 'ng:ldn-service-status'], ['usesActorEmailId', 'ng:ldn-service-usesActorEmailId']].map(([field, label]) => html`<form method="post" action="${SERVICES}/${service.id}/toggle" class="inline-form">${tokenField(ctx)}
<input type="hidden" name="field" value="${field}"><input type="hidden" name="value" value="${service[field] ? 'false' : 'true'}"><input type="hidden" name="next" value="${here}">
<span>${t(label)}:</span> <button type="submit" class="button small${service[field] ? '' : ' secondary'}" aria-pressed="${service[field] ? 'true' : 'false'}">${t(service[field] ? 'ng:ldn-service.overview.table.enabled' : 'ng:ldn-service.overview.table.disabled')}</button></form>`)}
</div><p class="muted">${t('ng:ldn-service-usesActorEmailId-description')}</p>`;
  return {
    title,
    status,
    body: html`${ctx.c.breadcrumbs([{ href: SERVICES, label: t('ng:ldn-registered-services.new.breadcrumbs') },
      { label: t(isNew ? 'ng:ldn-register-new-service.breadcrumbs' : 'ng:ldn-edit-service.breadcrumbs') }])}
<h1>${title}</h1>
${toggles}
${ctx.c.uiForm({
    action: here,
    error,
    errors,
    body: html`${text('name', 'ng:ldn-new-service.form.label.name', 'ng:ldn-new-service.form.placeholder.name', { required: true })}
${ctx.c.uiTextarea({ name: 'description', label: t('ng:ldn-new-service.form.label.description'), value: v('description'), placeholder: t('ng:ldn-new-service.form.placeholder.description') })}
${text('url', 'ng:ldn-new-service.form.label.url', 'ng:ldn-new-service.form.placeholder.url', { required: true })}
${text('score', 'ng:ldn-new-service.form.label.score', 'ng:ldn-new-service.form.placeholder.score', { required: true })}
<fieldset class="ui-field"><legend>${t('ng:ldn-new-service.form.label.ip-range')} <span class="ui-req" aria-hidden="true">*</span></legend>
${text('lowerIp', '', 'ng:ldn-new-service.form.placeholder.lowerIp', { required: true })}
${text('upperIp', '', 'ng:ldn-new-service.form.placeholder.upperIp', { required: true, hint: t('ng:ldn-new-service.form.hint.ipRange') })}</fieldset>
${text('ldnUrl', 'ng:ldn-new-service.form.label.ldnUrl', 'ng:ldn-new-service.form.placeholder.ldnUrl', { required: true })}
${isNew ? html`${ctx.c.uiCheckbox({ name: 'usesActorEmailId', value: 'true', label: t('ng:ldn-service-usesActorEmailId'), checked: values.usesActorEmailId === true, hint: t('ng:ldn-service-usesActorEmailId-description') })}` : ''}
<div class="ui-table-wrap"><table class="ui-table ldn-patterns"><thead><tr><th>${t('ng:ldn-new-service.form.label.inboundPattern')}</th><th>${t('ng:ldn-new-service.form.label.ItemFilter')}</th><th>${t('ng:ldn-new-service.form.label.automatic')}</th><th>${t('ng:ldn-service-button-mark-inbound-deletion')}</th></tr></thead>
<tbody>${[...rows, ...blank].map((row) => patternRow(ctx, filters, row, row.index))}</tbody></table></div>
<p><button type="submit" class="button secondary small" name="_more" value="1" formnovalidate>${t('ng:ldn-new-service.form.label.addPattern')}</button></p>`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="${SERVICES}">${t('ng:submission.general.back.submit')}</a>
${ctx.c.uiDangerButton({
    label: t('ng:ldn-new-service.form.label.submit'),
    danger: false,
    confirm: `${t(isNew ? 'ng:service.overview.create.modal' : 'ng:service.overview.edit.modal')}: ${t(isNew ? 'ng:service.overview.create.body' : 'ng:service.overview.edit.body')}`,
  })}</div>`,
  })}`,
  };
}

function postedValues(form) {
  const values = {};
  for (const name of FIELDS) {
    values[name] = (form.get(name) ?? '').trim();
  }
  values.usesActorEmailId = form.get('usesActorEmailId') === 'true';
  return values;
}

async function save(ctx, service) {
  const { t } = ctx;
  const form = await ctx.readForm();
  const values = postedValues(form);
  const patterns = postedPatterns(form);
  if (form.get('_more') === '1') {
    // "Add more" without JavaScript: the same form with one more empty row
    const kept = patterns.filter((p) => p.existing || p.pattern);
    ctx.query.set('rows', String(1 + patterns.filter((p) => !p.existing && !p.pattern).length));
    return formPage(ctx, { service, values, patterns: kept });
  }
  const errors = validateService(values, t);
  if (Object.keys(errors).length) {
    return formPage(ctx, {
      service, values, patterns: patterns.filter((p) => p.existing || p.pattern), errors, status: 422,
    });
  }
  const isNew = !service;
  if (!confirmed(form)) {
    return ctx.c.uiConfirm({
      title: t(isNew ? 'ng:service.overview.create.modal' : 'ng:service.overview.edit.modal'),
      message: t(isNew ? 'ng:service.overview.create.body' : 'ng:service.overview.edit.body'),
      fields: form,
      confirm: t(isNew ? 'ng:service.confirm.create' : 'ng:service.detail.update'),
      cancel: isNew ? `${SERVICES}/new` : `${SERVICES}/edit/${service.id}`,
      danger: false,
    });
  }
  if (isNew) {
    const r = await ctx.api.post('/api/ldn/ldnservices', createBody(values, patterns));
    if (!r.ok) {
      ctx.flash(`${t('ng:ldn-service-notification.created.failure.title')}: ${t('ng:ldn-service-notification.created.failure.body')}`, 'error');
      return formPage(ctx, {
        values,
        patterns: patterns.filter((p) => p.pattern),
        errors: { ldnUrl: t('ng:ldn-new-service.form.error.ldnurl.ldnUrlAlreadyAssociated') },
        status: r.status >= 500 ? 502 : 422,
      });
    }
    ctx.flash(`${t('ng:ldn-service-notification.created.success.title')}: ${t('ng:ldn-service-notification.created.success.body')}`, 'success');
    ctx.redirect(SERVICES);
  }
  const ops = editOperations(service, values, patterns);
  const r = ops.length ? await ctx.api.patch(`/api/ldn/ldnservices/${service.id}`, ops) : { ok: true };
  const kind = r.ok ? 'success' : 'failure';
  ctx.flash(`${t(`ng:admin.registries.services-formats.modify.${kind}.head`)}: ${t(`ng:admin.registries.services-formats.modify.${kind}.content`)}`, r.ok ? 'success' : 'error');
  ctx.redirect(SERVICES);
  return null;
}

async function loadService(ctx) {
  const id = idParam(ctx);
  const r = await ctx.api.get(`/api/ldn/ldnservices/${id}`);
  if (!r.ok) {
    ctx.fail(r.status === 401 || r.status === 403 ? 403 : 404);
  }
  return r.body;
}

export function registerServices(app, guard) {
  app.route('/admin/ldn', async (ctx) => {
    await guard(ctx);
    ctx.redirect(SERVICES, 302);
  }, { cache: false });
  app.route(SERVICES, async (ctx) => {
    await guard(ctx);
    return directory(ctx);
  }, { cache: false });
  app.route(`${SERVICES}/new`, async (ctx) => {
    await guard(ctx);
    return ctx.req.method === 'POST' ? save(ctx, null) : formPage(ctx);
  }, { methods: ['POST'], cache: false });
  app.route(`${SERVICES}/edit/:id`, async (ctx) => {
    await guard(ctx);
    const service = await loadService(ctx);
    return ctx.req.method === 'POST' ? save(ctx, service) : formPage(ctx, { service });
  }, { methods: ['POST'], cache: false });
  app.route(`${SERVICES}/:id/toggle`, async (ctx) => {
    await guard(ctx);
    if (ctx.req.method !== 'POST') {
      ctx.fail(404);
    }
    return toggle(ctx);
  }, { methods: ['POST'], cache: false });
  app.route(`${SERVICES}/:id/delete`, async (ctx) => {
    await guard(ctx);
    if (ctx.req.method !== 'POST') {
      ctx.redirect(SERVICES, 302);
    }
    return remove(ctx);
  }, { methods: ['POST'], cache: false });
}
