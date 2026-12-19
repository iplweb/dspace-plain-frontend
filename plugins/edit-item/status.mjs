// The "Status" tab and the pages its buttons open (dspace-angular
// item-status, item-withdraw, item-reinstate, item-private, item-public,
// item-move, item-delete, item-register-doi), with the same REST calls:
//
//   withdraw/reinstate   PATCH /api/core/items/<id> [{op: replace, path: /withdrawn, value}]
//   private/public       PATCH /api/core/items/<id> [{op: replace, path: /discoverable, value}]
//   move                 PUT /api/core/items/<id>/owningCollection?inheritPolicies=<bool> (uri-list)
//   delete               the "object-deletion" script (-i <uuid> [-c <relationship type ids>])
//   register DOI         POST /api/pid/identifiers?type=doi (uri-list: the item)
//   identifiers          GET /api/core/items/<id>/identifiers

import { list } from '../../src/core/api.mjs';
import { resolveRelationships } from './relationships.mjs';
import { handlesInternal } from '../../src/core/handles.mjs';
import { html } from '../../src/core/html.mjs';
import { confirmed } from '../../src/ui/forms.mjs';
import { dsoUrl } from '../../src/layout/util.mjs';
import {
  STATUS_FEATURES, failure, itemEditPage, itemSubPage, loadItem, metadataOverview, nameOf, processHref,
  purgePages, runScript,
} from './common.mjs';

/** Angular's labels: relationship type label -> message key ("isAuthorOfPublication" -> relationships.isAuthorOf). */
export function relationshipMessageKey(label) {
  if (label && label.indexOf('Of') > -1) {
    return `ng:relationships.${label.substring(0, label.indexOf('Of') + 2)}`;
  }
  return label ?? '';
}

/** The item's identifiers ([{ value, identifierType, identifierStatus }]), or null when not allowed. */
export async function itemIdentifiers(ctx, uuid) {
  const r = await ctx.api.get(`/api/core/items/${uuid}/identifiers`);
  return r.ok ? r.body?.identifiers ?? [] : null;
}

async function registerDoiEnabled(ctx) {
  const r = await ctx.publicApi.get('/api/config/properties/identifiers.item-status.register-doi', ctx.shared);
  return r.ok && r.body?.values?.[0] === 'true';
}

/** Should "Register DOI" be offered (item-status.component.ts)? No DOI, or a pending/minted one, and the config on. */
export function offerRegisterDoi(identifiers, enabled) {
  if (!enabled || identifiers === null) {
    return false;
  }
  const dois = identifiers.filter((i) => i?.identifierType === 'doi');
  return !dois.length || dois.some((i) => ['PENDING', 'MINTED', null, undefined].includes(i.identifierStatus));
}

/** The operations of the status tab, in Angular's order. */
function operations(item, can, showDoi) {
  const base = `/items/${item.uuid}/edit`;
  const ops = [
    ['authorizations', `${base}/authorizations`, 'canManagePolicies'],
    ['mappedCollections', `${base}/mapper`, 'canManageMappings'],
    item.withdrawn ? ['reinstate', `${base}/reinstate`, 'reinstateItem'] : ['withdraw', `${base}/withdraw`, 'withdrawItem'],
    item.discoverable ? ['private', `${base}/private`, 'canMakePrivate'] : ['public', `${base}/public`, 'canMakePrivate'],
    ['move', `${base}/move`, 'canMove'],
    ['delete', `${base}/delete`, 'canDelete'],
  ];
  if (showDoi) {
    ops.splice(ops.length - 1, 0, ['register-doi', `${base}/register-doi`, 'canRegisterDOI']);
  }
  return ops.map(([key, href, feature]) => ({ key, href, authorized: can.has(feature) }));
}

/** The item in the headers of the action pages: its handle, as Angular; with HANDLE_INTERNAL_ONLY its UUID. */
function shownId(ctx, item) {
  return (handlesInternal(ctx.config) ? item.uuid : item.handle) ?? '';
}

