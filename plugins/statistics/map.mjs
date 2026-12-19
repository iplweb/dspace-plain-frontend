// The map of the statistics pages, drawn on the server, in three views
// (Poland, Europe, World) switched by radio buttons styled as tabs: no
// script, every view in the page (each only a few <use> elements of the
// static shapes), shown by CSS (:checked), stacked in one grid cell, so
// the box is as tall as the tallest view and switching moves nothing.
//
//  - World and Europe: countries coloured by their views (a choropleth) on
//    world.svg; a country too small to see gets a dot.
//  - Poland: the voivodeships on poland.svg coloured by the views of the
//    cities in them, and a dot per city sized by its views, when the
//    statistics core gives city coordinates (solr.mjs); else Poland in the
//    colour of its views. IP geolocation of cities is approximate (said in
//    the caption).
//
// The shapes are static files (tools/world-map.mjs, Natural Earth, public
// domain) served by the site, so no data leaves it. Colours come from the
// theme (--primary mixed into --bg, classes stat-map-1 … stat-map-5;
// nothing: page-coloured and outlined), light and dark mode follow the page.
// The tables next to the map are the accessible version: each view is an
// image with a short summary, its legend says what the colours mean.

import { html } from '../../src/core/html.mjs';
import { SMALL_COUNTRIES, VOIVODESHIPS } from './geo-data.mjs';
import { PLACES } from './osm-places.mjs';
import { countryName, number } from './labels.mjs';
import { EUROPE, EUROPE_VIEW, POLAND_VIEW, WORLD_VIEW, poland } from './projection.mjs';

export const WORLD_SVG = '/_plugin/statistics/world.svg';
export const POLAND_SVG = '/_plugin/statistics/poland.svg';
export const POLAND_OSM_SVG = '/_plugin/statistics/poland-osm.svg';
export const VIEWS = ['pl', 'eu', 'world'];
const CLASSES = 5;

/**
 * Class limits of the colour scale for the largest count: the lowest count
 * of each class (ascending, at most CLASSES). Few views: one class per
 * count; more: classes that grow geometrically, so one place with many
 * views does not leave the others all in the palest colour.
 */
export function classLimits(max) {
  if (!(max >= 1)) {
    return [];
  }
  if (max <= CLASSES) {
    return Array.from({ length: max }, (_, i) => i + 1);
  }
  const limits = [1];
  for (let k = 1; k < CLASSES; k++) {
    const v = Math.round(max ** (k / CLASSES)) + 1;
    if (v > limits[limits.length - 1] && v <= max) {
      limits.push(v);
    }
  }
  return limits;
}

/** Class (1 … limits.length) of a count; 0 for none. */
export function classOf(views, limits) {
  let k = 0;
  for (let i = 0; i < limits.length; i++) {
    if (views >= limits[i]) {
      k = i + 1;
    }
  }
  return k;
}

/** A colour scale for counts up to max: { shade(views) -> CSS class number, legend: [{ k, text }] }. */
function scale(max, lang) {
  const limits = classLimits(max);
  // the darkest colour for the most views, whatever the number of classes
  const shade = (views) => (views > 0 ? classOf(views, limits) + CLASSES - limits.length : 0);
  const legend = limits.map((low, i) => {
    const high = i + 1 < limits.length ? limits[i + 1] - 1 : max;
    return { k: i + 1 + CLASSES - limits.length, text: low === high ? number(low, lang) : `${number(low, lang)}–${number(high, lang)}` };
  });
  return { shade, legend };
}

/** Is [x, y] inside a ring [x, y, x, y, …] (even-odd)? */
function inside(x, y, ring) {
  let ok = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      ok = !ok;
    }
  }
  return ok;
}

/** The voivodeship (ISO 3166-2) of a point of poland.svg, or null (abroad, or off the simplified coast). */
export function voivodeshipAt(x, y) {
  for (const [code, v] of Object.entries(VOIVODESHIPS)) {
    if (v.rings.some((ring) => inside(x, y, ring))) {
      return code;
    }
  }
  return null;
}

/**
 * The view shown first: the setting's, else the smallest that holds every
 * located view (Poland, Europe, the world); among the views offered.
 */
export function defaultView(countries, setting, views = VIEWS) {
  let view = setting;
  if (!views.includes(view)) {
    const codes = countries.filter((c) => c.code && c.views > 0).map((c) => c.code);
    view = codes.length && codes.every((c) => c === 'PL') ? 'pl'
      : codes.length && codes.every((c) => EUROPE.has(c)) ? 'eu' : 'world';
  }
  return views.includes(view) ? view : views[views.length - 1];
}

const legendList = (t, items, extra = '') => html`<ul class="stat-legend" aria-label="${t('stats.map.legend')}">
<li><span class="stat-swatch stat-map-0"></span>${t('stats.map.none')}</li>${items.map((l) => html`<li><span class="stat-swatch stat-map-${l.k}"></span>${l.text}</li>`)}${extra}</ul>`;

