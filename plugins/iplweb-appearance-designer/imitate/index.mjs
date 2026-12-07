// "Imitate a site": fetch a page and its stylesheets with the SSRF checks of
// ./ssrf.mjs and propose a theme from them (./extract.mjs). Both are
// generated from dspace-iplweb's src/appearance-server; this file is the
// plain counterpart of its register.ts (limits, rate limit, error texts).

import { extractTheme, stylesheetLinks } from './extract.mjs';
import { FetchRefused, safeFetch } from './ssrf.mjs';

export const MAX_HTML = 1536 * 1024;
export const MAX_CSS = 1024 * 1024;
export const MAX_STYLESHEETS = 6;
export const TIMEOUT_MS = 8000;
export const MAX_URL = 2000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 20;

/** The message of an expected network failure, or null for anything else (a bug). */
export function networkMessage(error) {
  if (error instanceof FetchRefused) {
    return error.message;
  }
  if (error?.code) {
    return `cannot connect (${error.code})`;
  }
  return null;
}

/** The address as given, https:// added when it has no scheme; null when it is empty or too long. */
export function normalizeUrl(raw) {
  const url = String(raw ?? '').trim();
  if (!url || url.length > MAX_URL) {
    return null;
  }
  return /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
}

/** At most RATE_MAX lookups per key in RATE_WINDOW_MS. */
export function createRateLimiter({ max = RATE_MAX, windowMs = RATE_WINDOW_MS } = {}) {
  const hits = new Map();
  return (key, now = Date.now()) => {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 1000) {
      for (const [k, v] of hits) {
        if (!v.some((t) => now - t < windowMs)) {
          hits.delete(k);
        }
      }
    }
    return recent.length > max;
  };
}

/**
 * { url, proposal, found, notes } for a page address. Rejects with
 * FetchRefused or a network error (see networkMessage) when the page cannot
 * be read; stylesheets that cannot be read are skipped with a note.
 */
export async function imitate(url, fetcher = safeFetch) {
  const page = await fetcher(url, { maxBytes: MAX_HTML, timeoutMs: TIMEOUT_MS, accept: 'text/html,application/xhtml+xml' });
  if (page.status >= 400) {
    throw new FetchRefused(`the site answered ${page.status}`);
  }
  if (!/html/i.test(page.contentType)) {
    throw new FetchRefused(`not an HTML page (${page.contentType || 'no content type'})`);
  }
  const css = [];
  const notes = [];
  for (const href of stylesheetLinks(page.body, page.url, MAX_STYLESHEETS)) {
    try {
      const res = await fetcher(href, { maxBytes: MAX_CSS, timeoutMs: TIMEOUT_MS, accept: 'text/css,*/*;q=0.1' });
      if (res.status < 400) {
        css.push(res.body);
      }
    } catch (error) {
      const message = networkMessage(error);
      if (message === null) {
        throw error;
      }
      notes.push(`stylesheet ${href} skipped: ${message}`);
    }
  }
  const result = extractTheme(page.body, css, page.url);
  result.notes.push(...notes);
  return { url: page.url, ...result };
}

/**
 * The whole request as the designer and the JSON endpoint make it: checks,
 * rate limit, lookup. Returns { status, body } with body { ok, … } or
 * { ok: false, error }.
 */
export async function imitateRequest(rawUrl, { limited, key, fetcher } = {}) {
  const url = normalizeUrl(rawUrl);
  if (!url) {
    return { status: 400, body: { ok: false, error: 'give the address of a page (http or https)' } };
  }
  if (limited?.(key)) {
    return { status: 429, body: { ok: false, error: 'too many requests, try again in a few minutes' } };
  }
  try {
    const result = await imitate(url, fetcher);
    console.log(`appearance: imitate ${result.url}: ${result.found.colors.length} colours, ${result.found.fonts.length} fonts`);
    return { status: 200, body: { ok: true, ...result } };
  } catch (error) {
    const message = networkMessage(error);
    if (message === null) {
      throw error;
    }
    return { status: 422, body: { ok: false, error: message } };
  }
}
