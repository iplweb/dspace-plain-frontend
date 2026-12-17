// File downloads over a period, for site administrators:
//   /statistics/downloads               the form (dates from–to, collection or
//                                       community, files without downloads)
//                                       and the table of files with their
//                                       downloads in that period
//                                       (?page=N&size=25|50|100: one page of it)
//   /statistics/downloads/items/<uuid>  one item: downloads over time as a chart
//                                       (last month … since the start) and its
//                                       files (downloads-item.mjs)
//   /_plain/statistics-downloads        the same report as XLSX or CSV
//                                       (?format=xlsx|csv and the form's fields),
//                                       streamed from DSpace with the user's token
//
// DSpace's own usage reports give an item's file downloads only since the
// start (TotalDownloads), with no period and no list of all files. The stack's
// backend endpoint GET /api/iplweb/statistics/downloads counts them in the
// statistics core (downloads of ORIGINAL files, no bots) for a period and
// writes the XLSX and CSV files itself; here only the form and the table.

import { list } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { isUuid, pageParam } from '../../src/layout/util.mjs';
import { ADMIN_ENTRIES } from '../admin-menu/index.mjs';
import { proxy } from '../common/rest.mjs';
import { number } from './labels.mjs';

export const ENDPOINT = '/api/iplweb/statistics/downloads';
export const EXPORT_PATH = '/_plain/statistics-downloads';
export const FORMATS = ['xlsx', 'csv'];
const ADMIN = 'administratorOf';
const SCOPES_MAX = 500; // communities and collections listed in the select
export const PAGE_SIZES = [25, 50, 100];
export const DEFAULT_SIZE = 50;
export const INTERVALS = ['day', 'week', 'month', 'year'];

const pad = (n) => String(n).padStart(2, '0');
/** A date as YYYY-MM-DD in the server's time zone. */
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Is it a real calendar date written YYYY-MM-DD? */
export function validDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!m) {
    return false;
  }
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/**
 * The form's fields from the URL: { startDate, endDate, scope, zero, error }.
 * Missing dates: 1 January of this year .. today. A wrong date or a period
 * that ends before it starts: the defaults, with error set.
 * @param {URLSearchParams} query
 */
export function downloadsParams(query, now = new Date()) {
  const defaults = { startDate: `${now.getFullYear()}-01-01`, endDate: isoDate(now) };
  let startDate = query.get('startDate') || defaults.startDate;
  let endDate = query.get('endDate') || defaults.endDate;
  let error = null;
  if (!validDate(startDate) || !validDate(endDate)) {
    error = 'invalid';
  } else if (startDate > endDate) {
    error = 'order';
  }
  if (error) {
    ({ startDate, endDate } = defaults);
  }
  const scope = isUuid(query.get('scope') ?? '') ? query.get('scope') : null;
  const size = Number.parseInt(query.get('size') ?? '', 10);
  const interval = INTERVALS.includes(query.get('interval')) ? query.get('interval') : null;
  return {
    startDate, endDate, scope, zero: query.get('zero') === 'true', error,
    page: pageParam(query), size: PAGE_SIZES.includes(size) ? size : DEFAULT_SIZE, interval,
  };
}

/** The query string of the backend endpoint (and of the export links) for the fields and a format. */
export function downloadsQuery(p, format = 'json', lang = null) {
  const q = new URLSearchParams({ startDate: p.startDate, endDate: p.endDate });
  if (p.scope) {
    q.set('scope', p.scope);
  }
  if (p.zero) {
    q.set('zero', 'true');
  }
  if (p.interval) {
    q.set('interval', p.interval);
  }
  q.set('format', format);
  if (lang) {
    q.set('lang', lang);
  }
  return q.toString();
}

/** Communities and collections for the scope select, by name: [{ id, name, type }]. */
async function scopes(ctx) {
  const [communities, collections] = await Promise.all([
    ctx.api.get(`/api/core/communities?size=${SCOPES_MAX}&sort=dc.title,ASC`),
    ctx.api.get(`/api/core/collections?size=${SCOPES_MAX}&sort=dc.title,ASC`),
  ]);
  const of = (r, name, type) => (r.ok ? list(r.body, name) : [])
    .filter((o) => isUuid(o?.uuid ?? '')).map((o) => ({ id: o.uuid, name: o.name ?? o.uuid, type }));
  return [...of(communities, 'communities', 'community'), ...of(collections, 'collections', 'collection')];
}

