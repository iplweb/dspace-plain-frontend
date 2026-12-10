// Relationship lookup of a relation field (dspace-angular's
// DsDynamicLookupRelationModalComponent): a page with tabs
//
//   local    discover search with the field's searchConfiguration (and filter),
//            the chosen entities become relationships of the submitted item
//   <source> one tab per external source of the field (e.g. orcid): an entry
//            opens the import choice (ExternalSourceEntryImportModalComponent):
//            a local match (discover search with the entry's value, five
//            results) is related as it is, or the entry is imported as a new
//            entity (POST core/items?owningCollection with the entry's
//            uri-list) and related at once
//   selected the relationships the item already has for this field
//
// Relationships are created as Angular's RelationshipEffects.addRelationship:
// the relationship type is found by its leftward/rightward label and the two
// entity types, then POST /api/core/relationships?relationshipType=<id> with
// the two item URLs (left first; swapped when the label is the rightward one).

import { html, raw } from '../../src/core/html.mjs';
import { meta } from '../../src/core/api.mjs';
import { fieldValues, isVirtual, virtualId } from './model.mjs';
import { config, relative } from './rest.mjs';
import { editUrl, loadEnv, mydspaceUrl } from './edit.mjs';
import { submitCollections } from './start.mjs';
import {
  postedVariant, relationshipQuery, saveVariant, saveVariantsField, usesNameVariants, variantField,
} from '../common/name-variants.mjs';

const PAGE = 10;

function findField(ctx, env) {
  const s = env.sections.find((x) => x.id === ctx.query.get('section') && x.type === 'submission-form');
  const field = s?.parsed.fields.find((f) => f.key === ctx.query.get('field'));
  if (!s || !field?.relationship || field.readOnly || s.readOnly) {
    ctx.fail(404);
  }
  return { s, field };
}

/** Relationship types with the labels of their entity types (cached like other configuration). */
export async function relationshipTypes(api) {
  const list = await config(api, '/api/core/relationshiptypes?page=0&size=9999');
  const types = list?._embedded?.relationshiptypes ?? [];
  return Promise.all(types.map(async (type) => {
    const [left, right] = await Promise.all([
      config(api, relative(type._links.leftType.href)),
      config(api, relative(type._links.rightType.href)),
    ]);
    return { ...type, leftLabel: left?.label ?? null, rightLabel: right?.label ?? null };
  }));
}

/**
 * The relationship type for a label between the item's entity type and the
 * other one (getRelationshipTypeByLabelAndTypes). Returns { type, switched }.
 * Without otherType, the first type whose own side matches.
 */
export function matchRelationshipType(types, label, itemType, otherType = null) {
  for (const type of types) {
    if (type.leftwardType === label && type.leftLabel === itemType && (!otherType || type.rightLabel === otherType)) {
      return { type, switched: false };
    }
    if (type.rightwardType === label && type.rightLabel === itemType && (!otherType || type.leftLabel === otherType)) {
      return { type, switched: true };
    }
  }
  return null;
}

/**
 * Without the other item (the import tab, the warning): among the types with
 * this label, the one whose other entity type is the search configuration's
 * name (dspace's configurations are named after the entity: person, orgunit…).
 */
export function preferredMatch(types, label, itemType, searchConfiguration = '') {
  const all = types.map((type) => matchRelationshipType([type], label, itemType)).filter(Boolean);
  const wanted = String(searchConfiguration ?? '').toLowerCase();
  return all.find((m) => (otherEntityType(m) ?? '').toLowerCase() === wanted) ?? all[0] ?? null;
}

/** Entity type of the related side. */
export function otherEntityType(match) {
  return match ? (match.switched ? match.type.leftLabel : match.type.rightLabel) : null;
}

/** Creates the relationship between the submitted item and another one (with the other's name variant, if chosen). */
export async function addRelationship(api, match, item, other, variant = null) {
  const uris = [api.objectUri(`/core/items/${item.uuid}`), api.objectUri(`/core/items/${other.uuid}`)];
  if (match.switched) {
    uris.reverse();
  }
  return api.uriList('POST', `/api/core/relationships?${relationshipQuery(match.type.id, variant, !match.switched)}`, uris);
}

