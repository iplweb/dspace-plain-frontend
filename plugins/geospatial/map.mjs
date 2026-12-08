// The map block shared by the browse map, the item page field and the search
// map view (dspace-angular's GeospatialMapComponent with layout "browse",
// "item" or "search"). It is progressive enhancement: the server renders a
// plain list of the places (with links where the map has them) and puts the
// marker data in a data-geo-map attribute; geo-map.js draws the Leaflet map
// above the list. Without JavaScript, or when the map cannot load, the list
// is the page.

import { html } from '../../src/core/html.mjs';

export const SCRIPTS = ['geospatial-leaflet', 'geospatial-markercluster', 'geospatial-map'];
export const STYLES = ['geospatial-leaflet', 'geospatial-markercluster', 'geospatial-markercluster-default', 'geospatial'];

const ICONS = '/_plugin/geospatial/leaflet/images';

/** "41.0151, 28.9795": a point for people (rounded to ~10 m). */
export function formatPoint({ lat, lng }) {
  const round = (n) => Number(n.toFixed(4));
  return `${round(lat)}, ${round(lng)}`;
}

/**
 * The map block.
 * @param {object} ctx
 * @param {object} settings geospatialSettings()
 * @param {object} o
 * @param {'browse'|'item'|'search'} o.layout
 * @param {{lat: number, lng: number, tip?: string, href?: string}[]} o.points markers
 * @param {number[][][]} [o.boxes] bounding boxes, Leaflet bounds
 * @param {number[][]} [o.fit] the [lat, lng] corners the view is fitted to (default: the points)
 * @param {string} o.label accessible name of the map
 * @param {*} o.fallback the list shown without JavaScript (html)
 * @param {string} [o.empty] text when there is nothing to draw
 */
export function mapBlock(ctx, settings, { layout, points, boxes = [], fit, label, fallback, empty }) {
  for (const id of SCRIPTS) {
    ctx.useScript(id);
  }
  for (const id of STYLES) {
    ctx.useStyle(id);
  }
  const asset = (name) => ctx.app.assetUrl(`${ICONS}/${name}`);
  const data = {
    layout,
    points,
    boxes,
    fit: fit ?? points.map((p) => [p.lat, p.lng]),
    centre: settings.centre,
    tiles: { url: settings.tileUrl, attribution: settings.tileAttribution },
    icons: { icon: asset('marker-icon.png'), icon2x: asset('marker-icon-2x.png'), shadow: asset('marker-shadow.png') },
    label,
    empty: empty ?? '',
    failed: ctx.t('geospatial.failed'),
  };
  return html`<div class="geo-map geo-map-${layout}" data-geo-map="${JSON.stringify(data)}" data-test="geospatial-map">
${points.length || boxes.length ? fallback : empty ? html`<p class="empty">${empty}</p>` : ''}
</div>`;
}
