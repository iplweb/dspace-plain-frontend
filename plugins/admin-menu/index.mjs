// dspace-angular's admin sidebar (MenuID.ADMIN in src/app/app.menus.ts): the
// same sections, shown by the same authorization features. Every section
// that has no page in this frontend yet points to dspace-angular
// (`angular: '/path'`); the plugin that implements it replaces the link:
//
//   app.menu('admin', { id: 'processes', href: '/processes' });
//
// Angular opens a "choose a community/collection/item" modal for New and Edit;
// here those are /select/<purpose> pages (src/ui), whose targets also point to
// dspace-angular until a plugin changes them:
//
//   app.selector('edit-community', { target: (ctx, dso) => `/communities/${dso.uuid}/edit` });
//
// Features used (one request per page, see ctx.features()): administratorOf,
// isCommunityAdmin, isCollectionAdmin, canSubmit, canEditItem, canManageGroups,
// canSeeQA, coarNotifyEnabled. Configuration: contentreport.enable,
// audit.enabled. Scripts: metadata-import, metadata-export.

import { html, raw } from '../../src/core/html.mjs';
import { angularHref } from '../../src/core/menu.mjs';
import { useAngularMessages } from '../common/i18n.mjs';

const ADMIN = 'administratorOf';

/** Angular's admin sections in its order; label: suffix of 'menu.section.<label>'. */
export const ADMIN_ENTRIES = [
  // NewMenuProvider
  { id: 'new', label: 'new', icon: '+' },
  { id: 'new_community', parent: 'new', label: 'new_community', feature: 'isCommunityAdmin', href: '/select/new-community' },
  { id: 'new_collection', parent: 'new', label: 'new_collection', feature: 'isCommunityAdmin', href: '/select/new-collection' },
  { id: 'new_item', parent: 'new', label: 'new_item', feature: 'canSubmit', href: '/select/new-item' },
  { id: 'new_process', parent: 'new', label: 'new_process', feature: ADMIN, angular: '/processes/new' },
  { id: 'services_new', parent: 'new', label: 'services_new', feature: [ADMIN, 'coarNotifyEnabled'], angular: '/admin/ldn/services/new' },
  // EditMenuProvider
  { id: 'edit', label: 'edit', icon: '✎' },
  { id: 'edit_community', parent: 'edit', label: 'edit_community', feature: 'isCommunityAdmin', href: '/select/edit-community' },
  { id: 'edit_collection', parent: 'edit', label: 'edit_collection', feature: 'isCollectionAdmin', href: '/select/edit-collection' },
  { id: 'edit_item', parent: 'edit', label: 'edit_item', feature: 'canEditItem', href: '/select/edit-item' },
  // ImportMenuProvider
  { id: 'import', label: 'import', icon: '↥' },
  { id: 'import_metadata', parent: 'import', label: 'import_metadata', feature: ADMIN, script: 'metadata-import', angular: '/admin/metadata-import' },
  { id: 'import_batch', parent: 'import', label: 'import_batch', feature: ADMIN, script: 'metadata-import', angular: '/admin/batch-import' },
  // ExportMenuProvider (modals in Angular that start a script)
  { id: 'export', label: 'export', icon: '↧' },
  { id: 'export_metadata', parent: 'export', label: 'export_metadata', feature: ADMIN, script: 'metadata-export', angular: '/' },
  { id: 'export_batch', parent: 'export', label: 'export_batch', feature: ADMIN, script: 'metadata-export', angular: '/' },
  // NotificationsMenuProvider
  { id: 'notifications', label: 'notifications', icon: '◉' },
  { id: 'quality-assurance', parent: 'notifications', label: 'quality-assurance', feature: 'canSeeQA', angular: '/notifications/quality-assurance' },
  { id: 'notifications_publication-claim', parent: 'notifications', label: 'notifications_publication-claim', feature: ADMIN, angular: '/admin/notifications/publication-claim' },
  // AccessControlMenuProvider
  { id: 'access_control', label: 'access_control', icon: '⚿' },
  { id: 'access_control_people', parent: 'access_control', label: 'access_control_people', feature: ADMIN, angular: '/access-control/epeople' },
  { id: 'access_control_groups', parent: 'access_control', label: 'access_control_groups', feature: 'canManageGroups', angular: '/access-control/groups' },
  { id: 'access_control_bulk', parent: 'access_control', label: 'access_control_bulk', feature: ADMIN, angular: '/access-control/bulk-access' },
  // AdminSearchMenuProvider
  { id: 'admin_search', label: 'admin_search', icon: '⌕', feature: ADMIN, angular: '/admin/search' },
  // CreateReportMenuProvider
  { id: 'reports', label: 'reports', icon: '▤' },
  { id: 'reports_collections', parent: 'reports', label: 'reports.collections', feature: ADMIN, config: 'contentreport.enable', angular: '/admin/reports/collections' },
  { id: 'reports_queries', parent: 'reports', label: 'reports.queries', feature: ADMIN, config: 'contentreport.enable', angular: '/admin/reports/queries' },
  // RegistriesMenuProvider
  { id: 'registries', label: 'registries', icon: '☰' },
  { id: 'registries_metadata', parent: 'registries', label: 'registries_metadata', feature: ADMIN, angular: '/admin/registries/metadata' },
  { id: 'registries_format', parent: 'registries', label: 'registries_format', feature: ADMIN, angular: '/admin/registries/bitstream-formats' },
  // CurationMenuProvider, ProcessesMenuProvider, WorkflowMenuProvider, HealthMenuProvider, SystemWideAlertMenuProvider
  { id: 'curation_task', label: 'curation_task', icon: '⚗', feature: ADMIN, angular: '/admin/curation-tasks' },
  { id: 'processes', label: 'processes', icon: '›_', feature: ADMIN, angular: '/processes' },
  { id: 'workflow', label: 'workflow', icon: '⇄', feature: ADMIN, angular: '/admin/workflow' },
  { id: 'health', label: 'health', icon: '♥', feature: ADMIN, angular: '/health' },
  { id: 'system-wide-alert', label: 'system-wide-alert', icon: '!', feature: ADMIN, angular: '/admin/system-wide-alert' },
  // CoarNotifyMenuProvider
  { id: 'coar_notify', label: 'coar_notify', icon: '✉' },
  { id: 'notify_dashboard', parent: 'coar_notify', label: 'notify_dashboard', feature: [ADMIN, 'coarNotifyEnabled'], angular: '/admin/notify-dashboard' },
  { id: 'services', parent: 'coar_notify', label: 'services', feature: [ADMIN, 'coarNotifyEnabled'], angular: '/admin/ldn/services' },
  // AuditOverviewMenuProvider, EditCMSMetadataMenuProvider, EditUserAgreementMenuProvider
  { id: 'audit', label: 'audit', icon: '✓', feature: ADMIN, config: 'audit.enabled', angular: '/auditlogs' },
  { id: 'edit-cms-metadata', label: 'edit-cms-metadata', icon: '✎', feature: ADMIN, angular: '/admin/edit-cms-metadata' },
  { id: 'edit-user-agreement', label: 'edit-user-agreement', icon: '§', feature: ADMIN, angular: '/admin/edit-user-agreement' },
];

