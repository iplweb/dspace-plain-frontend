// Content reports, as dspace-angular 10.1's admin/admin-reports:
//   /admin/reports/collections  filtered collections (GET /api/contentreport/filteredcollections)
//   /admin/reports/queries      filtered items, "Metadata Query" (GET /api/contentreport/filtereditems)
//
// Angular builds both pages as accordions of reactive forms; here they are
// GET forms (bookmarkable) that work without JavaScript. Buttons with
// name="action" choose what the submit does: run the report, load a preset
// query, add or remove a predicate row, (de)select all filters.

import { handlesInternal } from '../../src/core/handles.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { angularHref } from '../../src/core/menu.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import {
  ADMIN, adminHeader, embeddedList, processIdOf, startScript, tokenField,
} from '../admin-common/lib.mjs';

/** Angular's filters-section: groups of boolean filters, in its order. */
export const FILTER_GROUPS = [
  ['property', ['is_item', 'is_withdrawn', 'is_not_withdrawn', 'is_discoverable', 'is_not_discoverable']],
  ['bitstream', ['has_multiple_originals', 'has_no_originals', 'has_one_original']],
  ['bitstream_mime', ['has_doc_original', 'has_image_original', 'has_unsupp_type', 'has_mixed_original',
    'has_pdf_original', 'has_jpg_original', 'has_small_pdf', 'has_large_pdf', 'has_doc_without_text']],
  ['mime', ['has_only_supp_image_type', 'has_unsupp_image_type', 'has_only_supp_doc_type', 'has_unsupp_doc_type']],
  ['bundle', ['has_unsupported_bundle', 'has_small_thumbnail', 'has_original_without_thumbnail',
    'has_invalid_thumbnail_name', 'has_non_generated_thumb', 'no_license', 'has_license_documentation']],
  ['permission', ['has_restricted_original', 'has_restricted_thumbnail', 'has_restricted_metadata']],
];
const ALL_FILTERS = FILTER_GROUPS.flatMap(([, ids]) => ids);
const GROUP_OF = new Map(FILTER_GROUPS.flatMap(([group, ids]) => ids.map((id) => [id, group])));

/** Operators of a query predicate (QueryPredicate) and their labels. */
export const PREDICATES = [
  ['exists', 'exists'], ['doesnt_exist', 'doesNotExist'], ['equals', 'equals'], ['not_equals', 'doesNotEqual'],
  ['like', 'like'], ['not_like', 'notLike'], ['contains', 'contains'], ['doesnt_contain', 'doesNotContain'],
  ['matches', 'matches'], ['doesnt_match', 'doesNotMatch'],
];

const PROVENANCE = '^.*No\\. of bitstreams(.|\\r|\\n|\\r\\n)*\\.(PDF|pdf|DOC|doc|PPT|ppt|DOCX|docx|PPTX|pptx).*$';
/** Angular's preset queries (loadPresetQueries); there is no q11. */
export const PRESETS = [
  ['new', 'new', []],
  ['q1', 'hasNoTitle', [['dc.title', 'doesnt_exist', '']]],
  ['q2', 'hasNoIdentifierUri', [['dc.identifier.uri', 'doesnt_exist', '']]],
  ['q3', 'hasCompoundSubject', [['dc.subject.*', 'like', '%;%']]],
  ['q4', 'hasCompoundAuthor', [['dc.contributor.author', 'like', '% and %']]],
  ['q5', 'hasCompoundCreator', [['dc.creator', 'like', '% and %']]],
  ['q6', 'hasUrlInDescription', [['dc.description', 'matches', '^.*(http://|https://|mailto:).*$']]],
  ['q7', 'hasFullTextInProvenance', [['dc.description.provenance', 'matches', PROVENANCE]]],
  ['q8', 'hasNonFullTextInProvenance', [['dc.description.provenance', 'doesnt_match', PROVENANCE]]],
  ['q9', 'hasEmptyMetadata', [['*', 'matches', '^\\s*$']]],
  ['q10', 'hasUnbreakingDataInDescription', [['dc.description.*', 'matches', '^.*(\\S){50,}.*$']]],
  ['q12', 'hasXmlEntityInMetadata', [['*', 'matches', '^.*&#.*$']]],
  ['q13', 'hasNonAsciiCharInMetadata', [['*', 'matches', '^.*[^[:ascii:]].*$']]],
];
const PAGE_LIMITS = ['10', '25', '50', '100'];
const EXPORT_SCRIPT = 'metadata-export-filtered-items-report';

