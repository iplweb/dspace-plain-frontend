// Access control, as dspace-angular's /access-control pages: e-people,
// groups (members, subgroups) and bulk access control. Takes over the admin
// sidebar entries access_control_people, access_control_groups and
// access_control_bulk.

import { useAdminCommon } from '../admin-common/index.mjs';
import { useAccessConditionMessages } from '../common/access-conditions.mjs';
import { registerBulkAccess } from './bulk.mjs';
import { registerEPeople } from './epeople.mjs';
import { registerGroups } from './groups.mjs';
import messages from './messages.mjs';

export default {
  name: 'admin-access',
  setup(app) {
    useAdminCommon(app);
    app.messages(messages);
    useAccessConditionMessages(app);
    app.style(new URL('./access.css', import.meta.url), { scope: 'user' });
    app.siteFeatures('administratorOf', 'canManageGroups');
    app.menu('admin', { id: 'access_control_people', href: '/access-control/epeople' });
    app.menu('admin', { id: 'access_control_groups', href: '/access-control/groups' });
    app.menu('admin', { id: 'access_control_bulk', href: '/access-control/bulk-access' });
    registerEPeople(app);
    registerGroups(app);
    registerBulkAccess(app);
  },
};
