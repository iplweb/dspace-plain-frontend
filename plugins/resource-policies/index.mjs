// Resource policies (dspace-angular shared/resource-policies and the
// "authorizations" pages of items, bitstreams, communities and collections),
// with Angular's REST calls:
//
//   list     GET /api/authz/resourcepolicies/search/resource?uuid=<uuid>&embed=eperson&embed=group
//   create   POST /api/authz/resourcepolicies?resource=<uuid>&eperson=<uuid>|group=<uuid>
//            { name, description, policyType, action, startDate, endDate, type: 'resourcepolicy' }
//   edit     PATCH /api/authz/resourcepolicies/<id> (add/replace/remove per changed field)
//            and PUT <policy>/eperson|group (uri-list) when the grantee changed
//   delete   DELETE /api/authz/resourcepolicies/<id>, one after another ("Delete selected")
//   grantee  /api/eperson/epersons/search/byMetadata?query=, /api/eperson/groups/search/byMetadata?query=
//            (the whole list without a query), 5 per page
//
// Pages (Angular's routes):
//   /items/<id>/edit/authorizations              the item, its bundles and their bitstreams
//   /bitstreams/<id>/authorizations
//   /communities/<id>/edit/authorizations, /collections/<id>/edit/authorizations
//   <page>/create?policyTargetId=<uuid>&targetType=<type>, <page>/edit?policyId=<id>

import { list } from '../../src/core/api.mjs';
import { objectFeatures } from '../../src/core/authz.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../src/layout/util.mjs';
import { comcolEditPage } from '../edit-community/comcol.mjs';
import { failure, groupHref, nameOf } from '../edit-item/common.mjs';
import { useEditMessages } from '../edit-item/i18n.mjs';

export const POLICY_TYPES = ['TYPE_SUBMISSION', 'TYPE_WORKFLOW', 'TYPE_INHERITED', 'TYPE_CUSTOM'];
export const ACTIONS = ['READ', 'WRITE', 'ADD', 'REMOVE', 'ADMIN', 'DELETE', 'WITHDRAWN_READ',
  'DEFAULT_BITSTREAM_READ', 'DEFAULT_ITEM_READ'];
const NAME_MAX = 30;
const GRANTEE_PAGE_SIZE = 5;
const BITSTREAMS_PER_BUNDLE = 100;

/** REST collection and back link for each kind of authorizations page. */
const KINDS = {
  items: { type: 'item', rest: 'core.items', back: (id) => `/items/${id}/edit/status` },
  bitstreams: { type: 'bitstream', rest: 'core.bitstreams', back: (id) => `/bitstreams/${id}/edit` },
  communities: { type: 'community', rest: 'core.communities', back: (id) => `/communities/${id}/edit/metadata` },
  collections: { type: 'collection', rest: 'core.collections', back: (id) => `/collections/${id}/edit/metadata` },
};
const TARGET_REST = {
  item: 'items', bundle: 'bundles', bitstream: 'bitstreams', community: 'communities', collection: 'collections',
};

const messages = {
  en: {
    'policies.grantee.current': 'Selected',
    'policies.grantee.none': 'Nobody selected yet: search below and choose an ePerson or a group.',
    'policies.grantee.query': 'Search',
    'policies.grantee.search': 'Search',
    'policies.grantee.results': 'Results',
    'policies.grantee.empty': 'Nothing found.',
    'policies.grantee.required': 'Choose the ePerson or group that gets the permission.',
    'policies.name.long': 'The name may have at most 30 characters.',
    'policies.dates': 'The end date must not be before the start date.',
    'policies.none': 'No policies.',
    'policies.bundle': 'Bundle',
    'policies.back': 'Back',
  },
  pl: {
    'policies.grantee.current': 'Wybrano',
    'policies.grantee.none': 'Nikogo jeszcze nie wybrano: wyszukaj niżej i wybierz użytkownika albo grupę.',
    'policies.grantee.query': 'Szukaj',
    'policies.grantee.search': 'Szukaj',
    'policies.grantee.results': 'Wyniki',
    'policies.grantee.empty': 'Nic nie znaleziono.',
    'policies.grantee.required': 'Wybierz użytkownika albo grupę, która otrzyma uprawnienie.',
    'policies.name.long': 'Nazwa może mieć najwyżej 30 znaków.',
    'policies.dates': 'Data końcowa nie może być wcześniejsza niż początkowa.',
    'policies.none': 'Brak polityk.',
    'policies.bundle': 'Paczka',
    'policies.back': 'Wróć',
  },
};

