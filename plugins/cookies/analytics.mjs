// Which analytics the backend configures, read as dspace-angular 10.1 reads
// it, and the Content-Security-Policy sources they need.

/** Angular's MATOMO_ENABLED, MATOMO_SITE_ID, MATOMO_TRACKER_URL (core/statistics/models/matomo-type.ts). */
const MATOMO_ENABLED = 'matomo.enabled';
const MATOMO_SITE_ID = 'matomo.request.siteid';
const MATOMO_TRACKER_URL = 'matomo.tracker.url';
const GOOGLE_ANALYTICS_KEY = 'google.analytics.key';

/** First value of an exposed configuration property ('' when missing, not exposed or failing). */
async function firstValue(ctx, name) {
  // ConfigurationDataService.findByPropertyName: GET /api/config/properties/<name>
  // (404 when the property is unset or not in rest.properties.exposed); same for
  // everybody, so asked anonymously and kept in the shared cache
  const r = await ctx.publicApi.get(`/api/config/properties/${encodeURIComponent(name)}`, ctx.shared);
  return r.ok ? String(r.body?.values?.[0] ?? '').trim() : '';
}

/** A tracking id fit for a URL and a data attribute (G-XXXX, UA-1-1). */
const KEY = /^[A-Za-z0-9-]{1,64}$/;

/** An absolute http(s) URL, or null. */
function httpUrl(text) {
  if (!text) {
    return null;
  }
  try {
    const url = new URL(text);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch (error) {
    if (error instanceof TypeError) {
      return null; // not a URL: Matomo stays off
    }
    throw error;
  }
}

async function matomoConfig(ctx) {
  const own = ctx.config.matomoTrackerUrl ?? '';
  const [siteId, restTrackerUrl] = await Promise.all([
    firstValue(ctx, MATOMO_SITE_ID),
    own ? '' : firstValue(ctx, MATOMO_TRACKER_URL),
  ]);
  const trackerUrl = httpUrl(own || restTrackerUrl);
  return /^\d+$/.test(siteId) && trackerUrl ? { trackerUrl: trackerUrl.href.replace(/\/?$/, '/'), siteId } : null;
}

/**
 * { google: { key, gtag } | null, matomo: { trackerUrl, siteId } | null }.
 *  - Google Analytics (GoogleAnalyticsService.addTrackingIdToPage): the key
 *    google.analytics.key; "G-…" is GA4 (gtag.js), anything else Universal
 *    Analytics (analytics.js).
 *  - Matomo (MatomoService.init): matomo.enabled = true, matomo.request.siteid
 *    and the tracker URL: the MATOMO_TRACKER_URL setting (Angular's
 *    matomo.trackerUrl in config.yml), else matomo.tracker.url.
 */
export async function analyticsConfig(ctx) {
  const [key, enabled] = await Promise.all([firstValue(ctx, GOOGLE_ANALYTICS_KEY), firstValue(ctx, MATOMO_ENABLED)]);
  return {
    google: KEY.test(key) ? { key, gtag: key.startsWith('G-') } : null,
    // Angular asks all three at once; the site id and tracker URL are asked
    // here only when Matomo is on (fewer requests for every page otherwise)
    matomo: enabled.toLowerCase() === 'true' ? await matomoConfig(ctx) : null,
  };
}

/**
 * CSP sources the configured analytics need (Google's documented list for
 * GA4; the Matomo server's origin for matomo.js, matomo.php and its image
 * fallback). img-src already allows any https: image.
 */
export function analyticsCsp({ google, matomo }) {
  const out = { 'script-src': [], 'connect-src': [], 'img-src': [] };
  if (google?.gtag) {
    out['script-src'].push('https://*.googletagmanager.com');
    out['connect-src'].push('https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://*.googletagmanager.com');
  } else if (google) {
    out['script-src'].push('https://www.google-analytics.com');
    out['connect-src'].push('https://www.google-analytics.com');
  }
  if (matomo) {
    const origin = new URL(matomo.trackerUrl).origin;
    out['script-src'].push(origin);
    out['connect-src'].push(origin);
    if (origin.startsWith('http:')) {
      out['img-src'].push(origin);
    }
  }
  return out;
}
