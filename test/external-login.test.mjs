// External logins (Shibboleth, ORCID, OIDC, SAML) against a fake DSpace: the
// buttons on /login, the redirect to the provider (Angular's
// getExternalServerRedirectUrl), the pending-login cookie, the browser script
// that exchanges DSpace's cookie for the token, and the token post that
// starts the session (nonce, origin, token check).

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { externalLoginUrl } from '../src/core/auth.mjs';
import { createServer } from '../src/core/server.mjs';
import { pagePolicy } from '../plugins/ops/csp.mjs';
import { jwt, fakeDSpace } from './helpers/fake-dspace.mjs';

const SHIB = 'https://idp.example/Shibboleth.sso/Login?target=https%3A%2F%2Frest.example%2Fserver%2Fapi%2Fauthn%2Fshibboleth%3FredirectUrl%3Dhttps%3A%2F%2Fold.example%2F';
const ORCID = 'https://orcid.org/oauth/authorize?client_id=APP-1&response_type=code&scope=/authenticate&redirect_uri=https%3A%2F%2Frest.example%2Fserver%2Fapi%2Fauthn%2Forcid';
const METHODS = `password realm="DSpace REST API", shibboleth realm="DSpace REST API", location="${SHIB}", `
  + `orcid realm="DSpace REST API", location="${ORCID}", ip realm="DSpace REST API"`;

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    angularUrl: 'http://ng.example',
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/home/index.mjs', '../plugins/auth/index.mjs']) {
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
  dspace.state.authenticate = METHODS;
});

const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const cookieOf = (r, name) => r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));

/** Starts an external login; returns the provider URL and the pending cookie. */
async function start(method, next = '/items/x') {
  const r = await get(`/login/external/${method}?next=${encodeURIComponent(next)}`);
  assert.equal(r.status, 303);
  const set = cookieOf(r, 'plain_external_login');
  assert.match(set, /Max-Age=900; Path=\/; HttpOnly; SameSite=Lax/);
  return { location: r.headers.get('location'), pending: set.split(';')[0] };
}

test("redirect URL: Angular's getExternalServerRedirectUrl", () => {
  assert.equal(externalLoginUrl(SHIB, 'https://plain.example/login/external/return'),
    'https://idp.example/Shibboleth.sso/Login?target=https://rest.example/server/api/authn/shibboleth?redirectUrl=https://plain.example/login/external/return');
  // no redirectUrl (ORCID, OIDC, SAML): only decoded
  assert.equal(externalLoginUrl(ORCID, 'https://plain.example/x'), decodeURIComponent(ORCID));
});

test('/login lists the external methods DSpace offers, in its order, as links', async () => {
  site.app.pageCache?.clear?.();
  const page = await (await get('/login?next=/items/x')).text();
  const shib = page.indexOf('href="/login/external/shibboleth?next=%2Fitems%2Fx"');
  const orcid = page.indexOf('href="/login/external/orcid?next=%2Fitems%2Fx"');
  assert.ok(shib > 0 && orcid > shib, 'both methods, Shibboleth first');
  assert.ok(page.indexOf('name="password"') < shib, 'the password form comes first, as in WWW-Authenticate');
  assert.match(page, /Log in with ORCID/);
  assert.doesNotMatch(page, /\/login\/external\/ip/); // IP is not interactive
  assert.doesNotMatch(page, /ng\.example\/login/); // no more links to Angular
});

test('start: Shibboleth goes to the provider with our return address; Referer as from the browser', async () => {
  const { location, pending } = await start('shibboleth');
  assert.equal(location, `https://idp.example/Shibboleth.sso/Login?target=https://rest.example/server/api/authn/shibboleth?redirectUrl=${site.base}/login/external/return`);
  const status = dspace.state.requests.filter((r) => r.path === '/api/authn/status').at(-1);
  assert.equal(status.headers.referer, `${site.base}/login/external/return`);
  const [nonce, next] = pending.split('=')[1].split('.');
  assert.ok(nonce.length >= 30);
  assert.equal(Buffer.from(next, 'base64url').toString(), '/items/x');
});

test('start: unknown or unavailable methods, unsafe next', async () => {
  assert.equal((await get('/login/external/password')).status, 404);
  dspace.state.authenticate = 'password realm="DSpace REST API"';
  const r = await get('/login/external/orcid?next=/a');
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/login?error=unavailable&next=%2Fa');
  dspace.state.authenticate = METHODS;
  const { pending } = await start('orcid', 'https://evil.example/');
  assert.equal(Buffer.from(pending.split('.')[1], 'base64url').toString(), '/');
});

