// Publication claim (dspace-angular admin-notifications-publication-claim-page,
// suggestions-page, notifications/suggestions): suggestion sources -> targets
// (researchers) -> suggestions, which can be approved & imported into a
// collection (a new workspace item from the external source) or ignored.

import { html } from '../../src/core/html.mjs';
import { listParams } from '../../src/ui/forms.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import {
  ADMIN, embeddedList, pageOf, tokenField, tOr,
} from '../admin-common/lib.mjs';

const PAGE_SIZES = [5, 10, 20, 40, 60];
const ADMIN_BASE = '/admin/notifications/publication-claim';

function sizeOf(ctx, fallback = 10) {
  const asked = Number.parseInt(ctx.query.get('size') ?? '', 10);
  return PAGE_SIZES.includes(asked) ? asked : fallback;
}

/** A suggestion / target id ("source:uuid[:entry]") in a REST path: ":" stays as Angular sends it. */
function idPath(id) {
  return encodeURIComponent(id).replace(/%3A/gi, ':');
}

function uuidOf(targetId) {
  return String(targetId).split(':')[1] ?? '';
}

// ---- sources and targets ---------------------------------------------------

async function sourcesPage(ctx, { base, crumb, title }) {
  const { t } = ctx;
  const size = sizeOf(ctx);
  const p = listParams(ctx.query, { size });
  const r = await ctx.api.get(`/api/integration/suggestionsources?page=${p.page}&size=${size}`);
  const sources = embeddedList(r.body);
  return {
    title: t(title),
    body: html`${ctx.c.breadcrumbs([{ label: t(crumb) }])}
<h1>${t('ng:publication-claim.title')}</h1>
<div class="admin-alert info">${t('ng:publication-claim.source.description')}</div>
${r.ok ? '' : html`<div class="admin-alert danger" role="alert">${t('ng:quality-assurance.source.error.service.retrieve')}</div>`}
${ctx.c.uiTable({
    columns: [
      { key: 'id', label: t('ng:quality-assurance.table.source') },
      {
        key: 'actions',
        label: t('ng:quality-assurance.table.actions'),
        render: (s) => html`<a class="button small" href="${ADMIN_BASE}/${encodeURIComponent(s.id)}" title="${t('ng:quality-assurance.source-list.button.detail', { param: s.id })}">${t('ng:quality-assurance.source-list.button.detail', { param: s.id })} <span class="badge">${s.total ?? 0}</span></a>`,
      },
    ],
    rows: sources,
    page: pageOf(r.body, size),
    empty: t('ng:quality-assurance.noSource'),
  })}`,
  };
}

async function targetsPage(ctx) {
  const { t } = ctx;
  const source = ctx.params.sourceId;
  const size = sizeOf(ctx);
  const p = listParams(ctx.query, { size });
  const r = await ctx.api.get(`/api/integration/suggestiontargets/search/findBySource?source=${encodeURIComponent(source)}`
    + `&page=${p.page}&size=${size}&sort=display,ASC`);
  const targets = embeddedList(r.body);
  return {
    title: t('ng:admin.notifications.publicationclaim.page.title'),
    body: html`${ctx.c.breadcrumbs([{ href: ADMIN_BASE, label: t('ng:admin.notifications.publicationclaim.breadcrumbs') }, { label: tOr(ctx, `ng:suggestion.source.${source}`, source) }])}
<h1>${t('ng:suggestion.title')}</h1>
${r.ok ? '' : html`<div class="admin-alert danger" role="alert">${t('ng:suggestion.target.error.service.retrieve')}</div>`}
${ctx.c.uiTable({
    columns: [
      { key: 'name', label: t('ng:suggestion.table.name'), render: (s) => html`<a href="/entities/person/${uuidOf(s.id)}">${s.display}</a>` },
      {
        key: 'actions',
        label: t('ng:suggestion.table.actions'),
        render: (s) => html`<a class="button small" href="/suggestions/${encodeURIComponent(s.id)}" title="${t('ng:suggestion.button.review.title', { total: s.total })}${s.display}">${t('ng:suggestion.button.review', { total: s.total })}</a>`,
      },
    ],
    rows: targets,
    page: pageOf(r.body, size),
    empty: t('ng:suggestion.noTargets'),
  })}`,
  };
}

