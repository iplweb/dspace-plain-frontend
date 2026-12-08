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
  choices, consentCookie, consentOf, consentOperations, offeredApps, parseConsent,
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
  assert.deepEqual(apps.map((a) => a.name), ['authentication', 'preferences', 'acknowledgement', 'google-analytics']);
  assert.deepEqual(choices(apps, 'none'), { authentication: true, preferences: true, acknowledgement: true, 'google-analytics': false });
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

test('cookies: nothing configured: footer link and settings page, no notice, no script', async () => {
  const page = await (await get('/info/accessibility')).text();
  assert.match(page, /<a href="\/info\/cookies\?next=%2Finfo%2Faccessibility">Cookie settings<\/a>/);
  assert.doesNotMatch(page, /id="cookie-consent"/);
  assert.doesNotMatch(page, /cookie-consent\.[^"]*\.js/);
  const settings = await (await get('/info/cookies')).text();
  assert.match(settings, /<h1>Information that we collect<\/h1>/);
  assert.match(settings, /value="authentication" checked disabled/);
  assert.match(settings, /there is nothing to choose/);
  assert.doesNotMatch(settings, /value="accept-all"/);
});

test('cookies: Google Analytics configured: one cached page for everybody, CSP, choice saved in the cookie', async () => {
  properties = { [GA]: 'G-TEST123' };
  const first = await get('/info/accessibility');
  const page = await first.text();
  assert.match(page, /<div id="cookie-consent" class="cookie-consent" role="region" aria-label="Cookie settings" hidden data-apps="google-analytics" data-ga="G-TEST123" data-cookie="orejime-anonymous">/);
  assert.match(page, /We collect and process your personal information for the following purposes: Functional, Statistical/);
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
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, /^orejime-anonymous=[^;]+; Path=\/; Max-Age=31536000; SameSite=Lax$/);
  const value = decodeURIComponent(cookie.split(';')[0].split('=')[1]);
  assert.deepEqual(JSON.parse(value), { authentication: true, preferences: true, acknowledgement: true, 'google-analytics': true });

  r = await post('/_plain/cookies', { action: 'save', next: '//evil.example' });
  assert.equal(r.headers.get('location'), '/info/cookies', 'only local redirects');
  assert.match(decodeURIComponent(r.headers.get('set-cookie')), /"google-analytics":false/);

  const settings = await (await get('/info/cookies?next=/x', cookie.split(';')[0])).text();
  assert.match(settings, /value="google-analytics" checked>/);
  assert.match(settings, /<input type="hidden" name="next" value="\/x">/);
  assert.match(settings, /value="decline-all"/);
  assert.equal(patches().length, 0, 'anonymous: no REST writes');
});

test('cookies: Matomo (matomo.enabled) and the visitor id on downloads', async () => {
  properties = { 'matomo.enabled': 'true', 'matomo.request.siteid': '3', 'matomo.tracker.url': 'http://matomo.example:8081' };
  const r = await get('/info/accessibility');
  const page = await r.text();
  assert.match(page, /data-apps="matomo" data-matomo-url="http:\/\/matomo.example:8081\/" data-matomo-site="3"/);
  assert.match(r.headers.get('content-security-policy'), /connect-src 'self' [^;]*http:\/\/matomo.example:8081/);
  properties['matomo.enabled'] = 'false';
  site.app.pageCache.clear?.();
  assert.doesNotMatch(await (await get('/info/privacy')).text(), /id="cookie-consent"/);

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
    value: '{"authentication":true,"preferences":true,"acknowledgement":true,"google-analytics":false}',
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

/** Runs consent.js against a minimal DOM; returns what it did. */
function runScript({ cookie = '', data }) {
  const added = [];
  const box = {
    dataset: data, hidden: true,
    update: { hidden: true },
    querySelector() { return this.update; },
  };
  const written = [];
  const document = {
    get cookie() { return cookie; },
    set cookie(v) { written.push(v); },
    getElementById: () => box,
    createElement: () => ({}),
    body: { appendChild: (el) => added.push(el.src) },
    addEventListener() {},
  };
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../plugins/cookies/consent.js', import.meta.url), 'utf8'),
    { document, window, location: { hostname: 'repo.example.org' }, URL, Date });
  return { box, added, written, window };
}

test('consent.js: notice until decided; Google Analytics only after consent; cookies removed when declined', () => {
  const data = { apps: 'google-analytics', ga: 'G-TEST123', cookie: 'orejime-anonymous' };
  let run = runScript({ data });
  assert.equal(run.box.hidden, false, 'no choice: the notice');
  assert.equal(run.added.length, 0, 'nothing loaded');
  run = runScript({ data, cookie: 'orejime-anonymous=%7B%22google-analytics%22%3Atrue%7D' });
  assert.equal(run.box.hidden, true);
  assert.deepEqual(run.added, ['https://www.googletagmanager.com/gtag/js?id=G-TEST123']);
  assert.equal(run.window.dataLayer.length, 2, "gtag('js'), gtag('config')");
  run = runScript({ data, cookie: 'orejime-anonymous=%7B%22google-analytics%22%3Afalse%7D; _ga=GA1.1.1; _ga_X=1; other=1' });
  assert.equal(run.added.length, 0);
  assert.ok(run.written.includes('_ga=; Max-Age=0; Path=/; Domain=.example.org'));
  assert.ok(run.written.includes('_ga_X=; Max-Age=0; Path=/'));
  assert.ok(!run.written.some((w) => w.startsWith('other=')));
  run = runScript({ data: { apps: 'google-analytics matomo', ga: 'G-1', consent: '{"google-analytics":true}' } });
  assert.equal(run.box.hidden, false, 'a new app since the last choice');
  assert.equal(run.box.update.hidden, false, "Orejime's update text");
  run = runScript({ data: { apps: 'matomo', matomoUrl: 'https://m.example/', matomoSite: '3', consent: '{"matomo":true}' } });
  assert.deepEqual(run.added, ['https://m.example/matomo.js']);
  assert.deepEqual([...run.window._paq[0]], ['setTrackerUrl', 'https://m.example/matomo.php']);
});
