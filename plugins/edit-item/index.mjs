// Editing items, for logged-in users with the rights to do it — dspace-angular
// 10.1's "Edit item" pages (item-page/edit-item-page) with the same REST calls:
//
//   - item pages: the context menu (Edit, New version, Claim, ORCID) by the item's
//     authorization features, fetched in one request;
//   - /items/<id>/edit/<tab>: Status, Bitstreams, Metadata, Licence (plain's own), Curate,
//     Relationships, Version history, Access control, Collection mapper;
//   - the pages the status tab opens (withdraw, reinstate, private, public,
//     move, delete, register DOI, authorizations), uploading a bitstream,
//     creating a version, claiming a researcher profile, the ORCID page of
//     a researcher profile (orcid.mjs), and the request-a-copy answer page
//     behind the e-mail link.
//
// Pages work without JavaScript; small page scripts add Angular's
// conveniences (moving rows, drag and drop). Neither the scripts nor the CSS
// reach anonymous pages, except the few toolbar rules.

import { html } from '../../src/core/html.mjs';
import { registerAccessControl } from './access-control.mjs';
import { registerBitstreams } from './bitstreams.mjs';
import { registerClaim } from './claim.mjs';
import { ITEM_FEATURES, itemFeatures } from './common.mjs';
import { registerCurate } from './curate.mjs';
import { useAccessConditionMessages } from '../common/access-conditions.mjs';
import { useEditMessages } from './i18n.mjs';
import { registerLicense } from './license.mjs';
import { registerMapper } from './mapper.mjs';
import messages from './messages.mjs';
import { useNameVariants } from '../common/name-variants.mjs';
import { registerMetadata } from './metadata.mjs';
import { registerOrcid } from './orcid.mjs';
import { registerRelationships } from './relationships.mjs';
import { registerRequestCopy } from './request-copy.mjs';
import { registerStatus } from './status.mjs';
import { registerVersions } from './versions.mjs';

export { ITEM_FEATURES, itemFeatures };

/** The context menu of a DSO page (Angular's dso-edit-menu): entries [{ id, href, label }]. */
export function contextMenu(ctx, entries) {
  if (!entries.length) {
    return '';
  }
  return html`<div class="item-toolbar"><details class="menu edit-menu"><summary>${ctx.t('edit.menu')}</summary><ul>
${entries.map((e) => html`<li><a href="${e.href}"${e.id ? html` data-menu="${e.id}"` : ''}>${e.label}</a></li>`)}</ul></details></div>`;
}

export default {
  name: 'edit-item',
  setup(app) {
    useEditMessages(app);
    app.messages(messages);
    useAccessConditionMessages(app);
    useNameVariants(app);
    app.style(new URL('./toolbar.css', import.meta.url), { scope: 'user' });
    app.style(new URL('./edit.css', import.meta.url), { scope: 'user' });
    app.pageScript('edit-access', new URL('./access.js', import.meta.url));

    // the item's features, asked for together with the item (same request as item.loaded below)
    app.prefetch((ctx) => {
      const m = /^\/(?:items|entities\/[^/]+)\/([0-9a-f-]{36})(?:\/full)?\/?$/i.exec(ctx.url.pathname);
      return m && ctx.user ? itemFeatures(ctx.api, m[1]) : null;
    });
    // Item pages: which actions this user has (only for logged-in users), one request.
    app.hook('item.loaded', async (ctx, data) => {
      if (!ctx.user) {
        return;
      }
      ctx.itemActions = { item: data.item, can: await itemFeatures(ctx.api, data.item.uuid) };
    });

    app.slot('page.top', (ctx) => {
      const actions = ctx.itemActions;
      if (!actions || !actions.can.size) {
        return '';
      }
      const { t } = ctx;
      const { item, can } = actions;
      const entries = [];
      if (can.has('canEditMetadata')) {
        entries.push({ id: 'edit-dso', href: `/items/${item.uuid}/edit/metadata`, label: t('ng:item.page.edit') });
      }
      if (can.has('canCreateVersion')) {
        entries.push({ id: 'version-dso', href: `/items/${item.uuid}/version/create`, label: t('ng:item.page.version.create') });
      }
      const entityType = item.entityType ?? item.metadata?.['dspace.entity.type']?.[0]?.value;
      if (can.has('canClaimItem') && String(entityType).toLowerCase() === 'person') {
        entries.push({ id: 'claim-dso', href: `/items/${item.uuid}/claim`, label: t('ng:item.page.claim.button') });
      }
      // item-orcid.menu.ts
      if (can.has('canSynchronizeWithORCID') && String(entityType).toLowerCase() === 'person') {
        entries.push({ id: 'orcid-dso', href: `/items/${item.uuid}/orcid`, label: t('ng:item.page.orcid.tooltip') });
      }
      return contextMenu(ctx, entries);
    }, { order: 10 });

    app.route('/items/:id/edit', (ctx) => ({ redirect: `/items/${ctx.params.id}/edit/status`, cacheable: false }));
    app.route('/entities/:type/:id/edit', (ctx) => ({ redirect: `/items/${ctx.params.id}/edit/status`, cacheable: false }));
    app.route('/entities/:type/:id/edit/:tab', (ctx) => ({ redirect: `/items/${ctx.params.id}/edit/${ctx.params.tab}`, cacheable: false }));

    registerStatus(app);
    registerMetadata(app);
    registerLicense(app);
    registerBitstreams(app);
    registerRelationships(app);
    registerVersions(app);
    registerMapper(app);
    registerCurate(app);
    registerAccessControl(app);
    registerClaim(app);
    registerOrcid(app);
    registerRequestCopy(app);
  },
};
