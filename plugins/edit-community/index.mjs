// Editing communities (dspace-angular community-page/edit-community-page,
// create-community-page, delete-community-page): create (also from the admin
// menu's New → Community selector), metadata and logo, roles, curate, access
// control, delete; the "Edit" menu on community pages. Authorizations are in
// plugins/resource-policies. See comcol.mjs for the REST calls.

import { contextMenu } from '../edit-item/index.mjs';
import { useEditMessages } from '../edit-item/i18n.mjs';
import messages from '../edit-item/messages.mjs';
import { comcolMenuEntries, registerComcol } from './comcol.mjs';

export default {
  name: 'edit-community',
  setup(app) {
    useEditMessages(app);
    app.messages(messages);
    registerComcol(app, 'community');
    // New → Community and Edit → Community open these pages instead of dspace-angular's
    app.selector('new-community', {
      top: { label: 'ng:dso-selector.create.community.top-level', feature: 'administratorOf', href: () => '/communities/create' },
      target: (ctx, dso) => `/communities/create?parent=${dso.uuid}`,
    });
    app.selector('edit-community', { target: (ctx, dso) => `/communities/${dso.uuid}/edit/metadata` });
    app.slot('page.top', (ctx) => (ctx.comcolActions?.kind === 'community' ? contextMenu(ctx, comcolMenuEntries(ctx)) : ''), { order: 10 });
  },
};
