// Where a page's portal configuration comes from.
//
//   1. the draft of the home page editor, in the editor's own preview frame
//      (app.portalPreview, set by editor.mjs);
//   2. the Site object's dspace.cms.portal (one JSON value, no language), as
//      the home page editor publishes it: read with the Site, which every page
//      loads anyway (shared REST cache), so a published change shows without a
//      restart;
//   3. the file <SITE_DIR>/portal.json (PORTAL_FILE), read at start: the
//      installation's default, and what is shown while the Site has none.
//
// A Site value that is not valid JSON is not shown (logged once); the file
// is used instead. Settings that name addresses this server fetches
// (stats.solr) are taken from the file or PORTAL_SOLR only, never from the Site.

import { validatePortal } from './config.mjs';

export const PORTAL_FIELD = 'dspace.cms.portal';
export const PORTAL_HISTORY_FIELD = 'dspace.cms.portal-history';

/** The published JSON of a Site object, or ''. */
export const publishedPortalJson = (site) => String(site?.metadata?.[PORTAL_FIELD]?.[0]?.value ?? '').trim();

/**
 * Validates the JSON text of a configuration from the Site object:
 * { config, errors, data } (config null: not valid JSON or not an object).
 */
export function parsePortalJson(json, server = {}) {
  let data;
  try {
    data = JSON.parse(json);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { config: null, errors: [`not valid JSON: ${error.message}`], data: null };
    }
    throw error;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { config: null, errors: ['the configuration must be a JSON object'], data: null };
  }
  return { ...validatePortal(data, { server }), data };
}

/**
 * A source of configurations from the Site object, remembering the last
 * one (the same JSON text is validated once), errors logged once each.
 */
export function siteSource(server, log = console) {
  let last = { json: null, result: null };
  return function fromSite(site) {
    const json = publishedPortalJson(site);
    if (!json) {
      return null;
    }
    if (json !== last.json) {
      const result = parsePortalJson(json, server);
      for (const e of result.errors) {
        log.error(`portal: Site ${PORTAL_FIELD}: ${e}`);
      }
      last = { json, result };
    }
    return last.result.config;
  };
}
