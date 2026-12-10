// The item's "Relationships" tab (item-relationships) and its lookup (Angular's
// relation lookup modal: local entities and external sources), with Angular's
// REST calls:
//
//   types     /api/core/relationshiptypes/search/byEntityType?type=<entity>&size=100, /api/core/entitytypes
//   list      /api/core/relationships/search/byLabel?relatedEntityType=<type>&label=<label>&dso=<item>
//   remove    DELETE /api/core/relationships/<id>?copyVirtualMetadata=all|left|right|none
//   add       POST /api/core/relationships?relationshipType=<id>[&leftwardValue=|&rightwardValue=<name variant>]
//             (uri-list: left item, right item); name variants: plugins/common/name-variants.mjs
//   lookup    /api/discover/search/objects?configuration=<related type, lower case>, excluding the item
//   external  /api/integration/externalsources/search/findByEntityType?entityType=<related type>,
//             …/<source>/entries?query=; import POST /api/core/items?owningCollection=<id> (uri-list: the entry),
//             collections from /api/core/collections/search/findSubmitAuthorizedByEntityType

import { list, meta } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../src/layout/util.mjs';
import { failure, itemEditPage, itemSubPage, loadItem, nameOf, purgePages } from './common.mjs';
import { excludeQuery, pager } from './mapper.mjs';
import { keepSelection } from '../../src/ui/index.mjs';
import {
  postedVariant, relationshipQuery, saveVariant, saveVariantsField, usesNameVariants, variantField,
} from '../common/name-variants.mjs';

const PAGE_SIZE = 10;
/** Relationships per type on the tab (Angular: 5 per page, with a pager). */
const LIST_SIZE = 10;

/** Relationship types of the entity type, each with the side(s) the item is on. */
export async function sidesOf(ctx, entityType) {
  const [r, types] = await Promise.all([
    ctx.api.get(`/api/core/relationshiptypes/search/byEntityType?type=${encodeURIComponent(entityType)}&size=100&embed=leftType&embed=rightType`),
    ctx.api.get('/api/core/entitytypes?size=100'),
  ]);
  // the search ignores the embeds: entity types by the id in the links
  const byId = new Map(list(types.body, 'entitytypes').map((e) => [String(e.id), e]));
  const linked = (type, name) => type._embedded?.[name] ?? byId.get(String(type._links?.[name]?.href ?? '').split('/').pop());
  const sides = [];
  for (const type of list(r.body, 'relationshiptypes')) {
    const left = linked(type, 'leftType');
    const right = linked(type, 'rightType');
    if (left?.label === entityType) {
      sides.push({ type, isLeft: true, label: type.leftwardType, related: right?.label });
    }
    // a type between items of the same entity type shows the other direction too (unless both labels are equal)
    if (right?.label === entityType && !(left?.label === entityType && type.leftwardType === type.rightwardType)) {
      sides.push({ type, isLeft: false, label: type.rightwardType, related: left?.label });
    }
  }
  return sides;
}

const idOf = (link) => String(link?.href ?? '').split('/').pop();

/**
 * DSpace leaves the embeds out of relationship lists: fill rel._embedded with
 * the left and right items (and the relationship types when asked), fetched
 * once each, as Angular follows the links.
 */
export async function resolveRelationships(ctx, rels, { types = false } = {}) {
  const ids = new Set(rels.flatMap((rel) => [idOf(rel._links?.leftItem), idOf(rel._links?.rightItem)]).filter(isUuid));
  const typeIds = types ? new Set(rels.map((rel) => idOf(rel._links?.relationshipType)).filter(Boolean)) : new Set();
  const [items, typeList] = await Promise.all([
    Promise.all([...ids].map((id) => ctx.api.get(`/api/core/items/${id}`).then((r) => [id, r.ok ? r.body : null]))),
    Promise.all([...typeIds].map((id) => ctx.api.get(`/api/core/relationships/${id}/relationshipType`).then((r) => [id, r.ok ? r.body : null]))),
  ]);
  const byId = new Map(items);
  const typeByRel = new Map(typeList);
  for (const rel of rels) {
    rel._embedded = {
      ...rel._embedded,
      leftItem: rel._embedded?.leftItem ?? byId.get(idOf(rel._links?.leftItem)) ?? { uuid: idOf(rel._links?.leftItem) },
      rightItem: rel._embedded?.rightItem ?? byId.get(idOf(rel._links?.rightItem)) ?? { uuid: idOf(rel._links?.rightItem) },
      ...(types ? { relationshipType: rel._embedded?.relationshipType ?? typeByRel.get(idOf(rel._links?.relationshipType)) } : {}),
    };
  }
  return rels;
}