// ---- suggestions of one target --------------------------------------------

function firstValue(s, field) {
  return s.metadata?.[field]?.[0]?.value ?? '';
}

function suggestionCard(ctx, s) {
  const { t } = ctx;
  const evidences = Object.entries(s.evidences ?? {});
  const authors = (s.metadata?.['dc.contributor.author'] ?? []).map((v) => v.value).join('; ');
  return html`<li class="card">
<div class="card-body">
<label class="ui-check"><input type="checkbox" name="id" value="${s.id}" form="bulk"> <strong>${firstValue(s, 'dc.title') || s.display}</strong></label>
<p class="muted">${t('ng:suggestion.totalScore')} <span class="badge">${s.score}</span></p>
${authors ? html`<p>${authors}</p>` : ''}
${firstValue(s, 'dc.date.issued') ? html`<p class="muted">${firstValue(s, 'dc.date.issued')}</p>` : ''}
${firstValue(s, 'dc.description.abstract') ? html`<p class="abstract">${firstValue(s, 'dc.description.abstract')}</p>` : ''}
<div class="admin-row-actions">
<a class="button small" href="${withQuery(ctx.url, { import: s.id, page: null })}">${t('ng:suggestion.approveAndImport')}</a>
<form method="post" class="inline-form">${tokenField(ctx)}<input type="hidden" name="action" value="ignore"><input type="hidden" name="id" value="${s.id}">
<button type="submit" class="button small secondary">${t('ng:suggestion.ignoreSuggestion')}</button></form>
</div>
${evidences.length ? html`<details><summary>${t('ng:suggestion.seeEvidence')}</summary>
<table class="ui-table"><thead><tr><th>${t('ng:suggestion.evidence.score')}</th><th>${t('ng:suggestion.evidence.type')}</th><th>${t('ng:suggestion.evidence.notes')}</th></tr></thead>
<tbody>${evidences.map(([key, e]) => html`<tr><td>${e.score}</td><td>${tOr(ctx, `ng:${key}`, key)}</td><td>${e.notes}</td></tr>`)}</tbody></table></details>` : ''}
</div></li>`;
}

/** The collection mapped to a source in the configuration (Angular's environment.suggestion). */
function mappedCollection(ctx, source) {
  return (ctx.config.suggestion ?? []).find((m) => m.source === source)?.collectionId ?? null;
}

/** Choosing the collection to import into (Angular's create-item parent selector). */
async function collectionChooser(ctx, ids) {
  const { t } = ctx;
  const query = (ctx.query.get('query') ?? '').trim();
  const page = Math.max(0, (Number.parseInt(ctx.query.get('cpage') ?? '1', 10) || 1) - 1);
  const r = await ctx.api.get(`/api/core/collections/search/findSubmitAuthorized?query=${encodeURIComponent(query)}&page=${page}&size=10`);
  const collections = embeddedList(r.body);
  const info = r.body?.page;
  const keep = [...ctx.query.entries()].filter(([k]) => k === 'import');
  return html`<section class="ui-card" id="import">
<h2>${t('ng:dso-selector.create.item.head')}</h2>
<form method="get" class="admin-search" role="search">${keep.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<input type="search" name="query" value="${query}" aria-label="${t('ng:dso-selector.placeholder', { type: t('ng:dso-selector.placeholder.type.collection') })}" placeholder="${t('ng:dso-selector.placeholder', { type: t('ng:dso-selector.placeholder.type.collection') })}">
<button type="submit" class="button secondary">${t('search')}</button></form>
${collections.length ? html`<form method="post">${tokenField(ctx)}<input type="hidden" name="action" value="import">
${ids.map((id) => html`<input type="hidden" name="id" value="${id}">`)}
<ul class="ui-select-list">${collections.map((c, i) => html`<li><label><input type="radio" name="collection" value="${c.uuid}"${i === 0 ? html` checked` : ''}> ${c.name}</label></li>`)}</ul>
${info && info.totalPages > 1 ? html`<p>${page > 0 ? html`<a href="${withQuery(ctx.url, { cpage: page })}#import">${t('prev')}</a> ` : ''}${page + 1 < info.totalPages ? html`<a href="${withQuery(ctx.url, { cpage: page + 2 })}#import">${t('next')}</a>` : ''}</p>` : ''}
<div class="ui-actions"><button type="submit" class="button">${t('ng:suggestion.approveAndImport')}</button>
<a class="button secondary" href="${withQuery(ctx.url, { import: null, query: null, cpage: null })}">${t('ng:form.cancel')}</a></div></form>`
    : html`<p class="empty">${t('ng:dso-selector.no-results', { type: t('ng:dso-selector.placeholder.type.collection') })}</p>`}
</section>`;
}

