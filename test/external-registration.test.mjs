// Registration of ORCID users without an account against a fake DSpace:
// /external-login/<token> (confirm the address -> account created, other
// address -> PATCH of the registration, connect to an existing user),
// /email-confirmation and /review-account/<token> (merge into the account),
// with the REST calls dspace-angular 10.1 makes.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { compareRows, newEPerson, relatedMethod } from '../plugins/auth/registration.mjs';
import { logPath } from '../plugins/ops/http.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const ORCID = 'https://orcid.org/oauth/authorize?client_id=APP-1&response_type=code&scope=/authenticate';
const METHODS = `password realm="DSpace REST API", orcid realm="DSpace REST API", location="${ORCID}", `
  + 'shibboleth realm="DSpace REST API", location="https://idp.example/Login"';
const TOKEN = 'a1b2c3d4e5f6';

/** A registration as DSpace's RegistrationDataConverter returns it. */
function registration(o = {}) {
  return {
    id: 7,
    email: 'new@example.org',
    user: null,
    registrationType: 'ORCID',
    netId: '0000-0001-2345-6789',
    registrationMetadata: {
      'eperson.firstname': [{ value: 'Nora', language: null, authority: null, confidence: -1, place: 0, overrides: null }],
      'eperson.lastname': [{ value: 'Quill', language: null, authority: null, confidence: -1, place: 0, overrides: null }],
      'eperson.orcid': [{ value: '0000-0001-2345-6789', language: null, authority: null, confidence: -1, place: 0, overrides: null }],
    },
    type: 'registration',
    ...o,
  };
}

let dspace;
let site;
let current;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/home/index.mjs', '../plugins/auth/index.mjs']) {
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
  dspace.state.person = structuredClone(ANN);
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
  current = registration();
  dspace.on('GET /api/eperson/registrations/search/findByToken', (req, q) => (q.query.get('token') === TOKEN
    ? { json: current }
    : { status: 404, json: { message: 'An exception has occurred' } }));
});

