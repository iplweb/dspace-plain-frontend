// Usage statistics, as in dspace-angular 10.1.
//  - /statistics, /statistics/items/:id, /statistics/entities/:type/:id,
//    /statistics/communities/:id, /statistics/collections/:id: the usage
//    reports DSpace offers for the object (one REST request). The pages are
//    guarded as Angular's statisticsAdministratorGuard: canViewUsageStatistics
//    on the Site, asked with the visitor's session (anonymous visitors without
//    it go to the login page, logged-in users without it get 403). Reports
//    REST refuses for the object show "No data available", as in Angular.
//  - "Statistics" in the main menu (Angular's StatisticsMenuProvider): the
//    statistics of the object on the page, else of the repository, shown
//    when canViewUsageStatistics is granted on that object. Anonymous
//    visitors share the answer (cached pages); a logged-in user's own
//    authorizations decide for them (their pages are never cached).
//  - View events: pages of items, communities and collections carry a
//    <meta name="plain-view">; a small script posts it to /_plain/view, and the
//    server forwards it to DSpace /api/statistics/viewevents (with the CSRF
//    token DSpace requires). Only real browsers run the script, cached pages
//    are counted too.
//  - Search events: the results of /search carry data-search-event (Angular's
//    trackSearch); the same script posts it to /_plain/search-event once for
//    every search shown (page load, live search, back/forward) and once more
//    with clickedObject when a result is opened; forwarded to DSpace
//    /api/statistics/searchevents.

import { list } from '../../src/core/api.mjs';
import { isAuthorized, siteUuid } from '../../src/core/authz.mjs';
import { html } from '../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { readBody, sendJson } from '../common/rest.mjs';

const KINDS = { items: 'item', communities: 'community', collections: 'collection' };
const MAX_BODY = 2048;
const MAX_SEARCH_BODY = 16384;

const text = (value, max = 500) => (typeof value === 'string' ? value.slice(0, max) : undefined);
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);

/**
 * The search event a page posted (plugins/search: data-search-event), with
 * only the fields of Angular's StatisticsService.trackSearchEvent, or null
 * when it is not one.
 */
export function searchEventBody(event) {
  if (!event || typeof event !== 'object' || !event.page || typeof event.page !== 'object'
    || !event.sort || typeof event.sort !== 'object') {
    return null;
  }
  const body = {
    page: {
      size: count(event.page.size), totalElements: count(event.page.totalElements),
      totalPages: count(event.page.totalPages), number: count(event.page.number),
    },
    sort: { by: text(event.sort.by, 100) ?? 'score', order: text(event.sort.order, 4) === 'asc' ? 'asc' : 'desc' },
  };
  if (text(event.query, 1000)) {
    body.query = text(event.query, 1000);
  }
  if (text(event.configuration, 100)) {
    body.configuration = text(event.configuration, 100);
  }
  if (isUuid(event.scope ?? '')) {
    body.scope = event.scope;
  }
  if (Array.isArray(event.appliedFilters) && event.appliedFilters.length) {
    body.appliedFilters = event.appliedFilters.slice(0, 50).map((f) => ({
      filter: text(f?.filter, 100), operator: text(f?.operator, 20), value: text(f?.value), label: text(f?.label),
    }));
  }
  if (event.clickedObject !== undefined) {
    if (!isUuid(String(event.clickedObject))) {
      return null;
    }
    body.clickedObject = event.clickedObject;
  }
  return body;
}

const REST_PATHS = { item: 'items', community: 'communities', collection: 'collections' };