async function suggestionsPage(ctx) {
  const { t } = ctx;
  const targetId = ctx.params.targetId;
  const [source, uuid] = targetId.split(':');
  const target = await ctx.api.get(`/api/integration/suggestiontargets/${idPath(targetId)}`);
  if (!target.ok) {
    // Angular's resolver sends 4xx away
    ctx.fail(target.status === 401 || target.status === 403 ? 403 : 404);
  }
  const size = sizeOf(ctx);
  const p = listParams(ctx.query, { size });
  const r = await ctx.api.get(`/api/integration/suggestions/search/findByTargetAndSource?target=${encodeURIComponent(uuid)}`
    + `&source=${encodeURIComponent(source)}&page=${p.page}&size=${size}&sort=trust,DESC`);
  const suggestions = embeddedList(r.body);
  const display = target.body.display;
  const importIds = ctx.query.getAll('import').filter(Boolean);
  const mapped = mappedCollection(ctx, source);
  return {
    title: t('ng:admin.notifications.publicationclaim.page.title'),
    body: html`${ctx.c.breadcrumbs([{ href: ADMIN_BASE, label: t('ng:admin.notifications.publicationclaim.breadcrumbs') },
      { href: `${ADMIN_BASE}/${encodeURIComponent(source)}`, label: tOr(ctx, `ng:suggestion.source.${source}`, source) },
      { label: t('ng:suggestion.suggestionFor.breadcrumb', { name: display }) }])}
<h1>${t('ng:suggestion.suggestionFor')} <a href="/entities/person/${uuid}">${display}</a> ${t('ng:suggestion.from.source')} ${tOr(ctx, `ng:suggestion.source.${source}`, source)}</h1>
${importIds.length && !mapped ? await collectionChooser(ctx, importIds) : ''}
${suggestions.length ? html`<form method="get" id="bulk" class="admin-actions">
<span>${t('admin.selected')}:</span>
${mapped
    ? html`<button type="submit" class="button small" formmethod="post" name="action" value="import">${t('ng:suggestion.approveAndImport.bulk')}</button>`
    : html`<button type="submit" class="button small" name="bulk" value="import">${t('ng:suggestion.approveAndImport.bulk')}</button>`}
<button type="submit" class="button small secondary" formmethod="post" name="action" value="ignore">${t('ng:suggestion.ignoreSuggestion.bulk')}</button>
${tokenField(ctx)}</form>
<ul class="results">${suggestions.map((s) => suggestionCard(ctx, s))}</ul>
${ctx.c.pagination({ page: pageOf(r.body, size).number, totalPages: pageOf(r.body, size).totalPages })}`
    : html`<div class="admin-alert info">${t('ng:suggestion.count.missing')}</div>`}`,
  };
}

