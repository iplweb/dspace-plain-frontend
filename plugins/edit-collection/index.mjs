// Editing collections (dspace-angular collection-page/edit-collection-page,
// create/delete pages, item template, item mapper): everything communities
// have (plugins/edit-community/comcol.mjs) plus the content source (OAI
// harvesting), the template item and mapping items. Authorizations are in
// plugins/resource-policies.

import { contextMenu } from '../edit-item/index.mjs';
import { useEditMessages } from '../edit-item/i18n.mjs';
import messages from '../edit-item/messages.mjs';
import { comcolMenuEntries, metadataTops, registerComcol } from '../edit-community/comcol.mjs';
import { registerItemMapper } from './mapper.mjs';
import { registerSource } from './source.mjs';
import { registerTemplate, templateControls, templateOf } from './template.mjs';

export default {
  name: 'edit-collection',
  setup(app) {
    useEditMessages(app);
    app.messages(messages);
    registerComcol(app, 'collection');
    registerSource(app);
    registerTemplate(app);
    metadataTops.collection = async (ctx, dso) => templateControls(ctx, dso, await templateOf(ctx, dso.uuid));
    registerItemMapper(app);
    app.selector('new-collection', { target: (ctx, dso) => `/collections/create?parent=${dso.uuid}` });
    app.selector('edit-collection', { target: (ctx, dso) => `/collections/${dso.uuid}/edit/metadata` });
    app.slot('page.top', (ctx) => {
      if (ctx.comcolActions?.kind !== 'collection') {
        return '';
      }
      const entries = comcolMenuEntries(ctx);
      if (ctx.comcolActions.can.has('administratorOf')) {
        entries.push({ id: 'item-mapper', href: `/collections/${ctx.comcolActions.uuid}/edit/mapper`, label: ctx.t('ng:collection.edit.tabs.mapper.head') });
      }
      return contextMenu(ctx, entries);
    }, { order: 10 });
  },
};