test('back on the home page (ORCID, OIDC, SAML land on dspace.ui.url): on to the return page, before the cache', async () => {
  const { pending } = await start('orcid');
  await get('/'); // anonymous copy in the cache
  const r = await get('/', pending);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/login/external/return');
  assert.equal((await get('/')).status, 200); // without the cookie: the home page
});

test('return page: the script, the nonce, nothing cached; without a pending login back to /login', async () => {
  const { pending } = await start('orcid');
  const r = await get('/login/external/return', pending);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  const page = await r.text();
  assert.match(page, new RegExp(`name="nonce" value="${pending.split('=')[1].split('.')[0]}"`));
  assert.match(page, new RegExp(`data-rest="${dspace.rest}"`));
  assert.match(page, /<script[^>]+src="[^"]*external-login[^"]*"/);
  assert.match(page, /<noscript>/);
  const none = await get('/login/external/return');
  assert.equal(none.status, 303);
  assert.equal(none.headers.get('location'), '/login?error=external');
});

/** Runs plugins/auth/external-login.js as the browser would, with DSpace's cookie. */
async function runScript(authCookie) {
  const source = await readFile(new URL('../plugins/auth/external-login.js', import.meta.url), 'utf8');
  let xsrfCookie = '';
  const calls = [];
  const browserFetch = async (url, options = {}) => {
    calls.push({ url, method: options.method ?? 'GET', headers: options.headers ?? {}, credentials: options.credentials });
    const cookies = [xsrfCookie && `DSPACE-XSRF-COOKIE=${xsrfCookie}`, authCookie && `Authorization-cookie=${authCookie}`].filter(Boolean);
    const response = await fetch(url, { ...options, headers: { ...options.headers, Cookie: cookies.join('; ') } });
    const set = /DSPACE-XSRF-COOKIE=([^;]*)/.exec(response.headers.getSetCookie().at(-1) ?? '');
    xsrfCookie = set ? set[1] : xsrfCookie;
    return response;
  };
  const fields = { token: { value: '' }, problem: { value: '' } };
  const submitted = new Promise((resolve) => {
    const form = { dataset: { rest: dspace.rest }, elements: fields, submit: () => resolve({ token: fields.token.value, problem: fields.problem.value }) };
    const elements = { 'external-login': form, 'external-login-wait': { hidden: true } };
    vm.runInNewContext(source, { document: { getElementById: (id) => elements[id] }, fetch: browserFetch, console, Headers });
  });
  return { result: await submitted, calls };
}

