// Logged-in visitors: DSpace authentication (password login, token refresh,
// logout, CSRF) and the server-side session store.
//
// The browser never sees the DSpace JWT. It gets an opaque, HttpOnly session
// cookie (ungular_session); the session in server memory holds the JWT and the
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

const SESSION_COOKIE = 'ungular_session';
/** Refresh the DSpace token when it expires within this time. */
const REFRESH_BEFORE_MS = 5 * 60 * 1000;

/** Error with the HTTP status and message DSpace answered with. */
export class DSpaceError extends Error {
  constructor(status, message, body) {
    super(message || `DSpace answered ${status}`);
    this.status = status;
    this.body = body;
  }
}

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

/** The last non-empty value DSpace set for a cookie (it first deletes the old one, then sets the new one). */
export function setCookieValue(headers, name) {
  let value = null;
  for (const line of headers.getSetCookie?.() ?? []) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    if (pair.slice(0, i).trim() === name && pair.slice(i + 1).trim()) {
      value = pair.slice(i + 1).trim();
    }
  }
  return value;
}

/** Reads a DSpace error answer into a message for the visitor. */
async function errorFrom(response) {
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }
  return new DSpaceError(response.status, body?.message || response.statusText, body);
}

/**
 * Client for the parts of the DSpace REST API that need CSRF tokens.
 * @param {{rest: string, timeoutMs?: number}} options
 */
export function createDSpaceAuth({ rest, timeoutMs = 15000 }) {
  /** Takes a rotated CSRF token from a DSpace answer, if there is one. */
  function updateCsrf(csrf, response) {
    const token = response.headers.get('dspace-xsrf-token');
    const cookie = setCookieValue(response.headers, 'DSPACE-XSRF-COOKIE');
    if (token) {
      csrf.token = token;
    }
    if (cookie) {
      csrf.cookie = cookie;
    } else if (token && !csrf.cookie) {
      csrf.cookie = token;
    }
  }

  /** A fresh CSRF token pair (GET /api/security/csrf). */
  async function newCsrf() {
    const response = await fetch(`${rest}/api/security/csrf`, { signal: AbortSignal.timeout(timeoutMs) });
    await response.arrayBuffer();
    const csrf = { token: null, cookie: null };
    updateCsrf(csrf, response);
    if (!csrf.token) {
      throw new DSpaceError(response.status, 'DSpace did not send a CSRF token');
    }
    return csrf;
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
   * (401 for wrong credentials).
   */
  async function login(email, password) {
    const csrf = await newCsrf();
    const response = await send(csrf, null, 'POST', '/api/authn/login', {
      body: new URLSearchParams({ user: email, password }).toString(),
      contentType: 'application/x-www-form-urlencoded',
    });
    if (!response.ok) {
      throw await errorFrom(response);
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

  /** The logged-in user for a token ({ uuid, name, email }), or null. */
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
    const person = body._embedded?.eperson ?? {};
    const first = person.metadata?.['eperson.firstname']?.[0]?.value ?? '';
    const last = person.metadata?.['eperson.lastname']?.[0]?.value ?? '';
    return {
      uuid: person.uuid ?? person.id,
      email: person.email ?? '',
      name: `${first} ${last}`.trim() || person.email || person.name || '',
    };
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
   */
  async function methods() {
    const response = await fetch(`${rest}/api/authn/status`, { signal: AbortSignal.timeout(timeoutMs) });
    await response.arrayBuffer();
    return parseAuthenticate(response.headers.get('www-authenticate') ?? '');
  }

  return { newCsrf, send, login, status, refresh, logout, methods, errorFrom };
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