/** An EPerson's name as Angular's DSONameService shows it. */
export function epersonName(person) {
  if (!person) {
    return '';
  }
  const first = person.metadata?.['eperson.firstname']?.[0]?.value;
  const last = person.metadata?.['eperson.lastname']?.[0]?.value;
  return [last, first].filter(Boolean).join(', ') || person.email || person.name || person.uuid;
}

/** The date part of a policy date (DSpace answers 2026-12-07 or with a time). */
function day(value) {
  return value ? String(value).slice(0, 10) : '';
}

/** Angular's ResourcePolicyDataService.update: one operation per changed field. */
export function policyOperations(policy, values) {
  const ops = [];
  for (const field of ['name', 'description', 'startDate', 'endDate']) {
    const before = field.endsWith('Date') ? day(policy[field]) : (policy[field] ?? '');
    const after = values[field] ?? '';
    if (before === after) {
      continue;
    }
    if (!after) {
      ops.push({ op: 'remove', path: `/${field}` });
    } else if (!before) {
      ops.push({ op: 'add', path: `/${field}`, value: after });
    } else {
      ops.push({ op: 'replace', path: `/${field}`, value: after });
    }
  }
  for (const field of ['policyType', 'action']) {
    if (values[field] && values[field] !== policy[field]) {
      ops.push({ op: policy[field] ? 'replace' : 'add', path: `/${field}`, value: values[field] });
    }
  }
  return ops;
}

/** The form's values, checked as Angular's form does. */
export function readPolicyForm(form) {
  const values = {
    name: (form.get('name') ?? '').trim(),
    description: (form.get('description') ?? '').trim(),
    policyType: form.get('policyType') ?? '',
    action: form.get('action') ?? '',
    startDate: form.get('startDate') ?? '',
    endDate: form.get('endDate') ?? '',
    grantee: form.get('grantee') ?? '',
  };
  const errors = {};
  if (values.name.length > NAME_MAX) {
    errors.name = 'policies.name.long';
  }
  if (!POLICY_TYPES.includes(values.policyType)) {
    errors.policyType = 'ng:resource-policies.form.policy-type.required';
  }
  if (!ACTIONS.includes(values.action)) {
    errors.action = 'ng:resource-policies.form.action-type.required';
  }
  for (const field of ['startDate', 'endDate']) {
    if (values[field] && !/^\d{4}-\d{2}-\d{2}$/.test(values[field])) {
      errors[field] = 'ui.error.pattern';
    }
  }
  if (values.startDate && values.endDate && values.endDate < values.startDate) {
    errors.endDate = 'policies.dates';
  }
  if (!/^(eperson|group):[0-9a-f-]{36}$/i.test(values.grantee)) {
    errors.grantee = 'policies.grantee.required';
  }
  return { values, errors };
}

async function loadDso(ctx, kind) {
  ctx.requireLogin();
  const id = ctx.params.id;
  if (!isUuid(id)) {
    ctx.fail(404);
  }
  const conf = KINDS[kind];
  const [found, can] = await Promise.all([
    ctx.api.get(`/api/core/${kind}/${id}`),
    objectFeatures(ctx.api, conf.rest, id, ['canManagePolicies']),
  ]);
  if (found.status === 401 || found.status === 403) {
    ctx.fail(403);
  }
  if (!found.ok || !found.body) {
    ctx.fail(404);
  }
  if (!can.has('canManagePolicies')) {
    ctx.fail(403);
  }
  return found.body;
}

function pageBase(kind, id) {
  return kind === 'bitstreams' ? `/bitstreams/${id}/authorizations` : `/${kind}/${id}/edit/authorizations`;
}

