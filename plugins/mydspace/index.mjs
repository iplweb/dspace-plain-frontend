// MyDSpace, as in dspace-angular 10.1 (my-dspace-page):
//
//   /mydspace?configuration=workspace|supervisedWorkspace|workflow|otherWorkspace
//     The configurations a user gets (MyDSpaceConfigurationService):
//     "workspace" when the user may submit somewhere (findSubmitAuthorized,
//     one result), then always supervisedWorkspace and workflow (Angular's
//     RoleService.isController() is always true) and otherWorkspace. A missing
//     or unknown configuration redirects to the first one (myDSpaceGuard).
//     Search, facets, sort, page size and pages like ds-search; each result
//     is an item preview with its status badge and the actions of its type:
//       workspace item  View, Edit and Delete (Edit/Delete with canEditItem)
//       workflow item   View
//       pooled task     Claim, View
//       claimed task    the options of its workflow action (approve, reject
//                       with a reason, return to pool, edit metadata, decline,
//                       select reviewer, rating), View
//       archived item   View
//     The task actions post to /mydspace/action and come back here
//     (POST-redirect-GET) with Angular's "Operation successful" message.
//   /mydspace/new-submission[?entityType=…]   Angular's "New submission" button
//     and its entity type dropdown; the collection list links to /submit.
//   /mydspace/upload?collection=<uuid>        Angular's upload drop zone: a file
//     posted to /api/submission/workspaceitems creates new submissions.
//
// The user menu's "MyDSpace" entry points here. Submission (/submit,
// /workspaceitems/<id>/edit, /workflowitems/<id>/edit) and the import from
// external sources are other plugins' pages; while there is none, those
// links go to dspace-angular (ANGULAR_URL).

import { list, meta, metaAll } from '../../src/core/api.mjs';
import { html, solrHighlight } from '../../src/core/html.mjs';
import { angularHref } from '../../src/core/menu.mjs';
import { safeNext } from '../../src/core/server.mjs';
import { confirmed } from '../../src/ui/forms.mjs';
import { dsoUrl } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { useWorkflowMessages } from '../workflow/messages.mjs';
import {
  claimTask, deleteWorkspaceItem, featuresOfMany, returnToPool, submitTask,
} from '../workflow/rest.mjs';
import { discover, renderDiscover, useLiveSearch } from './search.mjs';

export const CONFIGURATIONS = ['workspace', 'supervisedWorkspace', 'workflow', 'otherWorkspace'];

// Angular's options of a claimed task (claimed-task-actions-decorator.ts)
export const OPTION = {
  approve: 'submit_approve',
  reject: 'submit_reject',
  editMetadata: 'submit_edit_metadata',
  returnToPool: 'return_to_pool',
  decline: 'submit_decline_task',
  score: 'submit_score',
  selectReviewer: 'submit_select_reviewer',
};
// the advanced options open /workflowitems/<id>/advanced?workflow=<type>&claimedTask=<id>
export const ADVANCED = { [OPTION.score]: 'scorereviewaction', [OPTION.selectReviewer]: 'selectrevieweraction' };

// what discovery embeds for each result: the item and its thumbnail
// (Angular: followLink thumbnail, item/thumbnail), and for tasks the workflow
// item with its item, submitter and collection, and the claimed task's action
const EMBEDS = ['thumbnail', 'item/thumbnail', 'workflowitem/item/thumbnail', 'workflowitem/submitter',
  'workflowitem/collection', 'action'];

/** A local page when a plugin has one, else the same path in dspace-angular. */
export function pageLink(ctx, path) {
  if (ctx.app.match(path.split('?')[0])) {
    return { href: path, external: false };
  }
  const ng = angularHref(ctx.config, path);
  return ng ? { href: ng, external: true } : { href: path, external: false };
}

/** Name of an EPerson as Angular's DSONameService shows it. */
export function personName(person) {
  if (!person) {
    return '';
  }
  const name = [meta(person, 'eperson.firstname'), meta(person, 'eperson.lastname')].filter(Boolean).join(' ');
  return name || person.name || person.email || '';
}

