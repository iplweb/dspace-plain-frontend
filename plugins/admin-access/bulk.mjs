// Bulk access control (dspace-angular access-control/bulk-access): choose
// objects with the administrativeBulkAccess search, set item and bitstream
// access conditions, run the bulk-access-control script with a data.json.
//
// Without JavaScript the selection travels in the URL (repeated ?sel=<uuid>):
// the search form is a GET form whose checkboxes are the selection.

import { html } from '../../src/core/html.mjs';
import { accessConditionLabel } from '../common/access-conditions.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import { keepSelection } from '../../src/ui/index.mjs';
import {
  ADMIN, adminHeader, embeddedList, pageOf, processIdOf, startScript, tokenField,
} from '../admin-common/lib.mjs';
import { pager, pageFrom } from './util.mjs';

const PATH = '/access-control/bulk-access';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SELECTED = 100;
const SEARCH_SIZE = 10;

/** Selected UUIDs (unique, valid). */
function allSelected(params) {
  return [...new Set(params.getAll('sel').filter((v) => UUID.test(v)))];
}

/** The selection used: at most MAX_SELECTED (it travels in the URL); the page says when more were chosen. */
function selection(params) {
  return allSelected(params).slice(0, MAX_SELECTED);
}

/** "2026-05-31" -> "2026-05-31T00:00:00Z" (Angular's dateToISOFormat of a picked day), else null. */
export function isoDay(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? `${value}T00:00:00Z` : null;
}

/**
 * The data.json Angular builds (convertToBulkAccessControlFileModel):
 * item and bitstream parts only when their switch is on; rows without an
 * option are dropped; bitstream constraints are always empty in bulk mode.
 * section: { enabled, mode, rows: [{ name, startDate, endDate }] }
 */
export function bulkAccessFile({ item, bitstream }) {
  const conditions = (rows) => rows.filter((r) => r.name).map((r) => ({
    name: r.name, startDate: isoDay(r.startDate), endDate: isoDay(r.endDate),
  }));
  const out = {};
  if (item.enabled) {
    out.item = { mode: item.mode, accessConditions: conditions(item.rows) };
  }
  if (bitstream.enabled) {
    out.bitstream = { constraints: { uuid: [] }, mode: bitstream.mode, accessConditions: conditions(bitstream.rows) };
  }
  return out;
}

/** The script parameters: -f data.json and one -u per selected object. */
export function bulkAccessParameters(uuids) {
  return [{ name: '-f', value: 'data.json' }, ...uuids.map((value) => ({ name: '-u', value }))];
}

function readSection(form, prefix, options) {
  const names = form.getAll(`${prefix}_name`);
  const starts = form.getAll(`${prefix}_start`);
  const ends = form.getAll(`${prefix}_end`);
  const byName = new Map(options.map((o) => [o.name, o]));
  const rows = names.map((name, i) => {
    const option = byName.get(name);
    return {
      name: option ? name : '',
      // a date only counts for an option that has one (Angular hides the others)
      startDate: option?.hasStartDate ? (starts[i] ?? '').trim() : '',
      endDate: option?.hasEndDate ? (ends[i] ?? '').trim() : '',
      option,
    };
  });
  return {
    enabled: form.get(prefix) !== null,
    mode: form.get(`${prefix}_mode`) === 'add' ? 'add' : 'replace',
    rows,
  };
}

function sectionProblems(t, section) {
  const problems = [];
  for (const r of section.rows) {
    if (!r.option) {
      continue;
    }
    if (r.startDate && (!isoDay(r.startDate) || (r.option.maxStartDate && r.startDate > r.option.maxStartDate))) {
      problems.push(`${t('ng:access-control-option-start-date')}: ${r.startDate}${r.option.maxStartDate ? ` (≤ ${r.option.maxStartDate})` : ''}`);
    }
    if (r.endDate && (!isoDay(r.endDate) || (r.option.maxEndDate && r.endDate > r.option.maxEndDate))) {
      problems.push(`${t('ng:access-control-option-end-date')}: ${r.endDate}${r.option.maxEndDate ? ` (≤ ${r.option.maxEndDate})` : ''}`);
    }
  }
  return problems;
}