function crumbs(ctx, kind, dso, extra = []) {
  const { t } = ctx;
  const base = pageBase(kind, dso.uuid);
  return ctx.c.breadcrumbs([
    { href: kind === 'bitstreams' ? KINDS.bitstreams.back(dso.uuid) : dsoUrl(dso), label: nameOf(dso) },
    { href: base, label: t('ng:item.edit.tabs.status.buttons.authorizations.button') },
    ...extra,
  ]);
}

/** Policies of one resource: Angular's ds-resource-policies table, with a delete form. */
async function policiesTable(ctx, { base, resource, type, name }) {
  const { t } = ctx;
  const r = await ctx.api.get(`/api/authz/resourcepolicies/search/resource?uuid=${resource}&embed=eperson&embed=group&size=100`);
  const policies = list(r.body, 'resourcepolicies');
  const title = html`${t(`ng:resource-policies.table.headers.title.for.${type}`)} <span class="text-info">${name}</span>${type === 'item' ? '' : html` (${resource})`}`;
  return html`<form method="post" action="${base}" class="policies" id="policies-${resource}">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="resource" value="${resource}">
<div class="ui-table-wrap"><table class="ui-table policies-table">
<caption><span>${title}</span>
<span class="policies-actions">
<button type="submit" class="button small danger" name="op" value="delete" title="${t('ng:resource-policies.delete.btn.title')}"${policies.length ? '' : raw(' disabled')} data-confirm="${t('ng:resource-policies.delete.btn.title')}?">🗑 ${t('ng:resource-policies.delete.btn')}</button>
<a class="button small" href="${base}/create?policyTargetId=${resource}&amp;targetType=${type}" title="${t(`ng:resource-policies.add.for.${type}`)}">+ ${t('ng:resource-policies.add.button')}</a>
</span></caption>
${policies.length ? html`<thead><tr>
<th scope="col"><input type="checkbox" class="js-only" data-select-all="policy" aria-label="${t('ui.select-all')}" title="${t('ui.select-all')}"><span class="visually-hidden">${t('ng:resource-policies.table.headers.select')}</span></th>
<th scope="col">${t('ng:resource-policies.table.headers.id')}</th><th scope="col">${t('ng:resource-policies.table.headers.name')}</th>
<th scope="col">${t('ng:resource-policies.table.headers.policyType')}</th><th scope="col">${t('ng:resource-policies.table.headers.action')}</th>
<th scope="col">${t('ng:resource-policies.table.headers.eperson')}</th><th scope="col">${t('ng:resource-policies.table.headers.group')}</th>
<th scope="col">${t('ng:resource-policies.table.headers.date.start')}</th><th scope="col">${t('ng:resource-policies.table.headers.date.end')}</th>
<th scope="col">${t('ng:resource-policies.table.headers.edit')}</th></tr></thead>
<tbody>${policies.map((p) => {
    const group = p._embedded?.group;
    return html`<tr>
<td><input type="checkbox" name="policy" value="${p.id}" id="policy-${p.id}" aria-label="${t('ng:resource-policies.table.headers.select')} ${p.id}"></td>
<th scope="row">${p.id}</th><td>${p.name ?? ''}</td><td>${p.policyType ?? ''}</td><td>${p.action}</td>
<td>${epersonName(p._embedded?.eperson)}</td><td>${group?.name ?? ''}</td>
<td>${day(p.startDate)}</td><td>${day(p.endDate)}</td>
<td class="actions-cell"><a class="button small secondary" href="${base}/edit?policyId=${p.id}" title="${t('ng:resource-policies.table.headers.edit.policy')}">✎<span class="visually-hidden"> ${t('ng:resource-policies.table.headers.edit.policy')}</span></a>
${group ? html`<a class="button small secondary" href="${groupHref(ctx, group.uuid ?? group.id)}" title="${t('ng:resource-policies.table.headers.edit.group')}">👥<span class="visually-hidden"> ${t('ng:resource-policies.table.headers.edit.group')}</span></a>` : ''}</td>
</tr>`;
  })}</tbody>` : ''}
</table></div></form>`;
}