export const dateLabel = (iso, lang) => new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' })
  .format(new Date(`${iso}T00:00:00Z`));

function form(ctx, p, options) {
  const { t } = ctx;
  const option = (o) => html`<option value="${o.id}"${o.id === p.scope ? raw(' selected') : ''}>${o.name}</option>`;
  const group = (type) => {
    const found = options.filter((o) => o.type === type);
    return found.length ? html`<optgroup label="${t(`dl.scope.${type}`)}">${found.map(option)}</optgroup>` : '';
  };
  return html`<form method="get" action="/statistics/downloads" class="dl-form">
<div class="ui-field"><label for="dl-start">${t('dl.from')}</label><input type="date" id="dl-start" name="startDate" value="${p.startDate}" required></div>
<div class="ui-field"><label for="dl-end">${t('dl.to')}</label><input type="date" id="dl-end" name="endDate" value="${p.endDate}" required></div>
<div class="ui-field"><label for="dl-scope">${t('dl.scope')}</label><select id="dl-scope" name="scope">
<option value="">${t('dl.scope.all')}</option>${group('community')}${group('collection')}</select></div>
<div class="ui-field"><label for="dl-size">${t('dl.size')}</label><select id="dl-size" name="size">
${PAGE_SIZES.map((n) => html`<option value="${n}"${n === p.size ? raw(' selected') : ''}>${n}</option>`)}</select></div>
<label class="inline dl-zero"><input type="checkbox" name="zero" value="true"${p.zero ? raw(' checked') : ''}> ${t('dl.zero')}</label>
<p class="dl-submit"><button type="submit" class="button">${t('dl.show')}</button></p>
</form>`;
}

export const rowsOf = (body) => (Array.isArray(body?.rows) ? body.rows : []);
export const downloadsOf = (row) => (Number.isInteger(row?.downloads) && row.downloads >= 0 ? row.downloads : 0);

/** A cell cut to its column's width with an ellipsis (CSS); the whole text stays in the page and in the tooltip. */
const cut = (text, content = text) => html`<span class="dl-cut" title="${text}">${content}</span>`;

/** The name of a row's file, or "(file deleted)". */
export function fileLabel(r, t) {
  const name = r.bitstream?.name ?? '';
  if (!r.bitstream?.deleted) {
    return { text: name, content: name };
  }
  const text = `${name ? `${name} ` : ''}(${t('dl.deleted')})`;
  return { text, content: html`<span class="dl-deleted">${text}</span>` };
}

/**
 * The table of a backend answer (rows: [{ item, collection, bitstream, downloads }]),
 * one page of it: the backend gives every row at once (a repository's files,
 * at most a few thousand), and the page shows `size` of them; the exports keep
 * them all. Items link to their downloads over time (downloads-item.mjs), with
 * the period of the report; a small link opens the item itself.
 * @param {{page?: number, size?: number, period?: {startDate: string, endDate: string}}} [opts]
 */
export function downloadsTable(body, ctx, { page = 0, size = DEFAULT_SIZE, period = null } = {}) {
  const { t, lang } = ctx;
  const rows = rowsOf(body);
  if (!rows.length) {
    return html`<p class="empty">${t('dl.none')}</p>`;
  }
  const total = Number.isInteger(body.total) ? body.total : rows.reduce((s, r) => s + downloadsOf(r), 0);
  const pages = Math.ceil(rows.length / size);
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * size, (current + 1) * size);
  const range = t('dl.range', {
    from: number(current * size + 1, lang), to: number(current * size + shown.length, lang), of: number(rows.length, lang),
  });
  const periodQuery = period ? `?${new URLSearchParams({ startDate: period.startDate, endDate: period.endDate })}` : '';
  const pagination = ctx.c?.pagination ? ctx.c.pagination({ page: current, totalPages: pages }) : '';
  return html`<p class="dl-range" aria-live="polite">${range}</p>
<div class="dl-scroll"><table class="meta dl-table">
<colgroup><col class="dl-col-item"><col class="dl-col-collection"><col class="dl-col-file"><col class="dl-col-format"><col class="dl-col-num"></colgroup>
<thead><tr><th scope="col">${t('dl.col.item')}</th><th scope="col">${t('dl.col.collection')}</th><th scope="col">${t('dl.col.file')}</th><th scope="col">${t('dl.col.format')}</th><th scope="col" class="num">${t('dl.col.downloads')}</th></tr></thead>
<tbody>${shown.map((r) => {
    const title = r.item?.title || r.item?.handle || r.item?.id || '';
    const id = isUuid(r.item?.id ?? '') ? r.item.id : null;
    const item = id
      ? html`<span class="dl-item">${cut(title, html`<a href="/statistics/downloads/items/${id}${periodQuery}">${title}</a>`)}<a class="dl-open" href="/items/${id}" title="${t('dl.open')}" aria-label="${t('dl.open.label', { title })}">↗</a></span>`
      : cut(title);
    const file = fileLabel(r, t);
    return html`<tr><td>${item}</td><td>${cut(r.collection ?? '')}</td><td>${cut(file.text, file.content)}</td><td>${cut(r.bitstream?.format ?? '')}</td><td class="num">${number(downloadsOf(r), lang)}</td></tr>`;
  })}</tbody>
<tfoot><tr><th scope="row" colspan="4">${t('dl.total', { files: number(rows.length, lang) })}</th><td class="num">${number(total, lang)}</td></tr></tfoot>
</table></div>
${pagination}`;
}

