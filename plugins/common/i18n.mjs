// dspace-angular's own labels, under the "ng:" prefix: t('ng:item.page.files').
// Using them keeps the wording identical to the Angular UI; a plugin may still
// override any of them with app.messages({ en: { 'ng:item.page.files': … } }).

import angularPl from './angular-messages-pl.mjs';
import angular from './angular-messages.mjs';

const registered = new WeakSet();

export function useAngularMessages(app) {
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
  app.messages(angularPl); // what dspace-angular's pl.json5 leaves in English
}
