// Instant navigation (INSTANT_NAV, config.instantNav):
//   off       (default) nothing is added to pages;
//   prefetch  the next page is loaded while the pointer rests on a
//             link or presses it: Speculation Rules (`prefetch`, eagerness
//             "moderate"), and in browsers without them a small script that
//             adds <link rel=prefetch> on hover;
//   swap      prefetch, and links and GET forms of this site load the next
//             page with fetch and swap it into the current one (HTML over the
//             wire, as Hotwire Turbo Drive): no full reload, history and
//             scroll positions kept, page scripts re-initialised (plain:load).
// Every page works as before without JavaScript. What is never loaded ahead
// or swapped: rules.mjs. Design and the contract for page scripts:
// docs/instant-navigation.md.

import { createHash } from 'node:crypto';

import { html, raw } from '../../src/core/html.mjs';
import { addCspSources } from '../ops/csp.mjs';
import {
  EXCLUDED_PATHS, EXCLUDED_QUERIES, isPrefetch, patternsSource, speculationRules,
} from './rules.mjs';

export const MODES = ['off', 'prefetch', 'swap'];

/** The mode from the configuration ("off" when unset; an unknown value is reported). */
export function instantMode(value) {
  const mode = String(value ?? 'off').trim().toLowerCase() || 'off';
  if (!MODES.includes(mode)) {
    console.error(`INSTANT_NAV=${value}: unknown, using "off" (one of ${MODES.join(', ')})`);
    return 'off';
  }
  return mode;
}

export default {
  name: 'instant',
  setup(app) {
    const mode = instantMode(app.config.instantNav);
    app.instantNav = mode;

    // A message shown once after a form post (ctx.flash) belongs to the page
    // the visitor opens next, not to a page loaded ahead and maybe never
    // shown: a prefetch while one is pending is refused (browsers drop
    // prefetches that fail, and the swap script loads the page again).
    app.guard((ctx) => {
      if (ctx.session?.flash?.length && isPrefetch(ctx.req)) {
        ctx.takeFlash = () => []; // the error page must not show (and so take) it either
        ctx.fail(503, 'Prefetch refused: a flash message is pending');
      }
    });

    if (mode === 'off') {
      return;
    }

    const rules = JSON.stringify(speculationRules());
    const excludePath = patternsSource(EXCLUDED_PATHS);
    const excludeQuery = patternsSource(EXCLUDED_QUERIES);
    let version = null;
    // the assets every page loads: when they change (a new release), a
    // swapped page would run old scripts with new HTML, so the swap script
    // loads such a page in full
    const assetVersion = () => {
      version ??= createHash('sha1').update(JSON.stringify(app.assets ?? {})).digest('base64url').slice(0, 12);
      return version;
    };

    // the inline rules are allowed by 'inline-speculation-rules' (no other inline script is)
    app.slot('head', (ctx) => {
      if (mode === 'prefetch') {
        addCspSources(ctx, { 'script-src': ["'inline-speculation-rules'"] });
      }
      return html`<meta name="plain-instant" content="${mode}" data-version="${assetVersion()}" data-exclude-path="${excludePath}" data-exclude-query="${excludeQuery}">
${mode === 'prefetch' ? html`<script type="speculationrules">${raw(rules)}</script>` : ''}`;
    });

    if (mode === 'prefetch') {
      app.script(new URL('./prefetch.js', import.meta.url));
    } else {
      app.script(new URL('./swap.js', import.meta.url));
      app.style(new URL('./instant.css', import.meta.url));
    }
  },
};
