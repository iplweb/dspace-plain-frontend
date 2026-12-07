// dspace-iplweb share button (docs/share.md in dspace-iplweb): the logic
// without the page, a port of images/frontend/overlay/src/app/iplweb-share/
// share.model.ts (the parts the server needs: which address is shared and the
// mailto: link). The browser part (Web Share API, clipboard) is share.js.

/** DSpace's default prefix: such handles do not resolve at hdl.handle.net. */
const UNREGISTERED_PREFIX = '123456789';

/** mailto: link with the title as the subject and the address in the body. */
export function mailtoHref({ title, url }) {
  const body = title ? `${title}\n${url}` : url;
  return `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

/** The page address without the query and the fragment (no search terms in a shared link). */
export function cleanLocation(href) {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  return url.toString();
}

/**
 * The persistent address of a DSpace object from its dc.identifier.uri values:
 * the one that ends with the object's own handle (DSpace writes
 * handle.canonical.prefix + handle there: https://hdl.handle.net/… with a
 * registered prefix, <site>/handle/… otherwise). Taken only from
 * hdl.handle.net (not with the default prefix 123456789, which does not
 * resolve) or from this site's own host: items imported from another
 * installation keep that installation's addresses, which may not work.
 * @param {string[]} uris
 * @param {string|null|undefined} handle
 * @param {string} siteUrl  the page address (its host is "this site")
 * @returns {string|undefined}
 */
export function persistentUrl(uris, handle, siteUrl) {
  const own = (handle ?? '').trim();
  if (!own) {
    return undefined;
  }
  const site = new URL(siteUrl);
  for (const raw of uris) {
    const uri = (raw ?? '').trim();
    let url;
    try {
      url = new URL(uri);
    } catch (error) {
      if (error instanceof TypeError) {
        continue; // not an absolute address
      }
      throw error;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      continue;
    }
    if (!url.pathname.replace(/\/+$/, '').endsWith(`/${own}`)) {
      continue;
    }
    if (url.hostname === 'hdl.handle.net') {
      if (own.startsWith(`${UNREGISTERED_PREFIX}/`)) {
        continue;
      }
      url.protocol = 'https:';
      return url.toString();
    }
    if (url.host === site.host) {
      url.protocol = site.protocol;
      return url.toString();
    }
  }
  return undefined;
}

/**
 * What to share: the persistent address when there is one, else the page.
 * @param {string} title
 * @param {string} location  absolute page address
 * @param {{uris: string[], handle?: string|null}} [dso]
 * @returns {{title: string, url: string}}
 */
export function shareTarget(title, location, dso) {
  const url = (dso && persistentUrl(dso.uris, dso.handle, location)) || cleanLocation(location);
  return { title: (title ?? '').trim(), url };
}

/** shareButton.enabled (DSPACE_SHAREBUTTON_ENABLED, default true; "false" switches it off). */
export function shareEnabled(value) {
  if (typeof value === 'boolean') {
    return value;
  }
  return String(value ?? '').trim().toLowerCase() !== 'false';
}
