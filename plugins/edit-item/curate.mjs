// The item's "Curate" tab (item-curate): runs a curation task on the item.

import { html } from '../../src/core/html.mjs';
import { itemEditPage, loadItem } from './common.mjs';
import { curateForm, runCurate } from './tasks.mjs';

export function registerCurate(app) {
  app.route('/items/:id/edit/curate', async (ctx) => {
    const { item, can } = await loadItem(ctx, { need: ['administratorOf'], query: '' });
    if (ctx.req.method === 'POST') {
      return runCurate(ctx, item, ctx.url.pathname);
    }
    return itemEditPage(ctx, item, can, {
      tab: 'curate',
      body: html`<h2 class="h4">${ctx.t('ng:item.edit.curate.title', { item: item.name })}</h2>
${await curateForm(ctx, item)}`,
    });
  }, { methods: ['POST'], cache: false });
}
