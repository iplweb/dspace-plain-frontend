// Administrative search, as dspace-angular 10.1's /admin/search: the normal
// search (plugins/search, searchView) with configuration=administrativeView,
// whose results carry admin actions (ItemAdminSearchResultActionsComponent):
//   items:       Move, Make private / Make public, Edit, Withdraw / Reinstate, Delete
//   collections: Edit;  communities: Edit
// The actions are links to the item's edit pages, as in Angular. A page that
// no plugin here provides yet links to dspace-angular (ANGULAR_URL) instead.

import { html } from '../../src/core/html.mjs';
import { angularHref } from '../../src/core/menu.mjs';
import { useAdminCommon } from '../admin-common/index.mjs';
import { ADMIN, adminHeader } from '../admin-common/lib.mjs';
import { searchView, useLiveSearch } from '../search/index.mjs';

const CONFIGURATION = 'administrativeView';

/** A local page when a route here serves it, else the same path in dspace-angular. */
export function editHref(ctx, path) {
  if (ctx.app.match(path) || !ctx.config.angularUrl) {
    return { href: path, external: false };
  }
  return { href: angularHref(ctx.config, path), external: true };
}

/** The item's admin actions in Angular's order (item-admin-search-result-actions). */
export function itemActions(item) {
  const base = `/items/${item.uuid}/edit`;
  const discoverable = item.discoverable ?? item.isDiscoverable;
  return [
    ['move', `${base}/move`],
    discoverable ? ['make-private', `${base}/private`] : ['make-public', `${base}/public`],
    ['edit', base],
    item.withdrawn ? ['reinstate', `${base}/reinstate`] : ['withdraw', `${base}/withdraw`],
    ['delete', `${base}/delete`],
  ];
}

function actionLink(ctx, path, key, cls = 'button secondary small') {
  const { href, external } = editHref(ctx, path);
  return html`<a class="${cls}" href="${href}"${external ? html` rel="external"` : ''}>${ctx.t(key)}${external ? html`<span aria-hidden="true"> ↗</span>` : ''}</a>`;
}

function actions(ctx, dso) {
  if (dso.type === 'item') {
    return html`<div class="admin-row-actions admin-search-actions">${itemActions(dso).map(([key, path]) => actionLink(ctx, path, `ng:admin.search.item.${key}`, `button small${key === 'delete' ? ' danger' : ' secondary'}`))}</div>`;
  }
  if (dso.type === 'collection' || dso.type === 'community') {
    const kind = dso.type === 'collection' ? 'collections' : 'communities';
    return html`<div class="admin-row-actions admin-search-actions">${actionLink(ctx, `/${kind}/${dso.uuid}/edit`, `ng:admin.search.${dso.type}.edit`)}</div>`;
  }
  return '';
}

function badges(ctx, dso) {
  if (dso.type !== 'item') {
    return '';
  }
  const out = [];
  if (dso.withdrawn) {
    out.push(html`<span class="badge admin-badge-withdrawn">${ctx.t('ng:item.badge.withdrawn')}</span>`);
  }
  if ((dso.discoverable ?? dso.isDiscoverable) === false) {
    out.push(html`<span class="badge admin-badge-private">${ctx.t('ng:item.badge.private')}</span>`);
  }
  return out.length ? html`<div class="admin-search-badges">${out}</div>` : '';
}

export default {
  name: 'admin-search',
  setup(app) {
    useLiveSearch(app);
    useAdminCommon(app);
    app.style(new URL('./search.css', import.meta.url), { scope: 'user' });

    // results of the admin search get their actions; every other list is unchanged
    app.component('resultList', (ctx, objects, next) => {
      if (!ctx.adminSearch || !objects?.length) {
        return next(ctx, objects);
      }
      return html`<div class="results admin-results">${objects.map((o) => html`<div class="admin-result">
${badges(ctx, o)}${o.type === 'item' ? ctx.c.itemCard(o) : ctx.c.dsoCard(o)}
${actions(ctx, o)}</div>`)}</div>`;
    });

    // the grid view (?view=grid) too: badges above, actions under every card
    app.component('resultGrid', (ctx, objects, next) => {
      if (!ctx.adminSearch || !objects?.length) {
        return next(ctx, objects);
      }
      return html`<div class="results-grid admin-results">${objects.map((o) => html`<div class="grid-element admin-result">
${badges(ctx, o)}${ctx.c.gridCard(o)}
${actions(ctx, o)}</div>`)}</div>`;
    });

    // and the cards view (?view=cards)
    app.component('resultCards', (ctx, objects, next) => {
      if (!ctx.adminSearch || !objects?.length) {
        return next(ctx, objects);
      }
      return html`<div class="results-cards admin-results">${objects.map((o) => html`<div class="admin-result">
${badges(ctx, o)}${ctx.c.rowCard(o)}
${actions(ctx, o)}</div>`)}</div>`;
    });

    app.route('/admin/search', async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const { t } = ctx;
      ctx.adminSearch = true;
      const view = await searchView(ctx, { basePath: '/admin/search', configuration: CONFIGURATION, quickSearch: false });
      if (view.redirect) {
        ctx.redirect(view.redirect, 302);
      }
      return {
        title: t('ng:admin.search.title'),
        head: view.head,
        body: html`${adminHeader(ctx, t('ng:admin.search.title'))}
${view.error ? html`<div class="ui-errors" role="alert"><p>${view.error}</p></div>` : view.body}`,
      };
    }, { cache: false, varyClient: true });

    app.menu('admin', { id: 'admin_search', href: '/admin/search' });
  },
};
