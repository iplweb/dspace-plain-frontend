// Communities and collections, as in dspace-angular 10.1:
//   /community-list
//   /communities/<id>[/search]          header + scoped search (default tab)
//   /communities/<id>/subcoms-cols      sub-communities and collections
//   /communities/<id>/browse/<index>    browse within the community
//   /collections/<id>[/search], /collections/<id>/browse/<index>
// The header shows the logo, the permanent URI, the introductory text
// (dc.description), news (dc.description.tableofcontents) and, under the tab
// content, the copyright text (dc.rights). Names and texts are shown in the
// visitor's language when the object has them in it (src/core/languages.mjs).

import { list, meta, metaAll } from '../../src/core/api.mjs';
import { handlesInternal, withoutHandles } from '../../src/core/handles.mjs';
import { html } from '../../src/core/html.mjs';
import { metaIn } from '../../src/core/languages.mjs';
import { isUuid } from '../../src/layout/util.mjs';
import { browseView } from '../browse/index.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { isSafeUrl, safeHtml } from '../common/sanitize.mjs';
import { localContent } from '../common/rest.mjs';
import { collectionSort, DEFAULT_COLLECTION_SORT } from './sort.mjs';

function crumbsFor(parent) {
  const crumbs = [];
  for (let c = parent; c; c = c._embedded?.parentCommunity) {
    crumbs.unshift({ href: `/communities/${c.uuid}`, label: c.name });
  }
  return crumbs;
}

/** Communities or collections in the order of their names in the visitor's language. */
function byName(ctx, objects) {
  const collator = new Intl.Collator(ctx.lang);
  return [...objects].sort((a, b) => collator.compare(a.name ?? '', b.name ?? ''));
}

/** Text fields of a community or collection that hold admin-written HTML. */
function htmlField(ctx, dso, field, title = '') {
  const value = metaIn(dso, field, ctx.lang);
  return value ? html`<div class="cms">${title ? html`<h2>${title}</h2>` : ''}${safeHtml(value)}</div>` : '';
}

function tabLabel(ctx, id) {
  const key = `ng:browse.comcol.by.${id}`;
  return ctx.t(key) === key ? ctx.t(`browse.by.${id}`) : ctx.t(key);
}

async function loadDso(ctx, kind) {
  const id = ctx.params.id;
  if (!isUuid(id)) {
    ctx.fail(404);
  }
  const embeds = kind === 'community'
    ? 'embed=logo&embed=parentCommunity%2FparentCommunity'
    : 'embed=logo&embed=parentCommunity%2FparentCommunity%2FparentCommunity';
  const [found, browses] = await Promise.all([
    ctx.api.get(`/api/core/${kind === 'community' ? 'communities' : 'collections'}/${id}?${embeds}`),
    ctx.publicApi.get('/api/discover/browses', ctx.shared), // the layout's request (same for everybody)
  ]);
  if (found.status === 401 || found.status === 403) {
    ctx.fail(403);
  }
  if (!found.ok) {
    ctx.fail(404);
  }
  return { dso: found.body, browses: list(browses.body, 'browses') };
}

function page(ctx, kind, { dso, browses }, tab, content, extra = {}) {
  const { t } = ctx;
  const e = dso._embedded ?? {};
  const logo = e.logo?._links?.content?.href;
  const base = `/${kind === 'community' ? 'communities' : 'collections'}/${dso.uuid}`;
  const tabs = [
    { id: 'search', href: base, label: t('ng:collection.page.browse.search.head') },
    ...(kind === 'community' ? [{ id: 'subcoms-cols', href: `${base}/subcoms-cols`, label: t('ng:community.all-lists.head') }] : []),
    ...browses.map((b) => ({ id: `browse/${b.id}`, href: `${base}/browse/${b.id}`, label: tabLabel(ctx, b.id) })),
  ];
  // HANDLE_INTERNAL_ONLY: no handle address as the permanent URI (src/core/handles.mjs)
  const uri = handlesInternal(ctx.config) ? withoutHandles(metaAll(dso, 'dc.identifier.uri'))[0] ?? '' : meta(dso, 'dc.identifier.uri');
  const abstract = metaIn(dso, 'dc.description.abstract', ctx.lang);
  return {
    title: dso.name,
    dso,
    bodyClass: `page-${kind}`,
    head: html`${abstract ? html`<meta name="description" content="${abstract}">` : ''}${extra.head ?? ''}`,
    body: html`${ctx.c.breadcrumbs([...crumbsFor(e.parentCommunity), { label: dso.name }])}
<header class="dso-head">
  <div>
    ${ctx.c.titleRow(html`<h1>${dso.name}</h1>`, `${kind}.actions`, dso)}
    ${logo ? html`<img class="logo" src="${localContent(logo)}" alt="${t(`ng:${kind}.logo`)}" loading="lazy">` : ''}
    ${uri ? html`<p class="handle"><span>${t(`ng:${kind}.page.handle`)}</span><br>${isSafeUrl(uri, 'link') ? html`<a href="${uri}">${uri}</a>` : uri}</p>` : ''}
    ${htmlField(ctx, dso, 'dc.description')}
    ${htmlField(ctx, dso, 'dc.description.tableofcontents', t(`ng:${kind}.page.news`))}
  </div>
</header>
${ctx.slot(`${kind}.sidebar`, dso)}
<section class="comcol-browse">
  <h2 class="comcol-browse-label">${t('ng:browse.comcol.head')}</h2>
  <nav class="tabs" role="tablist">${tabs.map((x) => html`<a role="tab" href="${x.href}"${x.id === tab ? html` class="active" aria-selected="true"` : ''}>${x.label}</a>`)}</nav>
  ${content}
</section>
${htmlField(ctx, dso, 'dc.rights')}
${ctx.slot(`${kind}.after`, dso)}`,
  };
}