/** Solr highlight: the hits in <mark> (src/core/html.mjs). */
const highlight = solrHighlight;

/** The configurations of this user, in Angular's order. */
export async function configurationsFor(ctx) {
  const r = await ctx.api.get('/api/core/collections/search/findSubmitAuthorized?page=0&size=1');
  const submitter = (r.body?.page?.totalElements ?? 0) > 0;
  return { submitter, configurations: CONFIGURATIONS.filter((c) => c !== 'workspace' || submitter) };
}

/** Kind of a search result and its item, workflow item etc. */
export function describe(object) {
  switch (object.type) {
    case 'workspaceitem':
      return { kind: 'workspaceitem', badge: 'mydspaceWorkspace', item: object._embedded?.item, wsi: object };
    case 'workflowitem':
      return { kind: 'workflowitem', badge: 'mydspaceWorkflow', item: object._embedded?.item, wfi: object };
    case 'pooltask': {
      const wfi = object._embedded?.workflowitem;
      return { kind: 'pooltask', badge: 'mydspaceWaitingController', item: wfi?._embedded?.item, wfi, task: object };
    }
    case 'claimedtask': {
      const wfi = object._embedded?.workflowitem;
      return { kind: 'claimedtask', badge: 'mydspaceValidation', item: wfi?._embedded?.item, wfi, task: object };
    }
    case 'item':
      return { kind: 'item', badge: 'mydspaceArchived', item: object };
    default:
      return { kind: object.type, badge: null, item: null };
  }
}

const messages = {
  en: {},
  pl: {},
};