/** Approves & imports (POST workspaceitems from the external source URI) or ignores (DELETE) suggestions. */
async function suggestionsAction(ctx) {
  const { t } = ctx;
  const form = await ctx.readForm();
  const action = form.get('action');
  const ids = form.getAll('id').filter((id) => /^[\w:.@!-]+$/.test(id));
  const back = withQuery(ctx.url, { import: null, query: null, cpage: null, bulk: null });
  if (!ids.length) {
    ctx.flash(t('admin.notifications.nothing-selected'), 'warning');
    ctx.redirect(back);
  }
  const source = ctx.params.targetId.split(':')[0];
  if (action === 'ignore') {
    const results = await Promise.all(ids.map((id) => ctx.api.del(`/api/integration/suggestions/${idPath(id)}`)));
    const failed = results.filter((r) => !r.ok).length;
    if (ids.length === 1) {
      if (failed) {
        ctx.flash(results[0].error.formMessage(t), 'error');
      }
    } else {
      if (ids.length - failed) {
        ctx.flash(t('ng:suggestion.ignoreSuggestion.bulk.success', { count: ids.length - failed }), 'success');
      }
      if (failed) {
        ctx.flash(t('ng:suggestion.ignoreSuggestion.bulk.error', { count: failed }), 'error');
      }
    }
    ctx.redirect(back);
  }
  if (action !== 'import') {
    ctx.fail(400);
  }
  const collection = mappedCollection(ctx, source) ?? form.get('collection') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(collection)) {
    ctx.fail(400);
  }
  let ok = 0;
  let failed = 0;
  let lastUrl = null;
  for (const id of ids) {
    const s = await ctx.api.get(`/api/integration/suggestions/${idPath(id)}`);
    const uri = s.body?.externalSourceUri;
    const r = uri
      ? await ctx.api.uriList('POST', `/api/submission/workspaceitems?owningCollection=${encodeURIComponent(collection)}`, uri)
      : { ok: false };
    if (r.ok) {
      ok += 1;
      lastUrl = `/workspaceitems/${r.body?.id}/edit`;
    } else {
      failed += 1;
    }
  }
  if (ids.length === 1 && ok) {
    // Angular's text has a link: "… <a href='{url}'>View.</a>"
    ctx.flash(html`${ctx.raw(t('ng:suggestion.approveAndImport.success', { url: lastUrl }))}`, 'success');
  } else {
    if (ok) {
      ctx.flash(t('ng:suggestion.approveAndImport.bulk.success', { count: ok }), 'success');
    }
    if (failed) {
      ctx.flash(t('ng:suggestion.approveAndImport.bulk.error', { count: failed }), 'error');
    }
  }
  ctx.redirect(back);
  return null;
}

export function registerSuggestions(app) {
  app.route(ADMIN_BASE, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    return sourcesPage(ctx, {
      base: ADMIN_BASE, crumb: 'ng:admin.notifications.publicationclaim.breadcrumbs', title: 'ng:admin.notifications.publicationclaim.page.title',
    });
  }, { cache: false });
  app.route(`${ADMIN_BASE}/:sourceId`, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    return targetsPage(ctx);
  }, { cache: false });
  app.route('/notifications/suggestion-targets', async (ctx) => {
    ctx.requireLogin();
    return sourcesPage(ctx, {
      base: '/notifications/suggestion-targets', crumb: 'ng:admin.notifications.publicationclaim.breadcrumbs', title: 'ng:admin.notifications.publicationclaim.page.title',
    });
  }, { cache: false });
  app.route('/suggestions/:targetId', async (ctx) => {
    ctx.requireLogin();
    if (!/^[\w.-]+:[0-9a-f-]{36}$/i.test(ctx.params.targetId)) {
      ctx.fail(404);
    }
    if (ctx.req.method === 'POST') {
      return suggestionsAction(ctx);
    }
    if (ctx.query.get('bulk') === 'import') {
      // bulk "approve & import" without a mapped collection: choose it first
      const ids = ctx.query.getAll('id');
      ctx.redirect(withQuery(ctx.url, { bulk: null, id: null, _token: null, import: ids }), 303);
    }
    return suggestionsPage(ctx);
  }, { methods: ['POST'], cache: false });
}
