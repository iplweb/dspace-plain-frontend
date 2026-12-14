// The world map of the statistics pages: countries coloured by their views
// (a choropleth), drawn on the server. The shapes are one static file,
// world.svg (tools/world-map.mjs, Natural Earth, public domain), served
// with the site's other assets; the page itself has only a <use> element
// per country with views, so no data leaves the site and the page stays
// small. Colours come from the theme (--primary mixed into --bg, CSS
// classes stat-map-1 … stat-map-5; countries without views
// stat-map-0), so light and dark mode follow the page. The table of
// countries next to it is the accessible version: the map is an image with
// a short summary, its legend says what the colours mean.

import { html } from '../../src/core/html.mjs';
import { countryName, number } from './labels.mjs';

export const WORLD_SVG = '/_plugin/statistics/world.svg';
export const VIEW_BOX = '0 0 1000 445'; // tools/world-map.mjs: WIDTH × HEIGHT
const CLASSES = 5;

/**
 * Class limits of the colour scale for the largest count: the lowest count
 * of each class (ascending, at most CLASSES). Few views: one class per
 * count; more: classes that grow geometrically, so one country with many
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

/**
 * The map and its legend for countries [{ code, views }] (codes ISO 3166-1
 * alpha-2), or '' when no country has views. href: the URL of world.svg
 * (with its content hash).
 */
export function worldMap(countries, { t, lang, href }) {
  const shown = countries.filter((c) => c.code && c.views > 0).sort((a, b) => b.views - a.views);
  if (!shown.length) {
    return '';
  }
  const limits = classLimits(shown[0].views);
  // the darkest colour for the most views, whatever the number of classes
  const shade = (k) => k + CLASSES - limits.length;
  const name = (c) => countryName(c.code, lang) ?? c.code;
  const top = shown[0];
  const summary = t('stats.map.summary', { count: number(shown.length, lang), top: name(top), views: number(top.views, lang) });
  const legend = limits.map((low, i) => {
    const high = i + 1 < limits.length ? limits[i + 1] - 1 : shown[0].views;
    const range = low === high ? number(low, lang) : `${number(low, lang)}–${number(high, lang)}`;
    return html`<li><span class="stat-swatch stat-map-${shade(i + 1)}"></span>${range}</li>`;
  });
  return html`<figure class="stat-map">
<svg viewBox="${VIEW_BOX}" role="img" aria-label="${summary}" focusable="false">
<use href="${href}#world" class="stat-map-0"/>
${shown.map((c) => html`<g class="stat-map-${shade(classOf(c.views, limits))}"><title>${name(c)}: ${number(c.views, lang)}</title><use href="${href}#${c.code}"/></g>`)}
</svg>
<figcaption><ul class="stat-legend" aria-label="${t('stats.map.legend')}"><li><span class="stat-swatch stat-map-0"></span>${t('stats.map.none')}</li>${legend}</ul></figcaption>
</figure>`;
}
