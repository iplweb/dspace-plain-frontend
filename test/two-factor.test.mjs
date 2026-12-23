// The two-factor login (plugins/auth/two-factor.mjs, plugins/account/two-factor.mjs)
// against a fake DSpace: the second step after the password, and turning it
// on and off in the profile. The checks themselves are the backend's.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { parseTwoFactor } from '../src/core/auth.mjs';
import { createServer } from '../src/core/server.mjs';
import { qrSvg } from '../plugins/account/two-factor.mjs';
import messages from '../plugins/auth/two-factor-messages.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const API = '/api/iplweb/two-factor';
const OPTIONS = { challenge: 'AAAA', rpId: 'x', allowCredentials: [{ type: 'public-key', id: 'BBBB' }] };
const OFF = { enabled: true, passwordLogin: true, active: false, totp: false, recoveryCodes: 0, keys: [] };
const ON = {
  ...OFF, active: true, totp: true, recoveryCodes: 9,
  keys: [{ id: 'k_1', name: 'Yubi <b>', created: '2026-12-22T10:00:00Z', lastUsed: null }],
};

let dspace;
let server;
let base;
before(async () => {
  dspace = await fakeDSpace();
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false,
  });
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/account/index.mjs', '../plugins/admin-access/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.secondStep = null;
  dspace.state.features = new Set();
  dspace.state.requests.length = 0;
});

const get = (path, cookie) => fetch(`${base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const post = (path, fields, cookie) => fetch(`${base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}) },
  body: new URLSearchParams(fields),
});
async function login() {
  const r = await post('/login', { email: ANN.email, password: PASSWORD });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)[1];
const sent = (path) => dspace.state.requests.filter((r) => r.method === 'POST' && r.path === path)
  .map((r) => Object.fromEntries(new URLSearchParams(r.text)));

test('every text is in both languages', () => {
  assert.deepEqual(Object.keys(messages.en), Object.keys(messages.pl));
});

test('the header of a refused login', () => {
  assert.equal(parseTwoFactor(null), null);
  assert.deepEqual(parseTwoFactor(Buffer.from('{"ticket":"ż"}').toString('base64url')), { ticket: 'ż' });
  assert.equal(parseTwoFactor('%%%'), null);
});

test('QR code: runs of dark cells with a quiet zone', () => {
  const svg = String(qrSvg(['110', '001'], 'QR'));
  assert.match(svg, /viewBox="0 0 10 10"/);
  assert.match(svg, /M4 4h2v1h-2zM6 5h1v1h-1z/);
});

