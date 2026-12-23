// contrib/plugins/iplweb-session-info: who is logged in, for dspace-iplweb's
// Cronicle login bridge, against a fake DSpace.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';
import { ENDPOINT, TOKEN_ENDPOINT, viaProxy } from '../contrib/plugins/iplweb-session-info/index.mjs';

let dspace;
let site;
let failAuthz = false;

before(async () => {
  dspace = await fakeDSpace();
  // the fake's own answer, or an error while failAuthz is set
  dspace.on('GET /api/authz/authorizations/search/objects', (req, q) => {
    if (failAuthz) {
      return { status: 500, json: { message: 'boom' } };
    }
    const asked = q.query.getAll('feature');
    const granted = q.user ? asked.filter((f) => dspace.state.features.has(f)) : [];
    return { json: { _embedded: { authorizations: granted.map((f) => ({ id: `${q.user}_${f}_x`, _embedded: { feature: { id: f } } })) } } };
  });
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: 'http://public.example/server', siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    sessionTokenHandover: '1',
    angularUrl: '', endUserAgreement: false, limits: { formBytes: 1024 * 1024, fileBytes: 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs',
    '../contrib/plugins/iplweb-session-info/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['administratorOf']);
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}

async function info(cookie, headers = {}) {
  const r = await fetch(`${site.base}${ENDPOINT}`, { headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } });
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('content-type'), /^application\/json/);
  return { status: r.status, body: await r.json() };
}

test('anonymous and unknown sessions are not authenticated', async () => {
  assert.deepEqual(await info(null), { status: 200, body: { authenticated: false } });
  assert.deepEqual(await info('plain_session=forged'), { status: 200, body: { authenticated: false } });
});

test('a site administrator', async () => {
  const cookie = await login();
  const before = dspace.state.requests.length;
  const { status, body } = await info(cookie);
  assert.equal(status, 200);
  assert.deepEqual(body, { authenticated: true, email: ANN.email, name: 'Ann Lee', siteAdmin: true, impersonating: false });
  // checked fresh at DSpace with the session's token, not taken from a cache
  const asked = dspace.state.requests.slice(before).filter((q) => q.path === '/api/authz/authorizations/search/objects');
  assert.equal(asked.length, 1);
  assert.match(asked[0].headers.authorization, /^Bearer /);
  // the token itself is never in the answer
  assert.doesNotMatch(JSON.stringify(body), /Bearer|eyJ/);
});

test('a user who is not an administrator', async () => {
  const cookie = await login();
  dspace.state.features = new Set();
  const { body } = await info(cookie);
  assert.equal(body.authenticated, true);
  assert.equal(body.siteAdmin, false);
});

test('an administrator impersonating somebody is not let in', async () => {
  const cookie = await login();
  const session = site.app.sessions.get(cookie.split('=')[1]);
  session.impersonating = { uuid: '99999999-9999-9999-9999-999999999999', name: 'Bob', email: 'bob@example.org' };
  try {
    const { body } = await info(cookie);
    assert.equal(body.siteAdmin, false);
    assert.equal(body.impersonating, true);
    assert.equal(body.email, ANN.email); // the one who logged in
  } finally {
    delete session.impersonating;
  }
});

test('a failed administrator check refuses (fails closed)', async () => {
  const cookie = await login();
  failAuthz = true;
  try {
    const { status, body } = await info(cookie);
    assert.equal(status, 200);
    assert.equal(body.siteAdmin, false);
  } finally {
    failAuthz = false;
  }
});

test('DSpace unreachable is an error, not an answer', async () => {
  const cookie = await login();
  const { rest } = site.app.config;
  site.app.config.rest = 'http://127.0.0.1:9/server'; // nothing listens there
  try {
    const { status, body } = await info(cookie);
    assert.equal(status, 503);
    assert.deepEqual(body, { error: 'dspace' });
  } finally {
    site.app.config.rest = rest;
  }
});

test('not answered through a proxy', async () => {
  const cookie = await login();
  for (const headers of [{ 'X-Forwarded-For': '203.0.113.9' }, { Forwarded: 'for=203.0.113.9' }, { 'X-Real-IP': '203.0.113.9' }]) {
    const { status, body } = await info(cookie, headers);
    assert.equal(status, 404, JSON.stringify(headers));
    assert.equal(body.email, undefined);
  }
  assert.equal(viaProxy({}), false);
});

async function token(cookie, headers = { 'X-Session-Token': '1' }) {
  // node's fetch adds Sec-Fetch-Mode, as browsers do: a bare request here
  const { request } = await import('node:http');
  return new Promise((resolve, reject) => {
    request(`${site.base}${TOKEN_ENDPOINT}`, { headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } }, (r) => {
      let text = '';
      r.on('data', (d) => { text += d; });
      r.on('end', () => resolve({ status: r.statusCode, cache: r.headers['cache-control'], body: JSON.parse(text) }));
    }).on('error', reject).end();
  });
}

test('the token for the MCP server: only for a logged-in session, never cached', async () => {
  assert.deepEqual((await token(null)).body, { authenticated: false });
  assert.deepEqual((await token('plain_session=forged')).body, { authenticated: false });
  const cookie = await login();
  const { status, cache, body } = await token(cookie);
  assert.equal(status, 200);
  assert.equal(cache, 'no-store');
  assert.deepEqual(body, { authenticated: true, token: site.app.sessions.get(cookie.split('=')[1]).jwt });
});

test('the token is refused to browsers, through a proxy and while impersonating', async () => {
  const cookie = await login();
  const ask = { 'X-Session-Token': '1' };
  for (const headers of [{}, { ...ask, 'Sec-Fetch-Site': 'same-origin' }, { ...ask, 'Sec-Fetch-Mode': 'cors' },
    { ...ask, Origin: site.base }, { ...ask, Referer: `${site.base}/` }, { ...ask, 'X-Forwarded-For': '203.0.113.9' }]) {
    const { status, body } = await token(cookie, headers);
    assert.equal(status, 404, JSON.stringify(headers));
    assert.equal(body.token, undefined);
  }
  const session = site.app.sessions.get(cookie.split('=')[1]);
  session.impersonating = { uuid: '99999999-9999-9999-9999-999999999999', name: 'Bob', email: 'bob@example.org' };
  try {
    assert.deepEqual((await token(cookie)).body, { authenticated: false });
  } finally {
    delete session.impersonating;
  }
});

test('the token is not handed over unless turned on', async () => {
  const { default: plugin } = await import('../contrib/plugins/iplweb-session-info/index.mjs');
  const paths = [];
  plugin.setup({ config: {}, endpoint: (method, path) => paths.push(path) });
  assert.deepEqual(paths, [ENDPOINT]);
});
