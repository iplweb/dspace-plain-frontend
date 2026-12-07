// COAR Notify dashboard (dspace-angular admin/admin-notify-dashboard):
// metrics (counts of discovery configurations) and the inbound / outbound
// message logs, with the message detail and "reprocess".

import { html } from '../../src/core/html.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import { tOr, tokenField } from '../admin-common/lib.mjs';

export const DASHBOARD = '/admin/notify-dashboard';

/** Angular's default notifyMetrics (src/config/default-app-config.ts). */
export const METRICS = [
  {
    title: 'admin-notify-dashboard.received-ldn',
    boxes: [
      ['NOTIFY.incoming.accepted', '#B8DAFF'], ['NOTIFY.incoming.processed', '#D4EDDA'],
      ['NOTIFY.incoming.failure', '#FDBBC7'], ['NOTIFY.incoming.untrusted', '#FDBBC7'],
      ['NOTIFY.incoming.involvedItems', '#43515F'],
    ],
  },
  {
    title: 'admin-notify-dashboard.generated-ldn',
    boxes: [
      ['NOTIFY.outgoing.delivered', '#D4EDDA'], ['NOTIFY.outgoing.queued', '#B8DAFF'],
      ['NOTIFY.outgoing.queued_for_retry', '#FDEEBB'], ['NOTIFY.outgoing.failure', '#FDBBC7'],
      ['NOTIFY.outgoing.involvedItems', '#43515F'],
    ],
  },
];

const REPROCESS = ['QUEUE_STATUS_UNTRUSTED', 'QUEUE_STATUS_UNTRUSTED_IP', 'QUEUE_STATUS_FAILED', 'QUEUE_STATUS_UNMAPPED_ACTION'];
const DETAIL_KEYS = ['type', 'id', 'coarNotifyType', 'activityStreamType', 'inReplyTo', 'queueAttempts',
  'queueLastStartTime', 'queueStatusLabel', 'queueTimeout'];
const LOG_SIZE = 10;

function tabs(ctx, current) {
  const { t } = ctx;
  return ctx.c.uiTabs([
    { href: DASHBOARD, label: t('ng:admin-notify-dashboard.metrics'), current: current === 'metrics' },
    { href: `${DASHBOARD}/inbound?view=table`, label: t('ng:admin.notify.dashboard.inbound-logs'), current: current === 'inbound' },
    { href: `${DASHBOARD}/outbound?view=table`, label: t('ng:admin.notify.dashboard.outbound-logs'), current: current === 'outbound' },
  ], { label: t('ng:admin-notify-dashboard.title') });
}

function header(ctx, current) {
  const { t } = ctx;
  return html`${ctx.c.breadcrumbs([{ label: t('ng:admin.notify.dashboard.breadcrumbs') }])}
<h1>${t('ng:admin-notify-dashboard.title')}</h1>
<p>${t('ng:admin-notify-dashboard.description')}</p>
${tabs(ctx, current)}`;
}

/** Dark boxes get light text (the "involved items" colour). */
function textColour(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum < 128 ? '#fff' : '#212529';
}

async function metricsPage(ctx) {
  const { t } = ctx;
  const configs = METRICS.flatMap((row) => row.boxes.map(([cfg]) => cfg));
  const counts = new Map(await Promise.all(configs.map(async (cfg) => {
    const r = await ctx.api.get(`/api/discover/search/objects?configuration=${encodeURIComponent(cfg)}&size=1`);
    return [cfg, r.ok ? (r.body?._embedded?.searchResult?.page?.totalElements ?? 0) : null];
  })));
  const href = (cfg) => (cfg.endsWith('involvedItems')
    ? `/admin/search?configuration=${encodeURIComponent(cfg)}&view=list`
    : `${DASHBOARD}/${cfg.startsWith('NOTIFY.incoming') ? 'inbound' : 'outbound'}?configuration=${encodeURIComponent(cfg)}&view=table`);
  return {
    title: t('ng:admin-notify-dashboard.title'),
    body: html`${header(ctx, 'metrics')}
${METRICS.map((row) => html`<h2>${t(`ng:${row.title}`)}</h2>
<div class="notify-boxes">${row.boxes.map(([cfg, colour]) => html`<a class="notify-box" href="${href(cfg)}" style="background:${colour};color:${textColour(colour)}" title="${t(`ng:admin-notify-dashboard.${cfg}.description`)}">
<span class="count">${counts.get(cfg) ?? '–'}</span><span class="label">${t(`ng:admin-notify-dashboard.${cfg}`)}</span></a>`)}</div>`)}`,
  };
}

