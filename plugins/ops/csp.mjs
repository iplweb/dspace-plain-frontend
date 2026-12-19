// Content-Security-Policy for pages. Pages have no inline scripts: script-src
// is 'self' (plus the sources of plugins and CSP_EXTRA), so a <script> that
// gets into a page some other way does not run. Browser scripts come from
// files (app.script, app.pageScript, app.headScript for what must run before
// the first paint). Inline <style> elements (the inlined stylesheet, small
// page styles) are allowed by their SHA-256 hashes: pages are cached and
// shared by every anonymous visitor, so a per-response nonce would mean
// re-rendering or re-compressing every response. The policy is computed once
// per render and cached with the page.

import { createHash } from 'node:crypto';

const INLINE_STYLE = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi;
const hashes = new Map(); // memo: the inline stylesheet is the same on every page

function sha256(text) {
  let value = hashes.get(text);
  if (!value) {
    value = `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
    if (hashes.size > 500) {
      hashes.clear();
    }
    hashes.set(text, value);
  }
  return value;
}

/** Hashes of the inline <style> elements of an HTML document (scripts are never hashed). */
export function inlineStyleHashes(document) {
  const styles = new Set();
  for (const [, body] of document.matchAll(INLINE_STYLE)) {
    if (body) {
      styles.add(sha256(body));
    }
  }
  return { styles: [...styles] };
}

/** "img-src https://x; frame-src y" -> { 'img-src': ['https://x'], 'frame-src': ['y'] } */
export function parseDirectives(text) {
  const out = {};
  for (const part of String(text ?? '').split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) {
      out[name.toLowerCase()] = [...(out[name.toLowerCase()] ?? []), ...values];
    }
  }
  return out;
}

/**
 * Lets a plugin allow more sources on the page being rendered (e.g. the
 * analytics a visitor may consent to): { 'script-src': [...], ... }. Call it
 * before the document is rendered; the sources are cached with the page.
 */
export function addCspSources(ctx, directives) {
  ctx.cspSources ??= {};
  for (const [name, values] of Object.entries(directives)) {
    ctx.cspSources[name] = [...new Set([...(ctx.cspSources[name] ?? []), ...values])];
  }
}

/**
 * The policy of a page: { styles } hashes, settings.cspExtra added,
 * formAction: extra origins forms may post to (dspace-angular), connectSrc:
 * extra origins scripts may fetch from (the REST API, for external logins),
 * extra: more sources by directive (addCspSources).
 */
export function pagePolicy(settings, { styles = [] } = {}, { formAction = [], connectSrc = [], extra = {} } = {}) {
  const directives = {
    'default-src': ["'self'"],
    // no inline scripts, no hashes: an injected <script> is blocked
    'script-src': ["'self'"],
    // older browsers (no -elem/-attr) fall back to style-src
    'style-src': ["'self'", "'unsafe-inline'"],
    'style-src-elem': ["'self'", ...styles],
    // style="" attributes (bar widths, placeholders) cannot be hashed without 'unsafe-hashes'
    'style-src-attr': ["'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'https:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", ...connectSrc],
    'media-src': ["'self'", 'https:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'", ...formAction],
    'frame-ancestors': settings.frameAncestors.split(/\s+/).filter(Boolean),
  };
  return policyText(directives, settings.cspExtra, extra);
}

// A fetch directive the policy does not set falls back to another one (CSP
// Level 3), in the end to default-src: frame-src -> child-src -> default-src.
const FALLBACK = {
  'script-src-elem': 'script-src',
  'script-src-attr': 'script-src',
  'script-src': 'default-src',
  'style-src-elem': 'style-src',
  'style-src-attr': 'style-src',
  'style-src': 'default-src',
  'frame-src': 'child-src',
  'worker-src': 'child-src',
  'child-src': 'default-src',
  'connect-src': 'default-src',
  'font-src': 'default-src',
  'img-src': 'default-src',
  'manifest-src': 'default-src',
  'media-src': 'default-src',
  'object-src': 'default-src',
};

/** The sources a directive the policy does not set falls back to ([] for a non-fetch directive). */
function inherited(all, name) {
  for (let next = FALLBACK[name]; next; next = FALLBACK[next]) {
    if (all[next]) {
      return all[next];
    }
  }
  return [];
}

/**
 * { directive: [sources] } plus more sources by directive (addCspSources) and
 * the extra sources (CSP_EXTRA text), as a policy header value. Sources added
 * to a directive the policy does not set start from what it fell back to, so
 * "frame-src https://video.example" keeps 'self' of default-src (frames of
 * the site itself, e.g. the IIIF viewer) instead of replacing it. A fetch
 * directive given without sources is left out (it would block everything);
 * one like upgrade-insecure-requests, which takes none, is kept.
 */
export function policyText(directives, extraText, more = {}) {
  const all = { ...directives };
  for (const [name, values] of [...Object.entries(more), ...Object.entries(parseDirectives(extraText))]) {
    if (values.length || !(name in FALLBACK || name === 'default-src')) {
      all[name] = [...new Set([...(all[name] ?? inherited(all, name)), ...values])];
    }
  }
  return Object.entries(all).map(([name, values]) => `${name} ${values.join(' ')}`.trim()).join('; ');
}

/** The header name for the CSP mode ("on" / "report-only"). */
export function cspHeaderName(settings) {
  return settings.csp === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
}
