// The words after the DSpace / LYRASIS copyright line of the footer: this
// frontend's own credit ("with the dspace-plain front end", always), and,
// when the installation runs on dspace-iplweb (config.credits.dspaceIplweb,
// CREDIT_DSPACE_IPLWEB=1), "with dspace-iplweb improvements and the
// dspace-plain front end". The texts are footer.credit.plain and
// footer.credit.iplweb-plain (src/layout/messages.mjs); a site overrides them
// in its i18n/<lang>.json as "plain:footer.credit.plain" and
// "plain:footer.credit.iplweb-plain", keeping {plain} and {iplweb} where the
// links go. The LYRASIS credit itself (BSD licence attribution) stays as it is.

import { escape, html, raw } from '../../src/core/html.mjs';

export const DSPACE_PLAIN_URL = 'https://github.com/iplweb/dspace-plain-frontend';
export const DSPACE_IPLWEB_URL = 'https://dspace.iplweb.pl';

const PLAIN = '\u0001';
const IPLWEB = '\u0002';

/** The translation key of the credit for a configuration. */
export function footerCreditKey(config) {
  return config?.credits?.dspaceIplweb ? 'footer.credit.iplweb-plain' : 'footer.credit.plain';
}

/**
 * The credit as HTML for a translator t and the configuration: the text
 * escaped, {plain} and {iplweb} replaced by their links.
 */
export function footerCredit(t, config) {
  const text = String(html`${t(footerCreditKey(config), { plain: PLAIN, iplweb: IPLWEB })}`);
  return raw(text
    .replace(PLAIN, `<a href="${escape(DSPACE_PLAIN_URL)}" rel="noopener">dspace-plain</a>`)
    .replace(IPLWEB, `<a href="${escape(DSPACE_IPLWEB_URL)}" rel="noopener">dspace-iplweb</a>`));
}
