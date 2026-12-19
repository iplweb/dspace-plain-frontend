// Audit log (DSpace 10), as dspace-angular 10.1's audit-page:
//   /auditlogs                               all events (GET /api/system/auditevents)
//   /items|collections|communities/<uuid>/auditlogs   events of one object
//                                            (GET /api/system/auditevents/search/findByObject)
// Ten events per page, newest first, the EPerson embedded. Angular expands a
// row's details with a click; here they are a <details> under the event type.

import { html } from '../../src/core/html.mjs';
import { dsoUrl } from '../../src/layout/util.mjs';
import {
  ADMIN, adminHeader, embeddedList, pageOf, uuidParam,
} from '../admin-common/lib.mjs';

const SIZE = 10;
const TYPES = { items: 'item', collections: 'collection', communities: 'community' };

/** "yyyy-MM-dd HH:mm:ss" in UTC, as Angular's date pipe with dateFormat and 'UTC'. */
export function utcStamp(value) {
  if (!value) {
    return '';
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString().replace('T', ' ').slice(0, 19);
}

function personName(audit) {
  const p = audit._embedded?.eperson;
  if (!p) {
    return 'n/a';
  }
  const first = p.metadata?.['eperson.firstname']?.[0]?.value ?? '';
  const last = p.metadata?.['eperson.lastname']?.[0]?.value ?? '';
  return `${first} ${last}`.trim() || p.email || p.name || 'n/a';
}

function hasDetails(a) {
  return Boolean(a.metadataField || a.value || a.authority || a.checksum
    || (a.confidence !== null && a.confidence !== undefined) || (a.place !== null && a.place !== undefined));
}

function details(ctx, a) {
  const { t } = ctx;
  const row = (key, value) => (value === null || value === undefined || value === ''
    ? '' : html`<div><small><strong>${t(`ng:audit.detail.metadata.${key}`)}</strong> ${value}</small></div>`);
  return html`${row('field', a.metadataField ? a.metadataField.replace(/_/g, '.') : '')}${row('value', a.value)}${row('authority', a.authority)}${row('confidence', a.confidence)}${row('place', a.place)}${row('action', a.action)}${row('checksum', a.checksum)}`;
}

/** Route of a DSO found by UUID + /auditlogs (Angular: getDSORoute + auditPath), or null. */
async function auditRoutes(ctx, uuids) {
  const unique = [...new Set(uuids.filter(Boolean))];
  const found = await Promise.all(unique.map((u) => ctx.api.get(`/api/dso/find?uuid=${encodeURIComponent(u)}`)));
  const routes = new Map();
  unique.forEach((u, i) => {
    const dso = found[i].ok ? found[i].body : null;
    if (dso?.type === 'item' || dso?.type === 'collection' || dso?.type === 'community') {
      routes.set(u, `/${dso.type === 'community' ? 'communities' : `${dso.type}s`}/${dso.uuid}/auditlogs`);
    }
  });
  return routes;
}

function auditTable(ctx, body, { overview, routes, others }) {
  const { t } = ctx;
  const audits = embeddedList(body);
  const page = pageOf(body, SIZE);
  if (!page.totalElements) {
    return html`<div>${t('ng:audit.data.not-found')}</div>`;
  }
  const link = (uuid) => {
    if (!uuid) {
      return '';
    }
    const route = routes?.get(uuid);
    return route ? html`<a href="${route}">${uuid}</a>` : html`<span>${uuid}</span>`;
  };
  return html`<div class="ui-table-wrap"><table class="ui-table audit-table">
<thead><tr><th scope="col">${t('ng:audit.overview.table.entityType')}</th><th scope="col">${t('ng:audit.overview.table.eperson')}</th>
<th scope="col">${t('ng:audit.overview.table.timestamp')}</th>
${overview ? html`<th scope="col">${t('ng:audit.overview.table.subjectUUID')}</th><th scope="col">${t('ng:audit.overview.table.subjectType')}</th>
<th scope="col">${t('ng:audit.overview.table.objectUUID')}</th><th scope="col">${t('ng:audit.overview.table.objectType')}</th>`
    : html`<th scope="col">${t('ng:audit.overview.table.other')}</th>`}</tr></thead>
<tbody>${audits.map((a) => {
    const other = others?.get(a.id);
    // Angular fills the subject columns with the object fields and vice versa (as here)
    return html`<tr><td>${hasDetails(a) ? html`<details class="audit-details"><summary>${a.eventType}</summary>${details(ctx, a)}</details>` : a.eventType}</td>
<td>${personName(a)}</td><td>${utcStamp(a.timeStamp)}</td>
${overview ? html`<td>${link(a.objectUUID)}</td><td>${a.objectType ?? ''}</td><td>${link(a.subjectUUID)}</td><td>${a.subjectType ?? ''}</td>`
    : html`<td>${other ? html`${other.name} <em>(${other.type})</em>` : t('ng:audit.data.self')}</td>`}</tr>`;
  })}</tbody></table></div>
${page.totalPages > 1 ? ctx.c.pagination({ page: page.number, totalPages: page.totalPages }) : ''}`;
}

function pageNumber(ctx) {
  return Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
}

async function overviewPage(ctx) {
  await ctx.requireFeature(ADMIN);
  const { t } = ctx;
  const r = await ctx.api.get(`/api/system/auditevents?page=${pageNumber(ctx)}&size=${SIZE}&sort=timeStamp,DESC&embed=eperson`);
  const body = r.ok ? r.body : null;
  const routes = body ? await auditRoutes(ctx, embeddedList(body).flatMap((a) => [a.objectUUID, a.subjectUUID])) : null;
  return {
    title: t('ng:audit.overview.title'),
    body: html`${adminHeader(ctx, t('ng:audit.overview.title'))}
${body ? auditTable(ctx, body, { overview: true, routes }) : html`<div>${t('ng:audit.data.not-found')}</div>`}`,
  };
}

/** The other DSO of an event, as AuditDataService.getOtherObject (null: the object itself). */
async function otherObjects(ctx, audits, objectId) {
  const out = new Map();
  await Promise.all(audits.map(async (a) => {
    if (a.objectUUID === null || a.objectUUID === undefined) {
      return;
    }
    let href = null;
    if (objectId === a.objectUUID) {
      href = a._links?.subject?.href;
    } else if (objectId === a.subjectUUID) {
      href = a._links?.object?.href;
    }
    if (!href) {
      return;
    }
    const r = await ctx.api.get(href.replace(ctx.api.publicRest, ctx.api.rest));
    if (r.ok && r.body) {
      out.set(a.id, r.body);
    }
  }));
  return out;
}

async function objectPage(ctx, kind) {
  await ctx.requireFeature(ADMIN);
  const { t } = ctx;
  const uuid = uuidParam(ctx, 'uuid');
  const found = await ctx.api.get(`/api/core/${kind}/${uuid}`);
  if (!found.ok) {
    ctx.fail(found.status === 404 ? 404 : 403);
  }
  const dso = found.body;
  const r = await ctx.api.get(`/api/system/auditevents/search/findByObject?object=${uuid}&page=${pageNumber(ctx)}&size=${SIZE}&sort=timeStamp,DESC&embed=eperson`);
  const audits = r.ok ? embeddedList(r.body) : [];
  const others = r.ok ? await otherObjects(ctx, audits, uuid) : null;
  const objectRoute = dsoUrl({ ...dso, type: TYPES[kind] });
  return {
    title: t('ng:audit.object.overview.title'),
    body: html`${ctx.c.breadcrumbs([{ href: objectRoute, label: dso.name }, { label: t('ng:audit.object.breadcrumbs') }])}
<h1>${t('ng:audit.object.overview.title')}</h1>
<p class="audit-object">${t('ng:audit.object.logs.label')} <a href="${objectRoute}">${dso.name}</a></p>
${r.ok ? auditTable(ctx, r.body, { overview: false, others }) : html`<div>${t('ng:audit.data.not-found')}</div>`}
<p><a class="button secondary" href="${objectRoute}"><span aria-hidden="true">←</span> ${t('ng:audit.object.back')}</a></p>
${r.status === 404 ? html`<h2>${t('ng:audit.object.overview.disabled.message')}</h2>` : ''}`,
  };
}

export function registerAudit(app) {
  app.route('/auditlogs', overviewPage, { cache: false });
  for (const kind of Object.keys(TYPES)) {
    app.route(`/${kind}/:uuid/auditlogs`, (ctx) => objectPage(ctx, kind), { cache: false });
  }
  app.menu('admin', { id: 'audit', href: '/auditlogs' });
}
