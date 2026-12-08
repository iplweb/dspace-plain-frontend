// Geospatial metadata values, parsed on the server so pages without
// JavaScript can list them and the map script gets plain numbers.
//
// dspace-angular 10.1 parses WKT with @terraformer/wkt and keeps only
// geometries of type Point (geospatial-map.component.ts
// parseAndValidatePoint); bounding boxes are read from the same fields with
// its renderBoundingBox (four numbers, "key=" prefixes and braces ignored).
// Only those two shapes are drawn there, so only those are parsed here.

const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
// POINT (x y), POINT Z (x y z), POINT M (x y m), POINT ZM (x y z m); x is the longitude
const POINT = new RegExp(`^POINT\\s*(?:Z|M|ZM)?\\s*\\(\\s*(${NUMBER})\\s+(${NUMBER})(?:\\s+${NUMBER}){0,2}\\s*\\)$`);

const inRange = (lat, lng) => lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

/**
 * A WKT point ("POINT(28.97 41.01)", any case; "+" signs dropped as Angular
 * does) as { lat, lng }, or null for anything else.
 */
export function parsePoint(value) {
  const text = String(value ?? '').replace(/\+/g, '').trim().toUpperCase();
  const m = POINT.exec(text);
  if (!m) {
    return null;
  }
  const lng = Number(m[1]);
  const lat = Number(m[2]);
  return inRange(lat, lng) ? { lat, lng } : null;
}

/**
 * A bounding box value as Leaflet bounds [[lat1, lng1], [lat2, lng2]], or
 * null. Angular's renderBoundingBox: drop braces and spaces, drop "name="
 * prefixes, take four comma-separated numbers a,b,c,d and use [[b, a], [c, d]]
 * (e.g. "{w=…, s=…, n=…, e=…}" or "w,s,n,e"); latitudes within ±90,
 * longitudes within ±180.
 */
export function parseBoundingBox(value) {
  const text = String(value ?? '').replace(/[{} ]/g, '').replace(/[^=,]+=/g, '');
  const parts = text.split(',');
  if (parts.length !== 4 || parts.some((p) => !new RegExp(`^${NUMBER}$`).test(p))) {
    return null;
  }
  const [a, b, c, d] = parts.map(Number);
  const bounds = [[b, a], [c, d]];
  return bounds.every(([lat, lng]) => inRange(lat, lng)) ? bounds : null;
}

/** Points and bounding boxes in the values of the given fields of a DSpace object. */
export function placesOf(dso, fields) {
  const values = fields.flatMap((f) => (dso?.metadata?.[f] ?? []).map((v) => v.value)).filter(Boolean);
  return {
    points: values.map(parsePoint).filter(Boolean),
    boxes: values.map(parseBoundingBox).filter(Boolean),
  };
}