/** The DSO selector pages of New and Edit, as Angular's modals (shared/dso-selector/modal-wrappers). */
function registerSelectors(app) {
  const ng = (ctx, path) => angularHref(ctx.config, path) ?? path;
  const embed = (type) => (type === 'item' ? '&embed=owningCollection' : '&embed=parentCommunity');
  const search = (base, type) => (q) => `${base}?query=${q}${embed(type)}`;
  app.selector('new-community', {
    type: 'community',
    title: 'ng:dso-selector.create.community.head',
    subtitle: 'ng:dso-selector.create.community.sub-level',
    feature: 'isCommunityAdmin',
    search: search('/api/core/communities/search/findAddAuthorized', 'community'),
    top: { label: 'ng:dso-selector.create.community.top-level', feature: ADMIN, href: (ctx) => ng(ctx, '/communities/create') },
    target: (ctx, dso) => ng(ctx, `/communities/create?parent=${dso.uuid}`),
  });
  app.selector('new-collection', {
    type: 'community',
    title: 'ng:dso-selector.create.collection.head',
    subtitle: 'ng:dso-selector.create.collection.sub-level',
    feature: 'isCommunityAdmin',
    search: search('/api/core/communities/search/findAddAuthorized', 'community'),
    target: (ctx, dso) => ng(ctx, `/collections/create?parent=${dso.uuid}`),
  });
  app.selector('new-item', {
    type: 'collection',
    title: 'ng:dso-selector.create.item.head',
    subtitle: 'ng:dso-selector.create.item.sub-level',
    feature: 'canSubmit',
    search: search('/api/core/collections/search/findSubmitAuthorized', 'collection'),
    target: (ctx, dso) => ng(ctx, `/submit?collection=${dso.uuid}`),
  });
  app.selector('edit-community', {
    type: 'community',
    title: 'ng:dso-selector.edit.community.head',
    feature: 'isCommunityAdmin',
    search: search('/api/core/communities/search/findAdminAuthorized', 'community'),
    target: (ctx, dso) => ng(ctx, `/communities/${dso.uuid}/edit`),
  });
  app.selector('edit-collection', {
    type: 'collection',
    title: 'ng:dso-selector.edit.collection.head',
    feature: 'isCollectionAdmin',
    search: search('/api/core/collections/search/findAdminAuthorized', 'collection'),
    target: (ctx, dso) => ng(ctx, `/collections/${dso.uuid}/edit`),
  });
  app.selector('edit-item', {
    type: 'item',
    title: 'ng:dso-selector.edit.item.head',
    feature: 'canEditItem',
    search: search('/api/core/items/search/findEditAuthorized', 'item'),
    target: (ctx, dso) => `/items/${dso.uuid}/edit`, // plugins/edit-item
  });
}

