// Example: a site-wide announcement banner (BANNER_TEXT) and a page of its
// own.
//
// Example plugin: a site-wide announcement banner and a page of its own.
//
// Enable it with PLUGINS=example-banner (or add it to
// "plugins" in plain.config.mjs) and set BANNER_TEXT. It shows the four things
// most plugins need: a slot, a route, messages and a stylesheet.

import { html } from '../../../src/core/html.mjs';

export default {
  name: 'example-banner',
  setup(app) {
    const text = process.env.BANNER_TEXT ?? '';

    app.messages({
      en: { 'banner.more': 'More about it', 'banner.title': 'Announcement' },
      pl: { 'banner.more': 'Więcej', 'banner.title': 'Ogłoszenie' },
    });
    app.style(new URL('./banner.css', import.meta.url));

    // 1. content in a slot of every page
    app.slot('page.top', (ctx) => (text
      ? html`<div class="banner" role="note">${text} <a href="/announcement">${ctx.t('banner.more')}</a></div>`
      : ''));

    // 2. a page of its own (cached like every page)
    app.route('/announcement', async (ctx) => ({
      title: ctx.t('banner.title'),
      body: html`${ctx.c.breadcrumbs([{ label: ctx.t('banner.title') }])}<h1>${ctx.t('banner.title')}</h1><p>${text}</p>`,
    }));

    // 3. wrapping a component: add a line under every item card
    // app.component('itemCard', (ctx, item, next) => html`${next(ctx, item)}<small>…</small>`);
  },
};
