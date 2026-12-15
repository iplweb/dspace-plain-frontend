// Quality Assurance (dspace-angular notifications/qa and
// quality-assurance-notifications-pages): sources -> topics -> events, with
// accept / import / ignore / reject / undo and linking a suggested project.
//
// Angular mounts the pages twice: under /notifications/quality-assurance
// (any logged-in user; the REST API decides what they see) and under
// /admin/notifications/quality-assurance (site administrators).

import { handlesInternal } from '../../src/core/handles.mjs';
import { html } from '../../src/core/html.mjs';
import { confirmed, listParams } from '../../src/ui/forms.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import {
  ADMIN, embeddedList, pageOf, tokenField,
} from '../admin-common/lib.mjs';

export const QA_BASES = ['/notifications/quality-assurance', '/admin/notifications/quality-assurance'];

const PAGE_SIZES = [5, 10, 20, 40, 60];
const PROJECT_SEARCH_URL = { openaire: 'https://explore.openaire.eu/search/project?projectId=' };
const ACTIONS = {
  accept: 'ACCEPTED', import: 'ACCEPTED', ignore: 'DISCARDED', reject: 'REJECTED',
};

/** Angular's "dd/MM/yyyy hh:mm" (12-hour clock, as its date pipe pattern says). */
export function qaDate(value) {
  if (!value) {
    return '';
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    return String(value);
  }
  const p = (n) => String(n).padStart(2, '0');
  const h12 = d.getHours() % 12 || 12;
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(h12)}:${p(d.getMinutes())}`;
}

/**
 * A topic id ("openaire:ENRICH!MORE!PID[:targetUuid]") as Angular reads it:
 * shown with "/" for "!", split on ":" into source, topic name and target.
 */
export function parseTopic(id) {
  const show = String(id).replace(/!/g, '/');
  const parts = show.split(':');
  const targetId = parts.length > 2 ? parts.pop() : null;
  return {
    show, source: parts[0], name: parts[1] ?? '', targetId,
  };
}

async function guard(ctx, base) {
  ctx.requireLogin();
  if (base.startsWith('/admin/')) {
    await ctx.requireFeature(ADMIN);
  }
}

function sizeOf(ctx) {
  const asked = Number.parseInt(ctx.query.get('size') ?? '', 10);
  return PAGE_SIZES.includes(asked) ? asked : 10;
}

/** The page size choice of Angular's pagination gear, as a GET form. */
function sizeForm(ctx, size) {
  const keep = [...ctx.query.entries()].filter(([k]) => k !== 'size' && k !== 'page');
  return html`<form method="get" class="admin-search">${keep.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<label>${ctx.t('ng:pagination.results-per-page')} <select name="size" data-autosubmit>${PAGE_SIZES.map((n) => html`<option${n === size ? html` selected` : ''}>${n}</option>`)}</select></label>
<button type="submit" class="button secondary small">${ctx.t('admin.apply')}</button></form>`;
}

function errorAlert(ctx, r, key) {
  return r.ok ? '' : html`<div class="admin-alert danger" role="alert">${ctx.t(key)} ${r.error?.formMessage(ctx.t) ?? ''}</div>`;
}

async function itemTitleOf(ctx, uuid) {
  const r = await ctx.api.get(`/api/core/items/${encodeURIComponent(uuid)}`);
  return r.ok ? (r.body.metadata?.['dc.title']?.[0]?.value ?? r.body.name ?? uuid) : uuid;
}

// ---- sources -------------------------------------------------------------

async function sourcesPage(ctx, base) {
  const { t } = ctx;
  const size = sizeOf(ctx);
  const p = listParams(ctx.query, { size });
  if (!ctx.query.has('page') && !ctx.query.has('size')) {
    // Angular's resolver: exactly one source -> go straight to its topics
    const probe = await ctx.api.get('/api/integration/qualityassurancesources?page=0&size=5&sort=name,ASC');
    const all = embeddedList(probe.body);
    if (probe.ok && all.length === 1) {
      ctx.redirect(`${base}/${encodeURIComponent(all[0].id)}`, 302);
    }
  }
  const r = await ctx.api.get(`/api/integration/qualityassurancesources?page=${p.page}&size=${size}&sort=name,ASC`);
  const sources = embeddedList(r.body);
  return {
    title: t('ng:admin.notifications.source.breadcrumbs'),
    body: html`${ctx.c.breadcrumbs([{ label: t('ng:admin.notifications.source.breadcrumbs') }])}
<h1>${t('ng:quality-assurance.title')}</h1>
<div class="admin-alert info">${t('ng:quality-assurance.source.description')}</div>
<h2>${t('ng:quality-assurance.source')}</h2>
${errorAlert(ctx, r, 'ng:quality-assurance.source.error.service.retrieve')}
${sources.length > 0 ? sizeForm(ctx, size) : ''}
${ctx.c.uiTable({
    columns: [
      { key: 'id', label: t('ng:quality-assurance.table.source') },
      { key: 'lastEvent', label: t('ng:quality-assurance.table.last-event'), render: (s) => qaDate(s.lastEvent) },
      {
        key: 'actions',
        label: t('ng:quality-assurance.table.actions'),
        render: (s) => html`<a class="button small" href="${base}/${encodeURIComponent(s.id)}" title="${t('ng:quality-assurance.source-list.button.detail', { param: s.id })}">${t('ng:quality-assurance.source-list.button.detail', { param: s.id })} <span class="badge">${s.totalEvents ?? 0}</span></a>`,
      },
    ],
    rows: sources,
    page: pageOf(r.body, size),
    empty: t('ng:quality-assurance.noSource'),
  })}`,
  };
}

// ---- topics --------------------------------------------------------------

async function topicsPage(ctx, base) {
  const { t } = ctx;
  const sourceId = ctx.params.sourceId;
  const targetId = ctx.params.targetId ?? null;
  const size = sizeOf(ctx);
  const p = listParams(ctx.query, { size });
  const search = targetId
    ? `/api/integration/qualityassurancetopics/search/byTarget?source=${encodeURIComponent(sourceId)}&target=${encodeURIComponent(targetId)}`
    : `/api/integration/qualityassurancetopics/search/bySource?source=${encodeURIComponent(sourceId)}`;
  const r = await ctx.api.get(`${search}&page=${p.page}&size=${size}&sort=name,ASC`);
  const topics = embeddedList(r.body);
  if (r.ok && topics.length === 1 && (r.body.page?.totalElements ?? 1) === 1 && !ctx.query.has('page')) {
    // Angular: a single topic opens its events at once
    ctx.redirect(`${base}/${encodeURIComponent(sourceId)}/${encodeURIComponent(topics[0].id)}`, 302);
  }
  const targetTitle = targetId ? await itemTitleOf(ctx, targetId) : null;
  const title = t('ng:admin.quality-assurance.page.title');
  return {
    title,
    body: html`${ctx.c.breadcrumbs([{ href: base, label: t('ng:admin.notifications.source.breadcrumbs') }, { label: t('ng:admin.quality-assurance.breadcrumbs') }])}
<h1>${t('ng:quality-assurance.title')}</h1>
<div class="admin-alert info">${targetId
    ? html`${t('ng:quality-assurance.topics.description-with-target', { source: sourceId })} <a href="/items/${targetId}">${targetTitle}</a>`
    : t('ng:quality-assurance.topics.description', { source: sourceId })}</div>
<h2>${t('ng:quality-assurance.topics')}</h2>
${errorAlert(ctx, r, 'ng:quality-assurance.topic.error.service.retrieve')}
${topics.length > 0 ? sizeForm(ctx, size) : ''}
${ctx.c.uiTable({
    columns: [
      { key: 'name', label: t('ng:quality-assurance.table.topic') },
      { key: 'lastEvent', label: t('ng:quality-assurance.table.last-event'), render: (s) => qaDate(s.lastEvent) },
      {
        key: 'actions',
        label: t('ng:quality-assurance.table.actions'),
        render: (s) => html`<a class="button small" href="${base}/${encodeURIComponent(sourceId)}/${encodeURIComponent(s.id)}" title="${t('ng:quality-assurance.topics-list.button.detail', { param: s.name })}">${t('ng:quality-assurance.topics-list.button.detail', { param: s.name })} <span class="badge">${s.totalEvents ?? 0}</span></a>`,
      },
    ],
    rows: topics,
    page: pageOf(r.body, size),
    empty: t('ng:quality-assurance.noTopics'),
  })}`,
  };
}

// ---- events --------------------------------------------------------------

function eventsUrl(base, sourceId, topicId) {
  return `${base}/${encodeURIComponent(sourceId)}/${encodeURIComponent(topicId)}`;
}

function actionForm(ctx, action, event, { label, confirm, cls = 'button small secondary', danger = false }) {
  return html`<form method="post" class="inline-form">${tokenField(ctx)}
<input type="hidden" name="action" value="${action}"><input type="hidden" name="event" value="${event.id}">
<button type="submit" class="${cls}${danger ? ' danger' : ''}" title="${label}"${confirm ? html` data-confirm="${confirm}"` : ''}>${label}</button></form>`;
}

function projectCell(ctx, base, sourceId, topicId, event, related) {
  const { t } = ctx;
  const m = event.message ?? {};
  const searchUrl = PROJECT_SEARCH_URL[sourceId];
  const badge = (key, value) => (value ? html`<p><span class="small">${t(`ng:quality-assurance.event.table.${key}`)}</span> <span class="badge">${value}</span></p>` : '');
  return html`<p><span class="small">${t('ng:quality-assurance.event.table.suggestedProject')}</span></p>
<p><span class="small">${t('ng:quality-assurance.event.table.project')}</span><br>${searchUrl
    ? html`<a href="${searchUrl}${m.sourceId ?? ''}" target="_blank" rel="noopener noreferrer">${m.title}</a>`
    : html`<span>${m.title}</span>`}</p>
${badge('acronym', m.acronym)}${badge('code', m.code)}${badge('funder', m.funder)}${badge('fundingProgram', m.fundingProgram)}${badge('jurisdiction', m.jurisdiction)}
<hr>
<p>${related
    ? html`${t('ng:quality-assurance.event.project.found')} <a href="/items/${related.uuid}" target="_blank" rel="noopener noreferrer" title="${related.name}">${(handlesInternal(ctx.config) ? related.name : related.handle) ?? related.uuid}</a>`
    : html`<i>${t('ng:quality-assurance.event.project.notFound')}</i>`}</p>
<div class="admin-row-actions">${related
    ? actionForm(ctx, 'unbind', event, { label: t('ng:quality-assurance.event.modal.project.remove'), danger: true })
    : html`<a class="button small secondary" href="${eventsUrl(base, sourceId, topicId)}/project?event=${encodeURIComponent(event.id)}">${t('ng:quality-assurance.event.modal.project.select')}</a>`}</div>`;
}

async function eventsPage(ctx, base) {
  const { t } = ctx;
  const topicId = ctx.params.topicId;
  const topic = parseTopic(topicId);
  const sourceId = topic.source || ctx.params.sourceId;
  const size = sizeOf(ctx);
  const p = listParams(ctx.query, { size });
  const [r, isAdmin] = await Promise.all([
    ctx.api.get(`/api/integration/qualityassuranceevents/search/findByTopic?topic=${encodeURIComponent(topicId)}`
      + `&page=${p.page}&size=${size}&sort=trust,DESC&embed=target&embed=related`),
    ctx.can(ADMIN),
  ]);
  const events = embeddedList(r.body);
  const has = (part) => topic.show.includes(part);
  const withdrawal = has('/WITHDRAWN') || has('/REINSTATE');
  // e-mail of whoever asked for the withdrawal / reinstatement (Angular's ds-eperson-data)
  const requesters = new Map();
  if (withdrawal) {
    await Promise.all([...new Set(events.map((e) => e.originalId).filter(Boolean))].map(async (id) => {
      const person = await ctx.api.get(`/api/eperson/epersons/${encodeURIComponent(id)}`);
      requesters.set(id, person.ok ? person.body.email : '');
    }));
  }
  const targetTitle = topic.targetId ? await itemTitleOf(ctx, topic.targetId) : null;
  const columns = [
    { key: 'trust', label: t('ng:quality-assurance.event.table.trust'), render: (e) => e.trust },
    {
      key: 'publication',
      label: t('ng:quality-assurance.event.table.publication'),
      render: (e) => {
        const target = e._embedded?.target;
        const m = e.message ?? {};
        return html`${target ? html`<a href="/items/${target.uuid ?? target.id}" target="_blank" rel="noopener noreferrer">${e.title}</a>` : html`<span>${e.title}</span>`}
${m.serviceId ? html`<div><span class="small">${t('ng:quality-assurance.event.table.event.message.serviceUrl')}</span> <a href="${m.serviceId}" target="_blank" rel="noopener noreferrer">${m.serviceId}</a></div>` : ''}
${m.href ? html`<div><span class="small">${t('ng:quality-assurance.event.table.event.message.link')}</span> <a href="${m.href}" target="_blank" rel="noopener noreferrer">${m.href}</a></div>` : ''}`;
      },
    },
  ];
  if (has('/PID')) {
    columns.push({
      key: 'pid',
      label: t('ng:quality-assurance.event.table.pidtype'),
      render: (e) => html`<p><span class="small">${t('ng:quality-assurance.event.table.pidtype')}</span> <span class="badge">${e.message?.type}</span></p>
<p><span class="small">${t('ng:quality-assurance.event.table.pidvalue')}</span><br>${e.message?.pidHref
    ? html`<a href="${e.message.pidHref}" target="_blank" rel="noopener noreferrer">${e.message.value}</a>`
    : html`<span class="badge">${e.message?.value}</span>`}</p>`,
    });
  }
  if (has('/SUBJECT')) {
    columns.push({
      key: 'subject',
      label: t('ng:quality-assurance.event.table.subjectValue'),
      render: (e) => html`<span class="badge">${e.message?.value}</span>`,
    });
  }
  if (has('/ABSTRACT')) {
    columns.push({
      key: 'abstract',
      label: t('ng:quality-assurance.event.table.abstract'),
      // Angular's "More"/"Less" toggle, without JavaScript
      render: (e) => html`<details><summary>${t('ng:quality-assurance.event.table.more')}</summary><p>${e.message?.abstract}</p></details>`,
    });
  }
  if (has('/PROJECT')) {
    columns.push({
      key: 'project',
      label: t('ng:quality-assurance.event.table.project-details'),
      render: (e) => projectCell(ctx, base, sourceId, topicId, e, e._embedded?.related ?? null),
    });
  }
  if (withdrawal) {
    columns.push(
      { key: 'reason', label: t('ng:quality-assurance.event.table.reasons'), render: (e) => e.message?.reason ?? '' },
      { key: 'requester', label: t('ng:quality-assurance.event.table.person-who-requested'), render: (e) => requesters.get(e.originalId) ?? '' },
    );
  }
  columns.push({
    key: 'actions',
    label: t('ng:quality-assurance.event.table.actions'),
    render: (e) => {
      if (!isAdmin && withdrawal) {
        return '';
      }
      const project = has('/PROJECT');
      const hasProject = Boolean(e._embedded?.related);
      return html`<div class="admin-row-actions">
${project
    ? actionForm(ctx, 'import', e, { label: t('ng:quality-assurance.event.action.import'), confirm: hasProject ? null : `${t('ng:quality-assurance.event.sure')} ${t('ng:quality-assurance.event.accept.description')}` })
    : actionForm(ctx, 'accept', e, { label: t('ng:quality-assurance.event.action.accept'), cls: 'button small' })}
${actionForm(ctx, 'ignore', e, { label: t('ng:quality-assurance.event.action.ignore'), confirm: `${t('ng:quality-assurance.event.sure')} ${t('ng:quality-assurance.event.ignore.description')}` })}
${isAdmin
    ? actionForm(ctx, 'reject', e, { label: t('ng:quality-assurance.event.action.reject'), danger: true, confirm: `${t('ng:quality-assurance.event.sure')} ${t('ng:quality-assurance.event.reject.description')}` })
    : actionForm(ctx, 'undo', e, { label: t('ng:quality-assurance.event.action.undo'), danger: true, confirm: `${t('ng:quality-assurance.event.sure')} ${t('ng:quality-assurance.event.undo.description')}` })}
</div>`;
    },
  });
  const desc = topic.targetId
    ? 'ng:quality-assurance.events.description-with-topic-and-target'
    : 'ng:quality-assurance.events.description';
  return {
    title: t('ng:admin.notifications.event.page.title'),
    body: html`${ctx.c.breadcrumbs([
      { href: base, label: t('ng:admin.notifications.source.breadcrumbs') },
      { href: `${base}/${encodeURIComponent(sourceId)}`, label: t('ng:admin.quality-assurance.breadcrumbs') },
      { label: t('ng:admin.notifications.event.breadcrumbs') },
    ])}
<h1>${t('ng:notifications.events.title')}</h1>
<div class="admin-alert info">${ctx.raw(t(desc, { topic: escapeHtml(topic.name), source: escapeHtml(sourceId) }))}${topic.targetId ? html` <a href="/items/${topic.targetId}" target="_blank" rel="noopener noreferrer">${targetTitle}</a>` : ''}</div>
<h2>${t('ng:quality-assurance.events.topic')} ${topic.show}</h2>
${errorAlert(ctx, r, 'ng:quality-assurance.event.action.error')}
${events.length ? html`${sizeForm(ctx, size)}${ctx.c.uiTable({ columns, rows: events, page: pageOf(r.body, size) })}`
    : html`<div class="admin-alert info">${t('ng:quality-assurance.noEvents')}</div>`}`,
  };
}

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

/** POST on the events page: one action on one event. */
async function eventAction(ctx, base) {
  const { t } = ctx;
  const form = await ctx.readForm();
  const action = form.get('action') ?? '';
  const id = form.get('event') ?? '';
  const back = withQuery(ctx.url, {});
  if (!id || !/^[\w:.!@-]+$/.test(id)) {
    ctx.fail(400);
  }
  const path = `/api/integration/qualityassuranceevents/${encodeURIComponent(id)}`;
  const confirmText = {
    ignore: 'ng:quality-assurance.event.ignore.description',
    reject: 'ng:quality-assurance.event.reject.description',
    undo: 'ng:quality-assurance.event.undo.description',
    import: 'ng:quality-assurance.event.accept.description',
  }[action];
  if (action === 'reject' && !(await ctx.can(ADMIN))) {
    ctx.fail(403);
  }
  let needsConfirm = Boolean(confirmText);
  if (action === 'import') {
    // Angular asks only when no project is linked yet
    const ev = await ctx.api.get(`${path}?embed=related`);
    needsConfirm = !ev.body?._embedded?.related;
  }
  if (needsConfirm && !confirmed(form)) {
    return ctx.c.uiConfirm({
      title: t('ng:quality-assurance.event.sure'),
      message: t(confirmText),
      fields: form,
      confirm: t(`ng:quality-assurance.event.action.${action}`),
      cancel: back,
      danger: action === 'reject' || action === 'undo',
    });
  }
  let r;
  let ok;
  let fail;
  if (ACTIONS[action]) {
    // the reason Angular's modals collect is never sent (patchEvent ignores it)
    r = await ctx.api.patch(path, [{ op: 'replace', path: '/status', value: ACTIONS[action] }]);
    ok = 'ng:quality-assurance.event.action.saved';
    fail = 'ng:quality-assurance.event.action.error';
  } else if (action === 'undo') {
    r = await ctx.api.del(path);
    ok = 'ng:quality-assurance.event.action.saved';
    fail = 'ng:quality-assurance.event.action.error';
  } else if (action === 'unbind') {
    r = await ctx.api.del(`${path}/related`);
    ok = 'ng:quality-assurance.event.project.removed';
    fail = 'ng:quality-assurance.event.project.error';
  } else if (action === 'bind') {
    const item = form.get('item') ?? '';
    if (!/^[0-9a-f-]{36}$/i.test(item)) {
      ctx.fail(400);
    }
    r = await ctx.api.post(`${path}/related?item=${encodeURIComponent(item)}`, undefined);
    ok = 'ng:quality-assurance.event.project.bounded';
    fail = 'ng:quality-assurance.event.project.error';
  } else {
    ctx.fail(400);
  }
  ctx.flash(t(r.ok ? ok : fail), r.ok ? 'success' : 'error');
  ctx.redirect(back);
  return null;
}

/** The project search of Angular's project-entry-import-modal, as a page. */
async function projectPage(ctx, base) {
  const { t } = ctx;
  const { sourceId, topicId } = ctx.params;
  const id = ctx.query.get('event') ?? '';
  const ev = await ctx.api.get(`/api/integration/qualityassuranceevents/${encodeURIComponent(id)}?embed=target`);
  if (!ev.ok) {
    ctx.fail(ev.status === 403 || ev.status === 401 ? 403 : 404);
  }
  const event = ev.body;
  const asked = ctx.query.get('query');
  const query = (asked ?? event.message?.title ?? '').replace(/:/g, '');
  const r = await ctx.api.get(`/api/discover/search/objects?configuration=funding&query=${encodeURIComponent(query)}&size=3`);
  const results = (r.body?._embedded?.searchResult?._embedded?.objects ?? [])
    .map((o) => o._embedded?.indexableObject).filter(Boolean);
  const back = eventsUrl(base, sourceId, topicId);
  const title = t('ng:quality-assurance.event.modal.project.title');
  return {
    title,
    body: html`${ctx.c.breadcrumbs([{ href: base, label: t('ng:admin.notifications.source.breadcrumbs') },
      { href: back, label: t('ng:admin.notifications.event.breadcrumbs') }, { label: title }])}
<h1>${title}</h1>
<p><strong>${t('ng:quality-assurance.event.modal.project.publication')}</strong> ${event.title}</p>
<p><strong>${t('ng:quality-assurance.event.modal.project.bountToLocal')}</strong></p>
<form method="get" class="admin-search"><input type="hidden" name="event" value="${id}">
<input type="search" name="query" value="${query}" aria-label="${t('ng:quality-assurance.event.modal.project.search')}">
<button type="submit" class="button">${t('ng:quality-assurance.event.modal.project.search')}</button>
<a class="button secondary" href="${withQuery(ctx.url, { query: '' })}">${t('ng:quality-assurance.event.modal.project.clear')}</a></form>
${results.length ? html`<form method="post" action="${back}">${tokenField(ctx)}
<input type="hidden" name="action" value="bind"><input type="hidden" name="event" value="${id}">
<ul class="ui-select-list">${results.map((item, i) => html`<li><label><input type="radio" name="item" value="${item.uuid}"${i === 0 ? html` required` : ''}> ${item.name ?? item.metadata?.['dc.title']?.[0]?.value ?? item.uuid}</label></li>`)}</ul>
<div class="ui-actions"><button type="submit" class="button">${t('ng:quality-assurance.event.modal.project.bound')}</button>
<a class="button secondary" href="${back}">${t('ng:quality-assurance.event.modal.project.cancel')}</a></div></form>`
    : html`<p class="empty">${t('ng:quality-assurance.event.modal.project.notFound')}</p><p><a class="button secondary" href="${back}">${t('ng:quality-assurance.event.modal.project.cancel')}</a></p>`}`,
  };
}

export function registerQa(app) {
  for (const base of QA_BASES) {
    app.route(base, async (ctx) => {
      await guard(ctx, base);
      return sourcesPage(ctx, base);
    }, { cache: false });
    app.route(`${base}/:sourceId`, async (ctx) => {
      await guard(ctx, base);
      return topicsPage(ctx, base);
    }, { cache: false });
    app.route(`${base}/:sourceId/:topicId`, async (ctx) => {
      await guard(ctx, base);
      return ctx.req.method === 'POST' ? eventAction(ctx, base) : eventsPage(ctx, base);
    }, { methods: ['POST'], cache: false });
    app.route(`${base}/:sourceId/:topicId/project`, async (ctx) => {
      await guard(ctx, base);
      return projectPage(ctx, base);
    }, { cache: false });
    // registered last: wins over ":sourceId/:topicId/project" for ".../target/<uuid>"
    app.route(`${base}/:sourceId/target/:targetId`, async (ctx) => {
      await guard(ctx, base);
      return topicsPage(ctx, base);
    }, { cache: false });
  }
}
