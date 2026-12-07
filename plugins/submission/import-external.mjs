// "Import metadata from an external source" (dspace-angular's
// SubmissionImportExternalComponent), /import-external?entity=&sourceId=&query=
//
//   /import-external                    entity types with external sources
//       (entitytypes/search/findAllByAuthorizedExternalSource), one → straight on
//   ?entity=X                           sources for X (externalsources/search/findByEntityType)
//   ?entity=X&sourceId=S&query=Q        the entries (externalsources/S/entries)
//   …&entry=<id>                        the preview of one entry, then the collection
//   POST                                creates the workspace item from the entry
//       (POST workspaceitems?owningCollection= with the entry's uri-list) and opens it

import { html } from '../../src/core/html.mjs';
import { createFromExternal } from './rest.mjs';
import { editUrl, mydspaceUrl } from './edit.mjs';
import { entityLabel, submitCollections, submitEntityTypes } from './start.mjs';

const PAGE = 10;

function sourceLabel(ctx, id) {
  const key = `ng:submission.import-external.source.${id}`;
  return ctx.t(key) !== key ? ctx.t(key) : id;
}

async function sourcesFor(ctx, entity) {
  const params = new URLSearchParams({ entityType: entity, page: '0', size: '100' });
  const r = await ctx.api.get(`/api/integration/externalsources/search/findByEntityType?${params}`);
  return r.body?._embedded?.externalsources ?? [];
}