/** REST path of an object below /api ('/core/items/<uuid>'), or null for the Site. */
function restPath(dso) {
  return dso && REST_PATHS[dso.type] ? `/core/${REST_PATHS[dso.type]}/${dso.uuid}` : null;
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
  if (kind !== 'site' && !isUuid(id)) {
    ctx.fail(404);
  }
  const objectPath = kind === 'site' ? `/core/sites/${await siteUuid(ctx.publicApi, ctx.shared)}` : `/core/${REST_PATHS[kind]}/${id}`;
  const uri = encodeURIComponent(ctx.api.objectUri(objectPath));
  const [allowed, reports, object] = await Promise.all([
    // statisticsAdministratorGuard: canViewUsageStatistics on the Site, with the visitor's session
    isAuthorized(ctx, 'canViewUsageStatistics'),
    // UsageReportDataService.searchStatistics(uri): the reports of the object
    ctx.api.get(`/api/statistics/usagereports/search/object?uri=${uri}`),
    kind === 'site' ? null : ctx.api.get(`/api${objectPath}`),
  ]);
  if (!allowed) {
    ctx.requireLogin(); // anonymous: to the login page, as Angular's guard
    ctx.fail(403);
  }
  if (object && !object.ok) {
    ctx.fail(404);
  }
  const name = object ? object.body.name : ctx.config.siteName;
  const found = reports.ok ? list(reports.body, 'usagereports') : [];
  const sections = found.map((r) => {
    const type = r['report-type'];
    const body = type === 'TotalVisitsPerMonth' ? bars(r.points, t) : table(r.points, t);
    return html`<section class="report"><h2>${t(`stats.${type}`)}</h2>${body}</section>`;
  });
  const back = object ? dsoUrl(object.body) : '/';
  return {
    title: `${t('stats.title')}: ${name}`,
    head: html`<meta name="robots" content="noindex">`,
    body: html`${ctx.c.breadcrumbs([{ href: back, label: name }, { label: t('stats.title') }])}
<h1>${t('stats.title')}: ${name}</h1><div class="reports">${sections}</div>
${found.length ? '' : html`<p class="empty">${t('ng:statistics.page.no-data')}</p>`}`,
  };
}

export default {
  name: 'statistics',
  setup(app) {
    useAngularMessages(app);
    app.style(new URL('./statistics.css', import.meta.url));
    app.siteFeatures('canViewUsageStatistics'); // in the layout's one site-features request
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

    // "Statistics" in the main menu, as Angular's StatisticsMenuProvider:
    // isAuthorized(canViewUsageStatistics, <object on the page, else the Site>),
    // linking to /statistics + the object's route (getDSORoute)
    app.component('document', async (ctx, page, next) => {
      const dso = page?.item ?? page?.dso ?? null;
      const allowed = await isAuthorized(ctx, 'canViewUsageStatistics', restPath(dso));
      ctx.plainStats = { allowed, href: restPath(dso) ? `/statistics${dsoUrl(dso)}` : '/statistics' };
      return next(ctx, page);
    });
    app.slot('header.nav', (ctx) => (ctx.plainStats?.allowed
      ? html`<a href="${ctx.plainStats.href}">${ctx.t('ng:menu.section.statistics')}</a>` : ''));
    app.slot('head', (ctx, page) => {
      const dso = page.item ?? page.dso;
      return dso ? html`<meta name="plain-view" content="${dso.type}:${dso.uuid}">` : '';
    });

    app.endpoint('POST', '/_plain/view', async (req, res, ctx) => {
      ctx.checkOrigin(); // the page script's beacon: another site must not count views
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

    // Search events (Angular's trackSearch): beacon.js posts the event of the
    // search shown (data-search-event), forwarded to DSpace
    app.endpoint('POST', '/_plain/search-event', async (req, res, ctx) => {
      ctx.checkOrigin(); // the page script's beacon: another site must not count views
      let body;
      try {
        body = searchEventBody(JSON.parse(await readBody(req, MAX_SEARCH_BODY)));
      } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof RangeError)) {
          throw error;
        }
        body = null;
      }
      if (!body) {
        res.writeHead(400).end();
        return;
      }
      const answer = await sendJson(ctx, req, 'POST', '/api/statistics/searchevents', body);
      res.writeHead(answer.ok ? 204 : 502, { 'Cache-Control': 'no-store' });
      res.end();
    });
  },
};