/** The resources an authorizations page lists: the item with bundles and bitstreams, or the object itself. */
async function resourcesOf(ctx, kind, dso) {
  if (kind !== 'items') {
    return [{ resource: dso.uuid, type: KINDS[kind].type, name: nameOf(dso) }];
  }
  const out = [{ resource: dso.uuid, type: 'item', name: nameOf(dso) }];
  const bundles = list((await ctx.api.get(`/api/core/items/${dso.uuid}/bundles?size=100`)).body, 'bundles');
  const files = await Promise.all(bundles.map((b) => ctx.api.get(`/api/core/bundles/${b.uuid}/bitstreams?size=${BITSTREAMS_PER_BUNDLE}`)));
  bundles.forEach((b, i) => {
    out.push({ resource: b.uuid, type: 'bundle', name: b.name, bundle: true });
    for (const bs of list(files[i].body, 'bitstreams')) {
      out.push({ resource: bs.uuid, type: 'bitstream', name: bs.name, nested: true });
    }
  });
  return out;
}

async function listPage(ctx, kind) {
  const dso = await loadDso(ctx, kind);
  const { t } = ctx;
  const base = pageBase(kind, dso.uuid);
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    const ids = form.getAll('policy').filter((id) => /^\d+$/.test(id));
    let failed = 0;
    // Angular deletes the selected policies one after another (concatMap)
    for (const id of ids) {
      const r = await ctx.api.del(`/api/authz/resourcepolicies/${id}`);
      if (!r.ok) {
        failed += 1;
      }
    }
    if (!ids.length) {
      ctx.flash(t('edit.nochanges'));
    } else if (failed) {
      ctx.flash(t('ng:resource-policies.delete.failure.content'), 'error');
    } else {
      ctx.flash(t('ng:resource-policies.delete.success.content'), 'success');
    }
    ctx.app.invalidate({ all: false, paths: [dsoUrl(dso)] });
    ctx.redirect(`${base}#policies-${form.get('resource') ?? ''}`);
  }
  const resources = await resourcesOf(ctx, kind, dso);
  const tables = await Promise.all(resources.map((r) => policiesTable(ctx, { base, ...r })));
  const title = t('ng:item.edit.tabs.status.buttons.authorizations.button');
  if (kind === 'communities' || kind === 'collections') {
    // a tab of the community/collection edit page, as in Angular
    return comcolEditPage(ctx, KINDS[kind].type, dso, null, {
      tab: 'authorizations',
      body: resources.map((r, i) => html`<section>${tables[i]}</section>`),
    });
  }
  return {
    title: `${title}: ${nameOf(dso)}`,
    bodyClass: 'page-edit page-policies',
    body: html`${crumbs(ctx, kind, dso)}
<h1>${kind === 'bitstreams' ? t('ng:bitstream.edit.authorizations.title') : title}</h1>
${resources.map((r, i) => html`<section class="${r.bundle ? 'policies-bundle' : ''}${r.nested ? 'policies-nested' : ''}">${tables[i]}</section>`)}
<p><a class="button secondary" href="${KINDS[kind].back(dso.uuid)}"><span aria-hidden="true">←</span> ${t('policies.back')}</a></p>`,
  };
}

/** One page of ePeople or groups for the grantee picker. */
async function searchGrantees(ctx, scope, query, page) {
  const path = scope === 'group' ? '/api/eperson/groups' : '/api/eperson/epersons';
  const q = `page=${page}&size=${GRANTEE_PAGE_SIZE}`;
  const r = await ctx.api.get(query
    ? `${path}/search/byMetadata?query=${encodeURIComponent(query)}&${q}`
    : `${path}?${q}`);
  return { rows: list(r.body, scope === 'group' ? 'groups' : 'epersons'), page: r.body?.page ?? { number: 0, totalPages: 1 } };
}

async function granteeName(ctx, grantee) {
  const m = /^(eperson|group):([0-9a-f-]{36})$/i.exec(grantee ?? '');
  if (!m) {
    return '';
  }
  const r = await ctx.api.get(`/api/eperson/${m[1] === 'group' ? 'groups' : 'epersons'}/${m[2]}`);
  return m[1] === 'group' ? (r.body?.name ?? m[2]) : epersonName(r.body) || m[2];
}

