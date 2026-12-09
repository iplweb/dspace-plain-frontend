// Settings of the geospatial plugin: dspace-angular 10.1's geospatialMapViewer
// (config.example.yml), with the same defaults. plain.config.mjs fills
// config.geospatial from the environment (README, "Maps"); values missing
// there fall back to these.

import { envFlag } from '../../src/core/settings.mjs';

export const GEOSPATIAL_DEFAULTS = {
  // spatialMetadataFields: fields read as WKT points (search map; plain also uses them on item pages)
  fields: ['dcterms.spatial'],
  // spatialFacetDiscoveryConfiguration: discovery configuration of the browse map
  discoveryConfiguration: 'geospatial',
  // spatialPointFilterName: the filter markers of the browse map link to (/search?f.point=…,equals)
  pointFilter: 'point',
  // enableItemPageFields, enableBrowseMap, enableSearchViewMode: all off in Angular
  itemPage: false,
  browseMap: false,
  searchView: false,
  // tileProviders: ['OpenStreetMap.Mapnik'] (leaflet-providers), as URL template and attribution
  tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  tileAttribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  // defaultCentrePoint (Istanbul), [lat, lng]
  centre: [41.015137, 28.97953],
};

const flag = (value) => envFlag(false, value);

/** "41.0, 28.9" -> [41, 28.9]; null when it is not two numbers within range. */
export function parseCentre(text) {
  const parts = String(text ?? '').split(',').map((p) => Number(p.trim()));
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n)) || Math.abs(parts[0]) > 90 || Math.abs(parts[1]) > 180) {
    return null;
  }
  return parts;
}

/** config.geospatial from environment variables (plain.config.mjs). */
export function geospatialFromEnv(env) {
  const out = {};
  const fields = String(env.GEO_FIELDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (fields.length) {
    out.fields = fields;
  }
  if (env.GEO_DISCOVERY_CONFIGURATION) {
    out.discoveryConfiguration = env.GEO_DISCOVERY_CONFIGURATION;
  }
  if (env.GEO_POINT_FILTER) {
    out.pointFilter = env.GEO_POINT_FILTER;
  }
  for (const [key, name] of [['itemPage', 'GEO_ITEM_PAGE'], ['browseMap', 'GEO_BROWSE_MAP'], ['searchView', 'GEO_SEARCH_VIEW']]) {
    if (env[name] !== undefined && env[name] !== '') {
      out[key] = flag(env[name]);
    }
  }
  if (env.GEO_TILE_URL) {
    out.tileUrl = env.GEO_TILE_URL;
  }
  if (env.GEO_TILE_ATTRIBUTION !== undefined) {
    out.tileAttribution = env.GEO_TILE_ATTRIBUTION;
  }
  if (env.GEO_CENTRE) {
    const centre = parseCentre(env.GEO_CENTRE);
    if (!centre) {
      throw new Error(`GEO_CENTRE must be "latitude,longitude", not "${env.GEO_CENTRE}"`);
    }
    out.centre = centre;
  }
  return out;
}

/** The effective settings: config.geospatial over the defaults. */
export function geospatialSettings(config = {}) {
  return { ...GEOSPATIAL_DEFAULTS, ...(config.geospatial ?? {}) };
}
