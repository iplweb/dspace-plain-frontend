// The item's "Version History" tab (item-page/versions) and creating a version
// (dso-versioning-modal / the row's "create" button), with Angular's REST calls:
//
//   history   GET /api/core/items/<id>/version?embed=versionhistory
//             GET /api/versioning/versionhistories/<id>/versions?embed=item&embed=eperson (10 per page)
//   rights    canEditVersion / canDeleteVersion / canCreateVersion per row (authorizations by uri)
//   draft     /api/submission/workspaceitems/search/item?uuid=, /api/workflow/workflowitems/search/item?uuid=
//   summary   PATCH /api/versioning/versions/<id> [{op: replace, path: /summary}]
//   create    POST /api/versioning/versions?summary=… (uri-list: the item), then its workspace item
//   delete    DELETE /api/core/items/<item of the version>

import { html, raw } from '../../src/core/html.mjs';
import { uriFeatures } from '../../src/core/authz.mjs';
import { angularHref } from '../../src/core/menu.mjs';
import { failure, itemEditPage, itemSubPage, loadItem, purgePages } from './common.mjs';
import { epersonName } from '../resource-policies/index.mjs';
import { pager } from './mapper.mjs';

const PAGE_SIZE = 10;

/** The item's version and its history (null when the item is not versioned). */
async function versionOf(ctx, uuid) {
  const r = await ctx.api.get(`/api/core/items/${uuid}/version?embed=versionhistory`);
  return r.ok && r.body?.id !== undefined ? r.body : null;
}

/** Where Angular sends the user to finish a draft version. */
function workspaceHref(ctx, id) {
  const local = `/workspaceitems/${id}/edit`;
  return ctx.app.match(local) ? local : angularHref(ctx.config, local) ?? local;
}

async function draftOf(ctx, itemUuid, hasDraft) {
  if (!hasDraft) {
    return {};
  }
  const ws = await ctx.api.get(`/api/submission/workspaceitems/search/item?uuid=${itemUuid}`);
  if (ws.ok && ws.body?.id !== undefined) {
    return { workspaceId: ws.body.id };
  }
  const wf = await ctx.api.get(`/api/workflow/workflowitems/search/item?uuid=${itemUuid}`);
  return wf.ok && wf.body?.id !== undefined ? { workflowId: wf.body.id } : {};
}

async function showSubmitter(ctx) {
  const [cfg, site] = await Promise.all([
    ctx.api.get('/api/config/properties/versioning.item.history.include.submitter'),
    ctx.api.get('/api/authz/authorizations/search/object?uri=' + encodeURIComponent(ctx.api.objectUri('/core/sites'))
      + '&feature=administratorOf&feature=isCommunityAdmin&feature=isCollectionAdmin&embed=feature'),
  ]);
  const include = String(cfg.body?.values?.[0] ?? 'false') === 'true';
  return include && (site.body?._embedded?.authorizations ?? []).length > 0;
}

async function historyTab(ctx) {
  const { item, can } = await loadItem(ctx, { need: ['canManageVersions'], query: '' });
  const { t } = ctx;
  const back = ctx.url.pathname;
  const itemVersion = await versionOf(ctx, item.uuid);
  const history = itemVersion?._embedded?.versionhistory;
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    const id = form.get('version') ?? '';
    if (!/^\d+$/.test(id)) {
      ctx.fail(400);
    }
    const number = form.get('number') ?? id;
    const r = await ctx.api.patch(`/api/versioning/versions/${id}`, [{ op: 'replace', path: '/summary', value: form.get('summary') ?? '' }]);
    if (r.ok) {
      ctx.flash(t('ng:item.version.edit.notification.success', { version: number }), 'success');
    } else {
      ctx.flash(failure(ctx, r, 'ng:item.version.edit.notification.failure').replace('{version}', number), 'error');
    }
    purgePages(ctx, item.uuid);
    ctx.redirect(`${back}#version-row-${id}`);
  }
  if (!history) {
    return itemEditPage(ctx, item, can, { tab: 'versionhistory', body: html`<div class="ui-alert">${t('ng:item.version.history.empty')}</div>` });
  }
  const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
  const [versions, submitter] = await Promise.all([
    ctx.api.get(`/api/versioning/versionhistories/${history.id}/versions?page=${page}&size=${PAGE_SIZE}&embed=item&embed=eperson`),
    showSubmitter(ctx),
  ]);
  const rows = versions.body?._embedded?.versions ?? [];
  const hasDraft = Boolean(history.draftVersion);
  const details = await Promise.all(rows.map(async (v) => {
    const uri = ctx.api.objectUri(`/versioning/versions/${v.id}`);
    const [features, draft] = await Promise.all([
      uriFeatures(ctx.api, uri, ['canEditVersion', 'canDeleteVersion', 'canCreateVersion']),
      draftOf(ctx, v._embedded?.item?.uuid, hasDraft),
    ]);
    return { features, ...draft };
  }));
  const editing = ctx.query.get('edit');
  const body = html`<h2 class="h4">${t('ng:item.version.history.head')}</h2>
<div class="ui-alert">${t('ng:item.version.history.selected.alert', { version: itemVersion.version })}</div>
<div class="ui-table-wrap"><table class="ui-table versions"><thead><tr>
<th scope="col">${t('ng:item.version.history.table.version')}</th>
${submitter ? html`<th scope="col">${t('ng:item.version.history.table.editor')}</th>` : ''}
<th scope="col">${t('ng:item.version.history.table.date')}</th><th scope="col">${t('ng:item.version.history.table.summary')}</th></tr></thead>
<tbody>${rows.map((v, i) => {
    const d = details[i];
    const draft = d.workspaceId !== undefined || d.workflowId !== undefined;
    const versionItem = v._embedded?.item;
    const created = v.created ? new Date(v.created).toISOString().replace('T', ' ').slice(0, 19) : '';
    const isEditing = editing === String(v.id) && d.features.has('canEditVersion');
    return html`<tr id="version-row-${v.id}">
