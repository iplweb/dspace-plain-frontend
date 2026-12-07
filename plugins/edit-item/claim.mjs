// "Claim" on a person item (item-claim.menu.ts): creates the user's researcher
// profile from the item, POST /api/eperson/profiles?embed=item (uri-list: the item).
// The menu entry opens a confirmation page; Angular claims at the click.

import { html } from '../../src/core/html.mjs';
import { dsoUrl } from '../../src/layout/util.mjs';
import { itemSubPage, loadItem, nameOf, purgePages } from './common.mjs';

export function registerClaim(app) {
  app.route('/items/:id/claim', async (ctx) => {
    const { item } = await loadItem(ctx, { need: ['canClaimItem'], query: '', features: ['canClaimItem'] });
    const { t } = ctx;
    if (ctx.req.method === 'POST') {
      await ctx.readForm();
      const r = await ctx.api.uriList('POST', '/api/eperson/profiles?embed=item', ctx.api.objectUri(`/core/items/${item.uuid}`));
      const related = r.body?._embedded?.item?.uuid ?? r.body?.id;
      if (r.ok && related) {
        ctx.flash(`${t('ng:researcherprofile.success.claim.title')}: ${t('ng:researcherprofile.success.claim.body')}`, 'success');
      } else {
        ctx.flash(`${t('ng:researcherprofile.error.claim.title')}: ${t('ng:researcherprofile.error.claim.body')}`, 'error');
      }
      purgePages(ctx, item.uuid);
      ctx.redirect(dsoUrl(item));
    }
    return itemSubPage(ctx, item, {
      title: t('ng:item.page.claim.button'),
      body: html`<h1>${t('ng:item.page.claim.tooltip')}</h1>
<p><a href="${dsoUrl(item)}">${nameOf(item)}</a></p>
${ctx.c.uiForm({ action: ctx.url.pathname, submit: t('ng:item.page.claim.button'), cancel: dsoUrl(item) })}`,
    });
  }, { methods: ['POST'], cache: false });
}