/** QueryPredicate.toString: "field:operator[:value]". */
export function predicateString([field, operator, value]) {
  return value ? `${field}:${operator}:${value}` : `${field}:${operator}`;
}

/** Checked filters from the query (only known ids), with "select all / none". */
function chosenFilters(query) {
  const action = query.get('action');
  if (action === 'select-all') {
    return [...ALL_FILTERS];
  }
  if (action === 'deselect-all') {
    return [];
  }
  return query.getAll('filters').filter((f) => GROUP_OF.has(f));
}

/** FiltersComponent.toQueryString: "filters=a&filters=b" in the order of the groups. */
export function filtersQuery(filters) {
  return ALL_FILTERS.filter((f) => filters.includes(f)).map((f) => `filters=${f}`).join('&');
}

/** Section of a report form, open by default (Angular's accordion panels). */
function panel(title, body, { open = true, id } = {}) {
  return html`<details class="admin-section report-panel"${open ? raw(' open') : ''}${id ? html` id="${id}"` : ''}><summary>${title}</summary>
<div class="report-panel-body">${body}</div></details>`;
}

function filtersSection(ctx, chosen) {
  const { t } = ctx;
  return html`<div class="admin-actions">
<button type="submit" class="button secondary small" name="action" value="select-all">${t('ng:admin.reports.commons.filters.select_all')}</button>
<button type="submit" class="button secondary small" name="action" value="deselect-all">${t('ng:admin.reports.commons.filters.deselect_all')}</button></div>
<div class="report-filters">${FILTER_GROUPS.map(([group, ids]) => html`<fieldset class="report-filter-group">
<legend>${t(`ng:admin.reports.commons.filters.${group}`)}</legend>
${ids.map((id) => {
    const key = `ng:admin.reports.commons.filters.${group}.${id}`;
    const tip = group === 'permission' ? t(`${key}.tooltip`) : null;
    return html`<label class="report-check"${tip ? html` title="${tip}"` : ''}><input type="checkbox" name="filters" value="${id}"${chosen.includes(id) ? raw(' checked') : ''}> ${t(key)}</label>`;
  })}</fieldset>`)}</div>`;
}

function filterLabel(ctx, id) {
  const group = GROUP_OF.get(id);
  return group ? ctx.t(`ng:admin.reports.commons.filters.${group}.${id}`) : id;
}

// ---- filtered collections ------------------------------------------------------

async function collectionsPage(ctx) {
  await ctx.requireFeature(ADMIN);
  const { t } = ctx;
  const chosen = chosenFilters(ctx.query);
  const run = ctx.query.get('action') === 'run';
  let report = null;
  let error = '';
  if (run) {
    const q = filtersQuery(chosen);
    const r = await ctx.api.get(`/api/contentreport/filteredcollections${q ? `?${q}` : ''}`);
    if (r.ok) {
      report = r.body;
    } else {
      error = r.body?.message && !/^An exception/.test(r.body.message) ? r.body.message : t('api.error', { status: r.status });
    }
  }
  const showButton = html`<p><button type="submit" class="button" name="action" value="run">${t('ng:admin.reports.button.show-collections')}</button></p>`;
  const form = html`<form method="get" action="/admin/reports/collections" class="report-form">
${showButton}
${panel(t('ng:admin.reports.commons.filters'), filtersSection(ctx, chosen), { open: !report })}
${showButton}
</form>`;
  return {
    title: t('ng:admin.reports.collections.title'),
    body: html`${adminHeader(ctx, t('ng:admin.reports.collections.head'))}
${form}
${error ? html`<div class="ui-errors" role="alert"><p>${error}</p></div>` : ''}
${report ? panel(t('ng:admin.reports.collections.collections-report'), collectionsTable(ctx, report), { id: 'collections' }) : ''}`,
  };
}

