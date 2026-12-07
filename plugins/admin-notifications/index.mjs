// Notifications of dspace-angular's admin sidebar: Quality Assurance
// (OpenAIRE and other sources) and publication claim (suggestions).
// See qa.mjs and suggestions.mjs.

import { useAdminCommon } from '../admin-common/index.mjs';
import messages from './messages.mjs';
import { registerQa } from './qa.mjs';
import { registerSuggestions } from './suggestions.mjs';

export default {
  name: 'admin-notifications',
  setup(app) {
    useAdminCommon(app);
    app.messages(messages);
    // the entries keep their features (canSeeQA, administratorOf) from plugins/admin-menu
    app.menu('admin', { id: 'quality-assurance', href: '/notifications/quality-assurance' });
    app.menu('admin', { id: 'notifications_publication-claim', href: '/admin/notifications/publication-claim' });
    registerQa(app);
    registerSuggestions(app);
  },
};
