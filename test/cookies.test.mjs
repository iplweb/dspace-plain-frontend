// Cookie consent and analytics (plugins/cookies) against a fake DSpace: the
// Orejime cookie and the EPerson PATCH dspace-angular sends, the settings
// page and notice, shared page caching, CSP sources, the Matomo visitor id
// on downloads, and the browser script in a small fake DOM.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { analyticsCsp } from '../plugins/cookies/analytics.mjs';
import {
  choices, consentCookie, consentOf, consentOperations, correlationCookies, correlationHeader, offeredApps, parseConsent,
  purposesOf,
} from '../plugins/cookies/consent.mjs';
import { footerBottomHtml } from '../contrib/plugins/iplweb-site-texts/index.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const GA = 'google.analytics.key';
let dspace;
let site;
let properties;

async function startSite(extra = {}) {
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false, ...extra,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/info/index.mjs', '../plugins/chrome/index.mjs',
    '../plugins/cookies/index.mjs', '../plugins/auth/index.mjs', '../plugins/bitstreams/index.mjs', '../plugins/ops/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { app, server, base: `http://127.0.0.1:${server.address().port}` };
}

before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/config/properties/*', (req, { path }) => {
    const name = path.split('/').pop();
    return name in properties ? { json: { name, values: [properties[name]] } } : { status: 404, json: { message: 'Not found' } };
  });
  dspace.on(`GET /api/eperson/epersons/${ANN.uuid}`, () => ({ json: dspace.state.person }));
  dspace.on(`PATCH /api/eperson/epersons/${ANN.uuid}`, (req, { json }) => {
    for (const op of json()) {
      if (op.op === 'add') {
        dspace.state.person.metadata[op.path.split('/')[2]] = op.value;
      }
    }
    return { json: dspace.state.person };
  });
  site = await startSite();
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  properties = {};
  dspace.state.person = structuredClone(ANN);
  dspace.state.requests.length = 0;
  site.app.pageCache.clear?.();
});

const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const post = (path, fields, cookie) => fetch(`${site.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, ...(cookie ? { Cookie: cookie } : {}) },
  body: new URLSearchParams(fields),
});
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const patches = () => dspace.state.requests.filter((r) => r.method === 'PATCH');

async function login(extraCookie = '') {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, ...(extraCookie ? { Cookie: extraCookie } : {}) },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}

test('consent: Orejime cookie, choices and the EPerson patch of Angular', () => {
  const apps = offeredApps({ google: { key: 'G-1', gtag: true }, matomo: null });
  assert.deepEqual(apps.map((a) => a.name), ['authentication', 'preferences', 'acknowledgement', 'correlation-id', 'google-analytics']);
  assert.deepEqual(choices(apps, 'none'),
    { authentication: true, preferences: true, acknowledgement: true, 'correlation-id': false, 'google-analytics': false });
  assert.equal(choices(apps, new Set(['google-analytics', 'matomo']))['google-analytics'], true);
  assert.equal(choices(apps, new Set(['google-analytics', 'matomo'])).matomo, undefined, 'only offered apps');
  assert.equal(consentCookie('orejime-anonymous', { a: true }), 'orejime-anonymous=%7B%22a%22%3Atrue%7D; Path=/; Max-Age=31536000; SameSite=Lax');
  assert.match(consentCookie('orejime-x', {}, { secure: true }), /; Secure$/);
  assert.equal(parseConsent('not json'), null);
  assert.equal(parseConsent('[1]'), null);
  const cookies = { 'orejime-anonymous': '{"matomo":false}', [`orejime-${ANN.uuid}`]: '{"matomo":true}' };
  assert.deepEqual(consentOf(cookies, null), { matomo: false });
  assert.deepEqual(consentOf(cookies, { uuid: ANN.uuid, consent: null }), { matomo: true }, 'the user cookie');
  assert.deepEqual(consentOf(cookies, { uuid: ANN.uuid, consent: '{"x":1}' }), { x: 1 }, 'the EPerson metadata wins');
  assert.deepEqual(consentOf({ 'orejime-anonymous': '{"a":true}' }, { uuid: ANN.uuid }), { a: true }, 'else the anonymous choice');
  assert.deepEqual(consentOperations({}, { a: true }), [{
    op: 'add', path: '/metadata/dspace.agreements.cookies',
    value: [{ value: '{"a":true}', authority: null, confidence: -1, language: null, place: 0 }],
  }]);
  assert.deepEqual(consentOperations({ 'dspace.agreements.cookies': [{ value: '{"a":false}' }, { value: 'x' }] }, { a: true }), [
    { op: 'remove', path: '/metadata/dspace.agreements.cookies/1' },
    { op: 'replace', path: '/metadata/dspace.agreements.cookies/0/value', value: '{"a":true}' },
  ]);
  assert.deepEqual(consentOperations({ 'dspace.agreements.cookies': [{ value: '{"a":true}' }] }, { a: true }), [], 'nothing changed');
});

const CID = '0b6e1c8e-4a1f-4c3e-9a2b-5d7f8e9a0b1c';

test('consent: the apps Angular offers; correlation id header and cookie', () => {
  // Angular's filterConfigApps hides only unconfigured analytics: correlation-id is always there
  assert.deepEqual(offeredApps({ google: null, matomo: null }).map((a) => a.name),
    ['authentication', 'preferences', 'acknowledgement', 'correlation-id']);
  assert.deepEqual(offeredApps({ google: { key: 'G-1' }, matomo: { trackerUrl: 'x', siteId: '1' } }).map((a) => a.name),
    ['authentication', 'preferences', 'acknowledgement', 'correlation-id', 'matomo', 'google-analytics']);
  assert.deepEqual(purposesOf(offeredApps({})), ['functional', 'statistical'], "the notice's purposes (Orejime's getPurposes)");

  const accepted = '{"correlation-id":true}';
  assert.deepEqual(correlationHeader({ 'orejime-anonymous': accepted, 'CORRELATION-ID': CID }, null), { 'X-CORRELATION-ID': CID });
  assert.deepEqual(correlationHeader({ 'orejime-anonymous': '{"correlation-id":false}', 'CORRELATION-ID': CID }, null), {}, 'declined');
  assert.deepEqual(correlationHeader({ 'CORRELATION-ID': CID }, null), {}, 'not decided');
  assert.deepEqual(correlationHeader({ 'orejime-anonymous': accepted, 'CORRELATION-ID': 'x\r\ny' }, null), {}, 'not an id');
  assert.deepEqual(correlationHeader({ 'orejime-anonymous': accepted, 'CORRELATION-ID': CID }, { uuid: ANN.uuid, consent: '{"correlation-id":false}' }),
    {}, "a logged-in user's stored choice");

  assert.deepEqual(correlationCookies({ 'correlation-id': true }, undefined, CID), [`CORRELATION-ID=${CID}; Path=/; SameSite=Lax`]);
  assert.deepEqual(correlationCookies({ 'correlation-id': true }, CID, 'new'), [], 'the id there is is kept');
  assert.deepEqual(correlationCookies({ 'correlation-id': false }, CID, 'new', { secure: true }),
    ['CORRELATION-ID=; Max-Age=0; Path=/; SameSite=Lax; Secure'], 'declined: removed');
  assert.deepEqual(correlationCookies({ 'correlation-id': false }, undefined, 'new'), []);
});

test('cookies: correlation id sent to REST as X-CORRELATION-ID only with consent; removed when declined', async () => {
  const sent = async (cookie) => {
    site.app.pageCache.clear?.();
    dspace.state.requests.length = 0;
    await get('/info/accessibility', cookie);
    assert.ok(dspace.state.requests.length > 0);
    // the page's own requests (plugins/auth's background refresh of the login options is nobody's)
    return dspace.state.requests.filter((r) => r.path.startsWith('/api/config/properties/')).map((r) => r.headers['x-correlation-id'] ?? null);
  };
  const accepted = `orejime-anonymous=${encodeURIComponent('{"correlation-id":true}')}`;
  assert.deepEqual(await sent(`${accepted}; CORRELATION-ID=${CID}`), [CID, CID]);
  assert.deepEqual(await sent(`orejime-anonymous=${encodeURIComponent('{"correlation-id":false}')}; CORRELATION-ID=${CID}`), [null, null]);
  assert.deepEqual(await sent(`CORRELATION-ID=${CID}`), [null, null]);

  const r = await post('/_plain/cookies', { action: 'decline-all', next: '/' }, `${accepted}; CORRELATION-ID=${CID}`);
  assert.deepEqual(r.headers.getSetCookie().slice(1), ['CORRELATION-ID=; Max-Age=0; Path=/; SameSite=Lax']);
});

test('consent: CSP sources and the CMS footer bar link', () => {
  const ga4 = analyticsCsp({ google: { key: 'G-1', gtag: true }, matomo: { trackerUrl: 'http://m.example:8081/', siteId: '1' } });
  assert.deepEqual(ga4['script-src'], ['https://*.googletagmanager.com', 'http://m.example:8081']);
  assert.ok(ga4['connect-src'].includes('https://*.google-analytics.com'));
  assert.deepEqual(ga4['img-src'], ['http://m.example:8081']);
  assert.deepEqual(analyticsCsp({ google: { key: 'UA-1-1', gtag: false }, matomo: null })['script-src'], ['https://www.google-analytics.com']);
  const bar = '<ul><li><a href="#cookie-settings">Cookies</a></li></ul>';
  assert.equal(footerBottomHtml(bar, 2030), '<ul></ul>');
  assert.equal(footerBottomHtml(bar, 2030, '/info/cookies?next=%2F'), '<ul><li><a href="/info/cookies?next=%2F">Cookies</a></li></ul>');
});

test('cookies: nothing configured: the notice for the required cookies, as Angular; settings with Save', async () => {
  const page = await (await get('/info/accessibility')).text();
  assert.match(page, /<a href="\/info\/cookies\?next=%2Finfo%2Faccessibility">Cookie settings<\/a>/);
  // Orejime asks until the visitor has decided, also when every app is required
  // Angular offers correlation-id (statistical) whatever the configuration
  assert.match(page, /<div id="cookie-consent" class="cookie-consent" role="region" aria-label="Cookie settings" hidden data-apps="authentication preferences acknowledgement correlation-id" data-cookie="orejime-anonymous" data-settings="\/info\/cookies" data-close="Close">/);
  assert.match(page, /for the following purposes: <strong class="cookie-consent-purposes">Functional, Statistical<\/strong><\/p>/);
  assert.doesNotMatch(page.slice(page.indexOf('id="cookie-consent"')), /privacy policy/, 'Orejime\'s notice has no privacy text in Angular');
  assert.match(page, /value="accept-all" class="button cookie-accept">That&#39;s ok<\/button>\n<button type="submit" name="action" value="decline-all" class="button secondary cookie-decline">Decline<\/button>\n<a class="cookie-learn-more" href="\/info\/cookies\?next=%2Finfo%2Faccessibility">Customize<\/a>/);
  assert.match(page, /cookie-consent\.[^"]*\.js/);
  const settings = await (await get('/info/cookies')).text();
  assert.match(settings, /<div id="cookie-settings" class="cookie-settings">\n<div class="cookie-settings-header">\n<h1 id="cookie-settings-title">Information that we collect<\/h1>/);
  assert.match(settings, /value="authentication" checked disabled>\n<strong>Authentication<\/strong> <span class="muted" title="This application is always required">\(always required\)<\/span>\n<span class="muted" title="This app is loaded by default \(but you can opt out\)">\(opt-out\)<\/span>/);
  assert.match(settings, /<p class="muted">purpose: Functional<\/p>/);
  assert.match(settings, /value="correlation-id">\n<strong>Correlation ID<\/strong><\/label>/);
  // the purposes in the order of the apps (Angular's createCategories)
  assert.match(settings, /<legend>Functional<\/legend>[\s\S]*<legend>Statistical<\/legend>/);
  assert.match(settings, /value="accept-all" class="button secondary cookie-enable-all" data-toggle="true">Accept all<\/button>/);
  assert.match(settings, /<div class="cookie-settings-footer">\n<p class="cookie-actions"><button type="submit" name="action" value="save" class="button cookie-save">Save<\/button>/);
  const r = await post('/_plain/cookies', { action: 'decline-all', next: '/' });
  assert.deepEqual(r.headers.getSetCookie().map((c) => decodeURIComponent(c.split(';')[0])),
    ['orejime-anonymous={"authentication":true,"preferences":true,"acknowledgement":true,"correlation-id":false}'], 'no id to remove');
});

test('cookies: Google Analytics configured: one cached page for everybody, CSP, choice saved in the cookie', async () => {
  properties = { [GA]: 'G-TEST123' };
  const first = await get('/info/accessibility');
  const page = await first.text();
  assert.match(page, /<div id="cookie-consent" class="cookie-consent" role="region" aria-label="Cookie settings" hidden data-apps="authentication preferences acknowledgement correlation-id google-analytics" data-ga="G-TEST123" data-cookie="orejime-anonymous" data-settings="\/info\/cookies" data-close="Close">/);
  assert.match(page, /We collect and process your personal information for the following purposes: <strong class="cookie-consent-purposes">Functional, Statistical<\/strong>/);
  assert.match(page, /<input type="hidden" name="next" value="\/info\/accessibility">/);
  assert.match(page, /<script src="\/_plain\/page\/cookie-consent\.[^"]+\.js" defer><\/script>/);
  assert.match(first.headers.get('content-security-policy'), /script-src 'self' [^;]*https:\/\/\*\.googletagmanager\.com/);
  // a visitor who accepted gets the very same cached page (the browser decides)
  const again = await get('/info/accessibility', 'orejime-anonymous=%7B%22google-analytics%22%3Atrue%7D');
  assert.equal(again.headers.get('x-cache'), 'hit');
  assert.equal(await again.text(), page);

  let r = await post('/_plain/cookies', { action: 'accept-all', next: '/info/accessibility' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/info/accessibility');
  const [cookie, correlation] = r.headers.getSetCookie();
  assert.match(cookie, /^orejime-anonymous=[^;]+; Path=\/; Max-Age=31536000; SameSite=Lax$/);
  const value = decodeURIComponent(cookie.split(';')[0].split('=')[1]);
  assert.deepEqual(JSON.parse(value),
    { authentication: true, preferences: true, acknowledgement: true, 'correlation-id': true, 'google-analytics': true });
  // accepted correlation-id: a new id, a session cookie (Angular's CorrelationIdService)
  assert.match(correlation, /^CORRELATION-ID=[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}; Path=\/; SameSite=Lax$/);

  r = await post('/_plain/cookies', { action: 'save', next: '//evil.example' });
  assert.equal(r.headers.get('location'), '/info/cookies', 'only local redirects');
  assert.match(decodeURIComponent(r.headers.get('set-cookie')), /"google-analytics":false/);

  const settings = await (await get('/info/cookies?next=/x', cookie.split(';')[0])).text();
  assert.match(settings, /value="google-analytics" checked>/);
  assert.match(settings, /<input type="hidden" name="next" value="\/x">/);
  assert.match(settings, /value="accept-all" class="button secondary cookie-enable-all" data-toggle="true">Accept all<\/button>/);
  assert.match(settings, /value="decline-all" class="button secondary cookie-disable-all" data-toggle="false">Decline all<\/button>/);

  // consent.js saves in place: JSON instead of the redirect, the same cookie
  r = await fetch(`${site.base}/_plain/cookies`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Accept: 'application/json' },
    body: new URLSearchParams([['action', 'save'], ['app', 'google-analytics']]),
  });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.match(r.headers.get('set-cookie'), /^orejime-anonymous=[^;]+; Path=\/; Max-Age=31536000; SameSite=Lax$/);
  assert.deepEqual((await r.json()).consent,
    { authentication: true, preferences: true, acknowledgement: true, 'correlation-id': false, 'google-analytics': true });
  assert.equal(patches().length, 0, 'anonymous: no REST writes');
});

test('cookies: Matomo (matomo.enabled) and the visitor id on downloads', async () => {
  properties = { 'matomo.enabled': 'true', 'matomo.request.siteid': '3', 'matomo.tracker.url': 'http://matomo.example:8081' };
  const r = await get('/info/accessibility');
  const page = await r.text();
  assert.match(page, /data-apps="authentication preferences acknowledgement correlation-id matomo" data-matomo-url="http:\/\/matomo.example:8081\/" data-matomo-site="3"/);
  assert.match(r.headers.get('content-security-policy'), /connect-src 'self' [^;]*http:\/\/matomo.example:8081/);
  properties['matomo.enabled'] = 'false';
  site.app.pageCache.clear?.();
  assert.match(await (await get('/info/privacy')).text(), /data-apps="authentication preferences acknowledgement correlation-id" data-cookie/);

  const id = '0123456789abcdef';
  dspace.on('GET /api/core/bitstreams/*', (req, { path, query }) => ({ status: 200, json: { path, trackerId: query.get('trackerId') } }));
  const uuid = '22222222-2222-2222-2222-222222222222';
  let body = await (await get(`/bitstreams/${uuid}/download?trackerId=${id}`)).json();
  assert.equal(body.trackerId, id);
  body = await (await get(`/bitstreams/${uuid}/download?trackerId=<x>`)).json();
  assert.equal(body.trackerId, null, 'only a Matomo visitor id is passed on');
});

test('cookies: logged-in user: choice in the page, the anonymous one copied, saved in the EPerson', async () => {
  properties = { [GA]: 'G-TEST123' };
  // the anonymous choice is copied into the EPerson on the first page (Angular's initializeUser)
  const anonymous = 'orejime-anonymous=%7B%22google-analytics%22%3Atrue%7D';
  const session = await login();
  const cookie = `${session}; ${anonymous}`;
  let page = await (await get('/info/accessibility', cookie)).text();
  assert.match(page, /data-consent="\{&quot;google-analytics&quot;:true\}"/);
  assert.doesNotMatch(page, /data-cookie=/);
  let sent = patches();
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0].text), [{
    op: 'add', path: '/metadata/dspace.agreements.cookies',
    value: [{ value: '{"google-analytics":true}', authority: null, confidence: -1, language: null, place: 0 }],
  }]);
  await get('/info/accessibility', cookie);
  assert.equal(patches().length, 1, 'once');

  // saving: the user's cookie and a PATCH replacing the stored value
  page = await (await get('/info/cookies', cookie)).text();
  const r = await post('/_plain/cookies', { _token: tokenOf(page), action: 'decline-all', next: '/' }, cookie);
  assert.equal(r.status, 303);
  assert.match(r.headers.get('set-cookie'), new RegExp(`^orejime-${ANN.uuid}=`));
  sent = patches();
  assert.equal(sent.length, 2);
  assert.deepEqual(JSON.parse(sent[1].text), [{
    op: 'replace', path: '/metadata/dspace.agreements.cookies/0/value',
    value: '{"authentication":true,"preferences":true,"acknowledgement":true,"correlation-id":false,"google-analytics":false}',
  }]);
  page = await (await get('/info/accessibility', cookie)).text();
  assert.match(page, /&quot;google-analytics&quot;:false/, 'the new choice, not the old metadata');
  // without the form token: refused
  assert.equal((await post('/_plain/cookies', { action: 'accept-all' }, cookie)).status, 403);
});

test('cookies: COOKIE_CONSENT=0 removes link, page and analytics', async () => {
  properties = { [GA]: 'G-TEST123' };
  const off = await startSite({ cookieConsent: false });
  try {
    const page = await (await fetch(`${off.base}/info/accessibility`)).text();
    assert.doesNotMatch(page, /info\/cookies|cookie-consent"/);
    assert.equal((await fetch(`${off.base}/info/cookies`)).status, 404);
  } finally {
    off.server.close();
  }
});

/** A fake element: listeners, children, the few methods consent.js uses. */
function element(props = {}) {
  const listeners = {};
  return {
    dataset: {}, hidden: true, children: [], attributes: {},
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    dispatch(type, event = {}) { (listeners[type] ?? []).forEach((fn) => fn({ preventDefault() { event.prevented = true; }, ...event })); return event; },
    appendChild(child) { this.children.push(child); return child; },
    setAttribute(name, value) { this.attributes[name] = value; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    ...props,
  };
}

/**
 * Runs consent.js against a minimal DOM; returns what it did. `fetch`
 * answers the script's requests: (url, options) -> { ok, status, json(), text() }.
 */
function runScript({ cookie = '', data, fetch: answer = () => { throw new Error('no fetch expected'); }, settings = null }) {
  const added = [];
  const requests = [];
  const update = { hidden: true };
  const form = element({ action: { name: 'action' }, getAttribute: () => '/_plain/cookies', fields: [['next', '/x']], submitted: [] });
  form.requestSubmit = (submitter) => form.submitted.push(submitter?.value);
  const box = element({
    dataset: { settings: '/info/cookies', close: 'Close', ...data },
    querySelector: (selector) => (selector === 'form' ? form : update),
  });
  box.update = update;
  const written = [];
  const errors = [];
  const doc = element({
    getElementById: () => box,
    createElement: (tag) => element({ tag, remove() { this.removed = true; }, showModal() { this.open = true; }, close() { this.open = false; this.dispatch('close'); } }),
    importNode: (node) => node,
    body: { appendChild: (el) => { added.push(el.src ?? el); return el; } },
  });
  Object.defineProperty(doc, 'cookie', { get: () => cookie, set: (v) => written.push(v) });
  const window = {};
  const context = {
    document: doc, window, location: { hostname: 'repo.example.org', href: '' }, URL, URLSearchParams, Date, crypto, Uint8Array,
    FormData: function FormData(f) { return f.fields; },
    DOMParser: function DOMParser() { return { parseFromString: () => ({ getElementById: () => settings }) }; },
    fetch: async (url, options = {}) => { requests.push({ url, ...options }); return answer(url, options); },
    console: { error: (...args) => errors.push(args) },
  };
  vm.runInNewContext(readFileSync(new URL('../plugins/cookies/consent.js', import.meta.url), 'utf8'), context);
  return { box, form, doc, added, written, window, requests, errors, location: context.location };
}

const flush = () => new Promise((r) => setImmediate(r));
const REQUIRED = 'authentication preferences acknowledgement';

test('consent.js: notice until decided; Google Analytics only after consent; cookies removed when declined', () => {
  const data = { apps: `${REQUIRED} google-analytics`, ga: 'G-TEST123', cookie: 'orejime-anonymous' };
  let run = runScript({ data });
  assert.equal(run.box.hidden, false, 'no choice: the notice');
  assert.equal(run.box.update.hidden, true, 'a first visit, not a change');
  assert.equal(run.added.length, 0, 'nothing loaded');
  const all = { authentication: true, preferences: true, acknowledgement: true };
  const cookieOf = (consent) => `orejime-anonymous=${encodeURIComponent(JSON.stringify(consent))}`;
  run = runScript({ data, cookie: cookieOf({ ...all, 'google-analytics': true }) });
  assert.equal(run.box.hidden, true);
  assert.deepEqual(run.added, ['https://www.googletagmanager.com/gtag/js?id=G-TEST123']);
  assert.equal(run.window.dataLayer.length, 2, "gtag('js'), gtag('config')");
  run = runScript({ data, cookie: `${cookieOf({ ...all, 'google-analytics': false })}; _ga=GA1.1.1; _ga_X=1; other=1` });
  assert.equal(run.added.length, 0);
  assert.ok(run.written.includes('_ga=; Max-Age=0; Path=/; Domain=.example.org'));
  assert.ok(run.written.includes('_ga_X=; Max-Age=0; Path=/'));
  assert.ok(!run.written.some((w) => w.startsWith('other=')));
  run = runScript({ data: { apps: `${REQUIRED} google-analytics matomo`, ga: 'G-1', consent: JSON.stringify({ ...all, 'google-analytics': true }) } });
  assert.equal(run.box.hidden, false, 'a new app since the last choice');
  assert.equal(run.box.update.hidden, false, "Orejime's update text");
  run = runScript({ data: { apps: REQUIRED, cookie: 'orejime-anonymous' } });
  assert.equal(run.box.hidden, false, 'only required cookies: asked all the same (Angular)');
  run = runScript({ data: { apps: REQUIRED, cookie: 'orejime-anonymous' }, cookie: cookieOf(all) });
  assert.equal(run.box.hidden, true, 'decided');
  run = runScript({ data: { apps: 'matomo', matomoUrl: 'https://m.example/', matomoSite: '3', consent: '{"matomo":true}' } });
  assert.deepEqual(run.added, ['https://m.example/matomo.js']);
  assert.deepEqual([...run.window._paq.map((c) => c[0])],
    ['setTrackerUrl', 'setSiteId', 'requireConsent', 'setConsentGiven', 'trackPageView', 'enableLinkTracking']);
  assert.deepEqual([...run.window._paq[0]], ['setTrackerUrl', 'https://m.example/matomo.php']);
});

test('consent.js: correlation id kept while accepted (a new one when missing), removed when declined', () => {
  const data = { apps: `${REQUIRED} correlation-id`, cookie: 'orejime-anonymous' };
  const choice = (value) => `orejime-anonymous=${encodeURIComponent(JSON.stringify({ 'correlation-id': value }))}`;
  let run = runScript({ data, cookie: choice(true) });
  assert.equal(run.written.length, 1);
  assert.match(run.written[0], /^CORRELATION-ID=[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}; Path=\/; SameSite=Lax$/);
  run = runScript({ data, cookie: `${choice(true)}; CORRELATION-ID=${CID}` });
  assert.deepEqual(run.written, [], 'the id there is');
  run = runScript({ data, cookie: `${choice(false)}; CORRELATION-ID=${CID}` });
  assert.ok(run.written.includes('CORRELATION-ID=; Max-Age=0; Path=/'));
  run = runScript({ data: { apps: REQUIRED, cookie: 'orejime-anonymous' }, cookie: `${choice(true)}` });
  assert.deepEqual(run.written, [], 'not offered: left alone');
});

test('consent.js: the notice saves in place (JSON), starts what was accepted; falls back to the form post', async () => {
  const data = { apps: `${REQUIRED} google-analytics`, ga: 'G-TEST123', cookie: 'orejime-anonymous' };
  const consent = { authentication: true, preferences: true, acknowledgement: true, 'google-analytics': true };
  let run = runScript({ data, fetch: () => ({ ok: true, status: 200, json: async () => ({ consent }) }) });
  const event = run.form.dispatch('submit', { submitter: { value: 'accept-all' } });
  assert.ok(event.prevented, 'no page load');
  await flush();
  const [request] = run.requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.url, '/_plain/cookies', 'the attribute: form.action is the button named "action"');
  assert.equal(request.headers.Accept, 'application/json');
  assert.equal(String(request.body), 'next=%2Fx&action=accept-all');
  assert.equal(run.box.hidden, true, 'decided: the notice goes');
  assert.deepEqual(run.added, ['https://www.googletagmanager.com/gtag/js?id=G-TEST123'], 'accepted: started at once');

  run = runScript({ data, fetch: () => ({ ok: false, status: 403 }) });
  run.form.dispatch('submit', { submitter: { value: 'decline-all' } });
  await flush();
  assert.deepEqual(run.form.submitted, ['decline-all'], 'posted as without JavaScript');
  assert.equal(run.form.dataset.native, 'true');
  assert.equal(run.errors.length, 1, 'and logged');
  assert.ok(!run.form.dispatch('submit', {}).prevented, 'the second time the browser posts it');
});

