// The IIIF viewer's rules, ported from dspace-angular 10.1:
//   core/utilities/item-iiif-utils.ts                isIiifEnabled, isIiifSearchEnabled, getDSpaceQuery
//   item-page/mirador-viewer/mirador-viewer.service  isIiifBundle, getImageCount
//   item-page/mirador-viewer/mirador-viewer.component setURL (the iframe address)
// No I/O here: the plugin (index.mjs) loads, this decides.

import { meta } from '../../src/core/api.mjs';
import { policyText } from '../ops/csp.mjs';

/** Where Angular's server serves the Mirador build (server.ts: /iiif -> dist/iiif; webpack.mirador.config.ts). */
export const VIEWER_PATH = '/iiif/mirador/index.html';

/** Entity types with their own item page in Angular, which has no viewer (all others use the untyped page). */
export const NO_VIEWER_TYPES = new Set(['Person', 'OrgUnit', 'Project', 'Journal', 'JournalVolume', 'JournalIssue']);

/** Bundles that never hold IIIF images (MiradorViewerService.isIiifBundle). */
const NOT_IIIF_BUNDLES = new Set(['OtherContent', 'LICENSE', 'THUMBNAIL', 'TEXT', 'METADATA', 'CC-LICENSE', 'BRANDED_PREVIEW']);

const isTrue = (value) => String(value ?? '').trim().toLowerCase() === 'true';

/** isIiifEnabled(item): the first dspace.iiif.enabled value is "true". */
export const isIiifEnabled = (item) => isTrue(meta(item, 'dspace.iiif.enabled'));

/** isIiifSearchEnabled(item): the first iiif.search.enabled value is "true". */
export const isIiifSearchEnabled = (item) => isTrue(meta(item, 'iiif.search.enabled'));

export const isIiifBundle = (name) => !NOT_IIIF_BUNDLES.has(name);

/** Does the item page of this entity type show the viewer (untyped, Publication, Dataset and unknown types)? */
export const typeHasViewer = (entityType) => !NO_VIEWER_TYPES.has(entityType);

/**
 * getImageCount: image files among the first 5 bitstreams of every IIIF
 * bundle. bundles: { name: [{ mimetype, … }] } in REST order (the item
 * page has loaded them with their formats already).
 */
export function imageCount(bundles) {
  return Object.entries(bundles ?? {})
    .filter(([name]) => isIiifBundle(name))
    .reduce((n, [, files]) => n + files.slice(0, 5).filter((f) => String(f.mimetype ?? '').includes('image')).length, 0);
}

/** All image files of the IIIF bundles (the links shown instead of the viewer). */
export function iiifImages(bundles) {
  return Object.entries(bundles ?? {})
    .filter(([name]) => isIiifBundle(name))
    .flatMap(([, files]) => files.filter((f) => String(f.mimetype ?? '').includes('image')));
}

/** The manifest of an item: <REST>/iiif/<uuid>/manifest (dspace-iiif IIIFController). */
export const manifestUrl = (rest, uuid) => `${iiifBase(rest)}${uuid}/manifest`;

/** <REST>/iiif/: what every manifest of this repository starts with. */
export const iiifBase = (rest) => `${String(rest).replace(/\/+$/, '')}/iiif/`;

/**
 * The iframe address without the parts only the browser knows (notMobile:
 * the window width; query: the search the visitor came from), which
 * viewer.js adds: setURL() with manifest, searchable and multi. multi is
 * true when searchable or when the item has more than one image.
 */
export function viewerUrl({ manifest, searchable, images }) {
  const params = new URLSearchParams({ manifest });
  if (searchable) {
    params.set('searchable', 'true');
  }
  if (searchable || images > 1) {
    params.set('multi', 'true');
  }
  return `${VIEWER_PATH}?${params}`;
}

/**
 * Content-Security-Policy of the Mirador page. Mirador (JSS) adds <style>
 * elements, so styles need 'unsafe-inline'; it fetches the manifest and the
 * search from the REST API and info.json from the IIIF image server (any
 * https origin; a plain-http one goes in CSP_EXTRA), and shows its tiles.
 */
export function miradorPolicy(settings, restOrigin) {
  const rest = restOrigin ? [restOrigin] : [];
  const directives = {
    'default-src': ["'self'"],
    'script-src': ["'self'"],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', 'https:', ...rest],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", 'https:', ...rest],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': settings.frameAncestors.split(/\s+/).filter(Boolean),
  };
  return policyText(directives, settings.cspExtra);
}
