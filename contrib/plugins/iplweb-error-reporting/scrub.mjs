// What leaves this server in an error report: no personal data, no secrets, no
// expected noise. Port of dspace-iplweb's error-reporting.model.ts
// (images/frontend/overlay/src/app/iplweb-error-reporting/), same rules, plus
// the plain session cookie (plain_session) and the _token form field.

export const REDACTED = '[redacted]';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const CREDENTIALS = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const IPV4 = /(?<![\d.])(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?![\d.])/g;
const SECRET_NAMES = 'password|passwd|pwd|passphrase|secret|[a-z_-]*token|api[-_]?key|apikey|session_id|jsessionid'
  + '|sessionid|ip_addr|remote_addr|dsauthinfo|authorization|cookie|ticket|plain_session';
const SECRET_ASSIGNMENT = new RegExp(`\\b(${SECRET_NAMES})(\\s*=\\s*|:(?=\\S))(?!\\[redacted\\])[^\\s&,;:"'<>)]+`, 'gi');
const SECRET_JSON = new RegExp(`("(?:${SECRET_NAMES})"\\s*:\\s*)"[^"]*"`, 'gi');
const SECRET_QUERY_PARAM = new RegExp(
  `^(?:${SECRET_NAMES}|code|state|email|e-mail|mail|user|username|login|auth|.*-token|signature)$`, 'i');
/** Routes whose next path segment is a one-time token (registration, password reset, request a copy, ORCID registration). */
const TOKEN_PATH = /\/(register|forgot|validate-email|request-a-copy|access-by-token|email-change|external-login|review-account)\/[^/?#]+/g;
export const DROPPED_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie',
  'x-forwarded-for', 'x-real-ip', 'forwarded', 'x-xsrf-token', 'dspace-xsrf-token', 'x-correlation-id',
  'x-referrer', 'referer']);

/** Messages of errors that are expected or not ours (Sentry `ignoreErrors`). */
export const IGNORE_ERRORS = [
  /ChunkLoadError/,
  /Loading chunk [\w-]+ failed/,
  /Failed to fetch dynamically imported module/,
  /Importing a module script failed/,
  /ResizeObserver loop (limit exceeded|completed with undelivered notifications)/,
  /^Non-Error (promise rejection|exception) captured/,
  /^NetworkError when attempting to fetch resource/,
  /^Failed to fetch$/,
  /^Load failed$/,
  /AbortError/,
  // a script error of another origin (no details: nothing to act on)
  /^Script error\.?$/,
];

/** Scripts that are not ours (Sentry `denyUrls`): browser extensions and injected code. */
export const DENY_URLS = [
  /^(chrome|moz|safari|safari-web|ms-browser)-extension:\/\//i,
  /^webkit-masked-url:/i,
  /\/extensions?\//i,
];

/** Text with e-mails, IP addresses, credentials and secret parameter values replaced. */
export function scrubText(text) {
  if (!text) {
    return text;
  }
  return String(text)
    .replace(SECRET_JSON, `$1"${REDACTED}"`)
    .replace(SECRET_ASSIGNMENT, `$1$2${REDACTED}`)
    .replace(CREDENTIALS, `$1 ${REDACTED}`)
    .replace(JWT, '[jwt]')
    .replace(EMAIL, '[email]')
    .replace(IPV4, '[ip]');
}

/** A query string (without "?") with the values of secret or personal parameters removed. */
export function scrubQuery(query) {
  if (!query) {
    return query;
  }
  return query.split('&').map((part) => {
    const eq = part.indexOf('=');
    if (eq < 0) {
      return scrubText(part);
    }
    const name = part.slice(0, eq);
    let decoded = name;
    try {
      decoded = decodeURIComponent(name);
    } catch (error) {
      if (!(error instanceof URIError)) {
        throw error;
      }
      // malformed escape: compare the raw name
    }
    return SECRET_QUERY_PARAM.test(decoded) ? `${name}=${REDACTED}` : `${name}=${scrubText(part.slice(eq + 1))}`;
  }).join('&');
}

