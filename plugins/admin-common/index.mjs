// Shared parts of the administration plugins (plugins/admin-*): dspace-angular's
// translations of the admin pages (under "ng:", like plugins/common), the
// admin page CSS and the polling script for running processes. Load it before
// the other admin plugins; each of them also loads it (app.use is idempotent
// for this plugin through the WeakSet below).

import angular from './angular-messages.mjs';
import own from './messages.mjs';

const registered = new WeakSet();

/** Registers the admin translations and assets once per app. */
export function useAdminCommon(app) {
  if (registered.has(app)) {
    return;
  }
  registered.add(app);
  const prefixed = {};
  for (const [lang, entries] of Object.entries(angular)) {
    prefixed[lang] = {};
    for (const [key, value] of Object.entries(entries)) {
      prefixed[lang][`ng:${key}`] = value;
    }
  }
  app.messages(prefixed);
  app.messages(own);
  app.style(new URL('./admin.css', import.meta.url), { scope: 'user' });
  app.script(new URL('./admin.js', import.meta.url), { scope: 'user' });
}

export default {
  name: 'admin-common',
  setup(app) {
    useAdminCommon(app);
  },
};