/** Angular's getRelationshipMessageKey: relationships.<entity type>.<label>.<related type>. */
export function sideTitle(ctx, entityType, side) {
  const key = `ng:relationships.${entityType}.${side.label}.${side.related}`;
  const text = ctx.t(key);
  return text === key ? side.label : text;
}

/** Angular's deleteRelationship: which side keeps a copy of the virtual metadata. */
export function copyVirtualMetadata(keepLeft, keepRight) {
  if (keepLeft && keepRight) {
    return 'all';
  }
  if (keepLeft) {
    return 'left';
  }
  return keepRight ? 'right' : 'none';
}

/** One page of the item's relationships on this side: { rels, page } (page: DSpace's page info). */
async function relationshipsOf(ctx, item, side, { page = 0, size = 100 } = {}) {
  const r = await ctx.api.get(`/api/core/relationships/search/byLabel?relatedEntityType=${encodeURIComponent(side.related)}&label=${encodeURIComponent(side.label)}&dso=${item.uuid}&page=${page}&size=${size}&embed=leftItem&embed=rightItem`);
  const rels = list(r.body, 'relationships').filter((rel) => idOf(rel._links?.[side.isLeft ? 'leftItem' : 'rightItem']) === item.uuid);
  return { rels: await resolveRelationships(ctx, rels), page: r.body?.page ?? null };
}

/** Page number (0-based) of one side's list: ?rel<n>=<page from 1>. */
const listPage = (ctx, i) => Math.max(0, (Number.parseInt(ctx.query.get(`rel${i}`) ?? '1', 10) || 1) - 1);

async function relationshipsTab(ctx) {
  const { item, can } = await loadItem(ctx, { need: ['canManageRelationships'] });
  const { t } = ctx;
  const entityType = meta(item, 'dspace.entity.type');
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    const removals = form.getAll('remove').filter((id) => /^\d+$/.test(id));
    if (!removals.length) {
      ctx.flash(t('edit.nochanges'));
      ctx.redirect(ctx.url.pathname);
    }
    const failed = [];
    for (const id of removals) {
      const copy = copyVirtualMetadata(form.get(`keepLeft.${id}`) === 'on', form.get(`keepRight.${id}`) === 'on');
      const r = await ctx.api.del(`/api/core/relationships/${id}?copyVirtualMetadata=${copy}`);
      if (!r.ok) {
        failed.push(failure(ctx, r, 'ng:item.edit.relationships.notifications.failed.title'));
      }
      purgePages(ctx, form.get(`related.${id}`) ?? item.uuid);
    }
    purgePages(ctx, item.uuid);
    if (failed.length) {
      ctx.flash(failed.join(' '), 'error');
    } else {
      ctx.flash(t('ng:item.edit.relationships.notifications.saved.content'), 'success');
    }
    ctx.redirect(ctx.url.pathname);
  }
  if (!entityType) {
    return itemEditPage(ctx, item, can, { tab: 'relationships', body: html`<div class="ui-alert">${t('ng:item.edit.relationships.no-entity-type')}</div>` });
  }
  const sides = await sidesOf(ctx, entityType);
  const lists = await Promise.all(sides.map((side, i) => relationshipsOf(ctx, item, side, { page: listPage(ctx, i), size: LIST_SIZE })));
  const buttons = html`<div class="ui-actions"><a class="button secondary" href="${ctx.url.pathname}">${t('ng:item.edit.relationships.discard-button')}</a>
<button type="submit" class="button">${t('ng:item.edit.relationships.save-button')}</button></div>`;
  // removals marked on other pages of the lists are kept (ui.js), as Angular's pending updates
  const body = html`<form method="post" class="item-relationships"${keepSelection(ctx, `${ctx.url.pathname}#remove`, 'remove')}>