async function statusTab(ctx) {
  const { item, can } = await loadItem(ctx, { need: STATUS_FEATURES });
  const { t } = ctx;
  const [identifiers, doiEnabled] = await Promise.all([itemIdentifiers(ctx, item.uuid), registerDoiEnabled(ctx)]);
  // HANDLE_INTERNAL_ONLY: no handle row (src/core/handles.mjs)
  const data = handlesInternal(ctx.config)
    ? { id: item.uuid, lastModified: item.lastModified }
    : { id: item.uuid, handle: item.handle, lastModified: item.lastModified };
  const ops = operations(item, can, offerRegisterDoi(identifiers, doiEnabled));
  const href = dsoUrl(item);
  return itemEditPage(ctx, item, can, {
    tab: 'status',
    body: html`<p>${t('ng:item.edit.tabs.status.description')}</p>
<dl class="edit-status">
${Object.entries(data).map(([key, value]) => html`<dt>${t(`ng:item.edit.tabs.status.labels.${key}`)}:</dt><dd id="status-${key}">${value ?? ''}</dd>`)}
${(identifiers ?? []).filter((i) => i?.identifierType === 'doi').map((i) => html`<dt>${i.identifierType.toUpperCase()}</dt><dd>${i.value} (${t(`ng:item.edit.identifiers.doi.status.${i.identifierStatus}`)})</dd>`)}
<dt>${t('ng:item.edit.tabs.status.labels.itemPage')}:</dt><dd id="status-itemPage"><a href="${href}">${href}</a></dd>
</dl>
<div class="edit-operations">
${ops.map((op) => html`<div class="edit-operation" data-operation="${op.key}"><span class="label">${t(`ng:item.edit.tabs.status.buttons.${op.key}.label`)}</span>
<span>${op.authorized
    ? html`<a class="button secondary" href="${op.href}">${t(`ng:item.edit.tabs.status.buttons.${op.key}.button`)}</a>`
    : html`<button type="button" class="button secondary" disabled title="${t('ng:item.edit.tabs.status.buttons.unauthorized')}">${t(`ng:item.edit.tabs.status.buttons.${op.key}.button`)}</button>`}</span></div>`)}
</div>`,
  });
}

/**
 * The simple confirm pages (abstract-simple-item-action): header, description,
 * the item's metadata, "confirm" and "cancel".
 */
function simpleAction(key, feature, patch, predicate) {
  return async (ctx) => {
    const { item } = await loadItem(ctx, { need: [feature] });
    const { t } = ctx;
    const back = `/items/${item.uuid}/edit/status`;
    if (ctx.req.method === 'POST') {
      await ctx.readForm();
      const r = await ctx.api.patch(`/api/core/items/${item.uuid}`, patch);
      if (r.ok && predicate(r.body ?? {})) {
        purgePages(ctx, item.uuid);
        ctx.flash(t(`ng:item.edit.${key}.success`), 'success');
        ctx.redirect(back);
      }
      ctx.flash(failure(ctx, r, `ng:item.edit.${key}.error`), 'error');
      ctx.redirect(ctx.url.pathname);
    }
    const header = t(`ng:item.edit.${key}.header`, { id: shownId(ctx, item) });
    return itemSubPage(ctx, item, {
      title: header,
      body: html`<h1>${header}</h1>
<p>${t(`ng:item.edit.${key}.description`)}</p>
${metadataOverview(ctx, item)}
${ctx.c.uiForm({
    action: ctx.url.pathname,
    body: '',
    actions: html`<div class="ui-actions"><button type="submit" class="button perform-action">${t(`ng:item.edit.${key}.confirm`)}</button>
<a class="button secondary cancel" href="${back}">${t(`ng:item.edit.${key}.cancel`)}</a></div>`,
  })}`,
    });
  };
}

