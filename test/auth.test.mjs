// Logged-in visitors: CSRF flow against a fake DSpace, session cookie handling,
// token refresh, and the rule that per-user pages and REST answers are never cached
// for anybody else.

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';

import { createApi } from '../src/core/api.mjs';
import { createApp } from '../src/core/app.mjs';
import {
  createDSpaceAuth, createSessionStore, jwtExpiry, parseAuthenticate, setCookieValue,
} from '../src/core/auth.mjs';
import { html } from '../src/core/html.mjs';
import { createServer, safeNext } from '../src/core/server.mjs';
import { buildPatch, moves, parseForm } from '../plugins/edit-item/patch.mjs';

const PASSWORD = 'sec' + 'ret'; // fake DSpace below

function jwt(expiresInS) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part({ exp: Math.floor(Date.now() / 1000) + expiresInS, n: Math.random() })}.sig`;
}

/** A tiny DSpace: CSRF tokens that rotate at login, password login, refresh, status, PATCH. */
function fakeDSpace() {
  const state = { csrf: 'T1', hits: {}, patches: [], refreshes: 0, tokens: new Set(), nextTokenTtl: 1800 };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname.replace(/^\/server/, '');
    state.hits[path] = (state.hits[path] ?? 0) + 1;
    const chunks = [];
    for await (const c of req) {
      chunks.push(c);
    }
    const body = Buffer.concat(chunks).toString();
    const cookie = /DSPACE-XSRF-COOKIE=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const csrfOk = req.headers['x-xsrf-token'] === state.csrf && cookie === state.csrf;
    const auth = (req.headers.authorization ?? '').replace('Bearer ', '');
    const json = (status, data, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(data));
    };
    if (path === '/api/security/csrf') {
      res.writeHead(204, { 'DSPACE-XSRF-TOKEN': state.csrf, 'Set-Cookie': `DSPACE-XSRF-COOKIE=${state.csrf}; Path=/server` });
      res.end();
    } else if (path === '/api/authn/login' && req.method === 'POST') {
      if (!csrfOk) {
        json(403, { message: 'Invalid CSRF token' });
        return;
      }
      const form = new URLSearchParams(body);
      if (auth && state.tokens.has(auth)) {
        state.refreshes += 1;
      } else if (form.get('user') !== 'ann@example.org' || form.get('password') !== PASSWORD) {
        json(401, { message: 'Authentication failed' });
        return;
      }
      const token = jwt(state.nextTokenTtl);
      state.tokens.add(token);
      state.csrf = state.csrf === 'T1' ? 'T2' : `${state.csrf}x`;
      res.writeHead(200, {
        Authorization: `Bearer ${token}`,
        'DSPACE-XSRF-TOKEN': state.csrf,
        'Set-Cookie': ['DSPACE-XSRF-COOKIE=; Max-Age=0; Path=/server', `DSPACE-XSRF-COOKIE=${state.csrf}; Path=/server`],
      });
      res.end();
    } else if (path === '/api/authn/logout') {
      state.tokens.delete(auth);
      res.writeHead(csrfOk ? 204 : 403).end();
    } else if (path === '/api/authn/status') {
      if (auth && state.tokens.has(auth)) {
        json(200, { authenticated: true, _embedded: { eperson: { uuid: 'u1', email: 'ann@example.org',
          metadata: { 'eperson.firstname': [{ value: 'Ann' }], 'eperson.lastname': [{ value: 'Lee' }] } } } });
      } else {
        json(200, { authenticated: false }, { 'WWW-Authenticate': 'password realm="DSpace REST API"' });
      }
    } else if (path === '/api/core/items/i1' && req.method === 'PATCH') {
      if (!csrfOk || !state.tokens.has(auth)) {
        json(403, { message: 'Access is denied. Invalid CSRF token.' });
        return;
      }
      state.patches.push(JSON.parse(body));
      json(200, {});
    } else if (path.startsWith('/api/data/')) {
      json(200, { who: auth && state.tokens.has(auth) ? 'user' : 'anonymous' });
    } else {
      json(200, { _embedded: { sites: [], browses: [] }, page: { totalElements: 0 } });
    }
  });
  return { server, state };
}

let dspace;
let rest;
before(async () => {
  dspace = fakeDSpace();
  await new Promise((r) => dspace.server.listen(0, '127.0.0.1', r));
  rest = `http://127.0.0.1:${dspace.server.address().port}/server`;
});
after(() => dspace.server.close());

