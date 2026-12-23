// Logged-in visitors: DSpace authentication (password login, token refresh,
// logout, CSRF) and the server-side session store.
//
// The browser never sees the DSpace JWT. It gets an opaque, HttpOnly session
// cookie (plain_session); the session in server memory holds the JWT and the
// DSpace CSRF token/cookie pair. This mirrors what dspace-angular keeps in its
// auth store and its XSRF interceptor:
//
//   - a write to DSpace (POST/PUT/PATCH/DELETE) needs the header X-XSRF-TOKEN and
//     the cookie DSPACE-XSRF-COOKIE with the same value; DSpace sends a new token
//     in the DSPACE-XSRF-TOKEN response header (and a new cookie) when it changes
//     it, e.g. right after login;
//   - POST /api/authn/login with user/password returns the JWT in the
//     Authorization response header;
//   - POST /api/authn/login with an Authorization header (no credentials)
//     refreshes the JWT; dspace-angular does this before the token expires.

import { randomBytes } from 'node:crypto';

import {
  DSpaceError, errorFrom, fetchCsrf, setCookieValue, updateCsrf as rotateCsrf,
} from './api.mjs';

export { DSpaceError, errorFrom, setCookieValue };

const SESSION_COOKIE = 'plain_session';
/** Refresh the DSpace token when it expires within this time. */
const REFRESH_BEFORE_MS = 5 * 60 * 1000;

/** Seconds since epoch when the JWT expires (from its payload), or 0. */
export function jwtExpiry(jwt) {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    return Number(payload.exp) || 0;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) {
      return 0; // not a JWT we can read: treat as expired
    }
    throw error;
  }
}

/**
 * Client for the parts of the DSpace REST API that need CSRF tokens.
 * @param {{rest: string, timeoutMs?: number}} options
 */
export function createDSpaceAuth({ rest, timeoutMs = 15000 }) {
  const updateCsrf = rotateCsrf;

  /** A fresh CSRF token pair (GET /api/security/csrf). */
  function newCsrf() {
    return fetchCsrf(rest, undefined, timeoutMs);
  }

  /**
   * Sends a request that changes something in DSpace (with CSRF and, when
   * given, the session's token). Updates the session's CSRF pair.
   */
  async function send(csrf, jwt, method, path, { body, contentType } = {}) {
    const headers = {
      Accept: 'application/json',
      'X-XSRF-TOKEN': csrf.token,
      Cookie: `DSPACE-XSRF-COOKIE=${csrf.cookie}`,
    };
    if (jwt) {
      headers.Authorization = `Bearer ${jwt}`;
    }
    if (contentType) {
      headers['Content-Type'] = contentType;
    }
    const response = await fetch(path.startsWith('http') ? path : rest + path, {
      method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
    });
    updateCsrf(csrf, response);
    return response;
  }

  /**
   * Password login. Returns { jwt, csrf, user } or throws DSpaceError
   * (401 for wrong credentials). When the password was right but the account
   * has the two-factor login (dspace-iplweb), the error has `twoFactor`:
   * { ticket, methods: ['totp', 'key', 'recovery'], publicKey?, error? }.
   */
  function login(email, password) {
    return startSession({ user: email, password });
  }

  /**
   * The second step of a two-factor login: the ticket with a code (of the app
   * or a recovery code) or a security key's answer (assertion, JSON). Returns
   * and throws like login(); twoFactor.error: invalid, locked, expired.
   */
  function loginSecondStep({ ticket, code = '', assertion = '' }) {
    return startSession({
      twoFactorTicket: ticket,
      ...(assertion ? { twoFactorAssertion: assertion } : { twoFactorCode: code }),
    });
  }

  async function startSession(fields) {
    const csrf = await newCsrf();
    const response = await send(csrf, null, 'POST', '/api/authn/login', {
      body: new URLSearchParams(fields).toString(),
      contentType: 'application/x-www-form-urlencoded',
    });
    if (!response.ok) {
      const error = await errorFrom(response);
      error.twoFactor = parseTwoFactor(response.headers.get('x-dspace-two-factor'));
      throw error;
    }
    await response.arrayBuffer();
    const jwt = (response.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!jwt) {
      throw new DSpaceError(response.status, 'DSpace did not send a token');
    }
    const user = await status(jwt);
    if (!user) {
      throw new DSpaceError(401, 'Not authenticated after login');
    }
    return { jwt, csrf, user };
  }

  /** The logged-in user for a token (see userFromEPerson), or null. */
  async function status(jwt) {
    const response = await fetch(`${rest}/api/authn/status?embed=eperson`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.arrayBuffer();
      return null;
    }
    const body = await response.json();
    if (!body.authenticated) {
      return null;
    }
    return userFromEPerson(body._embedded?.eperson ?? {});
  }

  /** A new token for a session whose token still works; throws DSpaceError if it does not. */
  async function refresh(session) {
    const response = await send(session.csrf, session.jwt, 'POST', '/api/authn/login');
    if (!response.ok) {
      throw await errorFrom(response);
    }
    await response.arrayBuffer();
    const jwt = (response.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!jwt) {
      throw new DSpaceError(response.status, 'DSpace did not send a refreshed token');
    }
    return jwt;
  }

  async function logout(session) {
    const response = await send(session.csrf, session.jwt, 'POST', '/api/authn/logout');
    await response.arrayBuffer();
    return response.ok;
  }

  /**
   * Login methods offered by DSpace, from the WWW-Authenticate header of
   * /api/authn/status: [{ name: 'password' }, { name: 'shibboleth', location }…].
   * dspace-angular reads them from the same call made by the browser, so the
   * request carries the page as Referer; DSpace's Shibboleth plugin (lazy
   * sessions) puts it into the location as redirectUrl. `referer` does the same.
   */
  async function methods({ referer } = {}) {
    const response = await fetch(`${rest}/api/authn/status`, {
      headers: referer ? { Referer: referer } : {}, signal: AbortSignal.timeout(timeoutMs),
    });
    await response.arrayBuffer();
    return parseAuthenticate(response.headers.get('www-authenticate') ?? '');
  }

  /**
   * A session for a token DSpace handed to the browser after an external login
   * (Shibboleth, ORCID, OIDC, SAML): { jwt, csrf, user }. The token is checked
   * with GET /api/authn/status; this server gets its own CSRF pair (DSpace's
   * pair is not tied to the token). Throws DSpaceError 401 for a token that
   * does not authenticate anybody.
   */
  async function adopt(jwt) {
    const user = await status(jwt);
    if (!user) {
      throw new DSpaceError(401, 'Not authenticated with this token');
    }
    return { jwt, csrf: await newCsrf(), user };
  }

  return { newCsrf, send, login, loginSecondStep, status, refresh, logout, methods, adopt, errorFrom };
}

