// Workflow pages of dspace-angular 10.1 (workflowitems-edit-page,
// workspaceitems-edit-page, admin/admin-workflow-page):
//
//   /workflowitems/<id>/view, /workspaceitems/<id>/view
//       the full item page of an item in the workflow / workspace
//   /workflowitems/<id>/delete      delete the item (DELETE …/workflowitems/<id>?expunge=true)
//   /workflowitems/<id>/sendback    send it back to the submitter's workspace (?expunge=false)
//   /workspaceitems/<id>/delete     discard a workspace item (DELETE …/workspaceitems/<id>)
//   /workflowitems/<id>/advanced?workflow=selectrevieweraction|scorereviewaction&claimedTask=<id>
//       advanced workflow: choose reviewers (submit_select_reviewer, eperson=…)
//       or score the item (submit_score, score, review)
//   /admin/workflow                 "Administer Workflow": discovery configuration
//       "supervision" with workflow items (Delete, Send back) and workspace
//       items (supervision orders, Delete, Policies, Supervision)
//   /admin/workflow/supervision/<item uuid>   create a supervision order
//       (POST /api/core/supervisionorders?uuid=&group=&type=EDITOR|OBSERVER)
//
// The admin sidebar's "Workflow" entry points to /admin/workflow.
// The "previous page" Angular goes back to after an action is the `next`
// parameter here (links from MyDSpace and the admin page carry it).

import { list, meta } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { safeNext } from '../../src/core/server.mjs';
import { confirmed } from '../../src/ui/forms.mjs';
import { isUuid } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { loadItem } from '../item/index.mjs';
import { discover, renderDiscover, useLiveSearch } from '../mydspace/search.mjs';
import { pageLink, personName } from '../mydspace/index.mjs';
import { useWorkflowMessages } from './messages.mjs';
import {
  createSupervisionOrder, deleteSupervisionOrder, deleteWorkflowItem, deleteWorkspaceItem, findWorkflowItem,
  findWorkspaceItem, submitTask, supervisionOrdersOf,
} from './rest.mjs';

const ADMIN = 'administratorOf';
const ORDER_TYPES = ['EDITOR', 'OBSERVER'];
const SELECT_REVIEWER = 'selectrevieweraction';
const RATING = 'scorereviewaction';