/** "yyyy/MM/d hh:mm:ss" as Angular's date pipe pattern of the logs table. */
function logDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    return String(value);
  }
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${d.getDate()} ${p(d.getHours() % 12 || 12)}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function detailValue(ctx, key, value) {
  if (value === null || value === undefined || value === '') {
    return 'n/a';
  }
  if (key === 'queueLastStartTime' || key === 'queueTimeout') {
    return logDate(value);
  }
  return tOr(ctx, `ng:notify-detail-modal.${value}`, String(value));
}

function messageDetail(ctx, m) {
  const { t } = ctx;
  let pretty = m.message ?? '';
  if (typeof pretty === 'string' && pretty) {
    try {
      pretty = JSON.stringify(JSON.parse(pretty), null, 2);
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
      // not JSON: shown as it is
    }
  } else if (typeof pretty === 'object') {
    pretty = JSON.stringify(pretty, null, 2);
  }
  return html`<details><summary>${t('ng:notify-message-result.detail')}</summary>
<h3>${t('ng:notify-message-modal.title')}</h3>
<dl class="admin-dl">${DETAIL_KEYS.map((k) => html`<dt>${tOr(ctx, `ng:${k}.notify-detail-modal`, k)}</dt><dd>${detailValue(ctx, k, m[k])}</dd>`)}</dl>
${pretty ? html`<details><summary>${t('ng:notify-message-modal.show-message')}</summary><pre class="admin-log">${pretty}</pre></details>` : ''}
</details>`;
}

