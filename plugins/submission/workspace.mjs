// The submitter's workspace items (MyDSpace "Your submissions" in
// dspace-angular: discover search configuration=workspace, each result with
// the WorkspaceitemActionsComponent buttons View / Edit / Delete), and the
// read-only view of a workspace item (/workspaceitems/<id>/view).
//
// MyDSpace itself belongs to another plugin; it can embed the list with
//   ctx.c.submissionWorkspaceList({ query, page, base })
// and the "New submission" buttons with ctx.c.submissionNewButtons().
// Without such a plugin /workspaceitems is the page.

import { html } from '../../src/core/html.mjs';
import { meta } from '../../src/core/api.mjs';
import { confirmed } from '../../src/ui/forms.mjs';
import { discard } from './rest.mjs';
import { loadEnv, mydspaceUrl } from './edit.mjs';

/** One page of the user's workspace items (configuration=workspace, as MyDSpace asks). */
export async function workspaceItems(ctx, { query = '', page = 0, size = 10 } = {}) {
  const params = new URLSearchParams({ configuration: 'workspace' });
  if (query) {
    params.set('query', query);
  }
  params.set('page', String(page));
  params.set('size', String(size));
  params.set('sort', 'lastModified,DESC');
  params.append('embed', 'item');
  params.append('embed', 'item/thumbnail');
  const r = await ctx.api.get(`/api/discover/search/objects?${params}`);
  const result = r.body?._embedded?.searchResult;
  return {
    ok: r.ok,
    objects: (result?._embedded?.objects ?? []).map((o) => o._embedded?.indexableObject).filter(Boolean),
    page: result?.page ?? { number: 0, totalPages: 0, totalElements: 0 },
  };
}

function itemSummary(ctx, ws) {
  const { t } = ctx;
  const item = ws._embedded?.item;
  const title = meta(item, 'dc.title') || t('ng:mydspace.results.no-title');
  const authors = (item?.metadata?.['dc.contributor.author'] ?? []).map((v) => v.value);
  const date = meta(item, 'dc.date.issued');
  const abstract = meta(item, 'dc.description.abstract');
  return html`<div class="subm-ws-item">
<span class="subm-badge">${t('ng:mydspace.status.mydspaceWorkspace')}</span>
<h3><a href="/workspaceitems/${ws.id}/edit">${title}</a></h3>
<p class="muted">${authors.length ? authors.join('; ') : t('ng:mydspace.results.no-authors')}${date ? html` (${date})` : ''}</p>
${abstract ? html`<p>${abstract.length > 200 ? `${abstract.slice(0, 200)}…` : abstract}</p>` : ''}
${ws.lastModified ? html`<p class="muted small">${t('subm.lastModified')}: ${new Date(ws.lastModified).toLocaleString(ctx.lang)}</p>` : ''}
</div>`;
}

/** The actions of one workspace item (WorkspaceitemActionsComponent). */
function actions(ctx, ws, back) {
  const { t } = ctx;
  return html`<div class="subm-ws-actions">
<a class="button small" href="/workspaceitems/${ws.id}/view" title="${t('ng:submission.workspace.generic.view-help')}">${t('ng:submission.workspace.generic.view')}</a>
<a class="button small" href="/workspaceitems/${ws.id}/edit" title="${t('ng:submission.workflow.generic.edit-help')}">${t('ng:submission.workflow.generic.edit')}</a>
<form method="post" action="/workspaceitems/${ws.id}/delete" class="subm-inline">
<input type="hidden" name="_token" value="${ctx.session.formToken}"><input type="hidden" name="next" value="${back}">
${ctx.c.uiDangerButton({ label: t('ng:submission.workflow.generic.delete'), confirm: t('ng:submission.general.discard.confirm.info') })}
</form></div>`;
}