test('helpers: Set-Cookie rotation, JWT expiry, login methods, safe next', () => {
  const headers = new Headers();
  headers.append('Set-Cookie', 'DSPACE-XSRF-COOKIE=; Max-Age=0; Path=/server');
  headers.append('Set-Cookie', 'DSPACE-XSRF-COOKIE=abc; Path=/server');
  assert.equal(setCookieValue(headers, 'DSPACE-XSRF-COOKIE'), 'abc');
  assert.ok(Math.abs(jwtExpiry(jwt(60)) - (Date.now() / 1000 + 60)) < 2);
  assert.equal(jwtExpiry('not a token'), 0);
  assert.deepEqual(parseAuthenticate('password realm="DSpace REST API", shibboleth realm="DSpace REST API", location="https://idp/x"'),
    [{ name: 'password', realm: 'DSpace REST API' }, { name: 'shibboleth', realm: 'DSpace REST API', location: 'https://idp/x' }]);
  assert.equal(safeNext('/items/1?x=2'), '/items/1?x=2');
  assert.equal(safeNext('//evil.example/'), '/');
  assert.equal(safeNext('https://evil.example/'), '/');
});

test('session store: create, look up, idle expiry', async () => {
  const store = createSessionStore({ idleMs: 30 });
  const s = store.create({ jwt: 'j', user: { name: 'Ann' } });
  assert.equal(store.get(s.id), s);
  assert.ok(s.id.length >= 40 && s.formToken.length >= 30);
  assert.equal(store.get('nope'), null);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(store.get(s.id), null);
});

test('CSRF: login uses the token pair, a write uses the rotated one', async () => {
  dspace.state.csrf = 'T1';
  const auth = createDSpaceAuth({ rest });
  await assert.rejects(auth.login('ann@example.org', 'wrong'), (e) => e.status === 401);
  dspace.state.csrf = 'T1';
  const session = await auth.login('ann@example.org', PASSWORD);
  assert.equal(session.user.name, 'Ann Lee');
  assert.deepEqual(session.csrf, { token: 'T2', cookie: 'T2' });
  const response = await auth.send(session.csrf, session.jwt, 'PATCH', '/api/core/items/i1',
    { body: '[]', contentType: 'application/json-patch+json' });
  assert.equal(response.status, 200);
  const stale = await auth.send({ token: 'T1', cookie: 'T1' }, session.jwt, 'PATCH', '/api/core/items/i1', { body: '[]' });
  assert.equal(stale.status, 403);
});

test('REST answers for a logged-in user never go into or come from the shared cache', async () => {
  const path = `/api/data/shared-${Math.random()}`;
  const auth = createDSpaceAuth({ rest });
  dspace.state.csrf = 'T1';
  const { jwt: token } = await auth.login('ann@example.org', PASSWORD);
  const user = createApi({ rest, token });
  assert.equal((await user.get(path, { shared: 60000 })).body.who, 'user');
  const anon = createApi({ rest });
  assert.equal((await anon.get(path, { shared: 60000 })).body.who, 'anonymous'); // not the user's answer
  const anon2 = createApi({ rest });
  await anon2.get(path, { shared: 60000 }); // anonymous answer is shared
  assert.equal(dspace.state.hits[path.replace(/^\/server/, '')], 2);
  const user2 = createApi({ rest, token });
  assert.equal((await user2.get(path, { shared: 60000 })).body.who, 'user'); // not the shared anonymous one
  assert.equal(dspace.state.hits[path], 3);
});

