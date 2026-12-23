// A small fake DSpace REST API for tests: CSRF tokens (rotating at login),
// password login, and handlers per "METHOD /path" that tests add. Every
// request is recorded with its headers and body.

import http from 'node:http';

export const PASSWORD = 'sec' + 'ret'; // of the fake account below

export function jwt(expiresInS = 1800) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part({ exp: Math.floor(Date.now() / 1000) + expiresInS, n: Math.random() })}.sig`;
}

export const ANN = {
  uuid: '11111111-1111-1111-1111-111111111111',
  email: 'ann@example.org',
  metadata: {
    'eperson.firstname': [{ value: 'Ann', place: 0 }],
    'eperson.lastname': [{ value: 'Lee', place: 0 }],
    'eperson.language': [{ value: 'en', place: 0 }],
  },
};

/**
 * @param {number} [port] where to listen (0: any free port)
 * @returns {Promise<{ rest: string, state: object, on(route: string, handler), close() }>}
 *   handler(req, { url, body, json, csrfOk, auth, user }) -> { status, json?, body?, headers? }
 */
export async function fakeDSpace(port = 0) {
  // state.authenticate: the WWW-Authenticate header of /api/authn/status (login methods)
  const state = {
    csrf: 'T1', tokens: new Map(), requests: [], person: structuredClone(ANN), features: new Set(),
  };
  const handlers = new Map();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname.replace(/^\/server/, '');
    const chunks = [];
    try {
      for await (const c of req) {
        chunks.push(c);
      }
    } catch (error) {
      if (error.code === 'ECONNRESET') {
        return; // the client gave up sending (e.g. an upload over the limit)
      }
      throw error;
    }
    const raw = Buffer.concat(chunks);
    const cookie = /DSPACE-XSRF-COOKIE=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const csrfOk = req.headers['x-xsrf-token'] === state.csrf && cookie === state.csrf;
    // the token in the header, else DSpace's temporary cookie after an external login
    const authCookie = /Authorization-cookie=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const auth = (req.headers.authorization ?? '').replace('Bearer ', '') || authCookie || '';
    const user = state.tokens.get(auth) ?? null;
    const record = {
      method: req.method, path, query: url.searchParams, headers: req.headers, body: raw, text: raw.toString('utf8'), csrfOk, user,
    };
    state.requests.push(record);
    const send = (status, data, headers = {}) => {
      if (data === undefined) {
        res.writeHead(status, headers);
        res.end();
        return;
      }
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(data));
    };
    const key = `${req.method} ${path}`;
    if (path === '/api/security/csrf') {
      res.writeHead(204, { 'DSPACE-XSRF-TOKEN': state.csrf, 'Set-Cookie': `DSPACE-XSRF-COOKIE=${state.csrf}; Path=/server` });
      res.end();
      return;
    }
    if (key === 'POST /api/authn/login') {
      if (!csrfOk) {
        send(403, { message: 'Invalid CSRF token' });
        return;
      }
      const form = new URLSearchParams(record.text);
      // state.secondStep(form): the X-DSpace-Two-Factor data of a refused login, or null to go on
      const step = state.secondStep?.(form);
      if (step) {
        send(401, { message: 'Authentication failed' }, { 'X-DSpace-Two-Factor': Buffer.from(JSON.stringify(step)).toString('base64url') });
        return;
      }
      if (!(authCookie && user) && !form.get('twoFactorTicket') && (form.get('user') !== state.person.email || form.get('password') !== PASSWORD)) {
        send(401, { message: 'Authentication failed' });
        return;
      }
      const token = jwt();
      state.tokens.set(token, state.person.uuid);
      state.csrf = `${state.csrf}x`;
      res.writeHead(200, {
        Authorization: `Bearer ${token}`, 'DSPACE-XSRF-TOKEN': state.csrf,
        'Set-Cookie': ['DSPACE-XSRF-COOKIE=; Max-Age=0; Path=/server', `DSPACE-XSRF-COOKIE=${state.csrf}; Path=/server`],
      });
      res.end();
      return;
    }
    if (key === 'GET /api/authn/status') {
      send(200, user ? { authenticated: true, _embedded: { eperson: state.person } } : { authenticated: false },
        user ? {} : { 'WWW-Authenticate': state.authenticate ?? 'password realm="DSpace REST API"' });
      return;
    }
    const handler = handlers.get(key) ?? [...handlers.entries()].find(([k]) => k.endsWith('*') && key.startsWith(k.slice(0, -1)))?.[1];
    if (handler) {
      const out = await handler(req, { ...record, json: () => JSON.parse(record.text) });
      if (out.body !== undefined) {
        res.writeHead(out.status ?? 200, out.headers ?? {});
        res.end(out.body);
        return;
      }
      send(out.status ?? 200, out.json, out.headers);
      return;
    }
    if (key === 'GET /api/core/sites' || path === '/api/core/sites') {
      send(200, { _embedded: { sites: [{ uuid: 'site-1', type: 'site', metadata: {} }] } });
      return;
    }
    if (path === '/api/authz/authorizations/search/objects') {
      const asked = url.searchParams.getAll('feature');
      const granted = user ? asked.filter((f) => state.features.has(f)) : [];
      send(200, {
        // as DSpace: the feature embedded only when asked (embed=feature), else only in the id
        _embedded: {
          authorizations: granted.map((f) => ({
            id: `${user}_${f}_core.sites_x`,
            ...(url.searchParams.getAll('embed').includes('feature') ? { _embedded: { feature: { id: f } } } : {}),
          })),
        },
        page: { totalElements: granted.length },
      });
      return;
    }
    send(200, { _embedded: { browses: [], sites: [], authorizations: [], systemwidealerts: [] }, page: { totalElements: 0 } });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    rest: `http://127.0.0.1:${server.address().port}/server`,
    state,
    on(route, handler) {
      handlers.set(route, handler);
    },
    /** Drops a handler set with on(): the default answer again. */
    off(route) {
      handlers.delete(route);
    },
    close: () => new Promise((r) => {
      server.closeAllConnections?.();
      server.close(r);
    }),
  };
}