test('consent.js: consent withdrawn in place: running trackers told to stop, their cookies removed', async () => {
  const consent = { authentication: true, preferences: true, acknowledgement: true, matomo: false, 'google-analytics': false };
  const run = runScript({
    data: { apps: `${REQUIRED} google-analytics matomo`, ga: 'G-1', matomoUrl: 'https://m.example/', matomoSite: '3',
      consent: JSON.stringify({ ...consent, matomo: true, 'google-analytics': true }) },
    fetch: () => ({ ok: true, status: 200, json: async () => ({ consent }) }),
  });
  run.form.dispatch('submit', { submitter: { value: 'decline-all' } });
  await flush();
  assert.equal(run.window['ga-disable-G-1'], true);
  assert.deepEqual([...run.window._paq.at(-1)], ['forgetConsentGiven']);
});

test('consent.js: "Customize" and the footer link open the settings in a dialog; toggles and Save in place', async () => {
  const inputs = [{ disabled: true, checked: true }, { disabled: false, checked: false }];
  const toggle = element({ dataset: { toggle: 'true' } });
  const dialogForm = element({ action: { name: 'action' }, getAttribute: () => '/_plain/cookies', fields: [['app', 'matomo']] });
  dialogForm.querySelectorAll = (selector) => (selector === 'input[name="app"]:not([disabled])' ? inputs.filter((i) => !i.disabled) : []);
  const settings = element({ id: 'cookie-settings' });
  const data = { apps: `${REQUIRED} matomo`, matomoUrl: 'https://m.example/', matomoSite: '3', cookie: 'orejime-anonymous' };
  const consent = { authentication: true, preferences: true, acknowledgement: true, matomo: true };
  const run = runScript({
    data, settings,
    fetch: (url, options) => (options.method === 'POST'
      ? { ok: true, status: 200, json: async () => ({ consent }) }
      : { ok: true, status: 200, text: async () => '<html>…</html>' }),
  });
  // the dialog's own elements: the fetched #cookie-settings holds the form and the toggles
  run.doc.createElement = ((create) => (tag) => {
    const el = create(tag);
    if (tag === 'dialog') {
      el.querySelector = (selector) => (selector === 'form' ? dialogForm : null);
      el.querySelectorAll = (selector) => (selector === '[data-toggle]' ? [toggle] : []);
    }
    return el;
  })(run.doc.createElement);

  const ignored = run.doc.dispatch('click', { target: { closest: () => ({ pathname: '/info/privacy', href: 'x' }) }, button: 0 });
  assert.ok(!ignored.prevented, 'other links are left alone');
  const ctrl = run.doc.dispatch('click', { target: { closest: () => ({ pathname: '/info/cookies' }) }, button: 0, ctrlKey: true });
  assert.ok(!ctrl.prevented, 'a new tab: the page');
  const click = run.doc.dispatch('click', {
    target: { closest: () => ({ pathname: '/info/cookies', href: 'http://site.example/info/cookies?next=%2Fx' }) }, button: 0,
  });
  assert.ok(click.prevented);
  await flush();
  assert.equal(run.requests[0].url, 'http://site.example/info/cookies?next=%2Fx');
  const dialog = run.added.find((el) => el.tag === 'dialog');
  assert.ok(dialog?.open, 'shown as a modal dialog');
  assert.equal(dialog.attributes['aria-labelledby'], 'cookie-settings-title');
  assert.equal(dialog.children[0].title, 'Close');
  assert.equal(dialog.children[1], settings);

  toggle.dispatch('click');
  assert.deepEqual(inputs.map((i) => i.checked), [true, true], '"Accept all" switches the optional apps on');
  dialogForm.dispatch('submit', { submitter: { value: 'save' } });
  await flush();
  assert.equal(String(run.requests[1].body), 'app=matomo&action=save');
  assert.equal(dialog.open, false, 'saved: closed');
  assert.ok(dialog.removed);
  assert.equal(run.box.hidden, true);
  assert.deepEqual(run.added.filter((el) => typeof el === 'string'), ['https://m.example/matomo.js'], 'Matomo started without a reload');
});

test('consent.js: the settings page cannot be loaded: go to it', async () => {
  const run = runScript({ data: { apps: REQUIRED, cookie: 'orejime-anonymous' }, fetch: () => ({ ok: false, status: 503 }) });
  run.doc.dispatch('click', { target: { closest: () => ({ pathname: '/info/cookies', href: 'http://site.example/info/cookies' }) }, button: 0 });
  await flush();
  assert.equal(run.location.href, 'http://site.example/info/cookies');
  assert.equal(run.errors.length, 1);
});