async function startSite() {
  const config = {
    port: 0, host: '127.0.0.1', rest, publicRest: rest, siteName: 'T', languages: ['en'], colorScheme: 'light',
    cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 60000, inlineCss: true, pageSize: 10,
  };
  const app = createApp(config);
  await app.use(new URL('../src/layout/index.mjs', import.meta.url).href);
  await app.use(new URL('../plugins/auth/index.mjs', import.meta.url).href);
  app.route('/whoami', async (ctx) => {
    const r = await ctx.api.get('/api/data/whoami', ctx.shared);
    return { title: 'who', body: html`<p id="who">${ctx.user ? ctx.user.name : 'anonymous'} ${r.body.who}</p>` };
  });
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { app, server, base };
}

function who(text) {
  return /<p id="who">([^<]*)<\/p>/.exec(text)?.[1];
}

test('pages: anonymous cached, logged-in private and never cached, logout ends the session', async () => {
  const { app, server, base } = await startSite();
  try {
    let r = await fetch(`${base}/whoami`);
    assert.equal(r.headers.get('x-cache'), 'miss');
    assert.equal(who(await r.text()), 'anonymous anonymous');
    r = await fetch(`${base}/whoami`);
    assert.equal(r.headers.get('x-cache'), 'hit');

    // a form post from another site is refused
    dspace.state.csrf = 'T1';
    r = await fetch(`${base}/login`, {
      method: 'POST', redirect: 'manual', headers: { Origin: 'https://evil.example' },
      body: new URLSearchParams({ email: 'ann@example.org', password: PASSWORD }),
    });
    assert.equal(r.status, 403);

    // a wrong password: the message, and both fields marked invalid and
    // pointing at it (a screen reader repeats it on each field)
    r = await fetch(`${base}/login`, {
      method: 'POST', redirect: 'manual', headers: { Origin: base },
      body: new URLSearchParams({ email: 'ann@example.org', password: 'wrong' }),
    });
    const failed = await r.text();
    assert.match(failed, /<p class="form-error" id="login-error" role="alert">/);
    assert.match(failed, /<input id="login-email" type="email" name="email" value="ann@example.org" autocomplete="username" required aria-invalid="true" aria-describedby="login-error">/);
    assert.match(failed, /<input id="login-password" type="password" name="password" autocomplete="current-password" required aria-invalid="true" aria-describedby="login-error">/);
    // the header's login form on the same page stays as it was
    assert.match(failed, /<input id="hdr-login-email" type="email" name="email" value="" autocomplete="username" required>/);

    r = await fetch(`${base}/login`, {
      method: 'POST', redirect: 'manual', headers: { Origin: base },
      body: new URLSearchParams({ email: 'ann@example.org', password: PASSWORD, next: '/whoami' }),
    });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get('location'), '/whoami');
    const cookie = r.headers.get('set-cookie');
    assert.match(cookie, /^plain_session=[\w-]{40,}; Path=\/; HttpOnly; SameSite=Lax/);
    const session = cookie.split(';')[0];

    r = await fetch(`${base}/whoami`, { headers: { Cookie: session } });
    assert.equal(r.headers.get('x-cache'), 'private');
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
    const page = await r.text();
    assert.equal(who(page), 'Ann Lee user');
    assert.match(page, /class="menu user-menu"><summary>Ann Lee/);

    // the anonymous copy in the cache is untouched
    r = await fetch(`${base}/whoami`);
    assert.equal(r.headers.get('x-cache'), 'hit');
    const anonymousPage = await r.text();
    assert.equal(who(anonymousPage), 'anonymous anonymous');
    assert.doesNotMatch(anonymousPage, /Ann Lee/);

    // an unknown session cookie: anonymous page, cookie cleared
    r = await fetch(`${base}/whoami`, { headers: { Cookie: 'plain_session=forged' } });
    assert.equal(who(await r.text()), 'anonymous anonymous');
    assert.match(r.headers.get('set-cookie'), /plain_session=; Max-Age=0/);

    // logout needs the form token
    const formToken = /name="_token" value="([^"]+)"/.exec(page)[1];
    r = await fetch(`${base}/logout`, { method: 'POST', redirect: 'manual', headers: { Cookie: session, Origin: base },
      body: new URLSearchParams({ _token: 'wrong' }) });
    assert.equal(r.status, 403);
    r = await fetch(`${base}/logout`, { method: 'POST', redirect: 'manual', headers: { Cookie: session, Origin: base },
      body: new URLSearchParams({ _token: formToken }) });
    assert.equal(r.status, 303);
    assert.equal(app.sessions.size(), 0);
    r = await fetch(`${base}/whoami`, { headers: { Cookie: session } });
    assert.equal(who(await r.text()), 'anonymous anonymous');
  } finally {
    server.close();
  }
});