async function searchTab(ctx, kind) {
  const loaded = await loadDso(ctx, kind);
  const view = await ctx.app.searchView(ctx, {
    basePath: ctx.url.pathname.replace(/\/$/, ''),
    scope: loaded.dso.uuid,
    scopes: false,
    // COLLECTION_SORT (plugins/communities/sort.mjs); date added when DSpace has no such sort option
    defaultSort: collectionSort(ctx),
    fallbackSort: DEFAULT_COLLECTION_SORT,
  });
  if (view.redirect) {
    return { redirect: view.redirect, status: 302 };
  }
  const content = view.error ? html`<p class="notice">${ctx.t('search.error', { message: view.error })}</p>` : view.body;
  return page(ctx, kind, loaded, 'search', content, { head: view.head });
}

async function browseTab(ctx, kind) {
  const loaded = await loadDso(ctx, kind);
  const view = await browseView(ctx, ctx.params.index, loaded.dso.uuid);
  if (view.redirect) {
    return { redirect: view.redirect, status: 303 };
  }
  const heading = view.displayTitle === false ? '' : html`<h2>${view.heading}</h2>`;
  const result = page(ctx, kind, loaded, `browse/${ctx.params.index}`, html`${heading}${view.content}`);
  return { ...result, title: `${loaded.dso.name}: ${view.title}` };
}

async function listsTab(ctx) {
  const { t } = ctx;
  const loaded = await loadDso(ctx, 'community');
  const id = loaded.dso.uuid;
  const [subs, cols] = await Promise.all([
    ctx.api.get(`/api/core/communities/${id}/subcommunities?size=100`),
    ctx.api.get(`/api/core/communities/${id}/collections?size=100`),
  ]);
  const item = (dso, kind) => {
    const abstract = metaIn(dso, 'dc.description.abstract', ctx.lang);
    return html`<li><a href="/${kind}/${dso.uuid}">${dso.name}</a>${abstract ? html`<br><span class="muted">${abstract}</span>` : ''}</li>`;
  };
  const s = byName(ctx, list(subs.body, 'subcommunities'));
  const c = byName(ctx, list(cols.body, 'collections'));
  const content = html`${s.length ? html`<h3>${t('ng:community.sub-community-list.head')}</h3><ul class="plain comcol-list">${s.map((x) => item(x, 'communities'))}</ul>` : ''}
${c.length ? html`<h3>${t('ng:community.sub-collection-list.head')}</h3><ul class="plain comcol-list">${c.map((x) => item(x, 'collections'))}</ul>` : ''}`;
  return page(ctx, 'community', loaded, 'subcoms-cols', content);
}

export default {
  name: 'communities',
  setup(app) {
    useAngularMessages(app);
    app.style(new URL('./communities.css', import.meta.url));

    app.route('/community-list', async (ctx) => {
      const { t } = ctx;
      const top = await ctx.api.get('/api/core/communities/search/top?size=100&sort=dc.title,ASC'
        + '&embed=subcommunities&embed=collections&embed.size=subcommunities=100&embed.size=collections=100', ctx.shared);
      const tree = byName(ctx, list(top.body, 'communities')).map((c) => {
        const subs = byName(ctx, list(c._embedded?.subcommunities, 'subcommunities'));
        const cols = byName(ctx, list(c._embedded?.collections, 'collections'));
        const abstract = metaIn(c, 'dc.description.abstract', ctx.lang);
        // the link to the community and the switch that shows what is in it are
        // two controls side by side, not a link inside <summary> (WCAG 4.1.2):
        // the switch is the arrow before the name, named for screen readers
        const contents = subs.length || cols.length
          ? html`<details><summary><span class="visually-hidden">${t('ng:communityList.expand', { name: c.name })}</span></summary>
<ul>${subs.map((s) => html`<li class="sub"><a href="/communities/${s.uuid}">${s.name}</a></li>`)}${cols.map((s) => html`<li class="col"><a href="/collections/${s.uuid}">${s.name}</a></li>`)}</ul></details>`
          : '';
        return html`<li><a class="community-name" href="/communities/${c.uuid}">${c.name}</a>${abstract ? html`<p class="muted">${abstract}</p>` : ''}${contents}</li>`;
      });
      const title = t('ng:communityList.title');
      return {
        title,
        body: html`${ctx.c.breadcrumbs([{ label: t('ng:communityList.breadcrumbs') }])}<h1>${title}</h1><ul class="community-tree">${tree}</ul>`,
      };
    });
    for (const kind of ['community', 'collection']) {
      const base = kind === 'community' ? '/communities/:id' : '/collections/:id';
      // varyClient: the search's filters as placeholders for visitors running JavaScript (plugins/search)
      app.route(base, (ctx) => searchTab(ctx, kind), { varyClient: true });
      app.route(`${base}/search`, (ctx) => searchTab(ctx, kind), { varyClient: true });
      app.route(`${base}/browse/:index`, (ctx) => browseTab(ctx, kind));
    }
    app.route('/communities/:id/subcoms-cols', (ctx) => listsTab(ctx));
  },
};
