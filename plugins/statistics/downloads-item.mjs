// One item's file downloads over time, for site administrators:
//   /statistics/downloads/items/<uuid>   ?range=1m|3m|6m|1y|all, or startDate/endDate
//
// The period: one of the presets (last month, 3 months, half a year, a year,
// since the start) ending today, or dates of its own (the list of
// downloads.mjs links here with its period). "Since the start" begins at the
// item's first counted download (the backend's firstDownload), or when there
// is none at the item's dc.date.accessioned.
//
// The backend endpoint (scope = the item, interval = day|week|month|year)
// gives the series of the period, zero buckets included, and the item's files
// with their downloads. The chart is an SVG drawn here, on the server (no
// script): bars in the theme's primary colour on the page (3:1, like the
// statistics bars), labels in the text colour; a summary for screen readers
// and the data as a table below it.

import { meta } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../src/layout/util.mjs';
import {
  ENDPOINT, EXPORT_PATH, FORMATS, dateLabel, downloadsOf, downloadsQuery, fileLabel, isoDate, rowsOf, validDate,
} from './downloads.mjs';
import { number } from './labels.mjs';

const ADMIN = 'administratorOf';
export const RANGES = ['1m', '3m', '6m', '1y', 'all'];
const MONTHS = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 };
const DAY_MS = 24 * 60 * 60 * 1000;
const EARLIEST = '2000-01-01'; // the question for firstDownload: before any repository of this stack

/** Days in a period, both ends counted. */
export const periodDays = (startDate, endDate) => Math.round((Date.UTC(...ymd(endDate)) - Date.UTC(...ymd(startDate))) / DAY_MS) + 1;
function ymd(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return [y, m - 1, d];
}

/** The buckets of the chart for a period's length: up to 45 days by day, 200 by week, 3 years by month, else by year. */
export function chooseInterval(startDate, endDate) {
  const days = periodDays(startDate, endDate);
  if (days <= 45) {
    return 'day';
  }
  if (days <= 200) {
    return 'week';
  }
  if (days <= 3 * 366) {
    return 'month';
  }
  return 'year';
}

/**
 * The start of a preset ending today: the day after the same date `months`
 * earlier (1m on 17.12: 18.11), the date kept within its month (1m on 31.03:
 * the day after 28/29.02).
 */
export function presetStart(range, now = new Date()) {
  const months = MONTHS[range];
  const month = now.getMonth() - months;
  const last = new Date(now.getFullYear(), month + 1, 0).getDate();
  return isoDate(new Date(now.getFullYear(), month, Math.min(now.getDate(), last) + 1));
}

/**
 * The page's period from the URL: { range, startDate, endDate, error }.
 * Dates of their own (both valid, in order) win; otherwise a preset (default: a year).
 * range 'all' has no startDate yet (found from the backend).
 */
export function itemParams(query, now = new Date()) {
  const today = isoDate(now);
  const start = query.get('startDate');
  const end = query.get('endDate');
  if (start || end) {
    if (validDate(start) && validDate(end) && start <= end) {
      return { range: null, startDate: start, endDate: end, error: null };
    }
    return { range: '1y', startDate: presetStart('1y', now), endDate: today, error: 'invalid' };
  }
  const range = RANGES.includes(query.get('range')) ? query.get('range') : '1y';
  return { range, startDate: range === 'all' ? null : presetStart(range, now), endDate: today, error: null };
}

