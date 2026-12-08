// "Share" next to the title of items, communities and collections: e-mail,
// copy link, system share sheet.
//
// dspace-iplweb "Share" button (docs/parity-iplweb.md I1; dspace-iplweb
// docs/share.md): next to the title of item pages (simple and full),
// community and collection pages. Self-hosted, no third-party script.
//
// Without JavaScript: a <details> menu with "Send by e-mail" (mailto:) and the
// address in a read-only field to copy by hand. share.js (a page script, only
// on pages with the button) upgrades it: the system share sheet
// (navigator.share) where the browser has one, else the menu with "Copy link"
// (Clipboard API; the field only when copying is refused).
//
// The shared address is the object's persistent address (dc.identifier.uri
// ending with its handle, on hdl.handle.net or this site), else the page
// address without query and fragment. DSPACE_SHAREBUTTON_ENABLED=false (the
// same setting as dspace-iplweb's shareButton.enabled) hides it.
//
// Other plugins (e.g. news pages) can draw the button with
// ctx.c.shareButton({ title, url }) or ctx.c.shareButton({ title, dso }).

import { metaAll } from '../../../src/core/api.mjs';
import { html } from '../../../src/core/html.mjs';
import { mailtoHref, shareEnabled, shareTarget } from './model.mjs';

const messages = {
  en: {
    'iplweb.share.button': 'Share',
    'iplweb.share.button.label': 'Share a link to this page',
    'iplweb.share.copy': 'Copy link',
    'iplweb.share.email': 'Send by e-mail',
    'iplweb.share.copied': 'Link copied',
    'iplweb.share.copy-manually': 'Copy the link (Ctrl+C or ⌘+C):',
  },
  pl: {
    'iplweb.share.button': 'Udostępnij',
    'iplweb.share.button.label': 'Udostępnij link do tej strony',
    'iplweb.share.copy': 'Kopiuj link',
    'iplweb.share.email': 'Wyślij e-mailem',
    'iplweb.share.copied': 'Link skopiowany',
    'iplweb.share.copy-manually': 'Skopiuj link (Ctrl+C lub ⌘+C):',
  },
};

// Font Awesome's share-nodes, link and envelope shapes are not available
// here: small inline SVGs instead (currentColor, so they follow the theme).
const ICON_SHARE = html`<svg class="iplweb-share-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
const ICON_LINK = html`<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
const ICON_MAIL = html`<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="m3 7 9 6 9-6" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;

/** Address of this frontend as the visitor sees it (config.publicUrl, else the request). */
export function siteOrigin(ctx) {
  if (ctx.config.publicUrl) {
    return String(ctx.config.publicUrl).replace(/\/+$/, '');
  }
  const headers = ctx.req?.headers ?? {};
  const proto = String(headers['x-forwarded-proto'] ?? '').split(',')[0].trim()
    || (ctx.config.secureCookies ? 'https' : 'http');
  const host = String(headers['x-forwarded-host'] ?? '').split(',')[0].trim() || headers.host || 'localhost';
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

export default {
  name: 'iplweb-share',
  setup(app) {
    app.messages(messages);
    app.pageScript('iplweb-share', new URL('./share.js', import.meta.url));
    app.pageStyle('iplweb-share', new URL('./share.css', import.meta.url));
    const enabled = shareEnabled(app.config.shareButton?.enabled ?? process.env.DSPACE_SHAREBUTTON_ENABLED);

    /**
     * The button. o: { title, url } (an explicit address), or { title, dso }
     * (its persistent address, else the page); without either, the page.
     */
    app.component('shareButton', (ctx, o = {}) => {
      if (!enabled) {
        return '';
      }
      const { t } = ctx;
      const location = `${siteOrigin(ctx)}${ctx.url.pathname}`;
      const data = o.url
        ? { title: (o.title ?? '').trim(), url: o.url }
        : shareTarget(o.title ?? '', location, o.dso ? { uris: metaAll(o.dso, 'dc.identifier.uri'), handle: o.dso.handle } : undefined);
      ctx.iplwebShareSeq = (ctx.iplwebShareSeq ?? 0) + 1;
      const id = `iplweb-share-${ctx.iplwebShareSeq}`;
      ctx.useScript('iplweb-share');
      ctx.useStyle('iplweb-share');
      return html`<details class="iplweb-share" data-iplweb-share data-title="${data.title}" data-url="${data.url}">
<summary class="iplweb-share-toggle" title="${t('iplweb.share.button.label')}" data-test="iplweb-share">${ICON_SHARE}<span class="iplweb-share-text">${t('iplweb.share.button')}</span></summary>
<div class="iplweb-share-menu" id="${id}-menu" data-test="iplweb-share-menu">
<button type="button" class="iplweb-share-item" data-share-copy hidden data-test="iplweb-share-copy">${ICON_LINK}<span>${t('iplweb.share.copy')}</span></button>
<a class="iplweb-share-item" href="${mailtoHref(data)}" data-test="iplweb-share-email">${ICON_MAIL}<span>${t('iplweb.share.email')}</span></a>
<div class="iplweb-share-manual" data-share-manual>
<label for="${id}-url">${t('iplweb.share.copy-manually')}</label>
<input id="${id}-url" type="text" readonly value="${data.url}" data-share-url data-test="iplweb-share-url">
</div>
<span class="iplweb-share-sr" aria-live="polite" data-share-status data-copied="${t('iplweb.share.copied')}" data-manual="${t('iplweb.share.copy-manually')}"></span>
</div>
</details>`;
    });

    if (!enabled) {
      return; // no slot contributions: the title rows stay plain headings
    }
    app.slot('item.actions', (ctx, data) => ctx.c.shareButton({
      title: data.type?.title ? data.type.title(data.item) : data.item.name,
      dso: data.item,
    }), { order: 20 });
    app.slot('community.actions', (ctx, dso) => ctx.c.shareButton({ title: dso.name, dso }), { order: 20 });
    app.slot('collection.actions', (ctx, dso) => ctx.c.shareButton({ title: dso.name, dso }), { order: 20 });
  },
};