function collectionsTable(ctx, report) {
  const { t } = ctx;
  const summary = report.summary ?? {};
  const keys = Object.keys(summary.values ?? {});
  const rows = report.collections ?? [];
  return html`<div class="ui-table-wrap"><table class="ui-table report-table">
<thead><tr>
<th scope="col" rowspan="2">${t('ng:admin.reports.collections.community')}</th>
<th scope="col" rowspan="2">${t('ng:admin.reports.collections.collection')}</th>
<th scope="col" class="num">${t('ng:admin.reports.collections.nb_items')}</th>
<th scope="col" class="num">${t('ng:admin.reports.collections.match_all_selected_filters')}</th>
${keys.map((k) => html`<th scope="col" class="num">${filterLabel(ctx, k)}</th>`)}
</tr><tr>
<th class="num">${summary.nb_total_items ?? 0}</th><th class="num">${summary.all_filters_value ?? 0}</th>
${keys.map((k) => html`<th class="num">${summary.values[k] ?? 0}</th>`)}
</tr></thead>
<tbody>${rows.map((c) => html`<tr>
<td><a href="/handle/${c.community_handle}" target="_blank">${c.community_label}</a></td>
<td><a href="/handle/${c.handle}" target="_blank">${c.label}</a></td>
<td class="num">${c.nb_total_items ?? 0}</td><td class="num">${c.all_filters_value ?? 0}</td>
${keys.map((k) => html`<td class="num">${c.values?.[k] || 0}</td>`)}
</tr>`)}</tbody></table></div>`;
}

// ---- filtered items ------------------------------------------------------------

/** The predicate rows of the form (pf/po/pv repeated), or the preset's. */
export function readPredicates(query) {
  const action = query.get('action') ?? '';
  if (action === 'preset') {
    const preset = PRESETS.find(([id]) => id === query.get('presetQuery'));
    const rows = preset ? preset[2].map((p) => [...p]) : [];
    return rows.length ? rows : [['*', '', '']];
  }
  const fields = query.getAll('pf');
  const ops = query.getAll('po');
  const values = query.getAll('pv');
  let rows = fields.map((f, i) => [f || '*', ops[i] ?? '', values[i] ?? '']);
  if (!rows.length) {
    rows = [['*', '', '']];
  }
  if (action === 'add-row') {
    rows.push(['*', '', '']);
  }
  const m = /^remove-(\d+)$/.exec(action);
  if (m && rows.length > 1) {
    rows.splice(Number(m[1]), 1);
  }
  return rows;
}

/** The REST query of /api/contentreport/filtereditems, built like toQueryString(). */
export function filteredItemsQuery({ page, limit, collections, predicates, filters, additionalFields }) {
  let params = `pageNumber=${page}&pageLimit=${limit}`;
  for (const c of collections) {
    params += `&collections=${c}`;
  }
  for (const p of predicates) {
    params += `&queryPredicates=${encodeURIComponent(predicateString(p))}`;
  }
  const f = filtersQuery(filters);
  if (f) {
    params += `&${f}`;
  }
  for (const a of additionalFields) {
    params += `&additionalFields=${a}`;
  }
  return params;
}

/** Communities with their Publication collections, as loadCollections(). */
async function collectionOptions(ctx) {
  const r = await ctx.api.get('/api/core/communities?page=0&size=10000');
  const communities = embeddedList(r.body);
  const children = await Promise.all(communities.map((c) => ctx.api.get(`/api/core/communities/${c.uuid}/collections?page=0&size=10000`)));
  return communities.map((c, i) => ({
    community: c,
    collections: embeddedList(children[i].body).filter((col) => col.metadata?.['dspace.entity.type']?.[0]?.value === 'Publication'),
  }));
}