export default {
  name: 'mydspace',
  setup(app) {
    useLiveSearch(app);
    useAngularMessages(app);
    useWorkflowMessages(app);
    app.messages(messages);
    app.style(new URL('./mydspace.css', import.meta.url), { scope: 'user' });

    // the user menu entry (plugins/auth registered it with a dspace-angular link)
    app.menu('user', { id: 'mydspace', href: '/mydspace' });

    /** Angular's ds-my-dspace-status-badge. */
    app.component('mydspaceStatusBadge', (ctx, context) => (context
      ? html`<span class="badge status-badge status-${context}"><span class="visually-hidden">${ctx.t('ng:mydspace.status')} </span>${ctx.t(`ng:mydspace.status.${context}`)}</span>`
      : ''));

    /**
     * Angular's ds-item-list-preview: badges, title, (publisher, date) authors,
     * abstract, submitter (tasks) and collection (tasks).
     * o: { item, hitHighlights, badge, submitter (EPerson, or the name when only that is known), collection }
     */
    app.component('mydspaceItemPreview', (ctx, o) => {
      const { t } = ctx;
      const { item } = o;
      if (!item) {
        return '';
      }
      const submitter = typeof o.submitter === 'string' ? o.submitter : personName(o.submitter);
      const hl = o.hitHighlights ?? {};
      const titleValue = meta(item, 'dc.title');
      const title = hl['dc.title']?.[0] ? highlight(hl['dc.title'][0]) : (titleValue || item.name || t('ng:mydspace.results.no-title'));
      const authorFields = Object.keys(item.metadata ?? {}).filter((f) => f === 'dc.contributor.author' || f === 'dc.creator' || f.startsWith('dc.contributor.'));
      const authors = [...metaAll(item, 'dc.contributor.author'), ...metaAll(item, 'dc.creator'),
        ...authorFields.filter((f) => f !== 'dc.contributor.author').flatMap((f) => metaAll(item, f))];
      const publisher = meta(item, 'dc.publisher');
      const date = meta(item, 'dc.date.issued');
      const abstract = hl['dc.description.abstract']?.[0] ? highlight(`…${hl['dc.description.abstract'][0]}…`) : meta(item, 'dc.description.abstract');
      return html`<div class="mds-preview">
${ctx.c.thumbnail(item, { width: 70 })}
<div class="card-body">
  <div class="mds-badges">${ctx.c.mydspaceStatusBadge(o.badge)}${ctx.c.typeBadge(item)}</div>
  <h3 class="${titleValue ? '' : 'muted'}">${title}</h3>
  <p class="sub">(${publisher ? html`<span>${publisher}</span>, ` : ''}${date || t('ng:mydspace.results.no-date')})${authorFields.length
    ? html` <span class="authors">${authors.length ? [...new Set(authors)].join('; ') : t('ng:mydspace.results.no-authors')}</span>` : ''}</p>
  <p class="abstract">${abstract || html`<span class="muted">${t('ng:mydspace.results.no-abstract')}</span>`}</p>
  ${o.submitter !== undefined ? html`<p class="sub">${t('ng:submission.workflow.tasks.generic.submitter')}: <span class="badge">${submitter || t('ng:submitter.empty')}</span></p>` : ''}
  ${o.collection ? html`<p class="sub">${t('ng:collection.listelement.badge')}: <a href="/collections/${o.collection.uuid}">${o.collection.name}</a></p>` : ''}
</div></div>`;
    });

    /** The action buttons of one result (Angular's ds-*-actions components). */
    app.component('mydspaceActions', (ctx, entry, data) => {
      const { t } = ctx;
      const next = ctx.url.pathname + ctx.url.search;
      const hidden = (fields) => html`<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="next" value="${next}">
${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}`;
      const post = (fields, label, cls, title) => html`<form method="post" action="/mydspace/action" class="mds-inline">${hidden(fields)}
<button type="submit" class="button small ${cls}" title="${title ?? ''}">${label}</button></form>`;
      const link = (target, label, cls, title) => {
        const l = typeof target === 'string' ? { href: target, external: false } : target;
        return html`<a class="button small ${cls}" href="${l.href}" title="${title ?? ''}">${label}${l.external ? html`<span aria-hidden="true"> ↗</span>` : ''}</a>`;
      };
      const { kind } = entry;
      if (kind === 'workspaceitem') {
        const id = entry.wsi.id;
        const canEdit = data.canEdit.get(entry.item?.uuid)?.has('canEditItem');
        return html`<div class="mds-actions">
${link(`/workspaceitems/${id}/view`, t('ng:submission.workspace.generic.view'), '', t('ng:submission.workspace.generic.view-help'))}
${canEdit ? link(pageLink(ctx, `/workspaceitems/${id}/edit`), t('ng:submission.workflow.generic.edit'), '', t('ng:submission.workflow.generic.edit-help')) : ''}
${canEdit ? html`<form method="post" action="/mydspace/action" class="mds-inline">${hidden({ action: 'discard', id })}
${ctx.c.uiDangerButton({ label: t('ng:submission.workflow.generic.delete'), confirm: t('ng:submission.general.discard.confirm.info') })}</form>` : ''}
</div>`;
      }
      if (kind === 'workflowitem') {
        return html`<div class="mds-actions">${link(`/workflowitems/${entry.wfi.id}/view`, t('ng:submission.workspace.generic.view'), '', t('ng:submission.workspace.generic.view-help'))}</div>`;
      }
      if (kind === 'pooltask') {
        return html`<div class="mds-actions">
${post({ action: 'claim', id: entry.task.id }, t('ng:submission.workflow.tasks.pool.claim'), 'info', t('ng:submission.workflow.tasks.pool.claim_help'))}
${entry.wfi ? link(`/workflowitems/${entry.wfi.id}/view`, t('ng:submission.workflow.generic.view'), '', t('ng:submission.workflow.generic.view-help')) : ''}
</div>`;
      }
      if (kind === 'claimedtask') {
        const options = entry.task._embedded?.action?.options ?? data.actions.get(entry.task.id)?.options ?? [];
        const id = entry.task.id;
        const wfiId = entry.wfi?.id;
        const buttons = options.map((option) => {
          switch (option) {
            case OPTION.approve:
              return post({ action: 'submit', id, option }, t('ng:submission.workflow.tasks.claimed.approve'), 'success', t('ng:submission.workflow.tasks.claimed.approve_help'));
            case OPTION.reject:
              return html`<details class="mds-reject"><summary class="button small danger">${t('ng:submission.workflow.tasks.claimed.reject.submit')}</summary>
<form method="post" action="/mydspace/action" class="mds-reject-form">${hidden({ action: 'submit', id, option })}
<h4>${t('ng:submission.workflow.tasks.claimed.reject.reason.title')}</h4>
<p class="mds-info">${t('ng:submission.workflow.tasks.claimed.reject.reason.info')}</p>
<label class="visually-hidden" for="reason-${id}">${t('ng:submission.workflow.tasks.claimed.reject.reason.title')}</label>
<textarea id="reason-${id}" name="reason" rows="4" required placeholder="${t('ng:submission.workflow.tasks.claimed.reject.reason.placeholder')}"></textarea>
<button type="submit" class="button danger">${t('ng:submission.workflow.tasks.claimed.reject.reason.submit')}</button>
</form></details>`;
            case OPTION.returnToPool:
              return post({ action: 'return', id }, t('ng:submission.workflow.tasks.claimed.return'), 'secondary', t('ng:submission.workflow.tasks.claimed.return_help'));
            case OPTION.editMetadata:
              return wfiId ? link(pageLink(ctx, `/workflowitems/${wfiId}/edit`), t('ng:submission.workflow.tasks.claimed.edit'), '', t('ng:submission.workflow.tasks.claimed.edit_help')) : '';
            case OPTION.decline:
              return post({ action: 'submit', id, option }, t('ng:submission.workflow.tasks.claimed.decline'), 'warning', t('ng:submission.workflow.tasks.claimed.decline_help'));
            case OPTION.score:
            case OPTION.selectReviewer:
              return wfiId ? link(`/workflowitems/${wfiId}/advanced?${new URLSearchParams({ workflow: ADVANCED[option], claimedTask: id })}`,
                t(`ng:submission.workflow.generic.${option}`), '', t(`ng:submission.workflow.generic.${option}-help`)) : '';
            default:
              return ''; // Angular renders nothing for an option it does not know
          }
        });
        return html`<div class="mds-actions">${buttons}
${wfiId ? link(`/workflowitems/${wfiId}/view`, t('ng:submission.workflow.generic.view'), '', t('ng:submission.workflow.generic.view-help')) : ''}</div>`;
      }
      if (kind === 'item' && entry.item) {
        return html`<div class="mds-actions">${link(dsoUrl(entry.item), t('ng:submission.workflow.generic.view'), '', t('ng:submission.workflow.generic.view-help'))}</div>`;
      }
      return '';
    });

    /** One result: preview, duplicates warning, actions. */
    app.component('mydspaceResult', (ctx, result, data) => {
      const entry = describe(result.object);
      const task = entry.kind === 'pooltask' || entry.kind === 'claimedtask';
      const duplicates = entry.item ? data.duplicates.get(entry.item.uuid) ?? 0 : 0;
      return html`<article class="card mds-result mds-${entry.kind}">
${entry.item ? ctx.c.mydspaceItemPreview({
    item: entry.item,
    hitHighlights: result.hitHighlights,
    badge: entry.badge,
    submitter: task ? entry.wfi?._embedded?.submitter ?? data.submitters.get(entry.task.id) ?? null : undefined,
    collection: task ? entry.wfi?._embedded?.collection : null,
  }) : html`<p class="muted">${result.object.type} ${result.object.id ?? result.object.uuid}</p>`}
${duplicates > 0 ? html`<p class="mds-warning">${duplicates} ${ctx.t('ng:submission.workflow.tasks.duplicates')}</p>` : ''}
${ctx.c.mydspaceActions(entry, data)}
</article>`;
    });

    /** Angular's ds-my-dspace-new-submission: new submission, import, upload (more buttons: slot mydspace.new-submission). */
    app.component('mydspaceNewSubmission', (ctx, o) => {
      const { t } = ctx;
      const imp = pageLink(ctx, '/import-external');
      return html`<div class="mds-new">
<a class="button" href="/mydspace/new-submission">＋ ${t('ng:mydspace.new-submission')}</a>
${o.importTypes > 0 ? html`<a class="button secondary" href="${o.importTypes > 1 ? '/mydspace/new-submission?import=1' : imp.href}"><span aria-hidden="true">⇩</span> ${t('ng:mydspace.new-submission-external')}${o.importTypes > 1 || !imp.external ? '' : html`<span aria-hidden="true"> ↗</span>`}</a>` : ''}
<a class="button secondary" href="/mydspace/upload">⇧ ${t('wf.upload.submit')}</a>
${ctx.slot('mydspace.new-submission', o)}
</div>`;
    });

    app.route('/mydspace', async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const { submitter, configurations } = await configurationsFor(ctx);
      const configuration = ctx.query.get('configuration');
      if (!configurations.includes(configuration)) {
        // myDSpaceGuard: a missing or unknown configuration goes to the first one
        const next = new URLSearchParams(ctx.query);
        next.set('configuration', configurations[0]);
        return { redirect: `/mydspace?${next}`, status: 302, cacheable: false };
      }
      const [view, importTypes] = await Promise.all([
        discover(ctx, { basePath: '/mydspace', configuration, embeds: EMBEDS }),
        submitter
          ? ctx.api.get('/api/core/entitytypes/search/findAllByAuthorizedExternalSource?page=0&size=2')
            .then((r) => r.body?.page?.totalElements ?? 0)
          : 0,
      ]);
      if (view.redirect) {
        return { redirect: view.redirect, status: 302, cacheable: false };
      }
      if (view.error) {
        return {
          title: t('ng:mydspace.title'), status: 400, cacheable: false,
          body: html`<h1>${t('ng:mydspace.title')}</h1><p class="notice">${t('search.error', { message: view.error })}</p>`,
        };
      }
      const { data } = view;
      await enrich(ctx, data);
      const results = html`<div class="results">${data.results.map((r) => ctx.c.mydspaceResult(r, data))}</div>`;
      return {
        title: t('ng:mydspace.title'),
        cacheable: false,
        bodyClass: 'page-mydspace',
        head: html`<meta name="robots" content="noindex">`,
        body: html`${ctx.c.breadcrumbs([{ label: t('ng:mydspace.breadcrumbs') }])}
<h1 class="visually-hidden">${t('ng:mydspace.title')}</h1>
${submitter ? ctx.c.mydspaceNewSubmission({ importTypes }) : ''}
${renderDiscover(ctx, data, {
    configurations,
    results,
    heading: configuration === 'workflow' ? t('ng:workflow.search.results.head') : t('ng:mydspace.results.head'),
  })}`,
      };
    }, { cache: false });

    /** The task and workspace actions (POST only), back to the page they came from. */
    app.route('/mydspace/action', async (ctx) => {
      ctx.requireLogin();
      if (ctx.req.method !== 'POST') {
        ctx.fail(405);
      }
      const { t } = ctx;
      const form = await ctx.readForm();
      const next = safeNext(form.get('next'), '/mydspace');
      const id = form.get('id') ?? '';
      const action = form.get('action');
      if (!/^\d+$/.test(id)) {
        ctx.fail(400);
      }
      let r;
      if (action === 'claim') {
        r = await claimTask(ctx.api, id);
      } else if (action === 'return') {
        r = await returnToPool(ctx.api, id);
      } else if (action === 'submit') {
        const option = form.get('option') ?? '';
        if (![OPTION.approve, OPTION.reject, OPTION.decline].includes(option)) {
          ctx.fail(400);
        }
        const body = { [option]: 'true' };
        if (option === OPTION.reject) {
          const reason = (form.get('reason') ?? '').trim();
          if (!reason) {
            ctx.flash(t('wf.reason.required'), 'error');
            ctx.redirect(next);
          }
          body.reason = reason;
        }
        r = await submitTask(ctx.api, id, body);
      } else if (action === 'discard') {
        if (!confirmed(form)) {
          return ctx.c.uiConfirm({
            title: t('ng:submission.general.discard.confirm.title'),
            message: t('ng:submission.general.discard.confirm.info'),
            confirm: t('ng:submission.general.discard.confirm.submit'),
            fields: form,
            cancel: next,
          });
        }
        r = await deleteWorkspaceItem(ctx.api, id);
      } else {
        ctx.fail(400);
      }
      // Angular: "Operation successful" / "Error occurred during operation..."
      ctx.flash(t(r.ok ? 'ng:submission.workflow.tasks.generic.success' : 'ng:submission.workflow.tasks.generic.error'),
        r.ok ? 'success' : 'error');
      if (!r.ok) {
        console.error('mydspace action', action, id, r.status, r.error?.message);
      }
      ctx.redirect(next);
      return null;
    }, { methods: ['POST'], cache: false });

    // New submission: the entity types the user may submit (Angular's
    // entity dropdown), then the collections (CreateItemParentSelector) -> /submit
    app.route('/mydspace/new-submission', async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const isImport = ctx.query.get('import') === '1';
      const entityType = ctx.query.get('entityType') ?? '';
      const types = await ctx.api.get(`/api/core/entitytypes/search/${isImport ? 'findAllByAuthorizedExternalSource' : 'findAllByAuthorizedCollection'}?page=0&size=100`);
      const labels = list(types.body, 'entitytypes').map((e) => e.label);
      const title = t(isImport ? 'ng:mydspace.new-submission-external' : 'ng:mydspace.new-submission');
      const crumbs = [{ href: '/mydspace', label: t('ng:mydspace.breadcrumbs') }, { label: title }];
      const typeLabel = (label) => {
        const key = `ng:${label.toLowerCase()}.listelement.badge`;
        return t(key) === key ? label : t(key);
      };
      if (isImport) {
        return {
          title, cacheable: false,
          body: html`${ctx.c.breadcrumbs(crumbs)}<h1>${title}</h1><p>${t('wf.new.entity')}</p>
<ul class="ui-select-list">${labels.map((l) => {
    const target = pageLink(ctx, `/import-external?entity=${encodeURIComponent(l)}`);
    return html`<li><a href="${target.href}">${typeLabel(l)}${target.external ? html`<span aria-hidden="true"> ↗</span>` : ''}</a></li>`;
  })}</ul>`,
        };
      }
      if (labels.length > 1 && !entityType) {
        return {
          title, cacheable: false,
          body: html`${ctx.c.breadcrumbs(crumbs)}<h1>${title}</h1><p>${t('wf.new.entity')}</p>
<ul class="ui-select-list">${labels.map((l) => html`<li><a href="/mydspace/new-submission?entityType=${encodeURIComponent(l)}">${typeLabel(l)}</a></li>`)}</ul>`,
        };
      }
      const chosen = entityType || (labels.length === 1 ? labels[0] : '');
      const query = (ctx.query.get('query') ?? '').trim();
      const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
      const q = encodeURIComponent(query);
      const path = chosen
        ? `/api/core/collections/search/findSubmitAuthorizedByEntityType?query=${q}&entityType=${encodeURIComponent(chosen)}`
        : `/api/core/collections/search/findSubmitAuthorized?query=${q}&embed=parentCommunity`;
      const r = await ctx.api.get(`${path}&page=${page}&size=10`);
      const collections = list(r.body, 'collections');
      const pageInfo = r.body?.page ?? { number: 0, totalPages: 0 };
      const typeName = t('ng:dso-selector.placeholder.type.collection');
      return {
        title, cacheable: false,
        body: html`${ctx.c.breadcrumbs(crumbs)}<h1>${t('ng:dso-selector.create.submission.head')}</h1>
${chosen ? html`<p><span class="badge">${typeLabel(chosen)}</span></p>` : ''}
<form class="search-form" method="get" role="search">
${entityType ? html`<input type="hidden" name="entityType" value="${entityType}">` : ''}
<input type="search" name="query" value="${query}" placeholder="${t('ng:dso-selector.placeholder', { type: typeName })}" aria-label="${t('ng:dso-selector.placeholder', { type: typeName })}">
<button type="submit">${t('search')}</button></form>
${collections.length ? html`<ul class="ui-select-list">${collections.map((c) => {
    const params = new URLSearchParams({ collection: c.uuid });
    if (chosen) {
      params.set('entityType', chosen);
    }
    const target = pageLink(ctx, `/submit?${params}`);
    const parent = c._embedded?.parentCommunity;
    return html`<li><a href="${target.href}">${c.name}${target.external ? html`<span aria-hidden="true"> ↗</span>` : ''}</a>${parent?.name ? html` <span class="muted">${parent.name}</span>` : ''}</li>`;
  })}</ul>` : html`<p class="empty">${t('ng:dso-selector.no-results', { type: typeName })}</p>`}
${ctx.c.pagination({ page: pageInfo.number, totalPages: pageInfo.totalPages })}`,
      };
    }, { cache: false });

    // Upload a file into new submissions (Angular's drop zone on MyDSpace:
    // POST multipart to /api/submission/workspaceitems with owningCollection)
    app.route('/mydspace/upload', async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const title = t('wf.upload.submit');
      const crumbs = [{ href: '/mydspace', label: t('ng:mydspace.breadcrumbs') }, { label: title }];
      const collectionId = ctx.query.get('collection') ?? '';
      if (!/^[0-9a-f-]{36}$/i.test(collectionId)) {
        const query = (ctx.query.get('query') ?? '').trim();
        const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
        const r = await ctx.api.get(`/api/core/collections/search/findSubmitAuthorized?query=${encodeURIComponent(query)}&embed=parentCommunity&page=${page}&size=10`);
        const collections = list(r.body, 'collections');
        const pageInfo = r.body?.page ?? { number: 0, totalPages: 0 };
        const typeName = t('ng:dso-selector.placeholder.type.collection');
        return {
          title, cacheable: false,
          body: html`${ctx.c.breadcrumbs(crumbs)}<h1>${t('wf.upload.choose-collection')}</h1>
<form class="search-form" method="get" role="search">
<input type="search" name="query" value="${query}" placeholder="${t('ng:dso-selector.placeholder', { type: typeName })}" aria-label="${t('ng:dso-selector.placeholder', { type: typeName })}">
<button type="submit">${t('search')}</button></form>
${collections.length ? html`<ul class="ui-select-list">${collections.map((c) => html`<li><a href="/mydspace/upload?collection=${c.uuid}">${c.name}</a>${c._embedded?.parentCommunity?.name ? html` <span class="muted">${c._embedded.parentCommunity.name}</span>` : ''}</li>`)}</ul>`
    : html`<p class="empty">${t('ng:dso-selector.no-results', { type: typeName })}</p>`}
${ctx.c.pagination({ page: pageInfo.number, totalPages: pageInfo.totalPages })}`,
        };
      }
      const col = await ctx.api.get(`/api/core/collections/${collectionId}`);
      if (!col.ok) {
        ctx.fail(404);
      }
      const here = `/mydspace/upload?collection=${collectionId}`;
      if (ctx.req.method === 'POST') {
        let uploaded = null;
        for await (const part of ctx.readMultipart()) {
          if (part.name === 'file' && part.filename) {
            uploaded = await ctx.api.upload('/api/submission/workspaceitems', [
              { name: 'owningCollection', value: collectionId },
              { name: 'file', filename: part.filename, type: part.type, stream: part.stream },
            ]);
          }
        }
        if (!uploaded) {
          ctx.flash(t('ng:mydspace.upload.upload-failed'), 'error');
          ctx.redirect(here);
        }
        if (!uploaded.ok) {
          ctx.flash(t(uploaded.status === 422 ? 'ng:mydspace.upload.upload-failed-manyentries' : 'ng:mydspace.upload.upload-failed'), 'error');
          ctx.redirect(here);
        }
        const items = list(uploaded.body, 'workspaceitems');
        if (items.length === 1) {
          // Angular opens the new submission
          ctx.redirect(pageLink(ctx, `/workspaceitems/${items[0].id}/edit`).href);
        }
        if (items.length > 1) {
          ctx.flash(t('ng:mydspace.upload.upload-multiple-successful', { qty: items.length }), 'success');
        } else {
          ctx.flash(t('ng:mydspace.upload.upload-failed'), 'error');
        }
        ctx.redirect('/mydspace?configuration=workspace');
      }
      return {
        title, cacheable: false,
        body: html`${ctx.c.breadcrumbs(crumbs)}<h1>${title}</h1>
<p>${t('wf.upload.collection')}: <strong>${col.body.name}</strong> (<a href="/mydspace/upload">${t('ng:form.cancel')}</a>)</p>
<p class="muted">${t('wf.upload.help')}</p>
${ctx.c.uiForm({
    action: here,
    upload: true,
    submit: t('wf.upload.submit'),
    cancel: '/mydspace',
    body: ctx.c.uiFile({ name: 'file', label: t('wf.upload.file'), required: true, maxBytes: ctx.limits.fileBytes }),
  })}`,
      };
    }, { methods: ['POST'], cache: false });
  },
};