export function registerImport(app) {
  app.route('/import-external', async (ctx) => {
    ctx.requireLogin();
    const { t } = ctx;
    const entity = ctx.query.get('entity') ?? '';
    const sourceId = ctx.query.get('sourceId') ?? '';
    const query = (ctx.query.get('query') ?? '').trim();
    const entryId = ctx.query.get('entry') ?? '';

    if (ctx.req.method === 'POST') {
      const form = await ctx.readForm();
      const collection = form.get('collection') ?? '';
      const source = form.get('sourceId') ?? '';
      const entry = form.get('entry') ?? '';
      if (!/^[0-9a-f-]{36}$/i.test(collection) || !/^[\w.-]+$/.test(source) || !entry) {
        ctx.fail(400);
      }
      const uri = ctx.api.objectUri(`/integration/externalsources/${encodeURIComponent(source)}/entryValues/${encodeURIComponent(entry)}`);
      const r = await createFromExternal(ctx.api, uri, collection);
      if (!r.ok || !r.body?.id) {
        ctx.flash(`${t('ng:submission.import-external.preview.error.import.title')}: ${t('ng:submission.import-external.preview.error.import.body')}`, 'error');
        ctx.redirect(ctx.url.pathname + ctx.url.search);
      }
      ctx.redirect(`${editUrl('workspaceitems', r.body.id)}?new=1`);
    }

    const title = t(entity && entity !== 'none'
      ? `ng:submission.import-external.title.${entity}` : 'ng:submission.import-external.title');
    const heading = title.startsWith('ng:') ? t('ng:submission.import-external.title') : title;
    const crumbs = ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { label: heading }]);

    // 1. the entity type
    if (!entity) {
      const types = await submitEntityTypes(ctx, { external: true });
      if (types.length === 1) {
        ctx.redirect(`/import-external?entity=${encodeURIComponent(types[0].label)}`, 302);
      }
      return {
        title: heading,
        body: html`${crumbs}<h1>${heading}</h1>
${types.length ? html`<ul class="ui-select-list">${types.map((x) => html`<li><a href="/import-external?entity=${encodeURIComponent(x.label)}">${entityLabel(ctx, x.label)}</a></li>`)}</ul>`
    : html`<p class="empty">${t('ng:submission.general.cannot_submit')}</p>`}`,
        ui: true,
      };
    }

    const sources = await sourcesFor(ctx, entity);
    const chosen = sources.find((x) => x.id === sourceId) ?? null;
    const searchbar = html`<form class="search-form subm-import-search" method="get" role="search">
<input type="hidden" name="entity" value="${entity}">
<label class="visually-hidden" for="subm-source">${t('ng:submission.import-external.search.source.hint')}</label>
<select name="sourceId" id="subm-source" title="${t('ng:submission.import-external.search.source.hint')}">${sources.map((x) => html`<option value="${x.id}"${x.id === (chosen?.id ?? sources[0]?.id) ? html` selected` : ''}>${sourceLabel(ctx, x.id)}</option>`)}</select>
<input type="search" name="query" value="${query}" required placeholder="${t('ng:submission.import-external.search.placeholder')}" aria-label="${t('ng:submission.import-external.search.placeholder')}">
<button type="submit" title="${t('ng:submission.import-external.search.button.hint')}">${t('ng:submission.import-external.search.button')}</button></form>`;

    // 3. the preview of an entry and the collection
    if (chosen && entryId) {
      const r = await ctx.api.get(`/api/integration/externalsources/${encodeURIComponent(chosen.id)}/entryValues/${encodeURIComponent(entryId)}`);
      if (!r.ok) {
        ctx.fail(r.status === 404 ? 404 : 502);
      }
      const e = r.body;
      const md = Object.entries(e.metadata ?? {}).sort(([a], [b]) => a.localeCompare(b));
      const list = await submitCollections(ctx, { entityType: entity === 'none' ? '' : entity });
      const previewTitle = t('ng:submission.import-external.preview.title');
      return {
        title: previewTitle,
        body: html`${crumbs}<h1>${previewTitle}</h1>
<p>${t('ng:submission.import-external.preview.subtitle')}</p>
<div class="ui-table-wrap"><table class="ui-table subm-view"><tbody>${md.flatMap(([k, vs]) => vs.map((v) => html`<tr><th scope="row">${k}</th><td>${v.value}</td></tr>`))}</tbody></table></div>
<form method="post" class="ui-form">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="sourceId" value="${chosen.id}"><input type="hidden" name="entry" value="${e.id}">
${list.collections.length ? ctx.c.uiSelect({
    name: 'collection',
    label: t('ng:dso-selector.create.item.head'),
    options: list.collections.map((c) => ({ value: c.uuid, label: c._embedded?.parentCommunity?.name ? `${c.name} (${c._embedded.parentCommunity.name})` : c.name })),
  }) : html`<p class="ui-errors">${t('ng:submission.sections.general.no-collection')}</p>`}
<div class="ui-actions"><button type="submit" class="button"${list.collections.length ? '' : html` disabled`}>${t('ng:submission.import-external.preview.button.import')}</button>
<a class="button secondary" href="/import-external?entity=${encodeURIComponent(entity)}&sourceId=${encodeURIComponent(chosen.id)}&query=${encodeURIComponent(query)}">${t('ng:submission.general.cancel')}</a></div>
</form>`,
        ui: true,
      };
    }

    // 2. the search and its results
    let results = html`<p class="muted">${t('ng:submission.import-external.page.hint')}</p>`;
    if (chosen && query) {
      const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
      const params = new URLSearchParams({ query, page: String(page), size: String(PAGE) });
      const r = await ctx.api.get(`/api/integration/externalsources/${encodeURIComponent(chosen.id)}/entries?${params}`);
      const entries = r.body?._embedded?.externalSourceEntries ?? [];
      const base = `/import-external?entity=${encodeURIComponent(entity)}&sourceId=${encodeURIComponent(chosen.id)}&query=${encodeURIComponent(query)}`;
      results = r.ok ? html`${entries.length ? html`<ul class="subm-lookup-list">${entries.map((e) => html`<li><a href="${base}&entry=${encodeURIComponent(e.id)}">${e.display ?? e.value}</a></li>`)}</ul>`
        : html`<p class="empty">${t('ng:vocabulary-treeview.search.no-result')}</p>`}
${ctx.c.pagination({ page: r.body?.page?.number ?? 0, totalPages: r.body?.page?.totalPages ?? 0 })}`
        : html`<p class="ui-errors" role="alert">${r.error.formMessage(t)}</p>`;
    }
    return {
      title: heading,
      body: html`${crumbs}<h1>${heading}</h1>
${sources.length ? searchbar : html`<p class="empty">${t('ng:vocabulary-treeview.search.no-result')}</p>`}
${results}
<p><a href="${mydspaceUrl(ctx)}">${t('ng:submission.import-external.back-to-my-dspace')}</a></p>`,
      ui: true,
    };
  }, { methods: ['POST'], cache: false });
}
