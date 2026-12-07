// dspace-angular's labels of the editing pages, under the same "ng:" prefix
// as plugins/common (t('ng:item.edit.tabs.status.head')). Generated into
// angular-messages.mjs by angular-i18n.py; shared by the edit-* plugins and
// plugins/resource-policies.

import { useAngularMessages } from '../common/i18n.mjs';
import angular from './angular-messages.mjs';

const registered = new WeakSet();

export function useEditMessages(app) {
  useAngularMessages(app);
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
}