async function policyForm(ctx, { values, errors = {}, error, heading, cancel }) {
  const { t } = ctx;
  const scope = values.scope === 'group' ? 'group' : 'eperson';
  const page = Math.max(0, Number.parseInt(values.page ?? '0', 10) || 0);
  const [found, current] = await Promise.all([
    searchGrantees(ctx, scope, values.query ?? '', page),
    granteeName(ctx, values.grantee),
  ]);
  const e = (k) => (errors[k] ? t(errors[k]) : null);
  return html`${heading}
${ctx.c.uiForm({
    action: ctx.url.pathname + ctx.url.search,
    class: 'policy-form',
    error,
    body: html`<button type="submit" name="op" value="search" class="visually-hidden" tabindex="-1" aria-hidden="true" formnovalidate>${t('policies.grantee.search')}</button>
${ctx.c.uiText({ name: 'name', label: t('ng:resource-policies.form.name.label'), hint: t('ng:resource-policies.form.name.hint'), value: values.name, error: e('name'), attrs: { maxlength: NAME_MAX } })}
${ctx.c.uiTextarea({ name: 'description', label: t('ng:resource-policies.form.description.label'), value: values.description, rows: 2 })}
${ctx.c.uiSelect({ name: 'policyType', label: t('ng:resource-policies.form.policy-type.label'), value: values.policyType, empty: '', options: POLICY_TYPES, required: true, error: e('policyType') })}
${ctx.c.uiSelect({ name: 'action', label: t('ng:resource-policies.form.action-type.label'), value: values.action, empty: '', options: ACTIONS, required: true, error: e('action') })}
<div class="ui-row">${ctx.c.uiDate({ name: 'startDate', label: t('ng:resource-policies.form.date.start.label'), value: values.startDate, error: e('startDate') })}
${ctx.c.uiDate({ name: 'endDate', label: t('ng:resource-policies.form.date.end.label'), value: values.endDate, error: e('endDate') })}</div>
<fieldset class="grantee-picker${errors.grantee ? ' has-error' : ''}"><legend>${t('ng:resource-policies.form.eperson-group-list.label')}</legend>
<p class="grantee-current">${current ? html`${t('policies.grantee.current')}: <strong>${current}</strong>` : t('policies.grantee.none')}</p>
${errors.grantee ? html`<p class="ui-error" role="alert">${t(errors.grantee)}</p>` : ''}
<input type="hidden" name="grantee" value="${values.grantee ?? ''}">
<div class="ui-tabs" role="group">
<button type="submit" name="scope" value="eperson" class="tab${scope === 'eperson' ? ' current' : ''}" formnovalidate aria-pressed="${scope === 'eperson'}">${t('ng:resource-policies.form.eperson-group-list.tab.eperson')}</button>
<button type="submit" name="scope" value="group" class="tab${scope === 'group' ? ' current' : ''}" formnovalidate aria-pressed="${scope === 'group'}">${t('ng:resource-policies.form.eperson-group-list.tab.group')}</button>
</div>
<input type="hidden" name="currentScope" value="${scope}">
<div class="grantee-search"><label for="grantee-query" class="visually-hidden">${t('policies.grantee.query')}</label>
<input id="grantee-query" name="query" value="${values.query ?? ''}" type="search">
<button type="submit" class="button secondary" name="op" value="search" formnovalidate>${t('policies.grantee.search')}</button></div>
${found.rows.length ? html`<div class="ui-table-wrap"><table class="ui-table grantees"><thead><tr>
<th scope="col">${t('ng:resource-policies.form.eperson-group-list.table.headers.id')}</th>
<th scope="col">${t('ng:resource-policies.form.eperson-group-list.table.headers.name')}</th>
<th scope="col">${t('ng:resource-policies.form.eperson-group-list.table.headers.action')}</th></tr></thead><tbody>
${found.rows.map((row) => {
    const value = `${scope}:${row.uuid ?? row.id}`;
    return html`<tr${value === values.grantee ? raw(' class="selected"') : ''}><td><code>${row.uuid ?? row.id}</code></td><td>${scope === 'group' ? row.name : epersonName(row)}</td>
<td><button type="submit" class="button small secondary" name="pick" value="${value}" formnovalidate>${t('ng:resource-policies.form.eperson-group-list.select.btn')}</button></td></tr>`;
  })}</tbody></table></div>` : html`<p class="muted">${t('policies.grantee.empty')}</p>`}
${found.page.totalPages > 1 ? html`<p class="grantee-pages">${Array.from({ length: found.page.totalPages }, (_, n) => (n === found.page.number
    ? html`<span class="current" aria-current="page">${n + 1}</span>`
    : html`<button type="submit" class="button small secondary" name="page" value="${n}" formnovalidate>${n + 1}</button>`))}</p>` : ''}
</fieldset>`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="${cancel}">${t('ng:form.cancel')}</a>
<button type="submit" class="button" name="op" value="save">${t('ng:form.submit')}</button></div>`,
  })}`;
}

/** Values of a re-shown form (a search, a page, a pick) and whether it is a save. */
function formState(form) {
  const values = Object.fromEntries(['name', 'description', 'policyType', 'action', 'startDate', 'endDate',
    'grantee', 'query'].map((k) => [k, form.get(k) ?? '']));
  values.scope = form.get('scope') ?? form.get('currentScope') ?? 'eperson';
  values.page = form.get('page') ?? '0';
  if (form.get('scope')) {
    values.page = '0';
  }
  if (form.get('pick')) {
    values.grantee = form.get('pick');
  }
  return { values, save: form.get('op') === 'save' };
}

async function createPage(ctx, kind) {
  const dso = await loadDso(ctx, kind);
  const { t } = ctx;
  const base = pageBase(kind, dso.uuid);
  const target = ctx.query.get('policyTargetId') ?? '';
  const type = ctx.query.get('targetType') ?? '';
  if (!isUuid(target) || !TARGET_REST[type]) {
    ctx.fail(404);
  }
  const found = await ctx.api.get(`/api/core/${TARGET_REST[type]}/${target}`);
  if (!found.ok) {
    ctx.fail(found.status === 403 || found.status === 401 ? 403 : 404);
  }
  const page = (values, o = {}) => policyForm(ctx, {
    values,
    ...o,
    cancel: base,
    heading: html`${crumbs(ctx, kind, dso, [{ label: t('ng:resource-policies.create.page.title') }])}