<td class="version-cell"><div class="left-column">${draft ? v.version : html`<a href="/items/version/${v.id}">${v.version}</a>`}${v.id === itemVersion.id ? html`<span>*</span>` : ''}
${d.workspaceId !== undefined ? html` <span class="badge">${t('ng:item.version.history.table.workspaceItem')}</span>` : ''}
${d.workflowId !== undefined ? html` <span class="badge">${t('ng:item.version.history.table.workflowItem')}</span>` : ''}</div>
<div class="right-column">
${d.workspaceId !== undefined ? html`<a class="button small secondary" href="${workspaceHref(ctx, d.workspaceId)}" title="${t('ng:item.version.history.table.action.editWorkspaceItem')}">✎<span class="visually-hidden"> ${t('ng:item.version.history.table.action.editWorkspaceItem')}</span></a>` : ''}
${d.features.has('canCreateVersion') && versionItem ? (hasDraft
    ? html`<span class="button small secondary disabled" title="${t('ng:item.version.history.table.action.hasDraft')}" aria-disabled="true">⑂</span>`
    : html`<a class="button small secondary" href="/items/${versionItem.uuid}/version/create?from=${item.uuid}" title="${t('ng:item.version.history.table.action.newVersion')}">⑂<span class="visually-hidden"> ${t('ng:item.version.history.table.action.newVersion')}</span></a>`) : ''}
${d.features.has('canDeleteVersion') && versionItem ? html`<a class="button small danger" href="${back}/delete?version=${v.id}" title="${t('ng:item.version.history.table.action.deleteVersion')}">🗑<span class="visually-hidden"> ${t('ng:item.version.history.table.action.deleteVersion')}</span></a>` : ''}
</div></td>
${submitter ? html`<td>${epersonName(v._embedded?.eperson) || v.submitterName || ''}</td>` : ''}
<td>${created}</td>
<td class="summary-cell">${isEditing ? html`<form method="post" action="${back}" class="inline-form">
<input type="hidden" name="_token" value="${ctx.session.formToken}"><input type="hidden" name="version" value="${v.id}"><input type="hidden" name="number" value="${v.version}">
<input type="text" name="summary" value="${v.summary ?? ''}" aria-label="${t('ng:item.version.history.table.action.editSummary')}" autofocus>
<a class="button small secondary" href="${back}#version-row-${v.id}" title="${t('ng:item.version.history.table.action.discardSummary')}">↶<span class="visually-hidden"> ${t('ng:item.version.history.table.action.discardSummary')}</span></a>
<button type="submit" class="button small" title="${t('ng:item.version.history.table.action.saveSummary')}">✓<span class="visually-hidden"> ${t('ng:item.version.history.table.action.saveSummary')}</span></button></form>`
    : html`<span>${v.summary ?? ''}</span>${d.features.has('canEditVersion') && !editing ? html` <a class="button small secondary" href="${back}?edit=${v.id}#version-row-${v.id}" title="${t('ng:item.version.history.table.action.editSummary')}">✎<span class="visually-hidden"> ${t('ng:item.version.history.table.action.editSummary')}</span></a>` : ''}`}</td>
</tr>`;
  })}</tbody></table></div>
${pager(ctx, versions.body?.page)}
<div>*\u00a0${t('ng:item.version.history.selected')}</div>`;
  return itemEditPage(ctx, item, can, { tab: 'versionhistory', body });
}