function entityLine(item) {
  const title = meta(item, 'dc.title') || [meta(item, 'person.familyName'), meta(item, 'person.givenName')].filter(Boolean).join(', ') || item.name;
  const extra = meta(item, 'person.email') || meta(item, 'dc.date.issued') || meta(item, 'dc.description') || '';
  return html`<strong>${title}</strong>${extra ? html` <span class="muted">${extra}</span>` : ''}`;
}

export function registerLookup(app) {
  for (const kind of ['workspaceitems', 'workflowitems']) {
    app.route(`/${kind}/:id/edit/lookup`, async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const env = await loadEnv(ctx, kind, ctx.params.id, { query: new URLSearchParams() });
      const { s, field } = findField(ctx, env);
      const rel = field.relationship;
      const label = rel.relationshipType;
      const item = env.item;
      const itemType = meta(item, 'dspace.entity.type');
      const types = await relationshipTypes(ctx.api);
      const match = preferredMatch(types, label, itemType, rel.searchConfiguration);
      const otherType = otherEntityType(match);
      const base = `${ctx.url.pathname}?section=${encodeURIComponent(s.id)}&field=${encodeURIComponent(field.key)}`;
      const back = `${editUrl(kind, env.id)}#section_${s.id}`;
      const sources = (rel.externalSources ?? []).filter(Boolean);
      const tab = ctx.query.get('tab') ?? 'local';
      if (tab !== 'local' && tab !== 'selected' && !sources.includes(tab)) {
        ctx.fail(404);
      }

      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        if (!match) {
          ctx.fail(400);
        }
        let added = 0;
        const failed = [];
        // the import choice: a local match (importLocalEntity) is related like a local entity
        const choice = form.get('choice') ?? '';
        if (form.get('import') && !choice) {
          // Angular keeps "Import" disabled until a choice is made
          ctx.flash(t(`${IMPORT}.select`), 'warning');
          ctx.redirect(`${base}&tab=${encodeURIComponent(form.get('source') ?? '')}&query=${encodeURIComponent(form.get('query') ?? '')}`);
        }
        const local = /^local:([0-9a-f-]{36})$/i.exec(choice)?.[1];
        const entities = local ? [local] : form.getAll('entity');
        // local entities
        for (const uuid of entities) {
          if (!/^[0-9a-f-]{36}$/i.test(uuid)) {
            continue;
          }
          // the type between the two entity types (Angular: getRelationshipTypeByLabelAndTypes)
          const other = await ctx.api.get(`/api/core/items/${uuid}`);
          const exact = other.ok ? matchRelationshipType(types, label, itemType, meta(other.body, 'dspace.entity.type')) : null;
          if (!exact) {
            failed.push(t('subm.relation.no-type', { type: label }));
            continue;
          }
          // the name variant (Person with nameVariants, OrgUnit), as Angular's lookup
          let variant = null;
          if (!local && usesNameVariants(meta(other.body, 'dspace.entity.type'), rel.nameVariants)) {
            variant = postedVariant(form, other.body);
            if (variant?.custom && form.get('saveVariants') === 'on') {
              await saveVariant(ctx, other.body, variant);
            }
          }
          const r = await addRelationship(ctx.api, exact, item, { uuid }, variant);
          if (r.ok) {
            added += 1;
            if (local) {
              const key = `ng:submission.sections.describe.relationship-lookup.external-source.import-modal.${label}.added.local-entity`;
              ctx.flash(t(key) !== key ? t(key) : t('subm.relation.imported-local'), 'success');
            }
          } else {
            failed.push(r.error.formMessage(t));
          }
        }
        // an external entry imported as a new entity, then related
        const entry = form.get('import');
        if (entry && choice === 'new' && sources.includes(form.get('source'))) {
          const collection = form.get('collection') ?? '';
          if (!/^[0-9a-f-]{36}$/i.test(collection)) {
            ctx.flash(t('ng:submission.sections.describe.relationship-lookup.external-source.import-modal.collection'), 'warning');
            ctx.redirect(`${base}&tab=${encodeURIComponent(form.get('source'))}&query=${encodeURIComponent(form.get('query') ?? '')}`);
          }
          const entryUri = ctx.api.objectUri(`/integration/externalsources/${encodeURIComponent(form.get('source'))}/entryValues/${encodeURIComponent(entry)}`);
          const created = await ctx.api.uriList('POST', `/api/core/items?owningCollection=${encodeURIComponent(collection)}`, entryUri);
          if (!created.ok || !created.body?.uuid) {
            failed.push(created.error?.formMessage(t) ?? t('api.error', { status: created.status }));
          } else {
            const exact = matchRelationshipType(types, label, itemType, meta(created.body, 'dspace.entity.type')) ?? match;
            const r = await addRelationship(ctx.api, exact, item, created.body);
            if (r.ok) {
              added += 1;
              const key = `ng:submission.sections.describe.relationship-lookup.external-source.import-modal.${label}.added.new-entity`;
              ctx.flash(t(key) !== key ? t(key) : t('subm.relation.imported'), 'success');
            } else {
              failed.push(r.error.formMessage(t));
            }
          }
        }
        if (added) {
          ctx.flash(t('subm.relation.added', { count: added }), 'success');
        }
        for (const f of failed) {
          ctx.flash(f, 'error');
        }
        ctx.redirect(form.get('done') ? back : `${base}&tab=selected`);
      }

      const query = (ctx.query.get('query') ?? '').trim();
      const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
      const related = fieldValues(field, s.data).filter(isVirtual);
      const selected = await relatedItems(ctx, item, related);
      let content;
      const entryId = ctx.query.get('entry');
      if (tab === 'local') {
        const { result, objects } = await localSearch(ctx, rel, { query, page, size: PAGE, item });
        const already = new Set(selected.map((x) => x.uuid));
        content = html`<form method="post" class="ui-form wide">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
${objects.length ? html`<ul class="subm-lookup-list">${objects.map((o, i) => html`<li><label for="ent-${i}"><input type="checkbox" name="entity" id="ent-${i}" value="${o.uuid}"${already.has(o.uuid) ? raw(' checked disabled') : ''}> ${entityLine(o)}</label>
${!already.has(o.uuid) && usesNameVariants(meta(o, 'dspace.entity.type'), rel.nameVariants) ? variantField(ctx, o) : ''}</li>`)}</ul>
${objects.some((o) => usesNameVariants(meta(o, 'dspace.entity.type'), rel.nameVariants)) ? saveVariantsField(ctx) : ''}`
    : html`<p class="empty">${t('ng:vocabulary-treeview.search.no-result')}</p>`}
${ctx.c.pagination({ page: result?.page?.number ?? 0, totalPages: result?.page?.totalPages ?? 0 })}
<div class="ui-actions"><button type="submit" class="button" name="done" value="1"${match ? '' : raw(' disabled')}>${t('subm.relation.add')}</button>
<a class="button secondary" href="${back}">${t('ng:submission.sections.describe.relationship-lookup.close')}</a></div>
</form>`;
      } else if (tab === 'selected') {
        content = html`${selected.length ? html`<ul class="subm-lookup-list">${selected.map((o) => html`<li>${entityLine(o)}</li>`)}</ul>` : html`<p class="empty">${t('subm.relation.none')}</p>`}
<p><a class="button" href="${back}">${t('ng:submission.sections.describe.relationship-lookup.close')}</a></p>`;
      } else if (entryId) {
        content = await importChoice(ctx, {
          rel, source: tab, entryId, query, label, otherType, item, base, match,
        });
      } else {
        content = await externalTab(ctx, {
          source: tab, query, page, label, base, back,
        });
      }
      const tabTitle = (key, fallback, count) => {
        const k = `ng:submission.sections.describe.relationship-lookup.search-tab.tab-title.${key}`;
        const text = t(k, { count: count ?? '' });
        return text !== k ? text.replace(/\s*\(\s*\)$/, '') : fallback;
      };
      const tabs = [
        { id: 'local', label: tabTitle(label, t('subm.relation.local')) },
        ...sources.map((src) => ({ id: src, label: tabTitle(src, src) })),
        { id: 'selected', label: t('ng:submission.sections.describe.relationship-lookup.selected', { size: selected.length }) },
      ];
      const title = field.label;
      return {
        title,
        body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { href: back, label: t('ng:submission.edit.title') }, { label: title }])}
