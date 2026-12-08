// COAR Notify, as dspace-angular 10.1's NotifyInfoService
// (src/app/core/coar-notify/notify-info/notify-info.service.ts):
//  - enabled: the Site feature coarNotifyEnabled (DSpace grants it when
//    ldn.enabled is true);
//  - the local LDN inbox: configuration property ldn.notify.inbox;
//  - the home and item pages announce the inbox as <link rel="…ldp#inbox">
//    in the head and in the Link response header (HomeCoarComponent,
//    ItemPageComponent.initPageInboxLinks).
// Everything is the same for all visitors, so anonymous answers are shared.

import { isAuthorized } from '../../src/core/authz.mjs';
import { html } from '../../src/core/html.mjs';

/** NotifyInfoService's inbox relation. */
export const INBOX_REL = 'http://www.w3.org/ns/ldp#inbox';

/** isCoarConfigEnabled(): isAuthorized(coarNotifyEnabled) on the Site. */
export function coarNotifyEnabled(ctx) {
  return isAuthorized(ctx, 'coarNotifyEnabled');
}

/** getCoarLdnLocalInboxUrls(): GET /api/config/properties/ldn.notify.inbox (values; [] on failure). */
export async function inboxUrls(ctx) {
  const r = await ctx.api.get('/api/config/properties/ldn.notify.inbox', ctx.shared);
  return r.ok ? (r.body?.values ?? []) : [];
}

/**
 * The inbox links of the home and item pages: head tags and the Link header
 * value (null when COAR Notify is off or there is no inbox).
 * @returns {Promise<{ head: any, header: string|null }>}
 */
export async function inboxLinks(ctx) {
  const urls = (await coarNotifyEnabled(ctx)) ? await inboxUrls(ctx) : [];
  return {
    head: urls.map((url) => html`<link href="${url}" rel="${INBOX_REL}">`),
    header: urls.length ? urls.map((url) => `<${url}> ; rel="${INBOX_REL}"`).join(', ') : null,
  };
}

/** Joins Link header values ("a, b"), skipping empty ones; null when none. */
export function joinLinks(...values) {
  const parts = values.filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}