test('a token about to expire is refreshed before the page is rendered', async () => {
  const { app, server, base } = await startSite();
  try {
    dspace.state.csrf = 'T1';
    dspace.state.nextTokenTtl = 60; // expires within the refresh window
    const r = await fetch(`${base}/login`, { method: 'POST', redirect: 'manual', headers: { Origin: base },
      body: new URLSearchParams({ email: 'ann@example.org', password: PASSWORD }) });
    dspace.state.nextTokenTtl = 1800;
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const before = dspace.state.refreshes;
    const page = await (await fetch(`${base}/whoami`, { headers: { Cookie: cookie } })).text();
    assert.equal(dspace.state.refreshes, before + 1);
    assert.equal(who(page), 'Ann Lee user');
    const [session] = [...[cookie.split('=')[1]]].map((id) => app.sessions.get(id));
    assert.ok(jwtExpiry(session.jwt) * 1000 - Date.now() > 20 * 60 * 1000);
  } finally {
    server.close();
  }
});

test('metadata patch: the same operations as dspace-angular', () => {
  const metadata = {
    'dc.subject': [{ value: 'a' }, { value: 'b' }, { value: 'c', language: 'en' }],
    'dc.title': [{ value: 'T', authority: 'x', confidence: 600 }],
  };
  const form = new URLSearchParams([
    ['m.dc.subject.0.value', 'a'], ['m.dc.subject.0.order', '2'],
    ['m.dc.subject.1.value', 'b'], ['m.dc.subject.1.remove', 'on'],
    ['m.dc.subject.2.value', 'c2'], ['m.dc.subject.2.language', 'en'], ['m.dc.subject.2.order', '0'],
    ['m.dc.title.0.value', 'T2'], ['m.dc.title.0.language', 'pl'],
    ['n.0.field', 'dc.subject'], ['n.0.value', 'new'], ['n.0.language', ''],
    ['n.1.field', ''], ['n.1.value', ''],
  ]);
  const { operations, errors } = buildPatch(metadata, parseForm(form));
  assert.deepEqual(errors, []);
  assert.deepEqual(operations, [
    { op: 'replace', path: '/metadata/dc.subject/2', value: { value: 'c2', language: 'en', authority: null, confidence: -1 } },
    { op: 'remove', path: '/metadata/dc.subject/1' },
    { op: 'add', path: '/metadata/dc.subject/-', value: { value: 'new', language: null, authority: null, confidence: -1 } },
    { op: 'replace', path: '/metadata/dc.title/0', value: { value: 'T2', language: 'pl', authority: 'x', confidence: 600 } },
    // after the removal the kept values are [a, c2]; c2 goes first
    { op: 'move', from: '/metadata/dc.subject/1', path: '/metadata/dc.subject/0' },
  ]);
  assert.deepEqual(moves([0, 1, 2, 3], [3, 0, 2, 1]), [{ from: 3, to: 0 }, { from: 3, to: 2 }]);
  const bad = buildPatch(metadata, parseForm(new URLSearchParams([['n.0.field', 'bad field'], ['n.0.value', 'x'],
    ['m.dc.title.0.value', '  ']])));
  assert.deepEqual(bad.errors.map((e) => e.message).sort(), ['empty', 'field']);
  assert.deepEqual(buildPatch(metadata, parseForm(new URLSearchParams([['m.dc.title.0.value', 'T']]))).operations, []);
});
