// COAR Notify in dspace-angular's admin sidebar: the LDN services
// (services.mjs) and the notify dashboard (dashboard.mjs).

import { ADMIN } from '../admin-common/lib.mjs';
import { useAdminCommon } from '../admin-common/index.mjs';
import angular from './angular-messages.mjs';
import { registerDashboard } from './dashboard.mjs';
import { SERVICES, registerServices } from './services.mjs';

function prefixed(byLang) {
  const out = {};
  for (const [lang, entries] of Object.entries(byLang)) {
    out[lang] = Object.fromEntries(Object.entries(entries).map(([k, v]) => [`ng:${k}`, v]));
  }
  return out;
}

export default {
  name: 'admin-ldn',
  setup(app) {
    useAdminCommon(app);
    app.messages(prefixed(angular));
    app.style(new URL('./ldn.css', import.meta.url), { scope: 'user' });
    // the entries keep their features ([administratorOf, coarNotifyEnabled]) from plugins/admin-menu
    app.menu('admin', { id: 'notify_dashboard', href: '/admin/notify-dashboard' });
    app.menu('admin', { id: 'services', href: SERVICES });
    app.menu('admin', { id: 'services_new', href: `${SERVICES}/new` });
    app.siteFeatures('coarNotifyEnabled');

    // /admin/ldn/**: site administrators (Angular's /admin guard)
    const adminGuard = (ctx) => ctx.requireFeature(ADMIN);
    // the dashboard also needs COAR Notify switched on (notifyInfoGuard: else 404)
    const dashboardGuard = async (ctx) => {
      await ctx.requireFeature(ADMIN);
      if (!(await ctx.can('coarNotifyEnabled'))) {
        ctx.fail(404);
      }
    };
    registerServices(app, adminGuard);
    registerDashboard(app, dashboardGuard);
  },
};
