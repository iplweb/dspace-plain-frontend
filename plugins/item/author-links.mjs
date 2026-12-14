// Links of an author to the BPP bibliography and to ORCID, from the authority
// key of the metadata value.
//
// A repository fed from BPP (Bibliografia Publikacji Pracowników) stores the
// BPP author id, and the ORCID iD when BPP knows it, as the authority key of
// dc.contributor.author / dc.creator values:
//
//   bpp:<BPP author id>                       e.g. bpp:1234
//   bpp:<BPP author id>|orcid:<ORCID iD>      e.g. bpp:1234|orcid:0000-0002-1825-0097
//   orcid:<ORCID iD>
//
// The parts may come in any order. A key with any other part, or a malformed
// id, is not ours (another authority, a Person entity's virtual::…) and adds
// nothing. The name keeps its link to the repository's author index; after it
// come a small "in BPP" link to <BPP_URL>/bpp/autor/<id>/ (only when BPP_URL is
// set) and the ORCID iD icon linking to https://orcid.org/<iD>.

import { html, raw } from '../../src/core/html.mjs';

const BPP_ID = /^[1-9]\d{0,17}$/;
const ORCID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

/** { bpp, orcid } of an authority key in the format above, or null. */
export function parseAuthorKey(authority) {
  if (typeof authority !== 'string' || !authority) {
    return null;
  }
  const key = {};
  for (const part of authority.split('|')) {
    const colon = part.indexOf(':');
    const name = part.slice(0, colon);
    const value = part.slice(colon + 1);
    if (colon < 0 || name in key) {
      return null;
    }
    if (name === 'bpp' && BPP_ID.test(value)) {
      key.bpp = value;
    } else if (name === 'orcid' && ORCID.test(value)) {
      key.orcid = value;
    } else {
      return null;
    }
  }
  return key;
}

/**
 * BPP_URL as the base of author links: an http(s) address without a trailing
 * slash, or '' (unset, empty, or not an http(s) address: then a warning).
 */
export function bppBaseUrl(value, warn = console.warn) {
  const text = String(value ?? '').trim();
  if (!text) {
    return '';
  }
  let url;
  try {
    url = new URL(text);
  } catch (error) {
    if (!(error instanceof TypeError)) {
      throw error;
    }
    url = null; // not an absolute address
  }
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.search || url.hash || url.username || url.password) {
    warn(`BPP_URL=${text} is not an http(s) address of BPP: authors are not linked to BPP.`);
    return '';
  }
  return url.href.replace(/\/+$/, '');
}

// The ORCID iD icon (ORCID brand guidelines: the green circle with a white "iD").
// The dark green ring gives the round shape 3:1 against light pages, where the
// brand green alone is 1.8:1; on dark pages the green itself does
// (test/author-links.test.mjs checks both against every theme's backgrounds).
export const ORCID_GREEN = '#A6CE39';
export const ORCID_RING = '#4D7A00';
const ORCID_ICON = raw(`<svg class="orcid-icon" viewBox="0 0 256 256" width="16" height="16" aria-hidden="true" focusable="false">`
  + `<circle cx="128" cy="128" r="120" fill="${ORCID_GREEN}" stroke="${ORCID_RING}" stroke-width="16"/>`
  + '<g fill="#FFFFFF"><path d="M86.3 186.2H70.9V79.1h15.4z"/>'
  + '<path d="M108.9 79.1h41.6c39.6 0 57 28.3 57 53.6 0 27.5-21.5 53.6-56.8 53.6h-41.8zm15.4 93.3h24.5c34.9 0 42.9-26.5 42.9-39.7 0-21.5-13.7-39.7-43.7-39.7h-23.7z"/>'
  + '<path d="M88.7 56.8c0 5.5-4.5 10.1-10.1 10.1s-10.1-4.6-10.1-10.1 4.5-10.1 10.1-10.1 10.1 4.6 10.1 10.1z"/></g></svg>');

/** What goes after an author's name: the "in BPP" link and the ORCID icon, or ''. */
export function authorLinks(ctx, value) {
  const key = parseAuthorKey(value?.authority);
  if (!key) {
    return '';
  }
  const base = ctx.config?.bpp?.url ?? '';
  const name = value.value ?? '';
  const bpp = key.bpp && base
    ? html` <a class="author-bpp" href="${base}/bpp/autor/${key.bpp}/" rel="noopener" aria-label="${ctx.t('item.author.bpp.label', { name })}">${ctx.t('item.author.bpp')}</a>`
    : '';
  const orcid = key.orcid
    ? html` <a class="author-orcid" href="https://orcid.org/${key.orcid}" rel="noopener" aria-label="${ctx.t('item.author.orcid.label', { orcid: key.orcid })}" title="ORCID iD: ${key.orcid}">${ORCID_ICON}</a>`
    : '';
  return bpp || orcid ? html`${bpp}${orcid}` : '';
}