/** World or Europe: countries on world.svg. */
function countriesView(view, shown, { t, lang, worldHref }) {
  const box = view === 'eu' ? EUROPE_VIEW : WORLD_VIEW;
  const width = Number(box.split(' ')[2]);
  const { shade, legend } = scale(shown[0].views, lang);
  const name = (c) => countryName(c.code, lang) ?? c.code;
  const tooSmall = view === 'eu' ? 1 : 12; // square units of world.svg
  const dots = shown.filter((c) => SMALL_COUNTRIES[c.code]?.[2] < tooSmall);
  const r = (width * 0.005).toFixed(2);
  const top = shown[0];
  const summary = t(`stats.map.summary.${view}`, { count: number(shown.length, lang), top: name(top), views: number(top.views, lang) });
  // stroke-width: a presentation attribute, inherited (CSS sets the colour only), thin at every zoom
  return html`<svg viewBox="${box}" stroke-width="${(width * 0.0008).toFixed(3)}" role="img" aria-label="${summary}" focusable="false">
<use href="${worldHref}#world" class="stat-map-0"/>
${shown.map((c) => html`<g class="stat-map-${shade(c.views)}"><title>${name(c)}: ${number(c.views, lang)}</title><use href="${worldHref}#${c.code}"/></g>`)}
${dots.map((c) => html`<g class="stat-map-${shade(c.views)}"><title>${name(c)}: ${number(c.views, lang)}</title><circle class="stat-map-small" cx="${SMALL_COUNTRIES[c.code][0]}" cy="${SMALL_COUNTRIES[c.code][1]}" r="${r}"/></g>`)}
</svg>
<figcaption>${legendList(t, legend)}</figcaption>`;
}

/** A voivodeship's name in the page's language. */
export const voivodeshipName = (code, lang) => VOIVODESHIPS[code]?.[lang === 'pl' ? 'pl' : 'en'] ?? code;

/**
 * Poland's city points placed on poland.svg, most viewed first, each with its
 * voivodeship (region), and the views of each voivodeship: { cities, regions: Map }.
 */
export function polandRegions(points) {
  const cities = (points ?? []).filter((p) => p.country === 'PL').map((p) => {
    const [x, y] = poland(p.lon, p.lat);
    return { ...p, x, y, region: voivodeshipAt(x, y) };
  }).sort((a, b) => b.views - a.views);
  const regions = new Map();
  for (const c of cities) {
    if (c.region) {
      regions.set(c.region, (regions.get(c.region) ?? 0) + c.views);
    }
  }
  return { cities, regions };
}

/** Poland: voivodeships coloured by their cities' views, a dot per city; without city points Poland in one colour. */
function polandView(shown, points, { t, lang, polandHref, osmHref }) {
  const name = (code) => voivodeshipName(code, lang);
  const { cities, regions } = polandRegions(points);
  const plViews = shown.find((c) => c.code === 'PL')?.views ?? 0;
  const byRegion = cities.length > 0;
  const max = byRegion ? Math.max(0, ...regions.values()) : plViews;
  const { shade, legend } = scale(max, lang);
  const fills = byRegion
    ? Object.keys(VOIVODESHIPS).filter((code) => regions.has(code)).map((code) => html`<g class="stat-map-${shade(regions.get(code))}"><title>${name(code)}: ${number(regions.get(code), lang)}</title><use href="${polandHref}#${code}"/></g>`)
    : plViews > 0 ? html`<g class="stat-map-${shade(plViews)}"><title>${countryName('PL', lang)}: ${number(plViews, lang)}</title><use href="${polandHref}#poland"/></g>` : '';
  const most = cities.length ? cities[0].views : 0;
  const radius = (v) => (5 + 17 * Math.sqrt(v / most)).toFixed(1);
  // data-r: the radius at full view; map-zoom.js makes the dots smaller (on the map) as it zooms in
  const dots = cities.map((c) => html`<circle class="stat-city" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${radius(c.views)}" data-r="${radius(c.views)}"><title>${c.label}: ${number(c.views, lang)}</title></circle>`);
  const summary = byRegion
    ? t('stats.map.summary.pl-cities', { count: number(cities.length, lang), top: cities[0].label, views: number(cities[0].views, lang) })
    : t('stats.map.summary.pl', { views: number(plViews, lang) });
  const sample = (r) => html`<svg class="stat-dot" viewBox="0 0 46 46" aria-hidden="true" focusable="false"><circle class="stat-city" cx="23" cy="23" r="${r}"/></svg>`;
  const quarter = Math.round(most / 4);
  const dotLegend = byRegion ? html`<li class="stat-legend-dots">${t('stats.map.cities')}: ${sample(22)}${number(most, lang)}${quarter >= 1 && quarter < most ? html` ${sample(radius(quarter))}${number(quarter, lang)}` : ''}</li>` : '';
  return html`<svg viewBox="${POLAND_VIEW}" stroke-width="1" role="img" aria-label="${summary}" focusable="false">
<use href="${polandHref}#poland" class="stat-map-0"/>
${fills}
${osmHref ? html`<use href="${osmHref}#counties" class="stat-counties"/>` : ''}
${dots}
${osmHref ? html`<g class="stat-places" aria-hidden="true">${PLACES.map(([label, x, y, rank]) => html`<text class="stat-place-${rank}" x="${x}" y="${y}">${label}</text>`)}</g>` : ''}
</svg>
<figcaption>${legendList(t, legend, dotLegend)}${byRegion ? html`<p class="stat-map-note">${t('stats.map.approximate')}</p>` : ''}${osmHref ? html`<p class="stat-map-note stat-map-credit">${t('stats.map.osm')} <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></p>` : ''}</figcaption>`;
}