export function registerWorkspace(app) {
  /** The "New submission" and "Import metadata from external source" buttons (MyDSpace header). */
  app.component('submissionNewButtons', (ctx) => {
    const { t } = ctx;
    return html`<div class="subm-new-buttons">
<a class="button" href="/submit/new">＋ ${t('ng:mydspace.new-submission')}</a>
<a class="button secondary" href="/import-external">⇩ ${t('ng:mydspace.new-submission-external')}</a>
</div>`;
  });

  /** The list of workspace items with search and paging; o: { query, page (0-based), base (URL of the page) }. */
  app.component('submissionWorkspaceList', async (ctx, o = {}) => {
    const { t } = ctx;
    const base = o.base ?? ctx.url.pathname;
    const list = await workspaceItems(ctx, { query: o.query ?? '', page: o.page ?? 0 });
    return html`<form class="search-form" method="get" action="${base}" role="search">
${o.hidden ? Object.entries(o.hidden).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`) : ''}
<input type="search" name="query" value="${o.query ?? ''}" aria-label="${t('search')}" placeholder="${t('search')}">
<button type="submit">${t('search')}</button></form>
${list.ok ? '' : html`<p class="ui-errors" role="alert">${t('api.error', { status: '' })}</p>`}
${list.objects.length ? html`<ul class="subm-ws-list">${list.objects.map((ws) => html`<li>${itemSummary(ctx, ws)}${actions(ctx, ws, base)}</li>`)}</ul>`
    : html`<p class="empty">${t('ng:mydspace.results.no-results')}</p>`}
${ctx.c.pagination({ page: list.page.number, totalPages: list.page.totalPages })}`;
  });

  app.route('/workspaceitems', async (ctx) => {
    ctx.requireLogin();
    const { t } = ctx;
    const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
    const title = t('ng:mydspace.show.workspace');
    return {
      title,
      body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { label: title }])}
<h1>${title}</h1>
${ctx.c.submissionNewButtons()}
${await ctx.c.submissionWorkspaceList({ query: (ctx.query.get('query') ?? '').trim(), page })}`,
      ui: true,
    };
  }, { cache: false });

  // delete from the list (WorkspaceitemActionsComponent.confirmDiscard)
  app.route('/workspaceitems/:id/delete', async (ctx) => {
    ctx.requireLogin();
    const { t } = ctx;
    if (ctx.req.method !== 'POST') {
      ctx.redirect(`/workspaceitems/${ctx.params.id}/view`, 302);
    }
    if (!/^\d+$/.test(ctx.params.id)) {
      ctx.fail(404);
    }
    const form = await ctx.readForm();
    const next = /^\/[^/\\]/.test(form.get('next') ?? '') ? form.get('next') : mydspaceUrl(ctx);
    if (!confirmed(form)) {
      return ctx.c.uiConfirm({
        title: t('ng:submission.general.discard.confirm.title'),
        message: t('ng:submission.general.discard.confirm.info'),
        fields: form,
        confirm: t('ng:submission.general.discard.confirm.submit'),
        cancel: next,
      });
    }
    const r = await discard(ctx.api, ctx.params.id);
    ctx.flash(t(r.ok ? 'ng:submission.sections.general.discard_success_notice' : 'ng:submission.sections.general.discard_error_notice'), r.ok ? 'success' : 'error');
    ctx.redirect(next);
    return null;
  }, { methods: ['POST'], cache: false });

  // the read-only view (WorkspaceItemPageComponent: the item's full metadata)
  for (const kind of ['workspaceitems', 'workflowitems']) {
    app.route(`/${kind}/:id/view`, async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const env = await loadEnv(ctx, kind, ctx.params.id);
      const item = env.item;
      const title = t(kind === 'workspaceitems' ? 'ng:workspace-item.view.title' : 'ng:workflow-item.view.breadcrumbs');
      const rows = Object.keys(item?.metadata ?? {}).sort().flatMap((field) => item.metadata[field]
        .map((v) => html`<tr><th scope="row">${field}</th><td>${v.value}</td><td>${v.language ?? ''}</td></tr>`));
      const upload = env.sections.find((s) => s.type === 'upload');
      return {
        title,
        body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { label: title }])}
<h1>${meta(item, 'dc.title') || t('ng:mydspace.results.no-title')}</h1>
<p class="muted">${title} · ${t('ng:submission.sections.general.collection')}: ${env.collection?.name ?? ''}</p>
<div class="ui-table-wrap"><table class="ui-table subm-view"><tbody>${rows}</tbody></table></div>
${upload?.data?.files?.length ? html`<h2>${t('ng:item.page.files')}</h2><ul>${upload.data.files.map((f) => html`<li><a href="/_subm/files/${f.uuid}">${f.metadata?.['dc.title']?.[0]?.value ?? f.uuid}</a></li>`)}</ul>` : ''}
${kind === 'workspaceitems' ? html`<p><a class="button" href="/workspaceitems/${env.id}/edit">${t('ng:submission.workflow.generic.edit')}</a></p>` : ''}`,
        ui: true,
      };
    }, { cache: false });
  }
}