/** Metadata field where DSpace keeps a user's acceptance of the end user agreement. */
export const END_USER_AGREEMENT_FIELD = 'dspace.agreements.end-user';
/** Metadata field where dspace-angular keeps a user's cookie consent (JSON; plugins/cookies). */
export const COOKIE_CONSENT_FIELD = 'dspace.agreements.cookies';

/**
 * What the session keeps about a user, from a DSpace EPerson:
 * { uuid, email, name, language, agreed, consent } (agreed: the end user
 * agreement; consent: the stored cookie consent JSON or null).
 */
export function userFromEPerson(person) {
  const first = person.metadata?.['eperson.firstname']?.[0]?.value ?? '';
  const last = person.metadata?.['eperson.lastname']?.[0]?.value ?? '';
  return {
    uuid: person.uuid ?? person.id,
    email: person.email ?? '',
    name: `${first} ${last}`.trim() || person.email || person.name || '',
    language: person.metadata?.['eperson.language']?.[0]?.value ?? '',
    agreed: person.metadata?.[END_USER_AGREEMENT_FIELD]?.[0]?.value === 'true',
    consent: person.metadata?.[COOKIE_CONSENT_FIELD]?.[0]?.value ?? null,
  };
}

/**
 * Where to send the browser for an external login method: dspace-angular's
 * AuthService.getExternalServerRedirectUrl. The location from WWW-Authenticate
 * is URL-decoded and, when it carries "?redirectUrl=…" (Shibboleth with lazy
 * sessions), everything from there on is replaced by our own return address,
 * unencoded, exactly as Angular does. ORCID, OIDC and SAML locations have no
 * redirectUrl: DSpace sends the browser back to dspace.ui.url.
 */
export function externalLoginUrl(location, redirectUrl) {
  const decoded = decodeURIComponent(location);
  const match = /\?redirectUrl=(.*)/.exec(decoded);
  return match?.[1] && match[1] !== redirectUrl
    ? decoded.replace(/\?redirectUrl=(.*)/g, `?redirectUrl=${redirectUrl}`)
    : decoded;
}

/** The X-DSpace-Two-Factor header (base64url JSON) of a refused login, or null. */
export function parseTwoFactor(header) {
  if (!header) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    return data && typeof data === 'object' ? data : null;
  } catch (error) {
    if (error instanceof SyntaxError) {
      console.error('login: unreadable X-DSpace-Two-Factor header');
      return null; // the visitor sees the login as refused
    }
    throw error;
  }
}

/** Parses "password realm=\"DSpace REST API\", shibboleth realm=\"…\", location=\"…\"". */
export function parseAuthenticate(header) {
  const out = [];
  for (const part of header.split(/,\s*(?=[\w-]+\s+realm=)/)) {
    const m = part.trim().match(/^([\w-]+)\s+(.*)$/s);
    if (!m) {
      continue;
    }
    const method = { name: m[1].toLowerCase() };
    for (const [, key, value] of m[2].matchAll(/([\w-]+)="([^"]*)"/g)) {
      method[key] = value;
    }
    out.push(method);
  }
  return out;
}

/**
 * Sessions in process memory. Replace with app.sessions = yourStore before the
 * server starts to share them between processes; the store needs get(id),
 * create(data) -> session, delete(id).
 */
export function createSessionStore({ idleMs = 8 * 60 * 60 * 1000, max = 10000 } = {}) {
  const sessions = new Map();

  function sweep() {
    const now = Date.now();
    for (const [id, s] of sessions) {
      if (now - s.lastUsed > idleMs) {
        sessions.delete(id);
      }
    }
    while (sessions.size > max) {
      sessions.delete(sessions.keys().next().value);
    }
  }

  return {
    get(id) {
      const session = id ? sessions.get(id) : null;
      if (!session) {
        return null;
      }
      if (Date.now() - session.lastUsed > idleMs) {
        sessions.delete(id);
        return null;
      }
      session.lastUsed = Date.now();
      return session;
    },
    create(data) {
      const session = {
        ...data,
        id: randomBytes(32).toString('base64url'),
        formToken: randomBytes(24).toString('base64url'),
        createdAt: Date.now(),
        lastUsed: Date.now(),
        flash: [],
      };
      sessions.set(session.id, session);
      if (sessions.size > max) {
        sweep();
      }
      return session;
    },
    delete(id) {
      sessions.delete(id);
    },
    sweep,
    size: () => sessions.size,
  };
}

export function sessionCookie(session, { secure = false } = {}) {
  const attrs = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  return session ? `${SESSION_COOKIE}=${session.id}; ${attrs}` : `${SESSION_COOKIE}=; Max-Age=0; ${attrs}`;
}

export { REFRESH_BEFORE_MS, SESSION_COOKIE };
