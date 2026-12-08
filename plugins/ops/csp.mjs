// Content-Security-Policy for pages. Pages are cached and shared by every
// anonymous visitor, so a per-response nonce would mean re-rendering or
// re-compressing every response; instead the policy lists the SHA-256 hashes
// of the inline <script> and <style> elements of each rendered page (the
// colour-scheme script in the head, the inlined stylesheet, small page
// scripts). The policy is computed once per render and cached with the page.

import { createHash } from 'node:crypto';

const INLINE = /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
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

/** Hashes of the inline scripts and styles of an HTML document. */
export function inlineHashes(document) {
  const scripts = new Set();
  const styles = new Set();
  for (const [, tag, attrs, body] of document.matchAll(INLINE)) {
    if (tag.toLowerCase() === 'script') {
      if (!/\bsrc\s*=/i.test(attrs) && body) {
        scripts.add(sha256(body));
      }
    } else if (body) {
      styles.add(sha256(body));
    }
  }
  return { scripts: [...scripts], styles: [...styles] };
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
 * The policy of a page: { scripts, styles } hashes, settings.cspExtra added,
 * formAction: extra origins forms may post to (dspace-angular), connectSrc:
 * extra origins scripts may fetch from (the REST API, for external logins),
 * extra: more sources by directive (addCspSources).
 */
export function pagePolicy(settings, { scripts = [], styles = [] } = {}, { formAction = [], connectSrc = [], extra = {} } = {}) {
  const directives = {
    'default-src': ["'self'"],
    'script-src': ["'self'", ...scripts],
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

/**
 * { directive: [sources] } plus more sources by directive (addCspSources) and
 * the extra sources (CSP_EXTRA text), as a policy header value.
 */
export function policyText(directives, extraText, more = {}) {
  const all = { ...directives };
  for (const [name, values] of [...Object.entries(more), ...Object.entries(parseDirectives(extraText))]) {
    all[name] = [...new Set([...(all[name] ?? []), ...values])];
  }
  return Object.entries(all).map(([name, values]) => `${name} ${values.join(' ')}`.trim()).join('; ');
}

/** The header name for the CSP mode ("on" / "report-only"). */
export function cspHeaderName(settings) {
  return settings.csp === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
}
