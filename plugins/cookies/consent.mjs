// Cookie consent as dspace-angular 10.1 keeps it (src/app/core/cookies/
// orejime-configuration.ts, browser-orejime.service.ts), as pure functions
// (tested in test/cookies.test.mjs).
//
// Angular's Orejime stores the visitor's choices in a cookie: a JSON object
// { "<app name>": true|false, … } (URI-encoded), named "orejime-anonymous"
// for anonymous visitors and "orejime-<user uuid>" for a logged-in user, kept
// 365 days. A logged-in user's choices are also stored in the EPerson
// metadata field dspace.agreements.cookies (the same JSON); they win over the
// cookie, and when the user has none yet the anonymous choices are copied.

import { COOKIE_CONSENT_FIELD } from '../../src/core/auth.mjs';

/** Angular's ANONYMOUS_STORAGE_NAME_OREJIME. */
export const ANONYMOUS_COOKIE = 'orejime-anonymous';
/** Angular's COOKIE_MDFIELD. */
export const CONSENT_FIELD = COOKIE_CONSENT_FIELD;
/** Angular's cookieExpiresAfterDays. */
export const CONSENT_MAX_AGE_S = 365 * 24 * 60 * 60;

export const GOOGLE_ANALYTICS = 'google-analytics';
export const MATOMO = 'matomo';

/**
 * The apps of Angular's Orejime configuration this frontend has, in its order.
 * Required apps are always on; the optional ones are offered only when
 * configured (Angular's filterConfigApps). Angular's correlation-id,
 * google-recaptcha and accessibility apps are left out: plain sets none of
 * those cookies (no correlation id, no reCAPTCHA, the colour scheme lives in
 * localStorage).
 */
export const APPS = [
  { name: 'authentication', purpose: 'functional', required: true },
  { name: 'preferences', purpose: 'functional', required: true },
  { name: 'acknowledgement', purpose: 'functional', required: true },
  { name: MATOMO, purpose: 'statistical', required: false },
  { name: GOOGLE_ANALYTICS, purpose: 'statistical', required: false },
];

/** The apps to show: the required ones and the optional ones that are configured. */
export function offeredApps(analytics) {
  return APPS.filter((app) => app.required
    || (app.name === GOOGLE_ANALYTICS && analytics?.google)
    || (app.name === MATOMO && analytics?.matomo));
}

/** The optional apps of a list (those that need a choice). */
export const optionalApps = (apps) => apps.filter((app) => !app.required);

/** Name of the consent cookie: Angular's getStorageName(uuid), or the anonymous one. */
export function consentCookieName(userId) {
  return userId ? `orejime-${userId}` : ANONYMOUS_COOKIE;
}

/** Parses stored choices (cookie value or metadata), or null when absent or unreadable. */
export function parseConsent(text) {
  if (typeof text !== 'string' || !text) {
    return null;
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null; // not Orejime's JSON: as if the visitor had not chosen yet
    }
    throw error;
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

/**
 * The choices to store: every offered app, required ones true, optional ones
 * as `accept` says ("all", "none", or a Set of accepted app names).
 */
export function choices(apps, accept) {
  const out = {};
  for (const app of apps) {
    out[app.name] = app.required || accept === 'all' || (accept instanceof Set && accept.has(app.name));
  }
  return out;
}

/** Set-Cookie value for the consent cookie (not HttpOnly: the page script reads it, as Orejime does). */
export function consentCookie(name, consent, { secure = false } = {}) {
  return `${name}=${encodeURIComponent(JSON.stringify(consent))}; Path=/; Max-Age=${CONSENT_MAX_AGE_S}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/**
 * The choices that apply to a request: anonymous visitors' cookie; for a
 * logged-in user the EPerson metadata (copied into the session at login),
 * else the user's cookie, else the anonymous one (Angular's initializeUser).
 * @param {Record<string, string>} cookies parsed request cookies
 * @param {{ uuid: string, consent?: string|null }|null} user
 */
export function consentOf(cookies, user) {
  if (!user) {
    return parseConsent(cookies[ANONYMOUS_COOKIE]);
  }
  return parseConsent(user.consent) ?? parseConsent(cookies[consentCookieName(user.uuid)]) ?? parseConsent(cookies[ANONYMOUS_COOKIE]);
}

/**
 * The JSON Patch Angular's setSettingsForUser sends: it sets the field to one
 * value (DSpaceObject.setMetadata) and sends the difference to the cached
 * EPerson (DSOChangeAnalyzer): `add` of the whole field when the user has
 * none, else `remove` of any further values (last first, as fast-json-patch's
 * compare) and `replace` of the first value.
 * No operations when nothing changes (Angular then sends no PATCH).
 */
export function consentOperations(metadata, consent) {
  const value = JSON.stringify(consent);
  const current = metadata?.[CONSENT_FIELD] ?? [];
  if (!current.length) {
    return [{
      op: 'add', path: `/metadata/${CONSENT_FIELD}`,
      value: [{ value, authority: null, confidence: -1, language: null, place: 0 }],
    }];
  }
  const ops = [];
  for (let i = current.length - 1; i >= 1; i -= 1) {
    ops.push({ op: 'remove', path: `/metadata/${CONSENT_FIELD}/${i}` });
  }
  if (current[0].value !== value) {
    ops.push({ op: 'replace', path: `/metadata/${CONSENT_FIELD}/0/value`, value });
  }
  return ops;
}
