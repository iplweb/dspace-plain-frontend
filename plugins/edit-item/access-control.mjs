// The item's "Access control" tab (item-access-control): bulk access
// conditions for the item and (all or chosen) bitstreams.

import { list } from '../../src/core/api.mjs';
import { itemEditPage, loadItem } from './common.mjs';
import { accessForm, runAccessControl } from './tasks.mjs';

async function itemBitstreams(ctx, uuid) {
  // Angular's "Select bitstreams" modal lists the item's bitstreams (all bundles)
  const bundles = list((await ctx.api.get(`/api/core/items/${uuid}/bundles?size=100&embed=bitstreams`)).body, 'bundles');
  // the embedded bitstreams are a page: { _embedded: { bitstreams: [...] } }
  return bundles.flatMap((b) => list(b._embedded?.bitstreams, 'bitstreams').map((bs) => ({ uuid: bs.uuid, name: `${bs.name} (${b.name})` })));
}

export function registerAccessControl(app) {
  app.route('/items/:id/edit/access-control', async (ctx) => {
    const { item, can } = await loadItem(ctx, { need: ['administratorOf'], query: '' });
    let shown = {};
    if (ctx.req.method === 'POST') {
      shown = await runAccessControl(ctx, item);
    }
    return itemEditPage(ctx, item, can, {
      tab: 'access-control',
      status: shown.error ? 422 : undefined,
      body: await accessForm(ctx, {
        ...shown, titleKey: 'ng:item-access-control-title', bitstreams: await itemBitstreams(ctx, item.uuid),
      }),
    });
  }, { methods: ['POST'], cache: false });
}