/**
 * The map with its view switch, for countries [{ code, views }] (ISO
 * 3166-1 alpha-2) and city points [{ country, label, lat, lon, views }]
 * (or null), or '' when no country has views.
 * opts: { t, lang, worldHref, polandHref, views (offered, in order),
 * defaultView (auto|pl|eu|world), id (of the radio group, unique in the page),
 * radioName and form (the radios as a field of that form: its submit keeps the
 * view), tips (data-stat-tips: map-tips.js shows the name and views of the
 * place under the pointer), panels and below ({ pl, eu, world }: markup shown
 * with that view, beside the map and below it) }
 */
export function statsMap(countries, points, opts) {
  const { t } = opts;
  const shown = countries.filter((c) => c.code && c.views > 0).sort((a, b) => b.views - a.views);
  const views = (opts.views ?? VIEWS).filter((v) => VIEWS.includes(v));
  if (!shown.length || !views.length) {
    return '';
  }
  // zoom: buttons shown by map-zoom.js (hidden without it), which also zooms with ctrl + wheel, a double click and two fingers
  const zoom = opts.zoom ? html`<div class="stat-zoom" hidden><button type="button" data-zoom="in" aria-label="${t('stats.map.zoom.in')}" title="${t('stats.map.zoom.in')}">+</button><button type="button" data-zoom="out" aria-label="${t('stats.map.zoom.out')}" title="${t('stats.map.zoom.out')}">−</button><button type="button" data-zoom="reset" aria-label="${t('stats.map.zoom.reset')}" title="${t('stats.map.zoom.reset')}">⤢</button></div><p class="stat-zoom-hint" hidden>${t('stats.map.zoom.hint')}</p>` : '';
  const draw = (view) => html`${zoom}${view === 'pl' ? polandView(shown, points, opts) : countriesView(view, shown, opts)}`;
  const tips = html`${opts.tips ? html` data-stat-tips` : ''}${opts.zoom ? html` data-stat-zoom` : ''}`;
  const withPanels = Boolean(opts.panels || opts.below);
  const extra = (v) => html`${opts.panels?.[v] ? html`<div class="stat-geo-panel stat-panel-${v}">${opts.panels[v]}</div>` : ''}${opts.below?.[v] ? html`<div class="stat-geo-below stat-below-${v}">${opts.below[v]}</div>` : ''}`;
  if (views.length === 1) {
    return withPanels
      ? html`<div class="stat-maps stat-maps-one stat-maps-panels"${tips}><figure class="stat-map">${draw(views[0])}</figure>${extra(views[0])}</div>`
      : html`<figure class="stat-map"${tips}>${draw(views[0])}</figure>`;
  }
  const first = defaultView(shown, opts.defaultView, views);
  const group = opts.id ?? 'stat-map';
  const name = opts.radioName ?? group;
  const form = opts.form ? html` form="${opts.form}"` : '';
  return html`<fieldset class="stat-maps${withPanels ? ' stat-maps-panels' : ''}"${tips}><legend class="stat-sr">${t('stats.map.views')}</legend>
${views.map((v) => html`<input type="radio" class="stat-sr stat-map-radio-${v}" name="${name}" id="${group}-${v}" value="${v}"${form}${v === first ? html` checked` : ''}>`)}
<div class="stat-map-tabs">${views.map((v) => html`<label for="${group}-${v}" class="stat-map-tab-${v}">${t(`stats.map.view.${v}`)}</label>`)}</div>
<div class="stat-map-stack">${views.map((v) => html`<figure class="stat-map stat-map-view-${v}">${draw(v)}</figure>`)}</div>
${withPanels ? html`<div class="stat-geo-panels">${views.map((v) => (opts.panels?.[v] ? html`<div class="stat-geo-panel stat-panel-${v}">${opts.panels[v]}</div>` : ''))}</div>
<div class="stat-geo-belows">${views.map((v) => (opts.below?.[v] ? html`<div class="stat-geo-below stat-below-${v}">${opts.below[v]}</div>` : ''))}</div>` : ''}
</fieldset>`;
}