function conditionRow(ctx, prefix, options, value, index) {
  const { t } = ctx;
  const id = `f-${prefix}-${index}`;
  const maxStart = options.map((o) => o.maxStartDate).filter(Boolean).sort().pop();
  const maxEnd = options.map((o) => o.maxEndDate).filter(Boolean).sort().pop();
  return html`<div class="bulk-condition">
<div class="ui-field"><label for="${id}-name">${t('ng:access-control-option-label')}</label>
<select name="${prefix}_name" id="${id}-name"><option value=""></option>${options.map((o) => html`<option value="${o.name}"${o.name === value.name ? html` selected` : ''}>${accessConditionLabel(t, o.name)}</option>`)}</select>
<div class="ui-note"><span class="ui-hint">${t('ng:access-control-option-note')}</span></div></div>
<div class="ui-field"><label for="${id}-start">${t('ng:access-control-option-start-date')}</label>
<input type="date" name="${prefix}_start" id="${id}-start" value="${value.startDate ?? ''}"${maxStart ? html` max="${maxStart}"` : ''}>
<div class="ui-note"><span class="ui-hint">${t('ng:access-control-option-start-date-note')} (${options.filter((o) => o.hasStartDate).map((o) => accessConditionLabel(t, o.name)).join(', ')})</span></div></div>
<div class="ui-field"><label for="${id}-end">${t('ng:access-control-option-end-date')}</label>
<input type="date" name="${prefix}_end" id="${id}-end" value="${value.endDate ?? ''}"${maxEnd ? html` max="${maxEnd}"` : ''}>
<div class="ui-note"><span class="ui-hint">${t('ng:access-control-option-end-date-note')} (${options.filter((o) => o.hasEndDate).map((o) => accessConditionLabel(t, o.name)).join(', ')})</span></div></div>
</div>`;
}

function settingsSection(ctx, prefix, header, options, state) {
  const { t } = ctx;
  return html`<fieldset class="ui-field bulk-section">
<legend>${ctx.c.uiCheckbox({ name: prefix, label: header, checked: state.enabled })}</legend>
<fieldset class="ui-field"><legend>${t('ng:access-control-mode')}</legend>
<label><input type="radio" name="${prefix}_mode" value="replace"${state.mode !== 'add' ? html` checked` : ''}> ${t('ng:access-control-replace-all')}</label>
<label><input type="radio" name="${prefix}_mode" value="add"${state.mode === 'add' ? html` checked` : ''}> ${t('ng:access-control-add-to-existing')}</label>
<p class="ui-hint">${t('ng:access-control-no-access-conditions-warning-message')}</p>
</fieldset>
${prefix === 'bitstream' ? html`<p class="muted">${t('ng:access-control-process-all-bitstreams')}</p>` : ''}
${ctx.c.uiRepeatable({
    name: `${prefix}_name`,
    label: t('ng:access-control-access-conditions'),
    values: state.rows.filter((r) => r.name),
    extra: 1,
    field: (c, f) => conditionRow(c, prefix, options, f.value || {}, f.index),
  })}
</fieldset>`;
}