<h1>${t('ng:resource-policies.create.page.heading')}${nameOf(found.body)}</h1>`,
  }).then((body) => ({ title: t('ng:resource-policies.create.page.title'), bodyClass: 'page-edit page-policies', status: o.status, body }));
  if (ctx.req.method !== 'POST') {
    return page({ scope: 'eperson', page: '0' });
  }
  const form = await ctx.readForm();
  const { values, save } = formState(form);
  if (!save) {
    return page(values);
  }
  const { errors } = readPolicyForm(form);
  if (Object.keys(errors).length) {
    return page(values, { errors, status: 422 });
  }
  const [granteeType, granteeId] = values.grantee.split(':');
  const r = await ctx.api.post(`/api/authz/resourcepolicies?resource=${target}&${granteeType}=${granteeId}`, {
    name: values.name || null,
    description: values.description || null,
    policyType: values.policyType,
    action: values.action,
    startDate: values.startDate || null,
    endDate: values.endDate || null,
    type: 'resourcepolicy',
  });
  if (!r.ok) {
    return page(values, { error: failure(ctx, r, 'ng:resource-policies.create.page.failure.content'), status: 422 });
  }
  ctx.app.invalidate({ paths: [dsoUrl(dso)] });
  ctx.flash(t('ng:resource-policies.create.page.success.content'), 'success');
  ctx.redirect(`${base}#policies-${target}`);
  return null;
}

