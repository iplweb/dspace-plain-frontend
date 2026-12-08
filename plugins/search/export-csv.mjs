// "Export search results as CSV", as dspace-angular 10.1's
// SearchExportCsvComponent (src/app/shared/search/search-export-csv/): next
// to the results of /search and of the related-items tabs of entity pages.
//  - Shown to users who have administratorOf on the Site and may run the
//    metadata-export-search script (GET /api/system/scripts/metadata-export-search).
//  - Warns when there are more results than bulkedit.export.max.items
//    (default 500): only that many are exported.
//  - The button posts the current search to /_plain/search-export, which
//    starts the script with Angular's parameters (-q query, -s scope,
//    -c configuration, -f <filter>,<operator>=<value> per filter value and
//    for the fixed filter) and redirects to the process.
// Only logged-in pages show the button, and those are never cached.

import { html } from '../../src/core/html.mjs';
import { scriptOk } from '../../src/core/menu.mjs';
import { safeNext } from '../../src/core/server.mjs';
import { failure, processHref, runScript } from '../edit-item/common.mjs';

export const SCRIPT = 'metadata-export-search';
const DEFAULT_LIMIT = 500;

/**
 * Angular's SearchConfigurationService.getCurrentFilters(): the f.* URL
 * parameters as [{ key, values, operator }]; a date range (.min/.max)
 * becomes one filter "[min TO max]" with the operator "equals".
 * @param {URLSearchParams} params
 */
export function searchFilters(params) {
  const filters = [];
  for (const key of new Set([...params.keys()].filter((k) => k.startsWith('f.')))) {
    if (key.endsWith('.min') || key.endsWith('.max')) {
      const realKey = key.slice(0, -4);
      if (!filters.some((f) => f.key === realKey)) {
        const min = params.get(`${realKey}.min`) ?? '*';
        const max = params.get(`${realKey}.max`) ?? '*';
        filters.push({ key: realKey, values: [`[${min} TO ${max}]`], operator: 'equals' });
      }
    } else {
      filters.push({ key, values: params.getAll(key) });
    }
  }
  return filters;
}

/**
 * Angular's SearchExportCsvComponent.export(): the script parameters for a search.
 * @param {{ query?: string, scope?: string, configuration?: string,
 *   filters?: Array<{key: string, values: string[], operator?: string}>, fixedFilter?: string }} search
 * @returns {Array<{name: string, value: string}>}
 */
export function exportParameters({ query, scope, configuration, filters = [], fixedFilter } = {}) {
  const parameters = [];
  if (query) {
    parameters.push({ name: '-q', value: query });
  }
  if (scope) {
    parameters.push({ name: '-s', value: scope });
  }
  if (configuration) {
    parameters.push({ name: '-c', value: configuration });
  }
  for (const filter of filters) {
    for (const value of filter.values ?? []) {
      let operator;
      let filterValue;
      if (filter.operator) {
        operator = filter.operator;
        filterValue = value;
      } else {
        operator = value.substring(value.lastIndexOf(',') + 1);
        filterValue = value.substring(0, value.lastIndexOf(','));
      }
      parameters.push({ name: '-f', value: `${filter.key.substring(2)},${operator}=${filterValue}` });
    }
  }
  if (fixedFilter) {
    const keyAndValue = fixedFilter.substring(2).split('=');
    if (keyAndValue.length > 1) {
      const valueAndOperator = keyAndValue[1].split(',');
      if (valueAndOperator.length > 1) {
        parameters.push({ name: '-f', value: `${keyAndValue[0]},${valueAndOperator[1]}=${valueAndOperator[0]}` });
      }
    }
  }
  return parameters;
}

/**
 * May the visitor export? Angular's shouldShowButton$: administratorOf (Site)
 * and the script exists for the user. Then the export limit
 * (GET /api/config/properties/bulkedit.export.max.items, as the user).
 * @returns {Promise<{limit: number}|null>}
 */
export async function exportState(ctx) {
  if (!ctx.user || !(await ctx.can('administratorOf')) || !(await scriptOk(ctx, SCRIPT))) {
    return null;
  }
  const r = await ctx.api.get('/api/config/properties/bulkedit.export.max.items');
  return { limit: Number(r.ok ? r.body?.values?.[0] : undefined) || DEFAULT_LIMIT };
}

/**
 * The export button: a POST form carrying the search.
 * @param {object} search { query, scope, configuration, params (URLSearchParams), fixed ([[key, value]]), total, state }
 */
export function exportButton(ctx, search) {
  const { t } = ctx;
  const tooltip = t('ng:metadata-export-search.tooltip');
  const warning = search.state.limit < search.total
    ? t('ng:metadata-export-search.submit.error.limit-exceeded', { limit: String(search.state.limit) }) : '';
  const filters = [...search.params.entries()].filter(([k]) => k.startsWith('f.'));
  return html`<form class="search-export" method="post" action="/_plain/search-export">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
${search.query ? html`<input type="hidden" name="query" value="${search.query}">` : ''}
${search.scope ? html`<input type="hidden" name="scope" value="${search.scope}">` : ''}
${search.configuration ? html`<input type="hidden" name="configuration" value="${search.configuration}">` : ''}
${filters.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
${(search.fixed ?? []).map(([k, v]) => html`<input type="hidden" name="fixed" value="${k}=${v}">`)}
<input type="hidden" name="next" value="${ctx.url.pathname + ctx.url.search}">
<button type="submit" class="small secondary" title="${warning ? `${tooltip} ${warning}` : tooltip}">${tooltip}</button>
${warning ? html`<small class="warning">${warning}</small>` : ''}
</form>`;
}

/** POST /_plain/search-export: starts the script, then the process page (or back with an error). */
export async function startExport(ctx) {
  const { t } = ctx;
  ctx.requireLogin();
  const form = await ctx.readForm();
  const back = safeNext(form.get('next'), '/search');
  const params = exportParameters({
    query: form.get('query') ?? '',
    scope: form.get('scope') ?? '',
    configuration: form.get('configuration') ?? '',
    filters: searchFilters(form),
  });
  for (const fixed of form.getAll('fixed')) {
    params.push(...exportParameters({ fixedFilter: fixed }));
  }
  // ScriptDataService.invoke: multipart POST /api/system/scripts/metadata-export-search/processes
  const r = await runScript(ctx, SCRIPT, params);
  if (!r.ok || r.body?.processId === undefined) {
    ctx.flash(failure(ctx, r, 'ng:metadata-export-search.submit.error'), 'error');
    ctx.redirect(back);
  }
  ctx.flash(t('ng:metadata-export-search.submit.success'), 'success');
  ctx.redirect(processHref(ctx, r.body.processId));
}