async function movePage(ctx) {
  const { item } = await loadItem(ctx, { need: ['canMove'], query: 'embed=owningCollection' });
  const { t } = ctx;
  const back = `/items/${item.uuid}/edit/status`;
  const owning = item._embedded?.owningCollection ?? null;
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    const target = form.get('collection') ?? '';
    if (!/^[0-9a-f-]{36}$/i.test(target) || target === owning?.uuid) {
      ctx.flash(t('ng:item.edit.move.error'), 'error');
      ctx.redirect(ctx.url.pathname + ctx.url.search);
    }
    const inherit = form.get('inheritPolicies') === 'on';
    const r = await ctx.api.uriList('PUT', `/api/core/items/${item.uuid}/owningCollection?inheritPolicies=${inherit}`,
      ctx.api.objectUri(`/core/collections/${target}`));
    if (!r.ok) {
      ctx.flash(failure(ctx, r, 'ng:item.edit.move.error'), 'error');
      ctx.redirect(ctx.url.pathname + ctx.url.search);
    }
    purgePages(ctx, item.uuid);
    ctx.flash(t('ng:item.edit.move.success'), 'success');
    ctx.redirect(back);
  }
  const query = (ctx.query.get('query') ?? '').trim();
  const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
  const r = await ctx.api.get(`/api/core/collections/search/findAdminAuthorized?query=${encodeURIComponent(query)}`
    + `&page=${page}&size=10&embed=parentCommunity`);
  const collections = list(r.body, 'collections');
  const head = t('ng:item.edit.move.head', { id: shownId(ctx, item) });
  const typeName = t('ng:dso-selector.placeholder.type.collection');
  return itemSubPage(ctx, item, {
    title: t('ng:item.edit.move.title'),
    body: html`<h1>${head}</h1>
<p>${t('ng:item.edit.move.description')}</p>
<section class="ui-card"><h2>${t('ng:dso-selector.placeholder', { type: typeName })}</h2><div class="ui-card-body">
<form class="search-form" method="get" role="search">
<input type="search" name="query" value="${query}" placeholder="${t('ng:item.edit.move.search.placeholder')}" aria-label="${t('ng:item.edit.move.search.placeholder')}">
<button type="submit">${t('search')}</button></form>
${ctx.c.uiForm({
    action: ctx.url.pathname + ctx.url.search,
    id: 'move-form',
    body: html`${collections.length ? html`<ul class="ui-select-list edit-radio-list">${collections.map((c) => {
      const current = c.uuid === owning?.uuid;
      return html`<li><label><input type="radio" name="collection" value="${c.uuid}"${current ? ' disabled' : ''} required> ${c.name}</label>${c._embedded?.parentCommunity?.name ? html` <span class="muted">${c._embedded.parentCommunity.name}</span>` : ''}${current ? html` <span class="badge">${t('edit.move.current')}</span>` : ''}</li>`;
    })}</ul>` : html`<p class="empty">${t('ng:dso-selector.no-results', { type: typeName })}</p>`}
${ctx.c.pagination({ page: r.body?.page?.number ?? 0, totalPages: r.body?.page?.totalPages ?? 0 })}
${ctx.c.uiCheckbox({ name: 'inheritPolicies', label: t('ng:item.edit.move.inheritpolicies.checkbox'), hint: t('ng:item.edit.move.inheritpolicies.tooltip') })}
<p>${t('ng:item.edit.move.inheritpolicies.description')}</p>`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="${back}"><span aria-hidden="true">←</span> ${t('ng:item.edit.move.cancel')}</a>
<button type="submit" class="button">${t('ng:item.edit.move.save-button')}</button>
<a class="button secondary" href="${ctx.url.pathname}">${t('ng:item.edit.move.discard-button')}</a></div>`,
  })}
</div></section>`,
  });
}

/** Relationship types of the item, for the "keep virtual metadata" choice of the delete page. */
async function relationshipTypes(ctx, uuid) {
  const r = await ctx.api.get(`/api/core/items/${uuid}/relationships?size=100&embed=relationshipType`
    + '&embed=leftItem&embed=rightItem');
  const byType = new Map();
  for (const rel of await resolveRelationships(ctx, list(r.body, 'relationships'), { types: true })) {
    const type = rel._embedded?.relationshipType;
    if (!type) {
      continue;
    }
    const isLeft = rel._embedded?.leftItem?.uuid === uuid;
    const other = isLeft ? rel._embedded?.rightItem : rel._embedded?.leftItem;
    const entry = byType.get(type.id) ?? { type, label: isLeft ? type.leftwardType : type.rightwardType, related: [] };
    if (other) {
      entry.related.push(other);
    }
    byType.set(type.id, entry);
  }
  return [...byType.values()];
}

async function deletePage(ctx) {
  const { item } = await loadItem(ctx, { need: ['canDelete'] });
  const { t } = ctx;
  const back = `/items/${item.uuid}/edit/status`;
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    if (!confirmed(form)) {
      return ctx.c.uiConfirm({
        title: t('ng:item.edit.delete.confirmation-title'),
        message: html`<strong>${t('ng:item.edit.delete.confirmation-message')}</strong> ${t('ng:item.edit.delete.confirmation-detail')}`,
        fields: form,
        confirm: t('ng:item.edit.delete.confirm'),
        cancel: ctx.url.pathname,
      });
    }
    const types = form.getAll('copyVirtualMetadata').filter((v) => /^\d+$/.test(v));
    const params = [{ name: '-i', value: item.uuid }];
    if (types.length) {
      params.push({ name: '-c', value: types.join(',') });
    }
    const r = await runScript(ctx, 'object-deletion', params);
    if (!r.ok || !r.body?.processId) {
      ctx.flash(failure(ctx, r, 'ng:item.edit.delete.error'), 'error');
      ctx.redirect(back);
    }
    purgePages(ctx, item.uuid);
    ctx.flash(t('ng:item.edit.delete.success'), 'success');
    ctx.redirect(processHref(ctx, r.body.processId));
  }
  const types = await relationshipTypes(ctx, item.uuid);
  const header = t('ng:item.edit.delete.header', { id: shownId(ctx, item) });
  return itemSubPage(ctx, item, {
    title: header,
    body: html`<h1>${header}</h1>