/** All metadata fields as "schema.element[.qualifier]", plus "schema.element.*" for unqualified ones. */
async function metadataFieldOptions(ctx) {
  const r = await ctx.api.get('/api/core/metadataschemas?page=0&size=10000');
  const schemas = embeddedList(r.body);
  const lists = await Promise.all(schemas.map((s) => ctx.api.get(`/api/core/metadatafields/search/bySchema?schema=${encodeURIComponent(s.prefix)}&page=0&size=10000`)));
  const fields = [];
  const withAny = [];
  schemas.forEach((s, i) => {
    for (const f of embeddedList(lists[i].body)) {
      const name = `${s.prefix}.${f.element}${f.qualifier ? `.${f.qualifier}` : ''}`;
      fields.push(name);
      withAny.push(name);
      if (!f.qualifier) {
        withAny.push(`${s.prefix}.${f.element}.*`);
      }
    }
  });
  return { fields, withAny };
}

function itemsParams(ctx) {
  const q = ctx.query;
  const limit = PAGE_LIMITS.includes(q.get('pageLimit')) ? q.get('pageLimit') : '10';
  const page = Math.max(0, (Number.parseInt(q.get('page') ?? '1', 10) || 1) - 1);
  const collections = q.getAll('collections');
  return {
    limit,
    page,
    collections: collections.length ? collections : [''],
    predicates: readPredicates(q),
    filters: chosenFilters(q),
    additionalFields: q.getAll('additionalFields').filter(Boolean),
    preset: q.get('presetQuery') || 'new',
  };
}

async function itemsPage(ctx) {
  await ctx.requireFeature(ADMIN);
  const { t } = ctx;
  const p = itemsParams(ctx);
  const run = ctx.query.get('action') === 'run' || ctx.query.has('page');
  const [collections, fields, script] = await Promise.all([
    collectionOptions(ctx),
    metadataFieldOptions(ctx),
    ctx.api.get(`/api/system/scripts/${EXPORT_SCRIPT}`),
  ]);
  let results = null;
  let error = '';
  if (run) {
    const r = await ctx.api.get(`/api/contentreport/filtereditems?${filteredItemsQuery(p)}`);
    if (r.ok) {
      results = r.body;
    } else {
      error = r.body?.message && !/^An exception/.test(r.body.message) ? r.body.message : t('api.error', { status: r.status });
    }
  }
  const runButton = html`<p><button type="submit" class="button" name="action" value="run">${t('ng:admin.reports.items.run')}</button></p>`;
  const collectionSelect = html`<label class="sr-only" for="f-collections">${t('ng:admin.reports.items.section.collectionSelector')}</label>
<select id="f-collections" name="collections" multiple size="10" class="report-multi">
<option value=""${p.collections.includes('') ? raw(' selected') : ''}>${t('ng:admin.reports.items.wholeRepo')}</option>
${collections.map(({ community, collections: cols }) => html`<option value="${community.uuid}" disabled>${community.name}</option>
${cols.map((c) => html`<option value="${c.uuid}"${p.collections.includes(c.uuid) ? raw(' selected') : ''}>–${c.name}</option>`)}`)}
</select>`;
  const fieldOptions = (selected) => html`<option value="*"${selected === '*' ? raw(' selected') : ''}>${t('ng:admin.reports.items.anyField')}</option>
${fields.withAny.map((f) => html`<option${f === selected ? raw(' selected') : ''}>${f}</option>`)}`;
  const predicateRows = p.predicates.map(([field, op, value], i) => html`<div class="report-predicate">
<select name="pf" aria-label="${t('ng:admin.reports.items.section.metadataFieldQueries')}">${fieldOptions(field)}</select>
<select name="po" aria-label="${t('ng:admin.reports.items.section.metadataFieldQueries')}"><option value=""></option>${PREDICATES.map(([v, label]) => html`<option value="${v}"${v === op ? raw(' selected') : ''}>${t(`ng:admin.reports.items.predicate.${label}`)}</option>`)}</select>
<input type="text" name="pv" value="${value}" aria-label="${t('ng:admin.reports.items.section.metadataFieldQueries')}">
<button type="submit" class="button secondary small" name="action" value="add-row" title="${t('ng:form.add')}" aria-label="${t('ng:form.add')}">+</button>
<button type="submit" class="button secondary small" name="action" value="remove-${i}" title="${t('ng:form.remove')}" aria-label="${t('ng:form.remove')}"${p.predicates.length < 2 ? raw(' disabled') : ''}>–</button>
</div>`);
  const queries = html`<div class="admin-search"><div class="ui-field"><label for="f-presetQuery">${t('ng:admin.reports.items.predefinedQueries')}</label>
<select id="f-presetQuery" name="presetQuery">${PRESETS.map(([id, label]) => html`<option value="${id}"${id === p.preset ? raw(' selected') : ''}>${t(`ng:admin.reports.items.preset.${label}`)}</option>`)}</select></div>
<button type="submit" class="button secondary" name="action" value="preset">${t('admin.reports.preset.apply')}</button></div>
${predicateRows}`;
  const limits = html`<div class="admin-search"><div class="ui-field"><label for="f-pageLimit">${t('ng:admin.reports.items.limit')}</label>
<select id="f-pageLimit" name="pageLimit">${PAGE_LIMITS.map((n) => html`<option${n === p.limit ? raw(' selected') : ''}>${n}</option>`)}</select></div></div>`;
  const additional = html`<label class="sr-only" for="f-additionalFields">${t('ng:admin.reports.commons.additional-data')}</label>
<select id="f-additionalFields" name="additionalFields" multiple size="10" class="report-multi">
${fields.fields.map((f) => html`<option${p.additionalFields.includes(f) ? raw(' selected') : ''}>${f}</option>`)}</select>
${script.ok ? html`<p class="admin-alert warning">${t('ng:metadata-export-filtered-items.columns.warning')}</p>` : ''}`;
  const open = !results;
  const form = html`<form method="get" action="/admin/reports/queries" class="report-form" id="report-form">
${panel(t('ng:admin.reports.items.section.collectionSelector'), html`${collectionSelect}${runButton}`, { open })}
${panel(t('ng:admin.reports.items.section.metadataFieldQueries'), html`${queries}${runButton}`, { open: true })}
${panel(t('ng:admin.reports.items.section.limitPaginateQueries'), html`${limits}${runButton}`, { open })}
${panel(t('ng:admin.reports.commons.filters'), html`${filtersSection(ctx, p.filters)}${runButton}`, { open })}
${panel(t('ng:admin.reports.commons.additional-data'), html`${additional}${runButton}`, { open })}
</form>`;
  const exportForm = script.ok && await ctx.can(ADMIN) ? exportButton(ctx, p) : '';
  return {
    title: t('ng:admin.reports.items.title'),
    body: html`${adminHeader(ctx, t('ng:admin.reports.items.head'))}
${form}
${error ? html`<div class="ui-errors" role="alert"><p>${error}</p></div>` : ''}
${results ? panel(t('ng:admin.reports.collections.item-results'), html`${exportForm}${itemsTable(ctx, p, results)}`, { id: 'results' }) : ''}`,
  };
}