async function downloadsPage(ctx) {
  await ctx.requireFeature(ADMIN);
  const { t, lang } = ctx;
  const p = downloadsParams(ctx.query);
  const [answer, options] = await Promise.all([
    ctx.api.get(`${ENDPOINT}?${downloadsQuery(p)}`),
    scopes(ctx),
  ]);
  let result;
  if (answer.ok) {
    const scope = answer.body?.scope?.name;
    const period = t('dl.period', { from: dateLabel(p.startDate, lang), to: dateLabel(p.endDate, lang) });
    const exportQuery = downloadsQuery(p, 'FORMAT', lang); // every row, not only the page shown
    result = html`<p class="dl-period">${period}${scope ? html` · ${scope}` : ''}</p>
<p class="dl-export">${FORMATS.map((f) => html`<a class="button secondary" href="${EXPORT_PATH}?${exportQuery.replace('FORMAT', f)}" download>${t(`dl.export.${f}`)}</a> `)}</p>
${downloadsTable(answer.body, ctx, { page: p.page, size: p.size, period: p })}`;
  } else if (answer.status === 404) {
    result = html`<p class="empty" role="alert">${t('dl.error.scope')}</p>`;
  } else if (answer.status === 400) {
    result = html`<p class="empty" role="alert">${t('dl.error.invalid')}</p>`;
  } else if (answer.status === 401 || answer.status === 403) {
    ctx.fail(403);
  } else {
    result = html`<p class="empty" role="alert">${t('dl.error.backend')}</p>`;
  }
  const title = t('dl.title');
  return {
    title,
    head: html`<meta name="robots" content="noindex">`,
    body: html`${ctx.c.breadcrumbs([{ href: '/statistics', label: t('stats.title') }, { label: title }])}
<h1>${title}</h1>
<p class="dl-intro">${t('dl.intro')}</p>
${p.error ? html`<p class="dl-error" role="alert">${t(`dl.error.${p.error}`)}</p>` : ''}
${form(ctx, p, options)}
${result}`,
  };
}

/** The XLSX or CSV file: the backend's answer streamed with the user's token. */
async function exportFile(req, res, ctx) {
  const format = ctx.query.get('format');
  if (!FORMATS.includes(format)) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Bad format');
    return;
  }
  if (!ctx.session) {
    ctx.redirect(`/login?next=${encodeURIComponent(`/statistics/downloads${ctx.url.search}`)}`);
  }
  const p = downloadsParams(ctx.query);
  if (p.error) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Bad dates');
    return;
  }
  const lang = ['pl', 'en'].includes(ctx.query.get('lang')) ? ctx.query.get('lang') : ctx.lang;
  const headers = { Authorization: `Bearer ${ctx.session.jwt}` };
  if (ctx.session.impersonating) {
    headers['X-On-Behalf-Of'] = ctx.session.impersonating.uuid;
  }
  // a logged-in user's file: never kept by a cache on the way
  res.setHeader('Cache-Control', 'no-store');
  await proxy(req, res, `${ctx.config.rest}${ENDPOINT}?${downloadsQuery(p, format, lang)}`, {
    headers,
    intercept: [400, 401, 403, 404],
    onError: (status) => {
      res.writeHead(status === 401 ? 403 : status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(status === 404 ? 'Not found' : status === 400 ? 'Bad request' : 'Forbidden');
    },
  });
}