/**
 * What the result cards need besides the search results, in parallel:
 * canEditItem of the workspace items' items (one request for all; Angular
 * asks per item), the actions of claimed tasks DSpace did not embed, the
 * submitters DSpace did not embed (submitterNames) and the duplicates of
 * task items when duplicate detection is on.
 */
async function enrich(ctx, data) {
  const entries = data.results.map((r) => describe(r.object));
  const workspaceItems = entries.filter((e) => e.kind === 'workspaceitem' && e.item).map((e) => e.item.uuid);
  const missingActions = entries.filter((e) => e.kind === 'claimedtask' && !e.task._embedded?.action);
  const taskItems = entries.filter((e) => (e.kind === 'pooltask' || e.kind === 'claimedtask') && e.item).map((e) => e.item.uuid);
  const [canEdit, actions, submitters, duplicates] = await Promise.all([
    featuresOfMany(ctx.api, 'core.items', workspaceItems, ['canEditItem']),
    Promise.all(missingActions.map(async (e) => {
      const href = e.task._links?.action?.href;
      const id = href ? href.split('/').pop() : null;
      const r = id ? await ctx.api.get(`/api/config/workflowactions/${encodeURIComponent(id)}`, ctx.shared) : null;
      return [e.task.id, r?.ok ? r.body : null];
    })),
    submitterNames(ctx, data.configuration, entries),
    taskItems.length
      ? ctx.publicApi.get('/api/config/properties/duplicate.enable', ctx.shared).then(async (r) => {
        if (!(r.ok && r.body?.values?.[0] === 'true')) {
          return [];
        }
        return Promise.all(taskItems.map(async (uuid) => {
          const d = await ctx.api.get(`/api/submission/duplicates/search/findByItem?uuid=${uuid}`);
          return [uuid, d.ok ? (d.body?.page?.totalElements ?? list(d.body, 'duplicates').length) : 0];
        }));
      })
      : [],
  ]);
  data.canEdit = canEdit;
  data.actions = new Map(actions);
  data.submitters = submitters;
  data.duplicates = new Map(duplicates);
}