const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const post = (path, cookie, fields) => fetch(`${site.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, ...(cookie ? { Cookie: cookie } : {}) },
  body: new URLSearchParams(fields),
});
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];

/** Logs in with the password, coming back to `next`; returns the session cookie and the redirect. */
async function login(next) {
  const r = await post('/login', null, { email: ANN.email, password: PASSWORD, next });
  assert.equal(r.status, 303);
  return { cookie: r.headers.get('set-cookie').split(';')[0], location: r.headers.get('location') };
}

test('helpers: the method of a registration type, the review rows, the new EPerson', () => {
  assert.equal(relatedMethod('ORCID'), 'orcid');
  assert.equal(relatedMethod('VALIDATION_ORCID'), 'orcid');
  const reg = registration({
    registrationMetadata: {
      ...registration().registrationMetadata,
      'eperson.lastname': [{ value: 'Quill', overrides: 'Lee' }],
      'eperson.firstname': [{ value: 'Nora', overrides: 'Nora' }],
      email: [{ value: 'new@example.org', overrides: 'ann@example.org' }],
    },
  });
  assert.deepEqual(compareRows(reg), [
    { identifier: 'eperson.firstname', label: 'Firstname', received: 'Nora', current: 'Nora', override: false },
    { identifier: 'eperson.lastname', label: 'Lastname', received: 'Quill', current: 'Lee', override: true },
    // eperson.orcid repeats the netId: not a row
    { identifier: 'email', label: 'Email', received: 'new@example.org', current: 'ann@example.org', override: true },
  ]);
  const person = newEPerson(reg);
  assert.deepEqual(Object.keys(person.metadata), ['eperson.firstname', 'eperson.lastname', 'eperson.orcid']);
  assert.equal(person.netid, '0000-0001-2345-6789');
  assert.deepEqual({ ...person, metadata: undefined }, {
    email: 'new@example.org', netid: '0000-0001-2345-6789', metadata: undefined,
    canLogIn: true, requireCertificate: false, selfRegistered: true,
  });
});

test('/external-login: unknown token 404; the ORCID data, the confirm form and "connect to an existing user"', async () => {
  assert.equal((await get('/external-login/nope')).status, 404);
  assert.equal((await get(`/external-login/${'x'.repeat(49)}`)).status, 404);
  const r = await get(`/external-login/${TOKEN}`, 'plain_external_login=abcdefghijklmnopqrstuvwxyz.Lw');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /no-store/);
  // a pending login (ORCID failed for lack of an account) ends here
  assert.match(r.headers.get('set-cookie') ?? '', /^plain_external_login=; Max-Age=0/);
  const page = await r.text();
  assert.match(page, /Information needed to complete the login process/);
  assert.match(page, /<dt>ORCID<\/dt><dd>0000-0001-2345-6789<\/dd>/);
  assert.match(page, /<dd>Quill<\/dd>/);
  assert.match(page, /<dd>Nora<\/dd>/);
  assert.match(page, /confirm the data received from ORCID/);
  assert.match(page, /name="email"[^>]*value="new@example\.org"/);
  assert.match(page, /Confirm this email/);
  assert.match(page, /Connect to an existing user/);
  // the login form comes back to /review-account/<token>; no ORCID button, other methods stay
  const connect = page.slice(page.indexOf('class="registration-connect"'));
  assert.match(connect, new RegExp(`name="next" value="/review-account/${TOKEN}"`));
  assert.match(connect, new RegExp(`href="/login/external/shibboleth\\?next=%2Freview-account%2F${TOKEN}"`));
  assert.doesNotMatch(connect, /\/login\/external\/orcid/);

  current = registration({ email: null });
  const noEmail = await (await get(`/external-login/${TOKEN}`)).text();
  assert.match(noEmail, /are not sufficient to complete the login process/);
  assert.match(noEmail, /Send Verification link/);
  assert.match(noEmail, /name="email"[^>]*value=""/);

  const { cookie } = await login('/');
  const logged = await get(`/external-login/${TOKEN}`, cookie);
  assert.equal(logged.status, 303);
  assert.equal(logged.headers.get('location'), '/');
});

test('/external-login: the confirmed address creates the account, then ORCID login to /profile', async () => {
  let created = null;
  dspace.on('POST /api/eperson/epersons', (req, q) => {
    created = { token: q.query.get('token'), body: q.json(), csrfOk: q.csrfOk, auth: q.headers.authorization };
    return { status: 201, json: { uuid: 'new-1', email: 'new@example.org' } };
  });
  let r = await post(`/external-login/${TOKEN}`, null, { email: 'not-an-address' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Invalid email format/);
  r = await post(`/external-login/${TOKEN}`, null, { email: '' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Email is required/);
  assert.equal(created, null);

  r = await post(`/external-login/${TOKEN}`, null, { email: ' new@example.org ' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/login/external/orcid?next=%2Fprofile');
  assert.equal(created.token, TOKEN);
  assert.equal(created.csrfOk, true);
  assert.equal(created.auth, undefined);
  assert.deepEqual(created.body, newEPerson(current));

  dspace.on('POST /api/eperson/epersons', () => ({ status: 400, json: { message: 'The token given already contains an email address that resolves to an eperson' } }));
  r = await post(`/external-login/${TOKEN}`, null, { email: 'new@example.org' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Please check again your email address and try again/);
});

test('/external-login: another or a missing address -> PATCH of the registration, then /email-confirmation', async () => {
  const patches = [];
  dspace.on('PATCH /api/eperson/registrations/7', (req, q) => {
    patches.push({ token: q.query.get('token'), ops: q.json(), type: q.headers['content-type'], csrfOk: q.csrfOk });
    return { status: 200 };
  });
  let r = await post(`/external-login/${TOKEN}`, null, { email: 'ann@example.org' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/email-confirmation');
  current = registration({ email: null });
  r = await post(`/external-login/${TOKEN}`, null, { email: 'other@example.org' });
  assert.equal(r.status, 303);
  assert.deepEqual(patches, [
    { token: TOKEN, ops: [{ op: 'replace', path: '/email', value: ['ann@example.org'] }], type: 'application/json-patch+json', csrfOk: true },
    { token: TOKEN, ops: [{ op: 'add', path: '/email', value: ['other@example.org'] }], type: 'application/json-patch+json', csrfOk: true },
  ]);

  dspace.on('PATCH /api/eperson/registrations/7', () => ({ status: 422, json: { message: 'Cannot perform the patch operation' } }));
  r = await post(`/external-login/${TOKEN}`, null, { email: 'other@example.org' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Email address was omitted or the operation is not valid/);

  const sent = await (await get('/email-confirmation')).text();
  assert.match(sent, /Confirmation email sent/);
  assert.match(sent, /Please follow the instructions in the email/);
});

test('/review-account: a VALIDATION_ORCID link merges into its account, then ORCID login', async () => {
  current = registration({
    registrationType: 'VALIDATION_ORCID',
    user: ANN.uuid,
    email: ANN.email,
    registrationMetadata: {
      'eperson.firstname': [{ value: 'Ann', overrides: 'Ann' }],
      'eperson.lastname': [{ value: 'Lee-Quill', overrides: 'Lee' }],
      'eperson.orcid': [{ value: '0000-0001-2345-6789', overrides: null }],
      email: [{ value: ANN.email, overrides: ANN.email }],
    },
  });
  const page = await (await get(`/review-account/${TOKEN}`)).text();
  assert.match(page, /Review your account information/);
  assert.match(page, /<strong>VALIDATION_ORCID<\/strong>/);
  assert.match(page, /<td class="">0000-0001-2345-6789<\/td><td class="">N\/A<\/td>/);
  assert.match(page, /name="override"[^>]*value="eperson\.lastname"|value="eperson\.lastname"[^>]*name="override"/);
  assert.doesNotMatch(page, /value="eperson\.firstname"/); // equal values: a check mark, no switch
  assert.match(page, /aria-label="The same as the received value"/);

  // without JavaScript: Angular's confirmation first
  let r = await post(`/review-account/${TOKEN}`, null, { override: 'eperson.lastname' });
  assert.equal(r.status, 200);
  const confirm = await r.text();
  assert.match(confirm, /Save the changes/);
  assert.match(confirm, /name="_confirm" value="1"/);

  let merged = null;
  dspace.on(`POST /api/eperson/epersons/${ANN.uuid}`, (req, q) => {
    merged = { token: q.query.get('token'), override: q.query.getAll('override'), auth: q.headers.authorization, body: q.text, csrfOk: q.csrfOk };
    return { status: 201, json: ANN };
  });
  r = await post(`/review-account/${TOKEN}`, null, { override: ['eperson.lastname'], _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/login/external/orcid?next=%2Fprofile');
  assert.equal(merged.token, TOKEN);
  assert.deepEqual(merged.override, ['eperson.lastname']);
  assert.equal(merged.auth, undefined);
  assert.equal(merged.body, '');
  assert.equal(merged.csrfOk, true);

  // only fields that may be overridden; none -> no override parameter
  const fields = new URLSearchParams([['override', 'eperson.firstname'], ['override', 'eperson.admin'], ['_confirm', '1']]);
  r = await post(`/review-account/${TOKEN}`, null, fields);
  assert.equal(r.status, 303);
  assert.deepEqual(merged.override, []);

  dspace.on(`POST /api/eperson/epersons/${ANN.uuid}`, () => ({ status: 401, json: { message: 'Token type invalid for the current user.' } }));
  r = await post(`/review-account/${TOKEN}`, null, { _confirm: '1' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Something went wrong while updating your account information/);
});

test('/review-account: an ORCID token needs a logged-in user ("connect to an existing user"), merged into that account', async () => {
  assert.equal((await get('/review-account/nope')).status, 404);
  assert.equal((await get(`/review-account/${TOKEN}`)).status, 404); // anonymous, not a VALIDATION_ token

  const { cookie, location } = await login(`/review-account/${TOKEN}`);
  assert.equal(location, `/review-account/${TOKEN}`);
  const page = await (await get(location, cookie)).text();
  assert.match(page, /<strong>ORCID<\/strong>/);
  assert.doesNotMatch(page, /name="override"/); // no current values known: nothing to override

  let merged = null;
  dspace.on(`POST /api/eperson/epersons/${ANN.uuid}`, (req, q) => {
    merged = { token: q.query.get('token'), auth: q.headers.authorization, user: q.user };
    return { status: 201, json: ANN };
  });
  let r = await post(location, cookie, { _confirm: '1' });
  assert.equal(r.status, 403); // the session's form token is missing
  r = await post(location, cookie, { _token: tokenOf(page), _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/profile');
  assert.equal(merged.token, TOKEN);
  assert.equal(merged.user, ANN.uuid); // as the logged-in user (Authorization: Bearer)
  assert.match(await (await get('/', cookie)).text(), /Your account information has been updated successfully/);
});

test('access log: tokens in these paths are redacted, also in ?next=', () => {
  assert.equal(logPath(`/review-account/${TOKEN}`), '/review-account/[redacted]');
  assert.equal(logPath(`/external-login/${TOKEN}?x=1`), '/external-login/[redacted]?x=1');
  assert.equal(logPath(`/login/external/shibboleth?next=%2Freview-account%2F${TOKEN}`),
    '/login/external/shibboleth?next=%2Freview-account%2F[redacted]');
  assert.equal(logPath('/forgot/abc'), '/forgot/[redacted]');
  assert.equal(logPath('/email-confirmation'), '/email-confirmation');
});