<input type="hidden" name="_token" value="${ctx.session.formToken}">
${buttons}
${sides.map((side, i) => html`<section class="relationship-list">
<h2 class="h4">${sideTitle(ctx, entityType, side)}
<a class="button small" href="/items/${item.uuid}/edit/relationships/add?type=${side.type.id}&amp;side=${side.isLeft ? 'left' : 'right'}">+ ${t('ng:item.edit.relationships.edit.buttons.add')}</a></h2>
${lists[i].rels.length ? html`<ul class="plain relationship-rows">${lists[i].rels.map((rel) => {
    const related = side.isLeft ? rel._embedded.rightItem : rel._embedded.leftItem;
    const relatedName = nameOf(related);
    return html`<li class="relationship-row">
<input type="hidden" name="related.${rel.id}" value="${related?.uuid ?? ''}">
<a href="${dsoUrl(related)}">${relatedName}</a>
<label class="remove"><input type="checkbox" name="remove" value="${rel.id}"> ${t('ng:item.edit.relationships.edit.buttons.remove')}</label>
<span class="keep-virtual muted">${t('edit.relationships.keep')}:
<label><input type="checkbox" name="keep${side.isLeft ? 'Left' : 'Right'}.${rel.id}"> ${nameOf(item)}</label>
<label><input type="checkbox" name="keep${side.isLeft ? 'Right' : 'Left'}.${rel.id}"> ${relatedName}</label></span>
</li>`;
  })}</ul>` : html`<p>${t('ng:item.edit.relationships.no-relationships')}</p>`}
${ctx.c.pagination({ page: lists[i].page?.number ?? 0, totalPages: lists[i].page?.totalPages ?? 0, param: `rel${i}` })}
</section>`)}
${buttons}
</form>`;
  return itemEditPage(ctx, item, can, { tab: 'relationships', body });
}

async function addRelationships(ctx, item, side, uuids, isRepeatable, variants = new Map()) {
  const { t } = ctx;
  const failed = [];
  for (const uuid of isRepeatable ? uuids : uuids.slice(0, 1)) {
    const self = ctx.api.objectUri(`/core/items/${item.uuid}`);
    const other = ctx.api.objectUri(`/core/items/${uuid}`);
    const [leftUri, rightUri] = side.isLeft ? [self, other] : [other, self];
    const r = await ctx.api.uriList('POST', `/api/core/relationships?${relationshipQuery(side.type.id, variants.get(uuid), side.isLeft)}`, `${leftUri} \n ${rightUri}`);
    if (!r.ok) {
      failed.push(failure(ctx, r, 'ng:item.edit.relationships.notifications.failed.title'));
    }
    purgePages(ctx, uuid);
  }
  purgePages(ctx, item.uuid);
  if (failed.length) {
    ctx.flash(failed.join(' '), 'error');
  } else {
    ctx.flash(t('ng:item.edit.relationships.notifications.saved.content'), 'success');
  }
}

/** The lookup page: search local entities or an external source and add them. */
async function addPage(ctx) {
  const { item } = await loadItem(ctx, { need: ['canManageRelationships'] });
  const { t } = ctx;
  const entityType = meta(item, 'dspace.entity.type');
  const sides = entityType ? await sidesOf(ctx, entityType) : [];
  const side = sides.find((s) => String(s.type.id) === ctx.query.get('type') && s.isLeft === (ctx.query.get('side') !== 'right'));
  if (!side) {
    ctx.fail(404);
  }
  const back = `/items/${item.uuid}/edit/relationships`;
  const max = side.isLeft ? side.type.rightMaxCardinality : side.type.leftMaxCardinality;
  const repeatable = max === null || max === undefined || max > 1;
  const { rels: existing } = await relationshipsOf(ctx, item, side);
  // Angular's relationship editor turns name variants on (Person; OrgUnit always)
  const withVariants = usesNameVariants(side.related, 'true');
  const related = new Set(existing.map((rel) => (side.isLeft ? rel._embedded.rightItem?.uuid : rel._embedded.leftItem?.uuid)));
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    if (form.get('op') === 'import') {
      const source = form.get('source') ?? '';
      const entry = form.get('entry') ?? '';
      const collection = form.get('collection') ?? '';
      if (!/^[\w.-]+$/.test(source) || !entry || !isUuid(collection)) {
        ctx.fail(400);
      }
      const created = await ctx.api.uriList('POST', `/api/core/items?owningCollection=${collection}`,
        ctx.api.objectUri(`/integration/externalsources/${source}/entryValues/${encodeURIComponent(entry)}`));
      if (!created.ok || !created.body?.uuid) {
        ctx.flash(failure(ctx, created, 'ng:item.edit.relationships.notifications.failed.title'), 'error');
        ctx.redirect(ctx.url.pathname + ctx.url.search);
      }
      await addRelationships(ctx, item, side, [created.body.uuid], true);
      ctx.redirect(back);
    }
    const uuids = form.getAll('id').filter((id) => isUuid(id) && !related.has(id));
    if (!uuids.length) {
      ctx.flash(t('edit.nochanges'));
      ctx.redirect(ctx.url.pathname + ctx.url.search);
    }
    const variants = new Map();
    if (withVariants) {
      for (const uuid of uuids) {
        const found = await ctx.api.get(`/api/core/items/${uuid}`);
        const variant = found.ok ? postedVariant(form, found.body) : null;
        if (variant) {
          variants.set(uuid, variant);
          if (variant.custom && form.get('saveVariants') === 'on') {
            await saveVariant(ctx, found.body, variant);
            purgePages(ctx, uuid);
          }
        }
      }
    }
    await addRelationships(ctx, item, side, uuids, repeatable, variants);
    ctx.redirect(back);
  }
  const tab = ctx.query.get('source') ?? 'local';
  const query = (ctx.query.get('query') ?? '').trim();
  const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
  const sources = list((await ctx.api.get(`/api/integration/externalsources/search/findByEntityType?entityType=${encodeURIComponent(side.related)}&size=5`)).body, 'externalsources');
  const tabLink = (id) => {
    const q = new URLSearchParams({ type: String(side.type.id), side: side.isLeft ? 'left' : 'right' });
    if (id !== 'local') {
      q.set('source', id);
    }
    if (query) {
      q.set('query', query);
    }
    return `${ctx.url.pathname}?${q}`;
  };
  let results;
  if (tab === 'local') {
    const q = excludeQuery(query, [item.uuid]);
    const r = await ctx.api.get(`/api/discover/search/objects?configuration=${encodeURIComponent(side.related.toLowerCase())}&query=${encodeURIComponent(q)}&page=${page}&size=${PAGE_SIZE}`);
    const result = r.body?._embedded?.searchResult;
    const rows = (result?._embedded?.objects ?? []).map((o) => o._embedded?.indexableObject).filter(Boolean);
    results = html`<form method="post" action="${ctx.url.pathname}${ctx.url.search}" class="dso-select">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