/** A collection of the items report: by UUID when the report has it, else by handle (redirected). */
function collectionHref(c) {
  return c.uuid ? `/collections/${c.uuid}` : `/handle/${c.handle}`;
}

function itemsTable(ctx, p, results) {
  const { t } = ctx;
  // HANDLE_INTERNAL_ONLY: no handle column; the title links to the item (src/core/handles.mjs)
  const internal = handlesInternal(ctx.config);
  const items = results.items ?? [];
  const limit = Number(p.limit);
  const offset = p.page * limit;
  const pages = Math.ceil((results.itemCount || 0) / limit);
  const nav = (page, label) => html`<a class="button secondary small" href="${withQuery(ctx.url, { page: page + 1, action: null })}#results">${label}</a>`;
  return html`<div class="ui-table-wrap"><table class="ui-table report-table">
<thead><tr><th scope="col" class="num">${t('ng:admin.reports.items.number')}</th><th scope="col">${t('ng:admin.reports.items.id')}</th>
<th scope="col">${t('ng:admin.reports.items.collection')}</th>${internal ? '' : html`<th scope="col">${t('ng:admin.reports.items.handle')}</th>`}
<th scope="col">${t('ng:admin.reports.items.title')}</th>${p.additionalFields.map((f) => html`<th scope="col">${f}</th>`)}</tr></thead>
<tbody>${items.length ? items.map((item, i) => html`<tr><td class="num">${offset + i + 1}</td><td>${item.uuid ?? item.id}</td>
<td>${item.owningCollection ? html`<a href="${collectionHref(item.owningCollection)}" target="_blank">${item.owningCollection.name}</a>` : ''}</td>
${internal ? '' : html`<td>${item.handle ? html`<a href="/handle/${item.handle}" target="_blank">${item.handle}</a>` : ''}</td>`}
<td>${internal && (item.uuid ?? item.id) ? html`<a href="/items/${item.uuid ?? item.id}" target="_blank">${item.name}</a>` : item.name}</td>
${p.additionalFields.map((f) => html`<td>${(item.metadata?.[f] ?? []).map((v) => html`<div>${v.value}</div>`)}</td>`)}</tr>`)
    : html`<tr><td colspan="${(internal ? 4 : 5) + p.additionalFields.length}" class="empty">${t('ng:form.no-results')}</td></tr>`}</tbody>
</table></div>
<div class="admin-actions report-pager">${t('ng:admin.reports.commons.page')} ${pages ? p.page + 1 : 0} ${t('ng:admin.reports.commons.of')} ${pages}
${p.page > 0 ? nav(p.page - 1, t('ng:admin.reports.commons.previous-page')) : ''}
${p.page + 1 < pages ? nav(p.page + 1, t('ng:admin.reports.commons.next-page')) : ''}</div>`;
}

