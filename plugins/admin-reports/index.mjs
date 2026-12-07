// Administration: content reports (filtered collections, filtered items) and
// the audit log (DSpace 10), as dspace-angular 10.1. Takes over the sidebar
// entries reports_collections, reports_queries and audit (they stay behind
// contentreport.enable / audit.enabled, see plugins/admin-menu).

import { useAdminCommon } from '../admin-common/index.mjs';
import { registerAudit } from './audit.mjs';
import messages from './messages.mjs';
import { registerReports } from './reports.mjs';

export default {
  name: 'admin-reports',
  setup(app) {
    useAdminCommon(app);
    app.messages(messages);
    app.style(new URL('./reports.css', import.meta.url), { scope: 'user' });
    registerReports(app);
    registerAudit(app);
  },
};
