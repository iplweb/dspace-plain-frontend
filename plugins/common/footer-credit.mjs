// The words after the DSpace / LYRASIS copyright line of the footer: this
// frontend's own credit ("with the dspace-plain front end", always), and,
// when the installation runs on dspace-iplweb (config.credits.dspaceIplweb,
// CREDIT_DSPACE_IPLWEB=1), "with dspace-iplweb improvements and the
// dspace-plain front end". The texts are footer.credit.plain and
// footer.credit.iplweb-plain (src/layout/messages.mjs); a site overrides them
// in its i18n/<lang>.json as "plain:footer.credit.plain" and
// "plain:footer.credit.iplweb-plain", keeping {plain} and {iplweb} where the
// links go. The LYRASIS credit itself (BSD licence attribution) stays as it is.
//
// With config.credits.versions (CREDIT_VERSIONS=1) the link texts carry the
// versions: "dspace-plain 0.1.10" (this frontend's package.json) and
// "dspace-iplweb 0.4.3" (config.credits.dspaceIplwebVersion,
// DSPACE_IPLWEB_VERSION, set by dspace-iplweb's docker-compose.yml), and the
// DSpace link of the copyright line too: "DSpace software 10.2"
// (config.credits.dspaceVersion, DSPACE_VERSION; dspaceLink below).

import { readFileSync } from 'node:fs';
import { escape, html, raw } from '../../src/core/html.mjs';

/** This frontend's version, from its package.json. */
export const PLAIN_VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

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
  const versions = Boolean(config?.credits?.versions);
  const name = (base, version) => escape(versions && version ? `${base} ${version}` : base);
  return raw(text
    .replace(PLAIN, `<a href="${escape(DSPACE_PLAIN_URL)}" rel="noopener">${name('dspace-plain', PLAIN_VERSION)}</a>`)
    .replace(IPLWEB, `<a href="${escape(DSPACE_IPLWEB_URL)}" rel="noopener">${name('dspace-iplweb', config?.credits?.dspaceIplwebVersion)}</a>`));
}

/**
 * The "DSpace software" link of the copyright line as HTML, for a translator
 * t (key "ng:footer.link.dspace") and the configuration: with
 * config.credits.versions and a known DSpace version, "DSpace software 10.2".
 * attrs: the link's attributes after href (e.g. ' rel="noopener"').
 */
export function dspaceLink(t, config, attrs = '') {
  const version = config?.credits?.versions ? config?.credits?.dspaceVersion : '';
  const text = String(t('ng:footer.link.dspace'));
  return raw(`<a href="https://www.dspace.org/"${attrs}>${escape(version ? `${text} ${version}` : text)}</a>`);
}