async function logsPage(ctx, direction) {
  const { t } = ctx;
  const defaultCfg = direction === 'inbound' ? 'NOTIFY.incoming' : 'NOTIFY.outgoing';
  const asked = ctx.query.get('configuration') ?? '';
  const cfg = asked.startsWith(`${defaultCfg}`) && /^[\w.]+$/.test(asked) ? asked : defaultCfg;
  const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
  const params = new URLSearchParams({ configuration: cfg, page: String(page), size: String(LOG_SIZE) });
  for (const [key, value] of ctx.query.entries()) {
    if (key.startsWith('f.')) {
      params.append(key, value);
    }
  }
  const r = await ctx.api.get(`/api/discover/search/objects?${params}`);
  const result = r.body?._embedded?.searchResult;
  const messages = (result?._embedded?.objects ?? []).map((o) => o._embedded?.indexableObject).filter(Boolean);
  const facets = r.body?._embedded?.facets ?? [];
  // the names Angular looks up for each row (one request per distinct object)
  const itemIds = [...new Set(messages.map((m) => m.object || m.context).filter(Boolean))];
  const serviceIds = [...new Set(messages.map((m) => m.target || m.origin).filter((v) => v !== null && v !== undefined && v !== ''))];
  const [items, services] = await Promise.all([
    Promise.all(itemIds.map(async (id) => {
      const x = await ctx.api.get(`/api/core/items/${encodeURIComponent(id)}`);
      return [id, x.ok ? x.body.name : null];
    })),
    Promise.all(serviceIds.map(async (id) => {
      const x = await ctx.api.get(`/api/ldn/ldnservices/${encodeURIComponent(id)}`);
      return [String(id), x.ok ? x.body.name : null];
    })),
  ]).then(([a, b]) => [new Map(a), new Map(b)]);
  const applied = [...ctx.query.entries()].filter(([k]) => k.startsWith('f.'));
  const here = ctx.url.pathname + ctx.url.search;
  const heading = t(direction === 'inbound' ? 'ng:admin.notify.dashboard.inbound' : 'ng:admin.notify.dashboard.outbound');
  return {
    title: t('ng:admin-notify-dashboard.title'),
    body: html`${header(ctx, direction)}
<h2>${heading}</h2>
${cfg !== defaultCfg ? html`<p><a class="badge" href="${withQuery(ctx.url, { configuration: null, page: null })}" title="${t('ng:admin.notify.dashboard.filter')}">${t(`ng:admin-notify-logs.${cfg}`)} ×</a></p>` : ''}
${applied.length ? html`<p>${t('ng:admin.notify.dashboard.filter')} ${applied.map(([k, v]) => {
    const rest = new URLSearchParams(ctx.url.search);
    const keep = rest.getAll(k).filter((x) => x !== v);
    rest.delete(k);
    keep.forEach((x) => rest.append(k, x));
    rest.delete('page');
    return html`<a class="badge" href="${ctx.url.pathname}?${rest}">${k.slice(2)}: ${v.replace(/,(equals|query|authority)$/, '')} ×</a> `;
  })}</p>` : ''}
${r.ok ? '' : html`<div class="admin-alert danger" role="alert">${r.error.formMessage(t)}</div>`}
<div class="side-main">
${facets.length ? html`<aside>${facets.map((f) => (f._embedded?.values?.length ? html`<details open><summary>${tOr(ctx, `ng:search.filters.filter.${f.name}.head`, f.name)}</summary><ul>
${f._embedded.values.map((v) => html`<li><a href="${withQuery(ctx.url, { [`f.${f.name}`]: [...ctx.query.getAll(`f.${f.name}`), `${v.authorityKey ?? v.label},${v.authorityKey ? 'authority' : 'equals'}`], page: null })}">${tOr(ctx, `ng:notify-detail-modal.${v.label}`, v.label)}</a> <span class="muted">${v.count}</span></li>`)}</ul></details>` : ''))}</aside>` : ''}
<div>${ctx.c.uiTable({
    columns: [
      { key: 'ts', label: t('ng:notify-message-result.timestamp'), render: (m) => (m.queueLastStartTime ? logDate(m.queueLastStartTime) : 'n/a') },
      {
        key: 'item',
        label: t('ng:notify-message-result.repositoryItem'),
        render: (m) => {
          const name = items.get(m.object || m.context);
          return name ? html`<a href="/items/${m.context || m.object}">${name}</a>` : 'n/a';
        },
      },
      { key: 'svc', label: t('ng:notify-message-result.ldnService'), render: (m) => services.get(String(m.target || m.origin)) ?? 'n/a' },
      { key: 'type', label: t('ng:notify-message-result.type'), render: (m) => m.activityStreamType ?? '' },
      { key: 'status', label: t('ng:notify-message-result.status'), render: (m) => tOr(ctx, `ng:notify-detail-modal.${m.queueStatusLabel}`, m.queueStatusLabel ?? '') },
      {
        key: 'action',
        label: t('ng:notify-message-result.action'),
        render: (m) => html`${messageDetail(ctx, m)}${REPROCESS.includes(m.queueStatusLabel) ? html`<form method="post" class="inline-form">${tokenField(ctx)}
<input type="hidden" name="id" value="${m.id}"><input type="hidden" name="next" value="${here}">
<button type="submit" class="button small">${t('ng:notify-message-result.reprocess')}</button></form>` : ''}`,
      },
    ],
    rows: messages,
    page: result?.page ? { ...result.page, size: LOG_SIZE } : undefined,
  })}</div></div>`,
  };
}

/** "Reprocess": POST to the message's enqueueretry link (no body). */
async function reprocess(ctx) {
  const form = await ctx.readForm();
  const id = form.get('id') ?? '';
  if (!/^[\w:.@-]+$/.test(id)) {
    ctx.fail(400);
  }
  const r = await ctx.api.post(`/api/ldn/messages/${encodeURIComponent(id).replace(/%3A/gi, ':')}/enqueueretry`, undefined);
  if (!r.ok) {
    ctx.flash(r.error.formMessage(ctx.t), 'error'); // Angular shows nothing; a failure should not pass silently
  }
  const next = form.get('next') ?? '';
  ctx.redirect(next.startsWith(DASHBOARD) ? next : DASHBOARD);
}

export function registerDashboard(app, guard) {
  app.route(DASHBOARD, async (ctx) => {
    await guard(ctx);
    return metricsPage(ctx);
  }, { cache: false });
  for (const direction of ['inbound', 'outbound']) {
    app.route(`${DASHBOARD}/${direction}`, async (ctx) => {
      await guard(ctx);
      return ctx.req.method === 'POST' ? reprocess(ctx) : logsPage(ctx, direction);
    }, { methods: ['POST'], cache: false });
  }
}
