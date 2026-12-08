// Example theme: green colours, a band under the header, coloured item cards.
//
// Example theme: its own colours plus two component overrides.
// - "header" is wrapped: the default header (next) gets a tagline band below it.
// - "itemCard" is wrapped: cards get a coloured left edge via an extra class.
// Use it with THEME=forest

import { html } from '../../../src/core/html.mjs';
import { markdownViewer } from '../../../plugins/common/markdown.mjs';
import { metaLang } from '../../../src/layout/util.mjs';

export default {
  name: 'theme-forest',
  setup(app) {
    app.style(new URL('./theme.css', import.meta.url));

    app.component('header', (ctx, chrome, next) => {
      const tagline = metaLang(chrome.site, 'dspace.cms.home-header', ctx.lang);
      return html`${next(ctx, chrome)}${tagline
        ? html`<div class="forest-tagline"><div class="container">${markdownViewer(ctx, tagline)}</div></div>` : ''}`;
    });

    app.component('itemCard', (ctx, item, next) => html`<div class="forest-card">${next(ctx, item)}</div>`);
  },
};