function entryLink(ctx, e) {
  return html`<a href="${e.href}"${e.current ? raw(' aria-current="page"') : ''}${e.external ? raw(' class="external"') : ''}><span class="icon" aria-hidden="true">${e.icon}</span><span class="label">${ctx.t(e.label)}${e.external ? html`<span aria-hidden="true"> ↗</span>` : ''}</span></a>`;
}

export default {
  name: 'admin-menu',
  setup(app) {
    useAngularMessages(app);
    app.style(new URL('./sidebar.css', import.meta.url), { scope: 'user' });
    app.script(new URL('./sidebar.js', import.meta.url), { scope: 'user' });
    ADMIN_ENTRIES.forEach((entry, i) => {
      app.menu('admin', { ...entry, label: `ng:menu.section.${entry.label}`, order: (i + 1) * 10 });
    });
    registerSelectors(app);

    // the sidebar, before the header (only logged-in pages render body.start)
    app.slot('body.start', (ctx) => {
      const entries = ctx.menu('admin');
      if (!entries.length) {
        return '';
      }
      const { t } = ctx;
      return html`<details class="admin-sidebar" open data-admin-sidebar>
<summary title="${t('ng:menu.header.admin.description')}"><span class="icon" aria-hidden="true">≡</span><span class="label">${t('ng:menu.header.admin')}</span></summary>
<nav aria-label="${t('ng:menu.header.nav.description')}"><ul>
${entries.map((e) => (e.children.length
    ? html`<li class="group"><details${e.current ? raw(' open') : ''}><summary><span class="icon" aria-hidden="true">${e.icon}</span><span class="label">${t(e.label)}</span></summary>
<ul>${e.children.map((c) => html`<li>${entryLink(ctx, c)}</li>`)}</ul></details></li>`
    : html`<li>${entryLink(ctx, e)}</li>`))}
</ul></nav></details>`;
    });
  },
};
