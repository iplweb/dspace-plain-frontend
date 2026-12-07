// Usage statistics.
//  - /statistics, /statistics/items/:id, /statistics/communities/:id, /statistics/collections/:id:
//    the usage reports DSpace offers for the object (one REST request), shown
//    only when anonymous visitors may see them (canViewUsageStatistics).
//  - View events: pages of items, communities and collections carry a
//    <meta name="ungular-view">; a small script posts it to /_ungular/view, and the
//    server forwards it to DSpace /api/statistics/viewevents (with the CSRF
//    token DSpace requires). Only real browsers run the script, cached pages
//    are counted too.

import { list } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { isUuid } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { readBody, sendJson } from '../common/rest.mjs';

const KINDS = { items: 'item', communities: 'community', collections: 'collection' };
const MAX_BODY = 2048;

/** Whether anonymous visitors may see the repository-wide statistics (shared, cached). */
async function siteAllowed(ctx) {
  const sites = await ctx.api.get('/api/core/sites', ctx.shared);
  const site = list(sites.body, 'sites')[0];
  if (!site) {
    return false;
  }
  const uri = encodeURIComponent(ctx.api.objectUri(`/core/sites/${site.uuid}`));
  const r = await ctx.api.get(`/api/authz/authorizations/search/object?uri=${uri}&feature=canViewUsageStatistics`, ctx.shared);
  return (r.body?.page?.totalElements ?? 0) > 0;
}



function bars(points, t) {
  const max = Math.max(1, ...points.map((p) => p.values.views ?? 0));
  return html`<div class="stat-bars">${points.map((p) => html`<div class="stat-bar"><span class="label">${p.label}</span>
<span class="track"><span class="fill" style="width:${((p.values.views ?? 0) / max * 100).toFixed(1)}%"></span></span>
<span class="value">${p.values.views ?? 0}</span></div>`)}</div>${points.length ? '' : html`<p class="empty">${t('stats.none')}</p>`}`;
}

function table(points, t) {
  if (!points.length) {
    return html`<p class="empty">${t('stats.none')}</p>`;
  }
  return html`<table class="meta"><tbody>${points.map((p) => html`<tr><td>${p.label}</td><td class="num">${p.values.views ?? 0}</td></tr>`)}</tbody></table>`;
}

async function statisticsPage(ctx, kind, id) {
  const { t } = ctx;
  let objectPath;
  let name;
  if (kind === 'site') {
    const sites = await ctx.api.get('/api/core/sites', ctx.shared);
    const site = list(sites.body, 'sites')[0];
    objectPath = `/core/sites/${site.uuid}`;
    name = ctx.config.siteName;
  } else {
    if (!isUuid(id)) {
      ctx.fail(404);
    }
    objectPath = `/core/${Object.keys(KINDS).find((k) => KINDS[k] === kind)}/${id}`;
  }
  const uri = encodeURIComponent(ctx.api.objectUri(objectPath));
  const [allowed, reports, object] = await Promise.all([
    ctx.api.get(`/api/authz/authorizations/search/object?uri=${uri}&feature=canViewUsageStatistics`),
    ctx.api.get(`/api/statistics/usagereports/search/object?uri=${uri}`),
    kind === 'site' ? null : ctx.api.get(`/api${objectPath}`),
  ]);
  if (!(allowed.body?.page?.totalElements > 0)) {
    ctx.fail(403);
  }
  if (object && !object.ok) {
    ctx.fail(404);
  }
  name ??= object.body.name;
  const sections = list(reports.body, 'usagereports').map((r) => {
    const type = r['report-type'];
    const body = type === 'TotalVisitsPerMonth' ? bars(r.points, t) : table(r.points, t);
    return html`<section class="report"><h2>${t(`stats.${type}`)}</h2>${body}</section>`;
  });
  const back = kind === 'site' ? '/' : `/${Object.keys(KINDS).find((k) => KINDS[k] === kind)}/${id}`;
  return {
    title: `${t('stats.title')}: ${name}`,
    head: html`<meta name="robots" content="noindex">`,
    body: html`${ctx.c.breadcrumbs([{ href: kind === 'item' ? `/items/${id}` : back, label: name }, { label: t('stats.title') }])}
<h1>${t('stats.title')}: ${name}</h1><div class="reports">${sections}</div>`,
  };
}

export default {
  name: 'statistics',
  setup(app) {
    useAngularMessages(app);
    app.style(new URL('./statistics.css', import.meta.url));
    app.script(new URL('./beacon.js', import.meta.url));
    app.messages({
      en: {
        'stats.title': 'Statistics', 'stats.link': 'View usage statistics', 'stats.none': 'No data yet.',
        'stats.TotalVisits': 'Total visits', 'stats.TotalVisitsPerMonth': 'Visits per month',
        'stats.TotalDownloads': 'File downloads', 'stats.TopCountries': 'Top countries', 'stats.TopCities': 'Top cities',
      },
      pl: {
        'stats.title': 'Statystyki', 'stats.link': 'Statystyki wyświetleń', 'stats.none': 'Brak danych.',
        'stats.TotalVisits': 'Wyświetlenia', 'stats.TotalVisitsPerMonth': 'Wyświetlenia w miesiącach',
        'stats.TotalDownloads': 'Pobrania plików', 'stats.TopCountries': 'Kraje', 'stats.TopCities': 'Miasta',
      },
    });

    app.route('/statistics', (ctx) => statisticsPage(ctx, 'site'));
    app.route('/statistics/:kind/:id', (ctx) => {
      const kind = KINDS[ctx.params.kind];
      if (!kind) {
        ctx.fail(404);
      }
      return statisticsPage(ctx, kind, ctx.params.id);
    });

    app.route('/statistics/entities/:type/:id', (ctx) => statisticsPage(ctx, 'item', ctx.params.id));

    // "Statistics" in the main menu, as in Angular: the statistics of the
    // object on the page, else of the whole repository
    app.component('document', async (ctx, page, next) => {
      ctx.ungularStats = { allowed: await siteAllowed(ctx), page };
      return next(ctx, page);
    });
    app.slot('header.nav', (ctx) => {
      if (!ctx.ungularStats?.allowed) {
        return '';
      }
      const dso = ctx.ungularStats.page?.item ?? ctx.ungularStats.page?.dso;
      const href = dso ? `/statistics/${{ item: 'items', community: 'communities', collection: 'collections' }[dso.type]}/${dso.uuid}` : '/statistics';
      return html`<a href="${href}">${ctx.t('ng:menu.section.statistics')}</a>`;
    });
    app.slot('head', (ctx, page) => {
      const dso = page.item ?? page.dso;
      return dso ? html`<meta name="ungular-view" content="${dso.type}:${dso.uuid}">` : '';
    });

    app.endpoint('POST', '/_ungular/view', async (req, res, ctx) => {
      let event;
      try {
        event = JSON.parse(await readBody(req, MAX_BODY));
      } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof RangeError)) {
          throw error;
        }
        res.writeHead(400).end();
        return;
      }
      if (!['item', 'community', 'collection'].includes(event.type) || !isUuid(event.id)) {
        res.writeHead(400).end();
        return;
      }
      const answer = await sendJson(ctx, req, 'POST', '/api/statistics/viewevents', {
        targetId: event.id, targetType: event.type, referrer: String(event.referrer ?? '').slice(0, 500),
      }, { headers: { Referer: String(event.referrer ?? '').slice(0, 500) } });
      res.writeHead(answer.ok ? 204 : 502, { 'Cache-Control': 'no-store' });
      res.end();
    });
  },
};
