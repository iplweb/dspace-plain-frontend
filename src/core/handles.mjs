// Handles kept internal (HANDLE_INTERNAL_ONLY=1, config.handles.internalOnly):
// a repository that cites its items by DOI and does not advertise handles.
// DSpace still gives every object a handle (the REST API, OAI-PMH, /handle/…
// redirects keep working), but no page of this frontend shows one: not the
// item's "URI" field, not the full record, not citations, share links,
// Signposting or editor screens. What is cited instead: the DOI
// (https://doi.org/<doi>) when the item has dc.identifier.doi, else the
// item's own page (<site>/items/<uuid>).
//
//   handlesInternal(config)            is the mode on?
//   handleOf(value)                    the handle a value refers to, or null
//   isOwnHandle(value, dso)            a handle of this repository (the
//                                      object's prefix, or DSpace's default
//                                      123456789, which never resolves)
//   withoutHandles(values)             values of dc.identifier.uri minus handles
//   visibleMetadata(dso)               the metadata without own handles (full record)
//   doiUrl(dso) / citeAsUrl(dso, url)  what to cite instead
//   signpostingWithoutHandles(links, dso, url)  cite-as links of a page

import { meta } from './api.mjs';

/** DSpace's default prefix (handle.prefix not set): its handles resolve nowhere. */
export const DEFAULT_PREFIX = '123456789';

/** HANDLE_INTERNAL_ONLY: no handle is shown or cited on any page. */
export function handlesInternal(config) {
  return config?.handles?.internalOnly === true;
}

const BARE = /^\d+(?:\.\d+)*\/\S+$/;
const RESOLVERS = /^(?:hdl\.handle\.net|hdl\.net|handle\.net|www\.handle\.net)$/i;

/**
 * The handle ("<prefix>/<suffix>") a metadata value refers to: hdl:<handle>,
 * a bare handle, https://hdl.handle.net/<handle> or any address ending in
 * /handle/<prefix>/<suffix> (DSpace's handle.canonical.prefix
 * <site>/handle/). Null for anything else, a DOI included.
 * @param {unknown} value
 * @returns {string|null}
 */
export function handleOf(value) {
  const text = String(value ?? '').trim();
  if (!text || /^10\.\d{4,9}\//.test(text)) {
    return null;
  }
  if (/^hdl:/i.test(text)) {
    return text.slice(4).replace(/^\/+/, '') || null;
  }
  if (BARE.test(text)) {
    return text;
  }
  let url;
  try {
    url = new URL(text);
  } catch (error) {
    if (error instanceof TypeError) {
      return null; // not an absolute address
    }
    throw error;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch (error) {
    if (!(error instanceof URIError)) {
      throw error;
    }
    // a malformed escape: the address as written
  }
  path = path.replace(/\/+$/, '');
  if (RESOLVERS.test(url.hostname)) {
    const handle = path.replace(/^\/+/, '');
    return BARE.test(handle) ? handle : null;
  }
  const m = /\/handle\/([^/]+\/[^/]+)$/.exec(path);
  return m ? m[1] : null;
}

const prefixOf = (handle) => String(handle ?? '').split('/')[0];

/**
 * A handle of this repository: the object's own, one with the same prefix,
 * or one with DSpace's default prefix. A handle of another repository (a
 * reference to a work elsewhere) is not.
 */
export function isOwnHandle(value, dso) {
  const handle = handleOf(value);
  if (!handle) {
    return false;
  }
  const own = String(dso?.handle ?? '').trim();
  const prefix = prefixOf(handle);
  return handle === own || prefix === DEFAULT_PREFIX || (own !== '' && prefix === prefixOf(own));
}

/**
 * dc.identifier.uri values without the handle addresses: that field holds
 * the object's own identifiers, so every handle there goes (also one from an
 * earlier installation with another prefix).
 */
export function withoutHandles(values) {
  return values.filter((v) => !handleOf(v));
}

/** https://doi.org/<doi> of the object's dc.identifier.doi, or undefined. */
export function doiUrl(dso) {
  const doi = meta(dso, 'dc.identifier.doi').trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? `https://doi.org/${doi}` : undefined;
}

/** What to cite the object by: its DOI address, else pageUrl (its page on this site). */
export function citeAsUrl(dso, pageUrl) {
  return doiUrl(dso) ?? pageUrl;
}

/**
 * Signposting links (GET /signposting/links/<uuid>) with the handle cite-as
 * links (DSpace's cite-as is dc.identifier.uri) replaced by one to the DOI,
 * else to pageUrl, where the first of them was. Other links stay.
 * @param {{href: string, rel: string, type?: string}[]} links
 */
export function signpostingWithoutHandles(links, dso, pageUrl) {
  const out = [];
  let replaced = false;
  for (const link of links) {
    if (link?.rel === 'cite-as' && handleOf(link.href)) {
      if (!replaced) {
        out.push({ href: citeAsUrl(dso, pageUrl), rel: 'cite-as' });
        replaced = true;
      }
      continue;
    }
    out.push(link);
  }
  // the DOI may be a cite-as of its own already (DSpace's DOI provider writes it to dc.identifier.uri)
  return out.filter((l, i) => l.rel !== 'cite-as' || out.findIndex((o) => o.rel === 'cite-as' && o.href === l.href) === i);
}

/** The metadata of the object as the full record shows it in this mode (own handles left out). */
export function visibleMetadata(dso) {
  const out = {};
  for (const [field, values] of Object.entries(dso?.metadata ?? {})) {
    const kept = values.filter((v) => !(field === 'dc.identifier.uri' ? handleOf(v.value) : isOwnHandle(v.value, dso)));
    if (kept.length) {
      out[field] = kept;
    }
  }
  return out;
}