${rows.length ? html`<div class="ui-table-wrap"><table class="ui-table"><tbody>${rows.map((dso) => html`<tr>
<td class="check"><input type="${repeatable ? 'checkbox' : 'radio'}" name="id" value="${dso.uuid}" id="rel-${dso.uuid}"${related.has(dso.uuid) ? raw(' checked disabled') : ''}></td>
<td><label for="rel-${dso.uuid}">${nameOf(dso)}</label> <a class="muted" href="${dsoUrl(dso)}" aria-label="${nameOf(dso)}">↗</a></td>
${withVariants ? html`<td>${related.has(dso.uuid) ? '' : variantField(ctx, dso)}</td>` : ''}</tr>`)}</tbody></table></div>
${withVariants ? saveVariantsField(ctx) : ''}
${pager(ctx, result?.page)}
<div class="ui-actions"><a class="button secondary" href="${back}">${t('ng:form.cancel')}</a>
<button type="submit" class="button">${t('ng:item.edit.relationships.edit.buttons.add')}</button></div>` : html`<p class="ui-alert">${t('ng:search.results.empty')}</p>`}
</form>`;
  } else {
    const source = sources.find((s) => s.id === tab);
    if (!source) {
      ctx.fail(404);
    }
    if (!query) {
      results = html`<div class="ui-alert">${t('ng:item.edit.item-mapper.no-search')}</div>`;
    } else {
      const [entries, collections] = await Promise.all([
        ctx.api.get(`/api/integration/externalsources/${source.id}/entries?query=${encodeURIComponent(query)}&page=${page}&size=${PAGE_SIZE}`),
        ctx.api.get(`/api/core/collections/search/findSubmitAuthorizedByEntityType?entityType=${encodeURIComponent(side.related)}&size=100`),
      ]);
      const rows = list(entries.body, 'externalSourceEntries');
      const cols = list(collections.body, 'collections');
      results = rows.length ? html`<div class="ui-table-wrap"><table class="ui-table external-entries"><tbody>${rows.map((entry) => html`<tr>
<td><strong>${entry.display ?? entry.value}</strong>${entry.value && entry.value !== entry.display ? html`<br><span class="muted">${entry.value}</span>` : ''}</td>
<td>${cols.length ? html`<form method="post" action="${ctx.url.pathname}${ctx.url.search}" class="inline-form">
<input type="hidden" name="_token" value="${ctx.session.formToken}"><input type="hidden" name="op" value="import">
<input type="hidden" name="source" value="${source.id}"><input type="hidden" name="entry" value="${entry.id}">
<select name="collection" aria-label="${t('ng:collection.select.table.title')}">${cols.map((c) => html`<option value="${c.uuid}">${c.name}</option>`)}</select>
<button type="submit" class="button small" title="${t(`ng:submission.sections.describe.relationship-lookup.external-source.import-button-title.${side.related}`)}">${t('edit.relationships.import')}</button></form>`
    : html`<span class="muted">${t('edit.relationships.nocollection')}</span>`}</td></tr>`)}</tbody></table></div>