async function page(ctx, { item, bitstream, error = '', status } = {}) {
  const { t } = ctx;
  const query = (ctx.query.get('query') ?? '').trim();
  const pageNo = pageFrom(ctx.query);
  const selected = selection(ctx.query);
  const params = new URLSearchParams({ configuration: 'administrativeBulkAccess', query, page: String(pageNo), size: String(SEARCH_SIZE) });
  const selectedQuery = selected.length
    ? new URLSearchParams({ configuration: 'administrativeBulkAccess', query: `search.resourceid:(${selected.join(' OR ')})`, size: String(selected.length) })
    : null;
  const [found, chosen, options] = await Promise.all([
    ctx.api.get(`/api/discover/search/objects?${params}`),
    selectedQuery ? ctx.api.get(`/api/discover/search/objects?${selectedQuery}`) : null,
    ctx.api.get('/api/config/bulkaccessconditionoptions/default'),
  ]);
  const result = found.body?._embedded?.searchResult;
  const objects = (result?._embedded?.objects ?? []).map((o) => o._embedded?.indexableObject).filter(Boolean);
  const names = new Map((chosen?.body?._embedded?.searchResult?._embedded?.objects ?? [])
    .map((o) => o._embedded?.indexableObject).filter(Boolean).map((o) => [o.uuid, o]));
  const onPage = new Set(objects.map((o) => o.uuid));
  const itemOptions = options.body?.itemAccessConditionOptions ?? [];
  const bitstreamOptions = options.body?.bitstreamAccessConditionOptions ?? [];
  const blank = { enabled: false, mode: 'replace', rows: [] };
  const typeLabel = (o) => t(`ng:${o.type}.listelement.badge`) === `ng:${o.type}.listelement.badge` ? o.type : t(`ng:${o.type}.listelement.badge`);
  return {
    title: t('ng:admin.access-control.bulk-access.title'),
    status,
    body: html`${adminHeader(ctx, t('ng:admin.access-control.bulk-access.title'), [])}
${error ? html`<div class="ui-errors" role="alert"><p>${error}</p></div>` : ''}
<section class="admin-section">
<h2>${t('ng:admin.access-control.bulk-access-browse.header')}</h2>
<h3>${t('ng:admin.access-control.bulk-access-browse.search.header')}</h3>
<form class="bulk-browse" method="get" action="${PATH}"${keepSelection(ctx, PATH, 'sel')}>
<div class="admin-search">
${ctx.c.uiText({ name: 'query', type: 'search', value: query, attrs: { 'aria-label': t('ng:admin.access-control.bulk-access-browse.search.header') } })}
<button type="submit" class="button">${t('search')}</button></div>
${selected.filter((u) => !onPage.has(u)).map((u) => html`<input type="hidden" name="sel" value="${u}">`)}
${ctx.c.uiTable({
    columns: [
      { key: 'sel', class: 'check', label: html`<span class="sr-label">${t('admin.selected')}</span>`, render: (o) => html`<input type="checkbox" name="sel" value="${o.uuid}" aria-label="${o.name}"${selected.includes(o.uuid) ? html` checked` : ''}>` },
      { key: 'name', label: t('ng:admin.access-control.epeople.table.name'), render: (o) => html`<span class="badge">${typeLabel(o)}</span> ${o.name}` },
    ],
    rows: objects,
    page: null,
  })}
${pager(ctx, result?.page ?? pageOf(null), 'page')}
<div class="ui-actions"><button type="submit" class="button secondary">${t('access.bulk.apply-selection')}</button></div>
</form>
<h3>${t('ng:admin.access-control.bulk-access-browse.selected.header', { number: selected.length })}</h3>
${allSelected(ctx.query).length > MAX_SELECTED ? html`<p class="ui-alert" role="alert">${t('access.bulk.too-many', { max: MAX_SELECTED, count: allSelected(ctx.query).length })}</p>` : ''}
${selected.length ? html`<ul class="bulk-selected">${selected.map((u) => {
    const o = names.get(u);
    return html`<li>${o ? html`<span class="badge">${typeLabel(o)}</span> ${o.name}` : u} <a href="${withQuery(ctx.url, { sel: selected.filter((x) => x !== u) })}" aria-label="${t('ng:form.remove')}: ${o?.name ?? u}">${t('ng:form.remove')}</a></li>`;
  })}</ul>` : html`<p class="muted">${t('ng:form.no-results')}</p>`}
</section>
<section class="admin-section">
<h2>${t('ng:admin.access-control.bulk-access-settings.header')}</h2>
<form class="ui-form" method="post" action="${PATH}">${tokenField(ctx)}
${selected.map((u) => html`<input type="hidden" name="sel" value="${u}">`)}
<input type="hidden" name="query" value="${query}">
${settingsSection(ctx, 'item', t('ng:access-control-item-header-toggle'), itemOptions, item ?? blank)}
${settingsSection(ctx, 'bitstream', t('ng:access-control-bitstream-header-toggle'), bitstreamOptions, bitstream ?? blank)}
<div class="ui-actions">
<a class="button secondary" href="${PATH}">${t('ng:access-control-cancel')}</a>
<button type="submit" class="button"${selected.length ? '' : html` disabled`}>${t('ng:access-control-execute')}</button>
</div>
</form>
</section>`,
  };
}

export function registerBulkAccess(app) {
  app.route(PATH, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    if (ctx.req.method !== 'POST') {
      return page(ctx);
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    // the page re-rendered after a problem shows the same selection and search
    for (const [k, v] of [['query', form.get('query') ?? ''], ...selection(form).map((u) => ['sel', u])]) {
      ctx.query.append(k, v);
    }
    const options = await ctx.api.get('/api/config/bulkaccessconditionoptions/default');
    const item = readSection(form, 'item', options.body?.itemAccessConditionOptions ?? []);
    const bitstream = readSection(form, 'bitstream', options.body?.bitstreamAccessConditionOptions ?? []);
    const uuids = selection(form);
    const problems = [...sectionProblems(t, item), ...sectionProblems(t, bitstream)];
    if (!uuids.length) {
      problems.unshift(t('access.bulk.no-selection'));
    }
    if (!item.enabled && !bitstream.enabled) {
      problems.push(t('access.bulk.nothing'));
    }
    if (problems.length) {
      return page(ctx, { item, bitstream, error: problems.join(' · '), status: 422 });
    }
    const content = bulkAccessFile({ item, bitstream });
    const r = await startScript(ctx, 'bulk-access-control', bulkAccessParameters(uuids), [
      { filename: 'data.json', type: 'application/json', data: Buffer.from(JSON.stringify(content, null, 2)) },
    ]);
    if (!r.ok) {
      return page(ctx, {
        item, bitstream, status: r.status >= 500 ? 502 : r.status,
        error: `${t('ng:process.new.notification.error.title')}: ${t('ng:process.new.notification.error.content')} ${r.error.formMessage(t)}`,
      });
    }
    ctx.flash(`${t('ng:process.new.notification.success.title')}: ${t('ng:process.new.notification.success.content')}`, 'success');
    const id = processIdOf(r);
    ctx.redirect(id ? `/processes/${id}` : '/processes');
    return null;
  }, { methods: ['POST'], cache: false });
}
