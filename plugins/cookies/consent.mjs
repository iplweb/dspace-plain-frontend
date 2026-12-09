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
/** Angular's CORRELATION_ID_OREJIME_KEY and CORRELATION_ID_COOKIE. */
export const CORRELATION_ID = 'correlation-id';
export const CORRELATION_ID_COOKIE = 'CORRELATION-ID';

/**
 * The apps of Angular's Orejime configuration this frontend has, in its order.
 * Required apps are always on. Angular's filterConfigApps hides only
 * google-analytics (no google.analytics.key), matomo (matomo.enabled not
 * true) and google-recaptcha (registration.verification.enabled not true);
 * every other app is always offered, so correlation-id (statistical) makes
 * the notice list "Functional, Statistical" on every site.
 * correlation-id: with consent the browser keeps a random id in the
 * CORRELATION-ID cookie and REST requests carry it as X-CORRELATION-ID
 * (Angular's CorrelationIdService and LogInterceptor), for the backend logs.
 * Left out: google-recaptcha (plain has no reCAPTCHA) and accessibility
 * (Angular's dsAccessibilityCookie keeps its two time-out settings, which
 * plain does not have; its colour scheme lives in localStorage).
 */
export const APPS = [
  { name: 'authentication', purpose: 'functional', required: true },
  { name: 'preferences', purpose: 'functional', required: true },
  { name: 'acknowledgement', purpose: 'functional', required: true },
  { name: CORRELATION_ID, purpose: 'statistical', required: false },
  { name: MATOMO, purpose: 'statistical', required: false },
  { name: GOOGLE_ANALYTICS, purpose: 'statistical', required: false },
];

/** The apps to show: all but the analytics that are not configured (Angular's filterConfigApps). */
export function offeredApps(analytics) {
  return APPS.filter((app) => (app.name === GOOGLE_ANALYTICS ? Boolean(analytics?.google)
    : app.name === MATOMO ? Boolean(analytics?.matomo) : true));
}

/** Purposes of a list of apps, each once, in the order of the apps (Orejime's getPurposes). */
export const purposesOf = (apps) => [...new Set(apps.map((app) => app.purpose))];

/** A correlation id as the browser makes it (a UUID); anything else is not passed on. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The X-CORRELATION-ID header for this visitor's REST requests (Angular's
 * LogInterceptor): only with consent to correlation-id and a valid
 * CORRELATION-ID cookie; else no header.
 */
export function correlationHeader(cookies, user) {
  const id = cookies[CORRELATION_ID_COOKIE];
  return consentOf(cookies, user)?.[CORRELATION_ID] === true && UUID.test(id ?? '') ? { 'X-CORRELATION-ID': id } : {};
}

/**
 * Set-Cookie values for the CORRELATION-ID cookie after a choice: a new id
 * when correlation-id is accepted and the visitor has none (a session
 * cookie, as Angular's CookieService sets it), its removal when declined
 * (Orejime deletes the cookies of declined apps), else none.
 */
export function correlationCookies(consent, current, newId, { secure = false } = {}) {
  const tail = `; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
  if (consent[CORRELATION_ID] === true) {
    return UUID.test(current ?? '') ? [] : [`${CORRELATION_ID_COOKIE}=${newId}${tail}`];
  }
  return current === undefined ? [] : [`${CORRELATION_ID_COOKIE}=; Max-Age=0${tail}`];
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