${pager(ctx, entries.body?.page)}` : html`<p class="ui-alert">${t('ng:search.results.empty')}</p>`;
    }
  }
  return itemSubPage(ctx, item, {
    title: sideTitle(ctx, entityType, side),
    body: html`<h1>${sideTitle(ctx, entityType, side)}</h1>
<nav class="ui-tabs sub-tabs"><ul>
<li><a href="${tabLink('local')}"${tab === 'local' ? raw(' aria-current="page"') : ''}>${t('edit.relationships.local', { type: side.related })}</a></li>
${sources.map((s) => html`<li><a href="${tabLink(s.id)}"${tab === s.id ? raw(' aria-current="page"') : ''}>${t(`ng:submission.sections.describe.relationship-lookup.external-source.${s.id}`) === `ng:submission.sections.describe.relationship-lookup.external-source.${s.id}` ? s.name ?? s.id : t(`ng:submission.sections.describe.relationship-lookup.external-source.${s.id}`)}</a></li>`)}
</ul></nav>
<form method="get" action="${ctx.url.pathname}" class="search-inline" role="search">
<input type="hidden" name="type" value="${side.type.id}"><input type="hidden" name="side" value="${side.isLeft ? 'left' : 'right'}">
${tab === 'local' ? '' : html`<input type="hidden" name="source" value="${tab}">`}
<input type="search" name="query" value="${query}" aria-label="${t('search')}">
<button type="submit" class="button">${t('search')}</button></form>
${results}`,
  });
}

export function registerRelationships(app) {
  app.route('/items/:id/edit/relationships', relationshipsTab, { methods: ['POST'], cache: false });
  app.route('/items/:id/edit/relationships/add', addPage, { methods: ['POST'], cache: false });
}
