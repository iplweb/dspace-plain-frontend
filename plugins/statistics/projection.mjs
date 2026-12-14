// The projections of the statistics maps, shared by the server (city dots,
// view boxes) and tools/world-map.mjs (which draws world.svg and poland.svg
// with them, so both agree to the unit).
//
//  - world.svg: Equal Earth, 1000 units wide, the north pole at y = 0,
//    cut at 60° S (Antarctica left out). The world and Europe views are view
//    boxes on it.
//  - poland.svg: an equirectangular projection true at 52° N, fine for a
//    country of Poland's size, VIEW_WIDTH units wide.
//
// Every view box has the same proportions (ASPECT), so switching views
// does not move the page below the map.

export const ASPECT = 1.8; // width / height of every view

const [A1, A2, A3, A4] = [1.340264, -0.081106, 0.000893, 0.003796];
const M = Math.sqrt(3) / 2;
function equalEarthRaw(lon, lat) {
  const l = (lon * Math.PI) / 180;
  const p = (lat * Math.PI) / 180;
  const t = Math.asin(M * Math.sin(p));
  const t2 = t * t;
  const t6 = t2 * t2 * t2;
  return [
    (l * Math.cos(t)) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))),
    t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)),
  ];
}

export const WORLD_WIDTH = 1000;
export const WORLD_SOUTH = -60;
const [MAX_X] = equalEarthRaw(180, 0);
const [, MAX_Y] = equalEarthRaw(0, 90);
const SCALE = WORLD_WIDTH / (2 * MAX_X);
export const WORLD_HEIGHT = Math.ceil((MAX_Y - equalEarthRaw(0, WORLD_SOUTH)[1]) * SCALE);

/** [lon, lat] -> [x, y] on world.svg. */
export function world(lon, lat) {
  const [x, y] = equalEarthRaw(lon, Math.max(lat, WORLD_SOUTH));
  return [x * SCALE + WORLD_WIDTH / 2, (MAX_Y - y) * SCALE];
}

/** A view box "x y w h" of ASPECT around the given box, centred. */
export function viewBox(x0, y0, x1, y1) {
  let w = x1 - x0;
  let h = y1 - y0;
  if (w / h > ASPECT) {
    const nh = w / ASPECT;
    y0 -= (nh - h) / 2;
    h = nh;
  } else {
    const nw = h * ASPECT;
    x0 -= (nw - w) / 2;
    w = nw;
  }
  return [x0, y0, w, h].map((n) => Math.round(n * 10) / 10).join(' ');
}

function boxOf(points) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export const WORLD_VIEW = viewBox(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
// Europe: Iceland and Portugal to the Urals' foot, Crete and Cyprus to the North Cape
export const EUROPE_VIEW = viewBox(...boxOf([[-24, 34], [-24, 71.5], [45, 34], [45, 71.5], [10, 71.5], [10, 34]].map(([lon, lat]) => world(lon, lat))));

// Poland: 13.9–24.4° E, 48.9–55.0° N
const PL_LAT0 = 52;
const PL_K = 100; // units per degree of latitude
const PL_WEST = 13.9;
const PL_NORTH = 55.0;
/** [lon, lat] -> [x, y] on poland.svg. */
export function poland(lon, lat) {
  return [(lon - PL_WEST) * Math.cos((PL_LAT0 * Math.PI) / 180) * PL_K, (PL_NORTH - lat) * PL_K];
}
const [PL_X1, PL_Y1] = poland(24.4, 48.9);
export const POLAND_VIEW = viewBox(0, 0, PL_X1, PL_Y1);
export const POLAND_SIZE = [Math.ceil(PL_X1), Math.ceil(PL_Y1)];

// ISO codes of Europe for the automatic choice of the view (the Europe view shows them all)
export const EUROPE = new Set(('AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI '
  + 'LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA XK').split(' '));