/** A URL (absolute or a path) without user info, fragment, path tokens and secret query values. */
export function scrubUrl(url) {
  if (!url) {
    return url;
  }
  let result = String(url).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@?#]*@/i, '$1');
  const hash = result.indexOf('#');
  if (hash >= 0) {
    result = result.slice(0, hash);
  }
  const question = result.indexOf('?');
  const path = (question < 0 ? result : result.slice(0, question)).replace(TOKEN_PATH, `/$1/${REDACTED}`);
  return question < 0 ? scrubText(path) : `${scrubText(path)}?${scrubQuery(result.slice(question + 1))}`;
}

function statusOf(error) {
  if (error && typeof error === 'object') {
    const status = error.status ?? error.statusCode;
    if (typeof status === 'number') {
      return status;
    }
  }
  return undefined;
}

/** Expected situations rather than bugs: client errors (HTTP 0 and 4xx), ERR_HTTP_HEADERS_SENT. */
export function isNoise(event, hint) {
  const error = hint?.originalException;
  const status = statusOf(error);
  if (status !== undefined && status < 500) {
    return true;
  }
  if (error && typeof error === 'object' && error.code === 'ERR_HTTP_HEADERS_SENT') {
    return true;
  }
  const values = event.exception?.values ?? [];
  return values.some((v) => /^Http failure response for .*: (0|4\d\d) /.test(v.value ?? ''));
}

/** Is it an error we do not report (IGNORE_ERRORS on the message, DENY_URLS on the top frame)? */
export function isIgnored(event) {
  const values = event.exception?.values ?? [];
  const messages = [event.message, ...values.map((v) => v.value), ...values.map((v) => `${v.type}: ${v.value}`)];
  if (messages.some((m) => m && IGNORE_ERRORS.some((re) => re.test(m)))) {
    return true;
  }
  const frames = values[values.length - 1]?.stacktrace?.frames ?? [];
  const top = frames[frames.length - 1];
  const file = top?.abs_path ?? top?.filename;
  return Boolean(file && DENY_URLS.some((re) => re.test(file)));
}

function scrubRecord(record) {
  if (!record) {
    return;
  }
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string') {
      record[key] = /url|href|from|to|referr?er/i.test(key) ? scrubUrl(value) : scrubText(value);
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      scrubRecord(value);
    }
  }
}

export function scrubBreadcrumb(breadcrumb) {
  breadcrumb.message = scrubText(breadcrumb.message);
  scrubRecord(breadcrumb.data);
  return breadcrumb;
}

/** null (drop) for noise, else the event without personal data. Changes the event in place. */
export function scrubEvent(event, hint) {
  if (isNoise(event, hint)) {
    return null;
  }
  event.message = scrubText(event.message);
  event.transaction = scrubUrl(event.transaction);
  for (const value of event.exception?.values ?? []) {
    value.value = scrubText(value.value);
    for (const frame of value.stacktrace?.frames ?? []) {
      frame.abs_path = scrubUrl(frame.abs_path);
      frame.filename = scrubUrl(frame.filename);
    }
  }
  delete event.user;
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.env;
    event.request.url = scrubUrl(event.request.url);
    if (typeof event.request.query_string === 'string') {
      event.request.query_string = scrubQuery(event.request.query_string);
    } else if (event.request.query_string !== undefined) {
      delete event.request.query_string;
    }
    if (event.request.headers) {
      const headers = {};
      for (const [name, value] of Object.entries(event.request.headers)) {
        if (!DROPPED_HEADERS.has(name.toLowerCase())) {
          headers[name] = scrubText(value);
        }
      }
      event.request.headers = headers;
    }
  }
  for (const breadcrumb of event.breadcrumbs ?? []) {
    scrubBreadcrumb(breadcrumb);
  }
  scrubRecord(event.extra);
  scrubRecord(event.tags);
  return event;
}

/**
 * Drops repeats of the same error (type and message) within windowMs: every
 * render while the REST API is down would otherwise send the same report
 * many times a second. At most maxKeys errors are remembered.
 */
export function createRepeatFilter(windowMs = 60000, maxKeys = 200, now = Date.now) {
  const seen = new Map();
  return (event) => {
    const values = event.exception?.values ?? [];
    const exception = values[values.length - 1];
    const key = exception ? `${exception.type}: ${exception.value}` : `message: ${event.message}`;
    const time = now();
    const last = seen.get(key);
    if (last !== undefined && time - last < windowMs) {
      return false;
    }
    seen.delete(key);
    seen.set(key, time);
    if (seen.size > maxKeys) {
      seen.delete(seen.keys().next().value);
    }
    return true;
  };
}