test('browser script: the calls Angular makes, with credentials; the token goes into the form', async () => {
  const cookieToken = jwt();
  dspace.state.tokens.set(cookieToken, dspace.state.person.uuid);
  dspace.state.csrf = 'T1';
  const { result, calls } = await runScript(cookieToken);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url.replace(dspace.rest, '')}`),
    ['GET /api/security/csrf', 'GET /api/authn/status', 'POST /api/authn/login']);
  assert.ok(calls.every((c) => c.credentials === 'include'));
  assert.equal(calls[2].headers['X-XSRF-TOKEN'], 'T1');
  assert.ok(dspace.state.tokens.has(result.token), 'a token DSpace issued');
  assert.equal(result.problem, '');

  const none = await runScript('');
  assert.equal(none.result.token, '');
  assert.match(none.result.problem, /not authenticated/);
});

async function postToken(fields, cookie, origin = site.base) {
  return fetch(`${site.base}/login/external`, {
    method: 'POST', redirect: 'manual', headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
    body: new URLSearchParams(fields),
  });
}

test('token post: nonce and origin checked, the token checked at DSpace, the session started', async () => {
  const { pending } = await start('shibboleth', '/items/x');
  const nonce = pending.split('=')[1].split('.')[0];
  const token = jwt();
  dspace.state.tokens.set(token, dspace.state.person.uuid);

  assert.equal((await postToken({ nonce, token }, pending, 'https://evil.example')).status, 403);
  assert.equal((await postToken({ nonce: 'x'.repeat(32), token }, pending)).status, 403);
  assert.equal((await postToken({ nonce, token })).status, 403); // no pending login in this browser

  // a token DSpace does not know: back to /login, no session
  let r = await postToken({ nonce, token: jwt() }, pending);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/login?error=external&next=%2Fitems%2Fx');
  assert.match(cookieOf(r, 'plain_external_login'), /Max-Age=0/);
  assert.equal(cookieOf(r, 'plain_session'), undefined);

  r = await postToken({ nonce, token: '', problem: 'TypeError: Failed to fetch' }, pending);
  assert.equal(r.headers.get('location'), '/login?error=external&next=%2Fitems%2Fx');

  // DSpace logged nobody in (OIDC/SAML failure shown by DSpace, login given up): home, quietly
  r = await postToken({ nonce, token: '', problem: 'not authenticated at DSpace (status 200)' }, pending);
  assert.equal(r.headers.get('location'), '/');
  assert.match(cookieOf(r, 'plain_external_login'), /Max-Age=0/);

  r = await postToken({ nonce, token }, pending);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/items/x');
  assert.match(cookieOf(r, 'plain_external_login'), /Max-Age=0/);
  const session = cookieOf(r, 'plain_session').split(';')[0];
  const stored = site.app.sessions.get(session.split('=')[1]);
  assert.equal(stored.jwt, token);
  assert.equal(stored.user.email, 'ann@example.org');
  assert.ok(stored.csrf.token, 'its own CSRF pair');
  const page = await (await get('/login/external/return', session)).text();
  assert.equal(page, ''); // logged in: redirected, nothing rendered
  const login = await get('/login', session);
  assert.equal(login.status, 302);
});

test('/login shows why an external login failed; /error shows Angular\'s ORCID message', async () => {
  const page = await (await get('/login?error=external')).text();
  assert.match(page, /did not succeed/);
  assert.doesNotMatch(await (await get('/login?error=<b>')).text(), /auth\.error/);
  const r = await get('/error?status=401&code=orcid.generic-error');
  assert.equal(r.status, 401);
  assert.equal(cookieOf(r, 'plain_external_login'), undefined, 'no login in progress: no cookie');
  assert.match(await r.text(), /An error occurred during login via ORCID/);
});

test('a failed ORCID login (DSpace sends it to /error) ends the pending login: no detour on the next "/"', async () => {
  site.app.pageCache?.clear?.();
  const { pending } = await start('orcid');
  const url = '/error?status=401&code=orcid.generic-error';
  const r = await get(url, pending);
  assert.equal(r.status, 401);
  assert.match(cookieOf(r, 'plain_external_login'), /^plain_external_login=; Max-Age=0; Path=\/; HttpOnly/);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.equal(r.headers.get('x-cache'), 'off', 'neither stored in nor served from the shared cache');
  // the browser dropped the cookie: "/" is the home page
  assert.equal((await get('/')).status, 200);
  // another visitor of the same address gets no Set-Cookie, a 200 page is not cached either
  const other = await get(url);
  assert.equal(cookieOf(other, 'plain_external_login'), undefined);
  assert.equal((await get('/error?status=200', pending)).headers.get('x-cache'), 'off');
});

test('a failed OIDC login: /error says why, offers to log in again, ends the pending login', async () => {
  site.app.pageCache?.clear?.();
  const { pending } = await start('orcid'); // the fake DSpace offers no OIDC; the pending login is the same
  const r = await get('/error?status=401&code=oidc.email-missing', pending);
  assert.equal(r.status, 401);
  assert.match(cookieOf(r, 'plain_external_login'), /Max-Age=0/);
  const page = await r.text();
  assert.match(page, /role="alert">Logging in through the external login service did not succeed: the account has no email address\./);
  assert.match(page, /href="\/login\?next=%2Fitems%2Fx">Log in again</);
  // every reason DSpace names has its own text, in Polish too
  for (const code of ['generic-error', 'email-unverified', 'account-disabled', 'registration-disabled']) {
    const text = await (await get(`/error?status=401&code=oidc.${code}`)).text();
    assert.match(text, /did not succeed/, code);
  }
  const pl = await (await get('/error?status=401&code=oidc.email-missing', 'plain_lang=pl')).text();
  assert.match(pl, /konto nie ma adresu e-mail/);
  // a reason this frontend does not know yet: the generic text, not the key
  const unknown = await (await get('/error?status=401&code=oidc.something-new')).text();
  assert.match(unknown, /did not succeed\. Please try again/);
  assert.doesNotMatch(unknown, /<p[^>]*>[^<]*error-page\.oidc/);
  // without a login in progress the link goes back to the home page's login
  assert.match(unknown, /href="\/login\?next=%2F"/);
  // other errors keep the page as it was: no login link
  assert.doesNotMatch(await (await get('/error?status=404')).text(), /Log in again/);
});

test('CSP: the REST API may be fetched from (external login page)', () => {
  const policy = pagePolicy({ frameAncestors: "'self'" }, {}, { connectSrc: ['https://rest.example'] });
  assert.match(policy, /connect-src 'self' https:\/\/rest\.example/);
});