<h1>${title}</h1>
${match ? '' : html`<div class="subm-alert warning">${t('subm.relation.no-type', { type: label })}</div>`}
<nav class="subm-tabs" aria-label="${title}"><ul>${tabs.map((x) => html`<li><a href="${base}&tab=${encodeURIComponent(x.id)}"${x.id === tab ? raw(' aria-current="page"') : ''}>${x.label}</a></li>`)}</ul></nav>
${tab !== 'selected' ? html`<form class="search-form" method="get" role="search">
<input type="hidden" name="section" value="${s.id}"><input type="hidden" name="field" value="${field.key}"><input type="hidden" name="tab" value="${tab}">
<input type="search" name="query" value="${query}" placeholder="${t('ng:submission.sections.describe.relationship-lookup.search-tab.search-form.placeholder')}" aria-label="${t('ng:submission.sections.describe.relationship-lookup.search-tab.placeholder')}">
<button type="submit">${t('ng:submission.sections.describe.relationship-lookup.search-tab.search')}</button></form>` : ''}
${content}`,
        ui: true,
      };
    }, { methods: ['POST'], cache: false });
  }
}

/**
 * Local entities for the field (LookupRelationService.getLocalResults): discover
 * search with the field's search configuration and fixed filter.
 */
async function localSearch(ctx, rel, {
  query, page, size, item,
}) {
  const params = new URLSearchParams({ configuration: rel.searchConfiguration ?? 'default', page: String(page), size: String(size) });
  if (query) {
    params.set('query', query);
  }
  let path = `/api/discover/search/objects?${params}`;
  if (rel.filter) {
    path += `&${rel.filter}`;
  }
  const r = await ctx.api.get(path);
  const result = r.body?._embedded?.searchResult;
  const objects = (result?._embedded?.objects ?? []).map((o) => o._embedded?.indexableObject).filter((o) => o && o.uuid !== item.uuid);
  return { result, objects };
}

const IMPORT = 'ng:submission.sections.describe.relationship-lookup.external-source.import-modal';

/**
 * The import choice for an external entry (ExternalSourceEntryImportModalComponent):
 * the entry, up to five local matches (searched by the entry's value) and
 * "import as a new local entity" with the collection to import into.
 * The entry's value, display and uri come with the link from the entry list.
 */
async function importChoice(ctx, {
  rel, source, entryId, query, label, otherType, item, base, match,
}) {
  const { t } = ctx;
  const value = ctx.query.get('value') ?? '';
  const display = ctx.query.get('display') || value;
  const uri = ctx.query.get('uri') ?? '';
  const back = `${base}&tab=${encodeURIComponent(source)}&query=${encodeURIComponent(query)}`;
  const { objects } = await localSearch(ctx, rel, {
    query: value, page: 0, size: 5, item,
  });
  const collections = otherType ? (await submitCollections(ctx, { entityType: otherType })).collections : [];
  const k = (key, fallback) => (t(`${IMPORT}.${key}`) !== `${IMPORT}.${key}` ? t(`${IMPORT}.${key}`) : fallback);
  return html`<section class="subm-import-choice">