/** A bucket's label: short under a bar, long in the table. */
export function bucketLabel(iso, interval, lang, long = false) {
  const d = new Date(`${iso}T00:00:00Z`);
  const f = (o) => new Intl.DateTimeFormat(lang, { timeZone: 'UTC', ...o }).format(d);
  if (interval === 'year') {
    return f({ year: 'numeric' });
  }
  if (interval === 'month') {
    return f(long ? { month: 'long', year: 'numeric' } : { month: 'short', year: '2-digit' });
  }
  return f(long ? { day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short' });
}

/** A round top for the y axis: 1, 2, 5 × 10^n at or above max (at least 1). */
export function niceMax(max) {
  if (max <= 1) {
    return 1;
  }
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= max);
}

const W = 760;
const H = 240;
const PAD = { left: 48, right: 8, top: 12, bottom: 30 };

/**
 * The SVG bar chart of a series [{ start, downloads }]; '' for an empty one.
 * @param {{t: Function, lang: string}} ctx
 */
export function chart(series, interval, { t, lang }, period) {
  const points = Array.isArray(series) ? series.filter((s) => validDate(s?.start)) : [];
  if (!points.length) {
    return '';
  }
  const values = points.map(downloadsOf);
  const total = values.reduce((a, b) => a + b, 0);
  const top = niceMax(Math.max(...values));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = plotW / points.length;
  const barW = Math.max(1, step * 0.72);
  const y = (v) => PAD.top + plotH - (v / top) * plotH;
  const ticks = Number.isInteger(top / 2) && top >= 2 ? [0, top / 2, top] : [0, top]; // whole numbers only (25: no 12.5)
  const every = Math.ceil(points.length / 10); // at most ~10 labels under the bars
  const best = points[values.indexOf(Math.max(...values))];
  const summary = t('dl.chart.summary', {
    from: dateLabel(period.startDate, lang), to: dateLabel(period.endDate, lang), total: number(total, lang),
    unit: t(`dl.interval.${interval}`), max: number(Math.max(...values), lang),
    when: bucketLabel(best.start, interval, lang, true),
  });
  const id = 'dl-chart';
  return html`<figure class="dl-figure">
<svg class="dl-chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet">
<title id="${id}-title">${t('dl.chart.title')}</title><desc id="${id}-desc">${summary}</desc>
${ticks.map((v) => html`<line class="dl-grid" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"></line>
<text class="dl-axis" x="${PAD.left - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${number(v, lang)}</text>`)}
${points.map((p, i) => {
    const v = values[i];
    const x = PAD.left + i * step + (step - barW) / 2;
    const bar = v > 0
      ? html`<rect class="dl-bar" x="${x.toFixed(1)}" y="${y(v).toFixed(1)}" width="${barW.toFixed(1)}" height="${(PAD.top + plotH - y(v)).toFixed(1)}"><title>${bucketLabel(p.start, interval, lang, true)}: ${number(v, lang)}</title></rect>`
      : '';
    const label = i % every === 0
      ? html`<text class="dl-axis" x="${(PAD.left + i * step + step / 2).toFixed(1)}" y="${H - PAD.bottom + 18}" text-anchor="middle">${bucketLabel(p.start, interval, lang)}</text>`
      : '';
    return html`${bar}${label}`;
  })}
</svg>
<figcaption>${summary}</figcaption>
</figure>
<details class="dl-data"><summary>${t('dl.chart.data')}</summary>
<table class="meta"><thead><tr><th scope="col">${t(`dl.interval.${interval}.col`)}</th><th scope="col" class="num">${t('dl.col.downloads')}</th></tr></thead>
<tbody>${points.map((p, i) => html`<tr><td>${interval === 'week' ? t('dl.week.from', { date: bucketLabel(p.start, 'day', lang, true) }) : bucketLabel(p.start, interval, lang, true)}</td><td class="num">${number(values[i], lang)}</td></tr>`)}</tbody>
</table></details>`;
}

function filesTable(body, { t, lang }) {
  const rows = rowsOf(body);
  if (!rows.length) {
    return html`<p class="empty">${t('dl.none')}</p>`;
  }
  const total = rows.reduce((s, r) => s + downloadsOf(r), 0);
  return html`<div class="dl-scroll"><table class="meta dl-table dl-files">
<colgroup><col class="dl-col-file"><col class="dl-col-format"><col class="dl-col-num"></colgroup>
<thead><tr><th scope="col">${t('dl.col.file')}</th><th scope="col">${t('dl.col.format')}</th><th scope="col" class="num">${t('dl.col.downloads')}</th></tr></thead>
<tbody>${rows.map((r) => {
    const file = fileLabel(r, t);
    return html`<tr><td><span class="dl-cut" title="${file.text}">${file.content}</span></td><td>${r.bitstream?.format ?? ''}</td><td class="num">${number(downloadsOf(r), lang)}</td></tr>`;
  })}</tbody>
<tfoot><tr><th scope="row" colspan="2">${t('dl.total', { files: number(rows.length, lang) })}</th><td class="num">${number(total, lang)}</td></tr></tfoot>
</table></div>`;
}

function presets(ctx, id, p) {
  const { t } = ctx;
  return html`<nav class="dl-presets" aria-label="${t('dl.presets')}"><ul>
${RANGES.map((r) => html`<li><a class="button ${r === p.range ? '' : 'secondary'}" href="/statistics/downloads/items/${id}?range=${r}"${r === p.range ? raw(' aria-current="true"') : ''}>${t(`dl.range.${r}`)}</a></li>`)}
</ul></nav>
<form method="get" action="/statistics/downloads/items/${id}" class="dl-form">
<div class="ui-field"><label for="dl-start">${t('dl.from')}</label><input type="date" id="dl-start" name="startDate" value="${p.startDate}" required></div>
<div class="ui-field"><label for="dl-end">${t('dl.to')}</label><input type="date" id="dl-end" name="endDate" value="${p.endDate}" required></div>
<p class="dl-submit"><button type="submit" class="button">${t('dl.show')}</button></p>
</form>`;
}

async function itemPage(ctx) {
  await ctx.requireFeature(ADMIN);
  const { t, lang } = ctx;
  const id = ctx.params.id;
  if (!isUuid(id)) {
    ctx.fail(404);
  }
  const item = await ctx.api.get(`/api/core/items/${id}`);
  if (!item.ok) {
    ctx.fail(404);
  }
  const name = item.body.name || meta(item.body, 'dc.title') || id;
  const p = itemParams(ctx.query);
  const ask = (q) => ctx.api.get(`${ENDPOINT}?${downloadsQuery(q)}`);
  if (p.range === 'all') {
    // since the start: the item's first counted download, or when it came into the repository
    const first = await ask({ startDate: EARLIEST, endDate: p.endDate, scope: id });
    if (first.status === 401 || first.status === 403) {
      ctx.fail(403);
    }
    const accessioned = meta(item.body, 'dc.date.accessioned').slice(0, 10);
    p.startDate = [first.ok ? first.body?.firstDownload : null, accessioned].find((d) => validDate(d) && d <= p.endDate) ?? p.endDate;
  }
  const interval = chooseInterval(p.startDate, p.endDate);
  const q = { startDate: p.startDate, endDate: p.endDate, scope: id, interval };
  const answer = await ask(q);
  let result;
  if (answer.ok) {
    const exportQuery = downloadsQuery(q, 'FORMAT', lang);
    result = html`<p class="dl-period">${t('dl.period', { from: dateLabel(p.startDate, lang), to: dateLabel(p.endDate, lang) })}</p>
${chart(answer.body?.series, interval, ctx, p)}
<h2>${t('dl.item.files')}</h2>
<p class="dl-export">${FORMATS.map((f) => html`<a class="button secondary" href="${EXPORT_PATH}?${exportQuery.replace('FORMAT', f)}" download>${t(`dl.export.${f}`)}</a> `)}</p>
${filesTable(answer.body, ctx)}`;
  } else if (answer.status === 401 || answer.status === 403) {
    ctx.fail(403);
  } else {
    result = html`<p class="empty" role="alert">${t('dl.error.backend')}</p>`;
  }
  const title = t('dl.item.title');
  return {
    title: `${title}: ${name}`,
    head: html`<meta name="robots" content="noindex">`,
    body: html`${ctx.c.breadcrumbs([{ href: '/statistics', label: t('stats.title') }, { href: '/statistics/downloads', label: t('dl.title') }, { label: name }])}
<h1>${title}: ${name}</h1>
<p class="dl-intro"><a href="${dsoUrl(item.body)}">${t('dl.open')}</a> · <a href="/statistics/items/${id}">${t('dl.item.views')}</a></p>
${p.error ? html`<p class="dl-error" role="alert">${t('dl.error.invalid')}</p>` : ''}
${presets(ctx, id, p)}
${result}`,
  };
}

export const messages = {
  en: {
    'dl.item.title': 'Downloads over time', 'dl.item.link': 'Downloads over time', 'dl.item.files': 'Files in this period',
    'dl.item.views': 'Views statistics',
    'dl.presets': 'Period', 'dl.range.1m': 'Last month', 'dl.range.3m': '3 months', 'dl.range.6m': 'Half a year',
    'dl.range.1y': 'Year', 'dl.range.all': 'Since the start',
    'dl.chart.title': 'File downloads of the item', 'dl.chart.data': 'Chart data',
    'dl.chart.summary': '{from} – {to}: {total} downloads in all, by {unit}; the most, {max}, in {when}.',
    'dl.interval.day': 'day', 'dl.interval.week': 'week', 'dl.interval.month': 'month', 'dl.interval.year': 'year',
    'dl.interval.day.col': 'Day', 'dl.interval.week.col': 'Week', 'dl.interval.month.col': 'Month', 'dl.interval.year.col': 'Year',
    'dl.week.from': 'from {date}',
  },
  pl: {
    'dl.item.title': 'Pobrania w czasie', 'dl.item.link': 'Pobrania w czasie', 'dl.item.files': 'Pliki w tym okresie',
    'dl.item.views': 'Statystyki wyświetleń',
    'dl.presets': 'Okres', 'dl.range.1m': 'Ostatni miesiąc', 'dl.range.3m': '3 miesiące', 'dl.range.6m': 'Pół roku',
    'dl.range.1y': 'Rok', 'dl.range.all': 'Od początku',
    'dl.chart.title': 'Pobrania plików pozycji', 'dl.chart.data': 'Dane wykresu',
    'dl.chart.summary': '{from} – {to}: razem {total} pobrań, w podziale na {unit}; najwięcej, {max}, w okresie: {when}.',
    'dl.interval.day': 'dni', 'dl.interval.week': 'tygodnie', 'dl.interval.month': 'miesiące', 'dl.interval.year': 'lata',
    'dl.interval.day.col': 'Dzień', 'dl.interval.week.col': 'Tydzień', 'dl.interval.month.col': 'Miesiąc', 'dl.interval.year.col': 'Rok',
    'dl.week.from': 'od {date}',
  },
};

/** Registers the item page; called from the statistics plugin (after downloads.mjs). */
export function registerItemDownloads(app) {
  app.messages(messages);
  app.route('/statistics/downloads/items/:id', itemPage, { cache: false });
}
