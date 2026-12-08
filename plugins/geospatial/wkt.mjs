// Geospatial metadata values, parsed on the server so pages without
// JavaScript can list them and the map script gets plain numbers.
//
// dspace-angular 10.1 parses WKT with @terraformer/wkt and keeps only
// geometries of type Point with at least two coordinates
// (geospatial-map.component.ts parseAndValidatePoint; no range check);
// bounding boxes are read from the same fields with its renderBoundingBox
// (four numbers, "key=" prefixes and braces ignored). Only those two shapes
// are drawn there, so only those are parsed here.

const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
// POINT (x y), POINT Z (x y z), POINT M (x y m), POINT ZM (x y z m); x is the longitude
const POINT = new RegExp(`^POINT\\s*(?:Z|M|ZM)?\\s*\\(\\s*(${NUMBER})\\s+(${NUMBER})((?:\\s+${NUMBER}){0,2})\\s*\\)$`);

/**
 * A WKT point ("POINT(28.97 41.01)", any case; "+" signs dropped as Angular
 * does) as { lat, lng }, or null for anything else. With planar, only points
 * of exactly two coordinates (the browse map's check in Angular).
 */
export function parsePoint(value, { planar = false } = {}) {
  const text = String(value ?? '').replace(/\+/g, '').trim().toUpperCase();
  const m = POINT.exec(text);
  if (!m || (planar && m[3].trim())) {
    return null;
  }
  return { lat: Number(m[2]), lng: Number(m[1]) };
}

const inRange = (lat, lng) => lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

/**
 * A bounding box value as Leaflet bounds [[lat1, lng1], [lat2, lng2]], or
 * null. Angular's renderBoundingBox: drop braces and spaces, drop "name="
 * prefixes, split at commas into at most four parts, parseFloat each, and use
 * a,b,c,d as [[b, a], [c, d]] (e.g. "{w=…, s=…, n=…, e=…}" or "w,s,n,e");
 * latitudes within ±90, longitudes within ±180.
 */
export function parseBoundingBox(value) {
  const parts = String(value ?? '').replace(/[{} ]/g, '').replace(/[^=,]+=/g, '').split(',', 4);
  if (parts.length !== 4) {
    return null;
  }
  const [a, b, c, d] = parts.map((p) => Number.parseFloat(p));
  const bounds = [[b, a], [c, d]];
  return bounds.every(([lat, lng]) => inRange(lat, lng)) ? bounds : null;
}

/** The non-empty values of the given fields of a DSpace object. */
export function spatialValues(dso, fields) {
  return fields.flatMap((f) => (dso?.metadata?.[f] ?? []).map((v) => v.value)).filter(Boolean);
}

/** Points and bounding boxes in the values of the given fields of a DSpace object. */
export function placesOf(dso, fields) {
  const values = spatialValues(dso, fields);
  return {
    points: values.map((v) => parsePoint(v)).filter(Boolean),
    boxes: values.map(parseBoundingBox).filter(Boolean),
  };
}

/**
 * The places of an item page field (Angular's GeospatialItemPageField and
 * GeospatialMapComponent.drawSimpleValueMarkers): every value of the fields,
 * the points and boxes among them, and what the map is fitted to: the box
 * when the only value is a box, else the points (none: Angular's fitBounds
 * fails and the map stays on the default centre).
 */
export function itemPlaces(dso, fields) {
  const values = spatialValues(dso, fields);
  const { points, boxes } = placesOf(dso, fields);
  const onlyBox = values.length === 1 ? parseBoundingBox(values[0]) : null;
  return { values, points, boxes, fit: onlyBox ?? points.map((p) => [p.lat, p.lng]) };
}