<p>${t('ng:item.edit.delete.description')}</p>
${metadataOverview(ctx, item)}
${ctx.c.uiForm({
    action: ctx.url.pathname,
    body: types.length ? html`<fieldset class="ui-field edit-virtual"><legend>${t('ng:virtual-metadata.delete-item.info')}</legend>
${types.map((x) => html`<div class="ui-check"><input type="checkbox" name="copyVirtualMetadata" value="${x.type.id}" id="vm-${x.type.id}">
<label for="vm-${x.type.id}"><strong>${t(relationshipMessageKey(x.label))}</strong></label>
<ul class="plain">${x.related.map((other) => html`<li><a href="${dsoUrl(other)}">${nameOf(other)}</a></li>`)}</ul></div>`)}
</fieldset>` : '',
    actions: html`<div class="ui-actions">${ctx.c.uiDangerButton({
      label: t('ng:item.edit.delete.confirm'),
      confirm: `${t('ng:item.edit.delete.confirmation-message')} ${t('ng:item.edit.delete.confirmation-detail')}`,
    })}<a class="button secondary cancel" href="${back}">${t('ng:item.edit.delete.cancel')}</a></div>`,
  })}`,
  });
}

async function registerDoiPage(ctx) {
  const { item } = await loadItem(ctx, { need: ['canRegisterDOI'] });
  const { t } = ctx;
  const back = `/items/${item.uuid}/edit/status`;
  if (ctx.req.method === 'POST') {
    await ctx.readForm();
    const r = await ctx.api.uriList('POST', '/api/pid/identifiers?type=doi', ctx.api.objectUri(`/core/items/${item.uuid}`));
    if (!r.ok) {
      ctx.flash(failure(ctx, r, 'ng:item.edit.register-doi.error'), 'error');
      ctx.redirect(back);
    }
    ctx.flash(t('ng:item.edit.register-doi.success'), 'success');
    ctx.redirect(back);
  }
  const identifiers = (await itemIdentifiers(ctx, item.uuid)) ?? [];
  const pending = identifiers.filter((i) => i?.identifierType === 'doi'
    && ['PENDING', 'MINTED', null, undefined].includes(i.identifierStatus));
  const header = t('ng:item.edit.register-doi.header');
  return itemSubPage(ctx, item, {
    title: header,
    body: html`<h1>${header}</h1>
<p>${t('ng:item.edit.register-doi.description')}</p>
${pending.length ? html`<p>${t('ng:item.edit.register-doi.to-update')}</p><ul>${pending.map((i) => html`<li><code>${i.value}</code> (${t(`ng:item.edit.identifiers.doi.status.${i.identifierStatus}`)})</li>`)}</ul>` : ''}
${metadataOverview(ctx, item)}
${ctx.c.uiForm({
    action: ctx.url.pathname,
    body: '',
    actions: html`<div class="ui-actions"><button type="submit" class="button perform-action">${t('ng:item.edit.register-doi.confirm')}</button>
<a class="button secondary cancel" href="${back}">${t('ng:item.edit.register-doi.cancel')}</a></div>`,
  })}`,
  });
}

export function registerStatus(app) {
  app.route('/items/:id/edit/status', statusTab, { cache: false });
  const post = { methods: ['POST'], cache: false };
  app.route('/items/:id/edit/withdraw', simpleAction('withdraw', 'withdrawItem',
    [{ op: 'replace', path: '/withdrawn', value: true }], (i) => i.withdrawn === true), post);
  app.route('/items/:id/edit/reinstate', simpleAction('reinstate', 'reinstateItem',
    [{ op: 'replace', path: '/withdrawn', value: false }], (i) => i.withdrawn === false), post);
  app.route('/items/:id/edit/private', simpleAction('private', 'canMakePrivate',
    [{ op: 'replace', path: '/discoverable', value: false }], (i) => i.discoverable === false), post);
  app.route('/items/:id/edit/public', simpleAction('public', 'canMakePrivate',
    [{ op: 'replace', path: '/discoverable', value: true }], (i) => i.discoverable === true), post);
  app.route('/items/:id/edit/move', movePage, post);
  app.route('/items/:id/edit/delete', deletePage, post);
  app.route('/items/:id/edit/register-doi', registerDoiPage, post);
}