/** Angular's ds-modify-item-overview: field, value, language of every metadata value. */
function overview(ctx, item) {
  const { t } = ctx;
  const rows = Object.entries(item?.metadata ?? {}).flatMap(([field, values]) => values.map((v) => html`<tr>
<td>${field}</td><td>${v.value}</td><td>${v.language ?? ''}</td></tr>`));
  return html`<div class="ui-table-wrap"><table class="wf-overview" id="metadata"><thead><tr>
<th scope="col">${t('ng:item.edit.modify.overview.field')}</th><th scope="col">${t('ng:item.edit.modify.overview.value')}</th><th scope="col">${t('ng:item.edit.modify.overview.language')}</th>
</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function itemName(ctx, item) {
  return meta(item, 'dc.title') || item?.name || ctx.t('ng:mydspace.results.no-title');
}

/** Where to go after an action: ?next=… (same site only), else MyDSpace. */
function previous(ctx, fallback = '/mydspace') {
  return safeNext(ctx.query.get('next') ?? undefined, fallback);
}

export default {
  name: 'workflow',
  setup(app) {
    useLiveSearch(app);
    useAngularMessages(app);
    useWorkflowMessages(app);
    app.siteFeatures(ADMIN);

    // the admin sidebar entry (plugins/admin-menu registered it with a dspace-angular link)
    app.menu('admin', { id: 'workflow', href: '/admin/workflow' });

    // ---- views of items in progress ---------------------------------------

    async function itemView(ctx, kind) {
      ctx.requireLogin();
      const { t } = ctx;
      const object = kind === 'workflow' ? await findWorkflowItem(ctx, ctx.params.id, ['item']) : await findWorkspaceItem(ctx, ctx.params.id, ['item']);
      const itemUuid = object._embedded?.item?.uuid;
      if (!itemUuid) {
        ctx.fail(404);
      }
      const data = await loadItem(ctx, itemUuid);
      const key = kind === 'workflow' ? 'ng:workflow-item.view.breadcrumbs' : 'ng:workspace-item.view.breadcrumbs';
      const body = String(ctx.c.itemFullPage(data))
        // the full page's own breadcrumbs: replace with Angular's (item name > view)
        .replace(/<nav class="breadcrumbs"[\s\S]*?<\/nav>/, String(ctx.c.breadcrumbs([
          { href: '/mydspace', label: t('ng:mydspace.breadcrumbs') },
          { label: itemName(ctx, data.item) }, { label: t(key) },
        ])));
      return {
        title: t(kind === 'workflow' ? key : 'ng:workspace-item.view.title'),
        cacheable: false,
        bodyClass: 'page-item',
        head: html`<meta name="robots" content="noindex">`,
        body: raw(body),
      };
    }
    app.route('/workflowitems/:id/view', (ctx) => itemView(ctx, 'workflow'), { cache: false });
    app.route('/workspaceitems/:id/view', (ctx) => itemView(ctx, 'workspace'), { cache: false });

    // ---- delete / send back (WorkflowItemActionPageDirective) -------------

    /** The confirmation page of Angular's workflow-item-action-page and workspace delete page. */
    function actionPage(ctx, { type, prefix, item, back, crumbs, danger = true }) {
      const { t } = ctx;
      return {
        title: t(`ng:${prefix}.${type}.title`),
        cacheable: false,
        body: html`${ctx.c.breadcrumbs(crumbs)}
<h1>${t(`ng:${prefix}.${type}.header`)}</h1>
${item ? overview(ctx, item) : ''}
<form method="post" class="ui-actions">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="next" value="${back}">
<a class="button secondary" href="${back}">${t(`ng:${prefix}.${type}.button.cancel`)}</a>
${prefix === 'workspace-item' ? ctx.c.uiDangerButton({ label: t(`ng:${prefix}.${type}.button.confirm`), confirm: t('ng:submission.general.discard.confirm.info') })
    : html`<button type="submit" class="button${danger ? ' danger' : ''}">${t(`ng:${prefix}.${type}.button.confirm`)}</button>`}
</form>`,
      };
    }

    for (const [path, type, expunge] of [['delete', 'delete', true], ['sendback', 'send-back', false]]) {
      app.route(`/workflowitems/:id/${path}`, async (ctx) => {
        ctx.requireLogin();
        const { t } = ctx;
        const wfi = await findWorkflowItem(ctx, ctx.params.id, ['item']);
        const item = wfi._embedded?.item;
        if (ctx.req.method === 'POST') {
          const form = await ctx.readForm();
          const back = safeNext(form.get('next') ?? undefined, '/mydspace');
          const r = await deleteWorkflowItem(ctx.api, wfi.id, expunge);
          const state = r.ok ? 'success' : 'error';
          ctx.flash(`${t(`ng:workflow-item.${type}.notification.${state}.title`)}: ${t(`ng:workflow-item.${type}.notification.${state}.content`)}`, state);
          ctx.redirect(back);
        }
        return actionPage(ctx, {
          type, prefix: 'workflow-item', item, back: previous(ctx),
          crumbs: [{ href: '/mydspace', label: t('ng:mydspace.breadcrumbs') }, { label: itemName(ctx, item) }, { label: t('ng:workflow-item.edit.breadcrumbs') }],
        });
      }, { methods: ['POST'], cache: false });
    }

    app.route('/workspaceitems/:id/delete', async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const wsi = await findWorkspaceItem(ctx, ctx.params.id, ['item']);
      const item = wsi._embedded?.item;
      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        const back = safeNext(form.get('next') ?? undefined, '/mydspace');
        if (!confirmed(form)) {
          return ctx.c.uiConfirm({
            title: t('ng:workspace-item.delete.header'), message: t('ng:submission.general.discard.confirm.info'),
            confirm: t('ng:submission.general.discard.confirm.submit'), fields: form, cancel: back,
          });
        }
        const r = await deleteWorkspaceItem(ctx.api, wsi.id);
        if (r.ok) {
          ctx.flash(t('ng:workspace-item.delete.notification.success.title'), 'success');
          ctx.redirect(back);
        }
        ctx.flash(`${t('ng:workspace-item.delete.notification.error.title')}: ${t('ng:workspace-item.delete.notification.error.content')}`, 'error');
        ctx.redirect(`/workspaceitems/${wsi.id}/delete?next=${encodeURIComponent(back)}`);
      }
      return actionPage(ctx, {
        type: 'delete', prefix: 'workspace-item', item, back: previous(ctx),
        crumbs: [{ href: '/mydspace', label: t('ng:mydspace.breadcrumbs') }, { label: itemName(ctx, item) }, { label: t('ng:workspace-item.delete.breadcrumbs') }],
      });
    }, { methods: ['POST'], cache: false });

    // ---- advanced workflow ------------------------------------------------

    app.route('/workflowitems/:id/advanced', async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const type = ctx.query.get('workflow');
      const claimedTask = ctx.query.get('claimedTask') ?? '';
      if (![SELECT_REVIEWER, RATING].includes(type) || !/^\d+$/.test(claimedTask)) {
        ctx.fail(404);
      }
      const [wfi, action] = await Promise.all([
        findWorkflowItem(ctx, ctx.params.id, ['item']),
        ctx.api.get(`/api/config/workflowactions/${type}`, ctx.shared),
      ]);
      const item = wfi._embedded?.item;
      const info = action.body?.advancedInfo?.[0] ?? {};
      const back = previous(ctx, '/mydspace?configuration=workflow');
      const here = `${ctx.url.pathname}${ctx.url.search}`;
      const crumbs = [{ href: '/mydspace', label: t('ng:mydspace.breadcrumbs') }, { label: itemName(ctx, item) }, { label: t('ng:workflow-item.edit.breadcrumbs') }];
      let errors = {};
      const values = { review: '', score: '', eperson: ctx.query.getAll('eperson').filter(isUuid) };
      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        let body = null;
        if (type === RATING) {
          values.review = (form.get('review') ?? '').trim();
          values.score = form.get('score') ?? '';
          const score = Number.parseInt(values.score, 10);
          const max = Number(info.maxValue) || 5;
          if (!(score >= 1 && score <= max)) {
            errors.score = t('ng:advanced-workflow-action.rating.form.rating.error');
          }
          if (info.descriptionRequired && !values.review) {
            errors.review = t('ng:advanced-workflow-action.rating.form.review.error');
          }
          body = { submit_score: true, score };
          if (values.review !== '') {
            body.review = values.review;
          }
        } else {
          values.eperson = form.getAll('eperson').filter(isUuid);
          if (!values.eperson.length) {
            errors.eperson = t('ng:advanced-workflow-action.select-reviewer.no-reviewer-selected.error');
          }
          body = { submit_select_reviewer: true, eperson: values.eperson };
        }
        if (!Object.keys(errors).length) {
          const r = await submitTask(ctx.api, claimedTask, body);
          const state = r.ok ? 'success' : 'error';
          ctx.flash(`${t(`ng:workflow-item.${type}.notification.${state}.title`)}: ${t(`ng:workflow-item.${type}.notification.${state}.content`)}`, state);
          if (r.ok) {
            ctx.redirect(back);
          }
          errors = {};
        }
      }
      const title = t(`ng:workflow-item.${type}.header`);
      const form = type === RATING
        ? ratingForm(ctx, { info, values, errors })
        : await reviewerForm(ctx, { info, values, errors });
      return {
        title, cacheable: false, status: Object.keys(errors).length ? 422 : 200,
        body: html`${ctx.c.breadcrumbs(crumbs)}<h1>${title}</h1>
<form method="post" action="${here}" class="ui-form wide" id="advanced-form">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
${ctx.c.uiErrors(errors)}
${form}
</form>
${item ? overview(ctx, item) : ''}
<div class="ui-actions"><a class="button secondary" href="${back}">${t(`ng:workflow-item.${type}.button.cancel`)}</a>
<button type="submit" class="button" form="advanced-form">${t(`ng:workflow-item.${type}.button.confirm`)}</button></div>
${type === SELECT_REVIEWER ? html`<form id="reviewer-search" method="get" action="${ctx.url.pathname}">
${[['workflow', type], ['claimedTask', claimedTask], ...(ctx.query.get('next') ? [['next', ctx.query.get('next')]] : []),
    ...values.eperson.map((e) => ['eperson', e])].map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}</form>` : ''}`,
      };
    }, { methods: ['POST'], cache: false });

    function ratingForm(ctx, { info, values, errors }) {
      const { t } = ctx;
      const max = Number(info.maxValue) || 5;
      const stars = [];
      for (let n = max; n >= 1; n -= 1) {
        stars.push(html`<input type="radio" name="score" id="score-${n}" value="${n}"${String(values.score) === String(n) ? raw(' checked') : ''}${n === 1 ? raw(' required') : ''}>
<label for="score-${n}" title="${t('wf.rating.stars', { n, max })}">★<span class="visually-hidden">${t('wf.rating.stars', { n, max })}</span></label>`);
      }
      return html`<p>${t(info.descriptionRequired ? 'ng:advanced-workflow-action.rating.description-requiredDescription' : 'ng:advanced-workflow-action.rating.description')}</p>
${ctx.c.uiTextarea({ name: 'review', label: t('ng:advanced-workflow-action.rating.form.review.label'), value: values.review, required: Boolean(info.descriptionRequired), error: errors.review })}
<fieldset class="ui-field${errors.score ? ' has-error' : ''}" id="f-score"><legend>${t('ng:advanced-workflow-action.rating.form.rating.label')} <span class="ui-req" aria-hidden="true">*</span></legend>
<div class="wf-stars">${stars}</div>
${errors.score ? html`<div class="ui-note"><span class="ui-error">${errors.score}</span></div>` : ''}</fieldset>`;
    }

    /**
     * Angular's reviewers-list: with a group in the action's advancedInfo its
     * members (5 per page) and a search of the people who are not members;
     * without a group a search of all people. Chosen people are checkboxes
     * (radio buttons when only one reviewer may be chosen).
     */
    async function reviewerForm(ctx, { info, values, errors }) {
      const { t } = ctx;
      const group = info.group ?? null;
      const multiple = true; // AdvancedWorkflowActionSelectReviewerComponent.multipleReviewers
      const query = (ctx.query.get('query') ?? '').trim();
      const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
      const [members, found, chosen] = await Promise.all([
        group ? ctx.api.get(`/api/eperson/groups/${group}/epersons?page=${page}&size=5`) : null,
        query
          ? ctx.api.get(group
            ? `/api/eperson/epersons/search/isNotMemberOf?query=${encodeURIComponent(query)}&group=${group}&page=0&size=5`
            : `/api/eperson/epersons/search/byMetadata?query=${encodeURIComponent(query)}&page=0&size=5`)
          : null,
        Promise.all(values.eperson.map((uuid) => ctx.api.get(`/api/eperson/epersons/${uuid}`).then((r) => (r.ok ? r.body : null)))),
      ]);
      const picked = new Set(values.eperson);
      const row = (p) => html`<tr><td><input type="${multiple ? 'checkbox' : 'radio'}" name="eperson" value="${p.uuid}" id="ep-${p.uuid}"${picked.has(p.uuid) ? raw(' checked') : ''}></td>
<td><label for="ep-${p.uuid}">${personName(p)}</label></td><td>${p.email ?? ''}</td></tr>`;
      const table = (people, caption) => html`<div class="ui-table-wrap"><table class="ui-table"><caption>${caption}</caption><thead><tr>
<th scope="col">${t('wf.reviewers.select')}</th><th scope="col">${t('ng:admin.access-control.groups.form.members-list.table.name')}</th><th scope="col">${t('ng:admin.access-control.groups.form.members-list.table.email')}</th></tr></thead>
<tbody>${people.length ? people.map(row) : html`<tr><td colspan="3" class="empty">${t('wf.reviewers.none')}</td></tr>`}</tbody></table></div>`;
      const memberList = members?.ok ? list(members.body, 'epersons') : [];
      const shown = new Set(memberList.map((p) => p.uuid));
      const selectedOthers = chosen.filter((p) => p && !shown.has(p.uuid));
      return html`<p>${t(multiple ? 'ng:advanced-workflow-action.select-reviewer.description-multiple' : 'ng:advanced-workflow-action.select-reviewer.description-single')}</p>
<div id="f-eperson">${errors.eperson ? html`<p class="ui-error">${errors.eperson}</p>` : ''}</div>
${selectedOthers.length ? table(selectedOthers, t('wf.reviewers.selected')) : ''}
${group ? html`${table(memberList, t('wf.reviewers.members'))}${ctx.c.pagination({ page: members.body?.page?.number ?? 0, totalPages: members.body?.page?.totalPages ?? 0 })}` : ''}
${found ? table(found.ok ? list(found.body, 'epersons').filter((p) => !shown.has(p.uuid)) : [], t('wf.reviewers.search')) : ''}
<p><label for="reviewer-query">${t('wf.reviewers.search')}</label>
<input type="search" id="reviewer-query" name="query" value="${query}" form="reviewer-search"> <button type="submit" class="button small secondary" form="reviewer-search">${t('search')}</button></p>`;
    }

    // ---- Administer Workflow ----------------------------------------------

    app.component('adminWorkflowResult', (ctx, result, data) => {
      const { t } = ctx;
      const object = result.object;
      const item = object._embedded?.item;
      const next = encodeURIComponent(ctx.url.pathname + ctx.url.search);
      const card = item ? ctx.c.itemCard({ ...item, hitHighlights: result.hitHighlights }) : '';
      if (object.type === 'workflowitem') {
        return html`<div class="wf-admin-result">
<div class="wf-admin-badge"><span class="badge status-badge status-mydspaceWorkflow">${t('ng:admin.workflow.item.workflow')}</span></div>
${card}
<div class="mds-actions"><a class="button small secondary" href="/workflowitems/${object.id}/delete?next=${next}" title="${t('ng:admin.workflow.item.delete')}">🗑 ${t('ng:admin.workflow.item.delete')}</a>
<a class="button small secondary" href="/workflowitems/${object.id}/sendback?next=${next}" title="${t('ng:admin.workflow.item.send-back')}">☚ ${t('ng:admin.workflow.item.send-back')}</a></div>
</div>`;
      }
      if (object.type === 'workspaceitem') {
        const orders = data.orders.get(item?.uuid) ?? [];
        const policies = pageLink(ctx, `/items/${item?.uuid}/edit/authorizations`);
        return html`<div class="wf-admin-result">
<div class="wf-admin-badge"><span class="badge status-badge status-mydspaceWorkflow">${t('ng:admin.workflow.item.workspace')}</span></div>
${card}
${orders.length ? html`<div class="wf-supervised"><span>${t('ng:workflow-item.search.result.list.element.supervised-by')}</span>
${orders.map((o) => html`<form method="post" action="/admin/workflow/supervision-delete">
<input type="hidden" name="_token" value="${ctx.session.formToken}"><input type="hidden" name="id" value="${o.id}">
<input type="hidden" name="name" value="${o._embedded?.group?.name ?? ''}"><input type="hidden" name="next" value="${ctx.url.pathname + ctx.url.search}">
${ctx.c.uiDangerButton({ label: html`${o._embedded?.group?.name ?? o.id} ×`, confirm: `${t('ng:workflow-item.search.result.delete-supervision.modal.info')}` })}</form>`)}</div>` : ''}
<div class="mds-actions"><a class="button small secondary" href="/workspaceitems/${object.id}/delete?next=${next}">🗑 ${t('ng:admin.workflow.item.delete')}</a>
<a class="button small secondary" href="${policies.href}"><span aria-hidden="true">✎</span> ${t('ng:admin.workflow.item.policies')}${policies.external ? html`<span aria-hidden="true"> ↗</span>` : ''}</a>
${item ? html`<a class="button small secondary" href="/admin/workflow/supervision/${item.uuid}?next=${next}"><span aria-hidden="true">⚙</span> ${t('ng:admin.workflow.item.supervision')}</a>` : ''}</div>
</div>`;
      }
      return card;
    });

    app.route('/admin/workflow', async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const { t } = ctx;
      const view = await discover(ctx, { basePath: '/admin/workflow', configuration: 'supervision', embeds: ['item/thumbnail'] });
      if (view.redirect) {
        return { redirect: view.redirect, status: 302, cacheable: false };
      }
      if (view.error) {
        return {
          title: t('ng:admin.workflow.title'), status: 400, cacheable: false,
          body: html`<h1>${t('ng:admin.workflow.title')}</h1><p class="notice">${t('search.error', { message: view.error })}</p>`,
        };
      }
      const { data } = view;
      const workspaceItems = data.results.filter((r) => r.object.type === 'workspaceitem' && r.object._embedded?.item);
      // Angular asks the supervision orders of every workspace item (searchByItem, followLink group)
      data.orders = new Map(await Promise.all(workspaceItems.map(async (r) => {
        const uuid = r.object._embedded.item.uuid;
        return [uuid, await supervisionOrdersOf(ctx.api, uuid)];
      })));
      return {
        title: t('ng:admin.workflow.title'),
        cacheable: false,
        head: html`<meta name="robots" content="noindex">`,
        body: html`${ctx.c.breadcrumbs([{ label: t('ng:admin.workflow.breadcrumbs') }])}
<h1>${t('ng:admin.workflow.title')}</h1>
${renderDiscover(ctx, data, {
    placeholder: t('ng:search.search-form.placeholder'),
    results: html`<div class="results">${data.results.map((r) => ctx.c.adminWorkflowResult(r, data))}</div>`,
  })}`,
      };
    }, { cache: false });

    // supervision orders: create (Angular's supervision-group-selector modal) and delete
    app.route('/admin/workflow/supervision/:uuid', async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const { t } = ctx;
      if (!isUuid(ctx.params.uuid)) {
        ctx.fail(404);
      }
      const itemR = await ctx.api.get(`/api/core/items/${ctx.params.uuid}`);
      if (!itemR.ok) {
        ctx.fail(404);
      }
      const item = itemR.body;
      const back = previous(ctx, '/admin/workflow');
      const values = { type: ctx.query.get('type') ?? '', group: ctx.query.get('group') ?? '' };
      const errors = {};
      let error = '';
      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        values.type = form.get('type') ?? '';
        values.group = form.get('group') ?? '';
        if (!ORDER_TYPES.includes(values.type)) {
          errors.type = t('ng:supervision-group-selector.select.type-of-order.error');
        }
        if (!isUuid(values.group)) {
          errors.group = t('ng:supervision-group-selector.select.group.error');
        }
        if (!Object.keys(errors).length) {
          const r = await createSupervisionOrder(ctx.api, item.uuid, values.group, values.type);
          if (r.ok) {
            const g = await ctx.api.get(`/api/eperson/groups/${values.group}`);
            ctx.flash(t('ng:supervision-group-selector.notification.create.success.title', { name: g.body?.name ?? values.group }), 'success');
            ctx.redirect(back);
          }
          error = `${t('ng:supervision-group-selector.notification.create.failure.title')}: ${r.status === 422
            ? t('ng:supervision-group-selector.notification.create.already-existing') : r.error.formMessage(t)}`;
        }
      }
      // the group list of Angular's eperson-group-list: byMetadata search, 5 per page
      const query = (ctx.query.get('query') ?? '').trim();
      const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
      const [groups, selected] = await Promise.all([
        ctx.api.get(`/api/eperson/groups/search/byMetadata?query=${encodeURIComponent(query)}&page=${page}&size=5`),
        isUuid(values.group) ? ctx.api.get(`/api/eperson/groups/${values.group}`) : null,
      ]);
      const groupList = list(groups.body, 'groups');
      const pageInfo = groups.body?.page ?? { number: 0, totalPages: 0 };
      const keep = (changes) => {
        const p = new URLSearchParams(ctx.url.searchParams);
        for (const [k, v] of Object.entries(changes)) {
          if (v) {
            p.set(k, v);
          } else {
            p.delete(k);
          }
        }
        return `${ctx.url.pathname}?${p}`;
      };
      const title = t('ng:supervision-group-selector.header');
      return {
        title, cacheable: false, status: Object.keys(errors).length || error ? 422 : 200,
        body: html`${ctx.c.breadcrumbs([{ href: '/admin/workflow', label: t('ng:admin.workflow.breadcrumbs') }, { label: itemName(ctx, item) }, { label: title }])}
<h1>${title}</h1>
<p><strong>${itemName(ctx, item)}</strong></p>
<form class="search-form" method="get" role="search">
${values.type ? html`<input type="hidden" name="type" value="${values.type}">` : ''}
${values.group ? html`<input type="hidden" name="group" value="${values.group}">` : ''}
${ctx.query.get('next') ? html`<input type="hidden" name="next" value="${ctx.query.get('next')}">` : ''}
<input type="search" name="query" value="${query}" aria-label="${t('ng:admin.access-control.groups.search.head')}" placeholder="${t('ng:admin.access-control.groups.search.head')}">
<button type="submit">${t('search')}</button></form>
${ctx.c.uiForm({
    action: keep({}),
    error,
    errors,
    submit: t('ng:supervision-group-selector.button.save'),
    cancel: back,
    body: html`${ctx.c.uiSelect({
      name: 'type', label: t('ng:supervision-group-selector.select.type-of-order.label'), value: values.type, error: errors.type, required: true, empty: '',
      options: [['EDITOR', t('ng:supervision-group-selector.select.type-of-order.option.editor')], ['OBSERVER', t('ng:supervision-group-selector.select.type-of-order.option.observer')]],
    })}
<fieldset class="ui-field${errors.group ? ' has-error' : ''}" id="f-group"><legend>${t('ng:supervision-group-selector.select.group.label')} <span class="ui-req" aria-hidden="true">*</span></legend>
${errors.group ? html`<div class="ui-note"><span class="ui-error">${errors.group}</span></div>` : ''}
${ctx.c.uiTable({
    columns: [
      {
        key: 'select', label: t('ng:resource-policies.form.eperson-group-list.table.headers.action'),
        render: (g) => html`<input type="radio" name="group" value="${g.uuid}" id="g-${g.uuid}" required${g.uuid === values.group ? raw(' checked') : ''}>`,
      },
      { key: 'name', label: t('ng:resource-policies.form.eperson-group-list.table.headers.name'), render: (g) => html`<label for="g-${g.uuid}">${g.name}</label>` },
      { key: 'id', label: t('ng:resource-policies.form.eperson-group-list.table.headers.id'), render: (g) => g.uuid },
    ],
    // the chosen group stays in the list when it is not on this page
    rows: selected?.ok && !groupList.some((g) => g.uuid === values.group) ? [selected.body, ...groupList] : groupList,
    empty: t('wf.supervision.none'),
  })}
${ctx.c.pagination({ page: pageInfo.number, totalPages: pageInfo.totalPages })}</fieldset>`,
  })}`,
      };
    }, { methods: ['POST'], cache: false });

    app.route('/admin/workflow/supervision-delete', async (ctx) => {
      await ctx.requireFeature(ADMIN);
      if (ctx.req.method !== 'POST') {
        ctx.fail(405);
      }
      const { t } = ctx;
      const form = await ctx.readForm();
      const back = safeNext(form.get('next') ?? undefined, '/admin/workflow');
      const id = form.get('id') ?? '';
      const name = form.get('name') ?? '';
      if (!/^\d+$/.test(id)) {
        ctx.fail(400);
      }
      if (!confirmed(form)) {
        return ctx.c.uiConfirm({
          title: t('ng:workflow-item.search.result.delete-supervision.modal.header'),
          message: t('ng:workflow-item.search.result.delete-supervision.modal.info'),
          confirm: t('ng:workflow-item.search.result.delete-supervision.modal.confirm'),
          fields: form, cancel: back,
        });
      }
      const r = await deleteSupervisionOrder(ctx.api, id);
      ctx.flash(t(r.ok ? 'ng:workflow-item.search.result.notification.deleted.success' : 'ng:workflow-item.search.result.notification.deleted.failure', { name }),
        r.ok ? 'success' : 'error');
      ctx.redirect(back);
      return null;
    }, { methods: ['POST'], cache: false });
  },
};