export const messages = {
  en: {
    'dl.menu': 'Statistics', 'dl.menu.site': 'Repository statistics',
    'dl.title': 'File downloads', 'dl.link': 'File downloads over a period (XLSX, CSV)',
    'dl.intro': 'Downloads of each file in the chosen period, without search engine robots. The list can be downloaded as an Excel (XLSX) or CSV file.',
    'dl.from': 'From', 'dl.to': 'To', 'dl.scope': 'Community or collection', 'dl.scope.all': 'Whole repository',
    'dl.scope.community': 'Communities', 'dl.scope.collection': 'Collections',
    'dl.zero': 'also files without downloads', 'dl.show': 'Show', 'dl.size': 'Rows per page',
    'dl.range': '{from}–{to} of {of}', 'dl.open': 'Open the item', 'dl.open.label': 'Open the item: {title}',
    'dl.period': '{from} – {to}', 'dl.export.xlsx': 'Download XLSX', 'dl.export.csv': 'Download CSV',
    'dl.col.item': 'Item', 'dl.col.collection': 'Collection', 'dl.col.file': 'File', 'dl.col.format': 'Format', 'dl.col.downloads': 'Downloads',
    'dl.total': 'Total ({files} files)', 'dl.deleted': 'file deleted', 'dl.none': 'No downloads in this period.',
    'dl.error.invalid': 'The dates are not valid; showing this year.', 'dl.error.order': 'The period ends before it starts; showing this year.',
    'dl.error.scope': 'This community or collection does not exist.', 'dl.error.backend': 'The download statistics are not available right now.',
  },
  pl: {
    'dl.menu': 'Statystyki', 'dl.menu.site': 'Statystyki repozytorium',
    'dl.title': 'Pobrania plików', 'dl.link': 'Pobrania plików za okres (XLSX, CSV)',
    'dl.intro': 'Liczba pobrań każdego pliku w wybranym okresie, bez robotów wyszukiwarek. Listę można pobrać jako plik Excela (XLSX) lub CSV.',
    'dl.from': 'Od', 'dl.to': 'Do', 'dl.scope': 'Zbiór lub kolekcja', 'dl.scope.all': 'Całe repozytorium',
    'dl.scope.community': 'Zbiory', 'dl.scope.collection': 'Kolekcje',
    'dl.zero': 'także pliki bez pobrań', 'dl.show': 'Pokaż', 'dl.size': 'Wierszy na stronie',
    'dl.range': '{from}–{to} z {of}', 'dl.open': 'Otwórz pozycję', 'dl.open.label': 'Otwórz pozycję: {title}',
    'dl.period': '{from} – {to}', 'dl.export.xlsx': 'Pobierz XLSX', 'dl.export.csv': 'Pobierz CSV',
    'dl.col.item': 'Pozycja', 'dl.col.collection': 'Kolekcja', 'dl.col.file': 'Plik', 'dl.col.format': 'Format', 'dl.col.downloads': 'Pobrania',
    'dl.total': 'Razem (plików: {files})', 'dl.deleted': 'plik usunięty', 'dl.none': 'Brak pobrań w tym okresie.',
    'dl.error.invalid': 'Niepoprawne daty; pokazuję bieżący rok.', 'dl.error.order': 'Okres kończy się przed początkiem; pokazuję bieżący rok.',
    'dl.error.scope': 'Taki zbiór lub kolekcja nie istnieje.', 'dl.error.backend': 'Statystyki pobrań są teraz niedostępne.',
  },
};

/** Registers the page and the export; called from the statistics plugin. */
export function registerDownloads(app) {
  app.messages(messages);
  app.siteFeatures(ADMIN); // in the layout's one site-features request
  app.route('/statistics/downloads', downloadsPage, { cache: false });
  // the admin sidebar: Statistics (the repository's, its file downloads) right after Reports
  const order = (ADMIN_ENTRIES.findIndex((e) => e.id === 'reports') + 1) * 10 + 5;
  app.menu('admin', { id: 'iplweb_statistics', label: 'dl.menu', icon: '▥', order });
  app.menu('admin', { id: 'iplweb_statistics_site', parent: 'iplweb_statistics', label: 'dl.menu.site', feature: ADMIN, href: '/statistics', order: 1 });
  app.menu('admin', { id: 'iplweb_statistics_downloads', parent: 'iplweb_statistics', label: 'dl.title', feature: ADMIN, href: '/statistics/downloads', order: 2 });
  app.endpoint('GET', EXPORT_PATH, exportFile);
}