test('login: the second step with a code; the password is not in the page', async () => {
  dspace.state.secondStep = (form) => {
    if (form.get('twoFactorTicket') === 'T-1') {
      return form.get('twoFactorCode') === '123456' ? null : { ticket: 'T-1', methods: ['totp', 'recovery'], error: 'invalid' };
    }
    return { ticket: 'T-1', methods: ['totp', 'recovery'] };
  };
  let r = await post('/login', { email: ANN.email, password: PASSWORD, next: '/search?a=1&b=2' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('set-cookie'), null); // not logged in yet
  assert.match(r.headers.get('cache-control'), /no-store/);
  let page = await r.text();
  assert.match(page, /action="\/login\/two-factor"/);
  assert.match(page, /name="ticket" value="T-1"/);
  assert.match(page, /name="next" value="\/search\?a=1&amp;b=2"/);
  assert.match(page, /autocomplete="one-time-code"/);
  assert.ok(!page.includes(PASSWORD) && !page.includes('data-public-key='));

  r = await post('/login/two-factor', { ticket: 'T-1', code: '000000', next: '/search' });
  assert.equal(r.status, 401);
  assert.equal(r.headers.get('set-cookie'), null);
  page = await r.text();
  assert.match(page, /role="alert">The code or the security key was not accepted/);
  assert.match(page, /name="ticket" value="T-1"/);

  r = await post('/login/two-factor', { ticket: 'T-1', code: ' 123456 ', next: '/search' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/search');
  assert.match(r.headers.get('set-cookie'), /^plain_session=/);

  r = await post('/login/two-factor', { ticket: 'T-1', code: '123456', next: 'https://evil.example/' });
  assert.equal(r.headers.get('location'), '/');
});

test('login: a security key, and an expired ticket', async () => {
  dspace.state.secondStep = (form) => {
    if (form.get('twoFactorTicket') === 'old') {
      return { error: 'expired' };
    }
    return form.get('twoFactorAssertion') === '{"id":"BBBB"}' ? null : { ticket: 'T-2', methods: ['key', 'recovery'], publicKey: OPTIONS };
  };
  let r = await post('/login', { email: ANN.email, password: PASSWORD });
  const page = await r.text();
  assert.match(page, /data-public-key="\{&quot;challenge&quot;:&quot;AAAA&quot;/);
  assert.match(page, /<script[^>]*two-factor/);
  assert.match(page, />Recovery code</);
  r = await post('/login/two-factor', { ticket: 'T-2', code: '', assertion: '{"id":"BBBB"}' });
  assert.equal(r.status, 303);
  assert.ok(!('twoFactorCode' in sent('/api/authn/login').at(-1)));

  r = await post('/login/two-factor', { ticket: 'old', code: '1' });
  assert.equal(r.status, 401);
  assert.match(await r.text(), /This step took too long[\s\S]*name="password"/);
  r = await get('/login/two-factor');
  assert.equal(r.headers.get('location'), '/login');
  r = await fetch(`${base}/login/two-factor`, {
    method: 'POST', redirect: 'manual', headers: { Origin: 'https://evil.example' }, body: new URLSearchParams({ ticket: 'T-2' }),
  });
  assert.equal(r.status, 403);
});

test('profile: nothing without the backend\'s two-factor login', async () => {
  dspace.on(`GET ${API}`, () => ({ status: 404, json: {} }));
  const cookie = await login();
  assert.ok(!(await (await get('/profile', cookie)).text()).includes('/profile/two-factor'));
  assert.equal((await get('/profile/two-factor', cookie)).status, 404);
  assert.equal((await get('/profile/two-factor/app', cookie)).status, 404);
});

test('profile: the app is set up with the password, then a code; recovery codes shown once', async () => {
  dspace.on(`GET ${API}`, () => ({ json: OFF }));
  dspace.on(`POST ${API}/totp/start`, (req, { text }) => (new URLSearchParams(text).get('password') === PASSWORD
    ? { json: { ticket: 'S-1', secret: 'ABCDEFGH', uri: 'otpauth://x', qr: ['101', '010', '101'] } }
    : { status: 422, json: { error: 'password' } }));
  dspace.on(`POST ${API}/totp/finish`, (req, { text }) => (new URLSearchParams(text).get('code') === '111111'
    ? { json: { recoveryCodes: ['AAAA-BBBB', 'CCCC-DDDD'] } } : { status: 422, json: { error: 'invalid' } }));
  const cookie = await login();
  assert.match(await (await get('/profile', cookie)).text(), /href="\/profile\/two-factor">Set up/);
  assert.match(await (await get('/profile/two-factor', cookie)).text(), /href="\/profile\/two-factor\/app"/);
  let page = await (await get('/profile/two-factor/app', cookie)).text();
  assert.match(page, /name="password"/);
  const _token = tokenOf(page);

  assert.equal((await post('/profile/two-factor/app', { password: PASSWORD }, cookie)).status, 403); // no form token
  let r = await post('/profile/two-factor/app', { _token, password: 'x' }, cookie);
  assert.equal(r.status, 422);
  assert.match(await r.text(), /The password is not correct/);

  r = await post('/profile/two-factor/app', { _token, password: PASSWORD }, cookie);
  assert.match(r.headers.get('cache-control'), /no-store/);
  page = await r.text();
  assert.match(page, /<svg class="two-factor-qr"/);
  assert.match(page, /ABCD EFGH/);
  assert.match(page, /name="ticket" value="S-1"/);

  r = await post('/profile/two-factor/app/finish', { _token, ticket: 'S-1', code: '222222' }, cookie);
  assert.equal(r.status, 422);
  assert.match(await r.text(), /name="ticket" value="S-1"/);
  r = await post('/profile/two-factor/app/finish', { _token, ticket: 'S-1', code: '111111' }, cookie);
  page = await r.text();
  assert.match(page, /<li>AAAA-BBBB<\/li>/);
  assert.match(r.headers.get('cache-control'), /no-store/);
  // actions that need it on
  assert.equal((await get('/profile/two-factor/off', cookie)).headers.get('location'), '/profile/two-factor');
  assert.equal((await get('/profile/two-factor/nope', cookie)).status, 404);
});

test('profile: when on, a change is confirmed with a code or a key', async () => {
  dspace.on(`GET ${API}`, () => ({ json: ON }));
  dspace.on(`POST ${API}/confirm`, () => ({ json: { ticket: 'C-1', publicKey: OPTIONS } }));
  dspace.on(`POST ${API}/keys/remove`, (req, { text }) => (new URLSearchParams(text).get('code') === '111111'
    ? { json: {} } : { status: 422, json: { error: 'locked' } }));
  dspace.on(`POST ${API}/keys/start`, () => ({ json: { ticket: 'K-1', publicKey: { ...OPTIONS, user: { id: 'CCCC' } } } }));
  dspace.on(`POST ${API}/keys/finish`, () => ({ json: { recoveryCodes: [] } }));
  const cookie = await login();
  let page = await (await get('/profile/two-factor', cookie)).text();
  assert.match(page, /Yubi &lt;b&gt;/);
  assert.match(page, /href="\/profile\/two-factor\/key-remove\?id=k_1"/);
  assert.match(page, /Unused codes: 9/);
  page = await (await get('/profile/two-factor/key-remove?id=k_1', cookie)).text();
  assert.match(page, /name="ticket" value="C-1"/);
  assert.match(page, /data-key="get"/);
  assert.ok(!page.includes('name="password"'));
  const _token = tokenOf(page);
  let r = await post('/profile/two-factor/key-remove?id=k_1', { _token, code: '1' }, cookie);
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Too many wrong codes/);
  r = await post('/profile/two-factor/key-remove?id=k_1', { _token, ticket: 'C-1', code: '111111' }, cookie);
  assert.equal(r.headers.get('location'), '/profile/two-factor');
  assert.deepEqual(sent(`${API}/keys/remove`).at(-1), { code: '111111', ticket: 'C-1', id: 'k_1' });

  page = await (await post('/profile/two-factor/key', { _token, ticket: 'C-1', assertion: '{}' }, cookie)).text();
  assert.match(page, /data-key="create"/);
  r = await post('/profile/two-factor/key/finish', { _token, ticket: 'K-1', credential: '{"id":"N"}', name: 'Second' }, cookie);
  assert.equal(r.headers.get('location'), '/profile/two-factor');
  assert.deepEqual(sent(`${API}/keys/finish`), [{ ticket: 'K-1', credential: '{"id":"N"}', name: 'Second' }]);
});

test('profile: a login through another service', async () => {
  dspace.on(`GET ${API}`, () => ({ json: { ...OFF, passwordLogin: false } }));
  const page = await (await get('/profile/two-factor', await login())).text();
  assert.match(page, /You logged in through an external service/);
  assert.ok(!page.includes('/profile/two-factor/app'));
});

test('administrators turn it off for somebody else, after a question', async () => {
  const BOB = '22222222-2222-2222-2222-222222222222';
  dspace.state.features = new Set(['administratorOf']);
  dspace.on(`GET /api/eperson/epersons/${BOB}`, () => ({ json: { uuid: BOB, email: 'bob@example.org', name: 'Bob', metadata: {} } }));
  dspace.on(`GET ${API}/users/${BOB}`, () => ({ json: { enabled: true, active: true } }));
  dspace.on(`POST ${API}/users/${BOB}/reset`, () => ({ json: { reset: true } }));
  const cookie = await login();
  const path = `/access-control/epeople/${BOB}/two-factor-reset`;
  assert.ok((await (await get(`/access-control/epeople/${BOB}/edit`, cookie)).text()).includes(`href="${path}"`));
  const page = await (await get(path, cookie)).text();
  assert.match(page, /bob@example\.org/);
  assert.equal(sent(`${API}/users/${BOB}/reset`).length, 0);
  const r = await post(path, { _token: tokenOf(page), _confirm: '1' }, cookie);
  assert.equal(r.status, 303);
  assert.equal(sent(`${API}/users/${BOB}/reset`).length, 1);
});