/** The export button: a POST of the current query (FilteredItemsExportCsvComponent). */
function exportButton(ctx, p) {
  const fields = [];
  p.collections.forEach((c) => fields.push(['collections', c]));
  p.predicates.forEach(([f, o, v]) => fields.push(['pf', f], ['po', o], ['pv', v]));
  p.filters.forEach((f) => fields.push(['filters', f]));
  const tip = ctx.t('ng:metadata-export-filtered-items.tooltip');
  return html`<form method="post" action="/admin/reports/queries/export" class="admin-actions">${tokenField(ctx)}
${fields.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<button type="submit" class="button small" title="${tip}">${ctx.t('ng:admin.reports.commons.export')}</button></form>`;
}

/** Parameters of the export script, as FilteredItemsExportCsvComponent.export(). */
export function exportParameters(form) {
  const parameters = [];
  for (const c of form.getAll('collections')) {
    if (c) {
      parameters.push({ name: '-c', value: c });
    }
  }
  const fields = form.getAll('pf');
  const ops = form.getAll('po');
  const values = form.getAll('pv');
  fields.forEach((field, i) => {
    if (field && ops[i]) {
      parameters.push({ name: '-qp', value: predicateString([field, ops[i], values[i] ?? '']) });
    }
  });
  const filters = filtersQuery(form.getAll('filters'));
  if (filters.length > 0) {
    parameters.push({ name: '-f', value: filters });
  }
  return parameters;
}

/** /processes/<id> here when a plugin provides it, else in dspace-angular. */
export function localOrAngular(ctx, path) {
  return ctx.app.match(path) || !ctx.config.angularUrl ? path : angularHref(ctx.config, path);
}

export function registerReports(app) {
  app.route('/admin/reports/collections', collectionsPage, { cache: false });
  app.route('/admin/reports/queries', itemsPage, { cache: false });
  app.route('/admin/reports/queries/export', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    if (ctx.req.method !== 'POST') {
      ctx.redirect('/admin/reports/queries');
    }
    const form = await ctx.readForm();
    const r = await startScript(ctx, EXPORT_SCRIPT, exportParameters(form));
    if (!r.ok) {
      ctx.flash(ctx.t('ng:metadata-export-filtered-items.submit.error'), 'error');
      const back = new URLSearchParams([...form].filter(([k]) => !k.startsWith('_')));
      back.set('action', 'run');
      ctx.redirect(`/admin/reports/queries?${back}`);
    }
    ctx.flash(ctx.t('ng:metadata-export-filtered-items.submit.success'), 'success');
    ctx.redirect(localOrAngular(ctx, `/processes/${processIdOf(r)}`));
    return null;
  }, { methods: ['POST'], cache: false });
  app.menu('admin', { id: 'reports_collections', href: '/admin/reports/collections' });
  app.menu('admin', { id: 'reports_queries', href: '/admin/reports/queries' });
}