<h2>${k(`${label}.title`, k('import', ''))}</h2>
<h3>${k(`head.${source}`, source)}</h3>
<div class="subm-import-entry"><div>${display}</div>${/^https?:\/\//i.test(uri) ? html`<div><a href="${uri}">${uri}</a></div>` : ''}</div>
<form method="post" class="ui-form wide">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="source" value="${source}"><input type="hidden" name="import" value="${entryId}"><input type="hidden" name="query" value="${query}">
<fieldset><legend>${k('select', '')}</legend>
<h4>${k('entities', '')}</h4>
${objects.length ? html`<ul class="subm-lookup-list">${objects.map((o, i) => html`<li><label for="match-${i}"><input type="radio" name="choice" id="match-${i}" value="local:${o.uuid}"> ${entityLine(o)}</label></li>`)}</ul>` : ''}
<div><label for="new-entity"><input type="radio" name="choice" id="new-entity" value="new"${objects.length ? '' : raw(' checked')}> ${k('entities.new', '')}</label>
${collections.length ? html`<label class="visually-hidden" for="import-col">${k('collection', '')}</label>
<select name="collection" id="import-col">${collections.map((c) => html`<option value="${c.uuid}">${c.name}</option>`)}</select>` : html`<span class="muted">${t('subm.external.no-collection')}</span>`}</div>
</fieldset>
<div class="ui-actions"><button type="submit" class="button" name="done" value="1"${match ? '' : raw(' disabled')}>${k('import', 'Import')}</button>
<a class="button secondary" href="${back}">${k('cancel', 'Cancel')}</a></div>
</form></section>`;
}

/** The items related through the field's virtual values (authority virtual::<relationship id>). */
async function relatedItems(ctx, item, virtuals) {
  const out = await Promise.all(virtuals.map(async (v) => {
    const r = await ctx.api.get(`/api/core/relationships/${virtualId(v)}?embed=leftItem&embed=rightItem`);
    if (!r.ok) {
      return { uuid: null, name: v.value, metadata: { 'dc.title': [{ value: v.value }] } };
    }
    const left = r.body._embedded?.leftItem;
    const right = r.body._embedded?.rightItem;
    return left?.uuid === item.uuid ? right : left;
  }));
  return out.filter(Boolean);
}

async function externalTab(ctx, {
  source, query, page, label, base, back,
}) {
  const { t } = ctx;
  const params = new URLSearchParams({ query: query || '', page: String(page), size: String(PAGE) });
  const r = query ? await ctx.api.get(`/api/integration/externalsources/${encodeURIComponent(source)}/entries?${params}`) : null;
  const entries = r?.body?._embedded?.externalSourceEntries ?? [];
  const importTitle = (() => {
    const k = `ng:submission.sections.describe.relationship-lookup.external-source.import-button-title.${label}`;
    return t(k) !== k ? t(k) : t(`${IMPORT}.import`);
  })();
  if (!query) {
    return html`<p class="muted">${t('subm.external.type')}</p>`;
  }
  if (r && !r.ok) {
    return html`<p class="ui-errors" role="alert">${r.error.formMessage(t)}</p>`;
  }
  const choiceUrl = (e) => {
    const q = new URLSearchParams({
      tab: source, query, entry: e.id, value: e.value ?? '', display: e.display ?? e.value ?? '', uri: meta(e, 'dc.identifier.uri') ?? '',
    });
    return `${base}&${q}`;
  };
  return html`${entries.length ? html`<ul class="subm-lookup-list">${entries.map((e) => html`<li><div>${e.display ?? e.value}</div>
<a class="button small" href="${choiceUrl(e)}">${importTitle}</a></li>`)}</ul>` : html`<p class="empty">${t('ng:vocabulary-treeview.search.no-result')}</p>`}
${ctx.c.pagination({ page: r?.body?.page?.number ?? 0, totalPages: r?.body?.page?.totalPages ?? 0 })}
<p><a class="button secondary" href="${back}">${t('ng:submission.sections.describe.relationship-lookup.close')}</a></p>`;
}
