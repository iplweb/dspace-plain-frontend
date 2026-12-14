// Builds plugins/statistics/world.svg, the country shapes of the statistics
// map, from Natural Earth's Admin 0 countries (public domain,
// https://www.naturalearthdata.com/about/terms-of-use/):
//
//   curl -LO https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson
//   node tools/world-map.mjs ne_50m_admin_0_countries.geojson > plugins/statistics/world.svg
//
// Equal Earth projection, simplified (Douglas-Peucker) to a 1000-unit wide
// view box with one decimal; islands smaller than a few units are left out,
// but every country keeps its largest part, so small states still show.
// Antarctica is left out (nobody reads there).

import { readFileSync } from 'node:fs';

const WIDTH = 1000;
const TOLERANCE = 0.3; // view box units
const MIN_AREA = 2.5; // square units: smaller rings dropped (not a country's largest)

const [A1, A2, A3, A4] = [1.340264, -0.081106, 0.000893, 0.003796];
const M = Math.sqrt(3) / 2;
function equalEarth(lon, lat) {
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
const [maxX] = equalEarth(180, 0);
const [, maxY] = equalEarth(0, 90);
const SCALE = WIDTH / (2 * maxX);
const SOUTH = -60; // below: Antarctica only
const [, southY] = equalEarth(0, SOUTH);
const HEIGHT = Math.ceil(maxY * SCALE - southY * SCALE);

const project = ([lon, lat]) => {
  const [x, y] = equalEarth(lon, Math.max(lat, SOUTH));
  return [x * SCALE + WIDTH / 2, maxY * SCALE - y * SCALE];
};

function simplify(points, tol) {
  if (points.length < 4) {
    return points;
  }
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a];
    const [bx, by] = points[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    let far = -1;
    let dist = tol;
    for (let i = a + 1; i < b; i++) {
      // distance to the segment's line; to its point when it has none (a closed ring)
      const d = len ? Math.abs((points[i][0] - ax) * dy - (points[i][1] - ay) * dx) / len
        : Math.hypot(points[i][0] - ax, points[i][1] - ay);
      if (d > dist) {
        dist = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const area = (ring) => Math.abs(ring.reduce((s, [x, y], i) => {
  const [nx, ny] = ring[(i + 1) % ring.length];
  return s + x * ny - nx * y;
}, 0) / 2);

/** One ring as relative path commands, one decimal: "M12.3 45.6l1.2-3.4…z". */
function ringPath(ring) {
  const r = ring.map(([x, y]) => [Math.round(x * 10), Math.round(y * 10)]);
  const out = [];
  let [px, py] = r[0];
  const num = (n) => {
    const s = (n / 10).toString();
    return s.replace(/^(-?)0\./, '$1.');
  };
  out.push(`M${num(px)} ${num(py)}`);
  let last = null;
  for (const [x, y] of r.slice(1)) {
    const dx = x - px;
    const dy = y - py;
    if (!dx && !dy) {
      continue;
    }
    const dyS = num(dy);
    const pair = `${num(dx)}${dyS.startsWith('-') ? '' : ' '}${dyS}`;
    out.push(last === null ? `l${pair}` : (pair.startsWith('-') ? pair : ` ${pair}`));
    last = pair;
    px = x;
    py = y;
  }
  return out.length > 2 ? `${out.join('')}z` : '';
}

const source = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const shapes = new Map(); // ISO code -> rings
for (const f of source.features) {
  const p = f.properties;
  const code = [p.ISO_A2_EH, p.ISO_A2].find((c) => /^[A-Z]{2}$/.test(c ?? ''));
  if (!code || code === 'AQ' || !f.geometry) {
    continue;
  }
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  // a ring the simplification would flatten is simplified less (small states keep a shape)
  const rings = polys.map((poly) => {
    const ring = poly[0].map(project);
    const coarse = simplify(ring, TOLERANCE);
    return coarse.length > 3 ? coarse : simplify(ring, TOLERANCE / 20);
  }).filter((r) => r.length > 3);
  shapes.set(code, [...(shapes.get(code) ?? []), ...rings]);
}

const paths = [];
for (const code of [...shapes.keys()].sort()) {
  const rings = shapes.get(code).map((r) => ({ r, a: area(r) })).sort((x, y) => y.a - x.a);
  const kept = rings.filter((x, i) => i === 0 || x.a >= MIN_AREA);
  const d = kept.map((x) => ringPath(x.r)).join('');
  if (d) {
    paths.push(`<path id="${code}" d="${d}"/>`);
  }
}

// no fill or stroke here: the page's <use> elements colour each country (CSS inherits into them)
process.stdout.write(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}">
<!-- Natural Earth 1:50m Admin 0 countries (public domain, https://www.naturalearthdata.com/), Equal Earth projection, simplified; generated by tools/world-map.mjs, do not edit. Ids: ISO 3166-1 alpha-2 (ISO_A2_EH). -->
<g id="world">
${paths.join('\n')}
</g>
</svg>
`);