async function editPage(ctx, kind) {
  const dso = await loadDso(ctx, kind);
  const { t } = ctx;
  const base = pageBase(kind, dso.uuid);
  const id = ctx.query.get('policyId') ?? '';
  if (!/^\d+$/.test(id)) {
    ctx.fail(404);
  }
  const found = await ctx.api.get(`/api/authz/resourcepolicies/${id}?embed=eperson&embed=group`);
  if (!found.ok) {
    ctx.fail(found.status === 403 || found.status === 401 ? 403 : 404);
  }
  const policy = found.body;
  const person = policy._embedded?.eperson;
  const group = policy._embedded?.group;
  const currentGrantee = person ? `eperson:${person.uuid ?? person.id}` : group ? `group:${group.uuid ?? group.id}` : '';
  const page = (values, o = {}) => policyForm(ctx, {
    values,
    ...o,
    cancel: base,
    heading: html`${crumbs(ctx, kind, dso, [{ label: t('ng:resource-policies.edit.page.title') }])}
<h1>${t('ng:resource-policies.edit.page.heading')}${policy.id}</h1>`,
  }).then((body) => ({ title: t('ng:resource-policies.edit.page.title'), bodyClass: 'page-edit page-policies', status: o.status, body }));
  if (ctx.req.method !== 'POST') {
    return page({
      name: policy.name ?? '',
      description: policy.description ?? '',
      policyType: policy.policyType ?? '',
      action: policy.action ?? '',
      startDate: day(policy.startDate),
      endDate: day(policy.endDate),
      grantee: currentGrantee,
      scope: group ? 'group' : 'eperson',
      page: '0',
    });
  }
  const form = await ctx.readForm();
  const { values, save } = formState(form);
  if (!save) {
    return page(values);
  }
  const { errors } = readPolicyForm(form);
  // a group cannot become an ePerson nor the other way round (Angular's "Cannot change type")
  if (!errors.grantee && currentGrantee && values.grantee.split(':')[0] !== currentGrantee.split(':')[0]) {
    errors.grantee = currentGrantee.startsWith('group:')
      ? 'ng:resource-policies.form.eperson-group-list.modal.text1.toEPerson'
      : 'ng:resource-policies.form.eperson-group-list.modal.text1.toGroup';
  }
  if (Object.keys(errors).length) {
    const error = errors.grantee?.includes('modal.text1') ? t('ng:resource-policies.form.eperson-group-list.modal.text2') : undefined;
    return page(values, { errors, error, status: 422 });
  }
  // the grantee first (Angular: updateTarget, then the fields)
  let targetChanged = false;
  if (values.grantee !== currentGrantee) {
    const [granteeType, granteeId] = values.grantee.split(':');
    const r = await ctx.api.uriList('PUT', `/api/authz/resourcepolicies/${policy.id}/${granteeType}`,
      ctx.api.objectUri(`/eperson/${granteeType === 'group' ? 'groups' : 'epersons'}/${granteeId}`));
    if (!r.ok) {
      return page(values, { error: failure(ctx, r, 'ng:resource-policies.edit.page.target-failure.content'), status: 422 });
    }
    targetChanged = true;
  }
  const ops = policyOperations(policy, values);
  if (ops.length) {
    const r = await ctx.api.patch(`/api/authz/resourcepolicies/${policy.id}`, ops);
    if (!r.ok) {
      const key = targetChanged ? 'ng:resource-policies.edit.page.other-failure.content' : 'ng:resource-policies.edit.page.failure.content';
      return page(values, { error: failure(ctx, r, key), status: 422 });
    }
  }
  ctx.app.invalidate({ paths: [dsoUrl(dso)] });
  ctx.flash(t('ng:resource-policies.edit.page.success.content'), 'success');
  ctx.redirect(base);
  return null;
}

export default {
  name: 'resource-policies',
  setup(app) {
    useEditMessages(app);
    app.messages(messages);
    for (const kind of Object.keys(KINDS)) {
      const base = kind === 'bitstreams' ? '/bitstreams/:id/authorizations' : `/${kind}/:id/edit/authorizations`;
      app.route(base, (ctx) => listPage(ctx, kind), { methods: ['POST'], cache: false });
      app.route(`${base}/create`, (ctx) => createPage(ctx, kind), { methods: ['POST'], cache: false });
      app.route(`${base}/edit`, (ctx) => editPage(ctx, kind), { methods: ['POST'], cache: false });
    }
  },
};