// Discovery's names of the in-progress submission types (search.uniqueid is <type>-<id>)
const TASK_INDEX_TYPE = { pooltask: 'PoolTask', claimedtask: 'ClaimedTask' };

/**
 * The submitters of the tasks whose workflow item came without one, by task
 * id. DSpace embeds the submitter (embed=workflowitem/submitter) only for
 * those who may read that EPerson: an administrator or the submitter. For a
 * reviewer, who is neither, ConverterService drops it (Angular then shows
 * "N/A" too). Discovery indexes every in-progress submission with the
 * submitter's full name (or e-mail when the EPerson has no name) in the
 * "submitter" facet of the task configuration, and a reviewer may see it:
 * one facet request per task, narrowed to that task's index document.
 * @returns {Promise<Map<number, string>>}
 */
export async function submitterNames(ctx, configuration, entries) {
  const missing = entries.filter((e) => TASK_INDEX_TYPE[e.kind] && e.wfi && !e.wfi._embedded?.submitter);
  const names = await Promise.all(missing.map(async (e) => {
    const params = new URLSearchParams({
      configuration: configuration ?? 'workflow',
      query: `search.uniqueid:"${TASK_INDEX_TYPE[e.kind]}-${e.task.id}"`,
      size: '1',
    });
    const r = await ctx.api.get(`/api/discover/facets/submitter?${params}`);
    return [e.task.id, r.ok ? r.body?._embedded?.values?.[0]?.label : undefined];
  }));
  return new Map(names.filter(([, name]) => name));
}