async function deleteVersionPage(ctx) {
  const { item } = await loadItem(ctx, { need: ['canManageVersions'], query: '' });
  const { t } = ctx;
  const id = ctx.query.get('version') ?? '';
  if (!/^\d+$/.test(id)) {
    ctx.fail(404);
  }
  const found = await ctx.api.get(`/api/versioning/versions/${id}?embed=item&embed=versionhistory`);
  if (!found.ok || !found.body?._embedded?.item) {
    ctx.fail(404);
  }
  const version = found.body;
  const target = version._embedded.item;
  const back = `/items/${item.uuid}/edit/versionhistory`;
  if (ctx.req.method === 'POST') {
    await ctx.readForm();
    let r = await ctx.api.del(`/api/core/items/${target.uuid}`);
    if (r.status === 422 && target.inArchive === false) {
      // A draft version is a workspace item, which REST does not delete through
      // /core/items (Angular fails here); discard it as the workspace does.
      const ws = await ctx.api.get(`/api/submission/workspaceitems/search/item?uuid=${target.uuid}`);
      if (ws.ok && ws.body?.id !== undefined) {
        r = await ctx.api.del(`/api/submission/workspaceitems/${ws.body.id}`);
      }
    }
    purgePages(ctx, item.uuid);
    purgePages(ctx, target.uuid);
    if (!r.ok) {
      ctx.flash(t('ng:item.version.delete.notification.failure', { version: version.version }), 'error');
      ctx.redirect(back);
    }
    ctx.flash(t('ng:item.version.delete.notification.success', { version: version.version }), 'success');
    if (target.uuid !== item.uuid) {
      ctx.redirect(back);
    }
    // the shown version itself was deleted: Angular goes to the latest version's history
    const latest = await ctx.api.get(`/api/versioning/versionhistories/${version._embedded.versionhistory?.id}/versions?size=1&embed=item`);
    const next = latest.body?._embedded?.versions?.[0]?._embedded?.item;
    ctx.redirect(next ? `/items/${next.uuid}/edit/versionhistory` : '/');
  }
  return itemSubPage(ctx, item, {
    title: t('ng:item.version.delete.modal.header'),
    body: ctx.c.uiConfirm({
      title: t('ng:item.version.delete.modal.header'),
      message: t('ng:item.version.delete.modal.text', { version: version.version }),
      action: ctx.url.pathname + ctx.url.search,
      confirm: t('ng:item.version.delete.modal.button.confirm'),
      cancel: back,
    }).body ?? '',
  });
}

async function createVersionPage(ctx) {
  const { item } = await loadItem(ctx, { need: ['canCreateVersion'], query: '' });
  const { t } = ctx;
  const itemVersion = await versionOf(ctx, item.uuid);
  const history = itemVersion?._embedded?.versionhistory;
  const from = ctx.query.get('from');
  const back = /^[0-9a-f-]{36}$/i.test(from ?? '') ? `/items/${from}/edit/versionhistory` : `/items/${item.uuid}`;
  if (history?.draftVersion) {
    ctx.flash(t('ng:item.page.version.hasDraft'), 'error');
    ctx.redirect(back);
  }
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    const summary = (form.get('summary') ?? '').trim();
    const r = await ctx.api.uriList('POST', `/api/versioning/versions${summary ? `?summary=${encodeURIComponent(summary)}` : ''}`,
      ctx.api.objectUri(`/core/items/${item.uuid}`));
    if (!r.ok || r.body?.id === undefined) {
      ctx.flash(failure(ctx, r, 'ng:item.version.create.notification.failure'), 'error');
      ctx.redirect(ctx.url.pathname + ctx.url.search);
    }
    ctx.flash(t('ng:item.version.create.notification.success', { version: r.body.version }), 'success');
    purgePages(ctx, item.uuid);
    const created = await ctx.api.get(`/api/versioning/versions/${r.body.id}/item`);
    const ws = created.body?.uuid ? await ctx.api.get(`/api/submission/workspaceitems/search/item?uuid=${created.body.uuid}`) : null;
    ctx.redirect(ws?.ok && ws.body?.id !== undefined ? workspaceHref(ctx, ws.body.id) : back);
  }
  return itemSubPage(ctx, item, {
    title: t('ng:item.version.create.modal.header'),
    body: html`<h1>${t('ng:item.version.create.modal.header')}</h1>
<p>${t('ng:item.version.create.modal.text')}${itemVersion ? html` ${t('ng:item.version.create.modal.text.startingFrom', { version: itemVersion.version })}` : ''}</p>
${ctx.c.uiForm({
    action: ctx.url.pathname + ctx.url.search,
    body: ctx.c.uiText({ name: 'summary', label: t('ng:item.version.create.modal.form.summary.label'), placeholder: t('ng:item.version.create.modal.form.summary.placeholder') }),
    actions: html`<p class="muted">${t('ng:item.version.create.modal.submitted.text')}</p>
<div class="ui-actions"><a class="button secondary" href="${back}" title="${t('ng:item.version.create.modal.button.cancel.tooltip')}">${t('ng:item.version.create.modal.button.cancel')}</a>
<button type="submit" class="button" title="${t('ng:item.version.create.modal.button.confirm.tooltip')}">${t('ng:item.version.create.modal.button.confirm')}</button></div>`,
  })}`,
  });
}

export function registerVersions(app) {
  app.route('/items/:id/edit/versionhistory', historyTab, { methods: ['POST'], cache: false });
  app.route('/items/:id/edit/versionhistory/delete', deleteVersionPage, { methods: ['POST'], cache: false });
  app.route('/items/:id/version/create', createVersionPage, { methods: ['POST'], cache: false });
}
