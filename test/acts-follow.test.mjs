// iplweb-follow (docs/parity-iplweb.md I3): the port of dspace-iplweb's
// follow.model.ts, feed autodiscovery on community, collection and search
// pages, the menu for visitors and logged-in users, and the subscription form
// (the REST calls of Angular's SubscriptionModalComponent).

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  emailState, FOLLOW_DEFAULTS, feedLinks, feedUrl, followSettings, returnPath, serviceEnabled, settingsFromEnv,
  subscriptionBody,
} from '../contrib/plugins/iplweb-follow/model.mjs';
import { actsSite } from './helpers/acts-site.mjs';
import { ANN, PASSWORD } from './helpers/fake-dspace.mjs';

const UUID = '0b9d7e5a-1c2d-4e3f-8a9b-0c1d2e3f4a5b';
const COMMUNITY = '77777777-7777-7777-7777-777777777777';
const COLLECTION = '88888888-8888-8888-8888-888888888888';
const FEED = (format, scope) => `https://repo.example/server/opensearch/search?format=${format}&amp;scope=${scope}&amp;sort=dc.date.accessioned&amp;sort_direction=DESC&amp;query=*`;

describe('follow.model.ts', () => {
  it('settings', () => {
    assert.deepEqual(followSettings(undefined), { enabled: true, rssIcon: false });
    assert.deepEqual(followSettings({ follow: null }), FOLLOW_DEFAULTS);
    assert.deepEqual(followSettings({ follow: { enabled: 'false', rssIcon: ' TRUE ' } }), { enabled: false, rssIcon: true });
    assert.deepEqual(followSettings({ follow: { enabled: 'yes please', rssIcon: 1 } }), FOLLOW_DEFAULTS);
    assert.deepEqual(settingsFromEnv({ DSPACE_FOLLOW_ENABLED: 'false' }), { enabled: false, rssIcon: false });
    assert.equal(serviceEnabled([' True']), true);
    assert.equal(serviceEnabled(['false']), false);
    assert.equal(serviceEnabled(undefined), false);
  });
  it('feed addresses and head links', () => {
    assert.equal(feedUrl('https://repo.example/server', 'opensearch/search', UUID),
      `https://repo.example/server/opensearch/search?format=rss&scope=${UUID}&sort=dc.date.accessioned&sort_direction=DESC&query=*`);
    assert.match(feedUrl('https://repo.example/server/', '/opensearch/search/', undefined, 'atom'),
      /^https:\/\/repo\.example\/server\/opensearch\/search\?format=atom&sort=/);
    assert.match(feedUrl('https://r/server', 'opensearch/search', 'a b&c'), /scope=a%20b%26c&/);
    assert.equal(feedUrl(undefined, 'opensearch/search', UUID), undefined);
    assert.equal(feedUrl('https://r/server', '', UUID), undefined);
    assert.deepEqual(feedLinks('Articles', 'https://r/rss', 'https://r/atom'), [
      { rel: 'alternate', type: 'application/rss+xml', title: 'Articles (RSS)', href: 'https://r/rss' },
      { rel: 'alternate', type: 'application/atom+xml', title: 'Articles (Atom)', href: 'https://r/atom' },
    ]);
    assert.equal(feedLinks('  ', 'https://r/rss', undefined)[0].title, 'RSS');
    assert.deepEqual(feedLinks('A', undefined, undefined), []);
  });
  it('menu state, return path, subscription body', () => {
    assert.equal(emailState(undefined), 'loading');
    assert.equal(emailState(false), 'anonymous');
    assert.equal(emailState(true), 'loading');
    assert.equal(emailState(true, true), 'loading');
    assert.equal(emailState(true, false), 'unavailable');
    assert.equal(emailState(true, true, false), 'subscribe');
    assert.equal(emailState(true, true, true), 'manage');
    assert.equal(returnPath('/collections/x?cp.page=2#top'), '/collections/x?cp.page=2');
    assert.equal(returnPath('//evil.example/x'), '/');
    assert.equal(returnPath('https://evil.example/x'), '/');
    assert.equal(returnPath(undefined), '/');
    assert.deepEqual(subscriptionBody(null, ['M', 'D']), {
      id: null, subscriptionType: 'content',
      subscriptionParameterList: [{ name: 'frequency', value: 'D' }, { name: 'frequency', value: 'M' }],
    });
  });
});

/** A fake DSpace with a community, a collection, the OpenSearch settings and subscriptions. */
function backend(dspace, o = {}) {
  const state = { opensearch: o.opensearch ?? 'true', canSubscribe: true, subscriptions: [] };
  dspace.on('GET /api/config/properties/websvc.opensearch.enable', () => ({ json: { values: [state.opensearch] } }));
  dspace.on('GET /api/config/properties/websvc.opensearch.svccontext', () => ({ json: { values: ['opensearch/search'] } }));
  dspace.on(`GET /api/core/communities/${COMMUNITY}`, () => ({ json: { uuid: COMMUNITY, type: 'community', name: 'Faculty & Co', metadata: {} } }));
  dspace.on(`GET /api/core/collections/${COLLECTION}`, () => ({ json: { uuid: COLLECTION, type: 'collection', name: 'Theses', metadata: {} } }));
  dspace.on('GET /api/authz/authorizations/search/object', (req, r) => {
    const granted = r.user && state.canSubscribe && r.query.get('feature') === 'canSubscribeDso'
      && /\/api\/core\/(communities|collections)\//.test(r.query.get('uri'));
    return { json: { _embedded: { authorizations: granted ? [{ id: 'x_canSubscribeDso_y', _embedded: { feature: { id: 'canSubscribeDso' } } }] : [] }, page: { totalElements: granted ? 1 : 0 } } };
  });
  dspace.on('GET /api/core/subscriptions/search/findByEPersonAndDso', () => ({
    json: { _embedded: { subscriptions: state.subscriptions }, page: { totalElements: state.subscriptions.length } },
  }));
  dspace.on('POST /api/core/subscriptions', (req, r) => {
    const body = r.json();
    state.subscriptions = [{ ...body, id: 9 }];
    return { status: 201, json: { ...body, id: 9 } };
  });
  dspace.on('PUT /api/core/subscriptions/9', (req, r) => {
    state.subscriptions = [r.json()];
    return { json: r.json() };
  });
  return state;
}

describe('follow on pages', () => {
  let site;
  let state;
  before(async () => {
    site = await actsSite(['../../contrib/plugins/iplweb-follow/index.mjs']);
    state = backend(site.dspace);
  });
  after(() => site.close());
  beforeEach(() => {
    state.canSubscribe = true;
    state.subscriptions = [];
    site.dspace.state.features = new Set();
    site.dspace.state.requests.length = 0;
  });

  async function login() {
    const r = await fetch(`${site.base}/login`, {
      method: 'POST', redirect: 'manual', headers: { Origin: site.base },
      body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
    });
    assert.equal(r.status, 303);
    return r.headers.get('set-cookie').split(';')[0];
  }

  it('community page, visitor: feed links in the head (instead of the search tab\'s Atom link), menu with login', async () => {
    const page = await (await site.get(`/communities/${COMMUNITY}`)).text();
    const head = page.slice(0, page.indexOf('</head>'));
    assert.ok(head.includes(`<link rel="alternate" type="application/rss+xml" title="Faculty &amp; Co (RSS)" href="${FEED('rss', COMMUNITY)}">`), head);
    assert.ok(head.includes(`<link rel="alternate" type="application/atom+xml" title="Faculty &amp; Co (Atom)" href="${FEED('atom', COMMUNITY)}">`));
    assert.equal((head.match(/rel="alternate"/g) ?? []).length, 2, 'the search tab\'s own Atom link is gone');
    assert.match(head, /<style>\.search-head a\.rss\{display:none\}<\/style>/);
    assert.match(page, /<details class="iplweb-follow" data-iplweb-follow>/);
    assert.match(page, /Log in to get an e-mail about new items here: daily, weekly or monthly\./);
    assert.match(page, /href="\/login\?next=%2Fcommunities%2F77777777-7777-7777-7777-777777777777"/);
    assert.ok(page.includes(`readonly value="${FEED('rss', COMMUNITY)}"`), 'the address to copy without JavaScript');
    assert.match(page, /data-follow-copy hidden/);
    assert.doesNotMatch(page, /iplweb-follow-admin/);
    assert.equal(site.dspace.state.requests.filter((r) => r.path.includes('subscriptions') || r.query.get('feature') === 'canSubscribeDso').length, 0,
      'no subscription or authorization requests for visitors');
  });

  it('collection tabs too; Polish', async () => {
    const page = await (await site.get(`/collections/${COLLECTION}/browse/title`, { 'Accept-Language': 'pl' })).text();
    assert.ok(page.includes(`title="Theses (RSS)" href="${FEED('rss', COLLECTION)}"`));
    assert.match(page, /<span class="iplweb-follow-text">Obserwuj<\/span>/);
    assert.match(page, /Kopiuj adres kanału RSS/);
  });

  it('search page: RSS twin of the Atom link and the OpenSearch description', async () => {
    const page = await (await site.get('/search?query=x')).text();
    assert.match(page, /<link rel="alternate" type="application\/atom\+xml" title="[^"]+" href="\/opensearch\/search\?format=atom&amp;query=x">/);
    assert.match(page, /<link rel="alternate" type="application\/rss\+xml" title="Sitewide RSS feed" href="\/opensearch\/search\?format=rss&amp;query=x">/);
    assert.match(page, /<link rel="search" type="application\/opensearchdescription\+xml" title="T" href="\/opensearch\/service">/);
    assert.doesNotMatch(page, /data-iplweb-follow/);
  });

  it('logged in, not subscribed: "E-mail me about new items"; administrators get the reminder', async () => {
    const cookie = await login();
    site.dspace.state.features = new Set(['administratorOf']);
    const page = await (await site.get(`/communities/${COMMUNITY}`, { Cookie: cookie })).text();
    assert.match(page, /<a class="iplweb-follow-item" href="\/communities\/77777777-7777-7777-7777-777777777777\/follow" data-test="iplweb-follow-subscribe">[^]*E-mail me about new items/);
    assert.match(page, /data-test="iplweb-follow-admin-hint">Administrators: /);
    const find = site.dspace.state.requests.find((r) => r.path === '/api/core/subscriptions/search/findByEPersonAndDso');
    assert.equal(find.query.toString(), `resource=${COMMUNITY}&eperson_id=${ANN.uuid}`);
  });

  it('logged in, subscribed: "Change notifications"; not allowed: unavailable', async () => {
    const cookie = await login();
    state.subscriptions = [{ id: 9, subscriptionType: 'content', subscriptionParameterList: [{ name: 'frequency', value: 'W' }] }];
    let page = await (await site.get(`/collections/${COLLECTION}`, { Cookie: cookie })).text();
    assert.match(page, /You get e-mails about new items here\./);
    assert.match(page, /Change notifications/);
    state.canSubscribe = false;
    page = await (await site.get(`/collections/${COLLECTION}`, { Cookie: cookie })).text();
    assert.match(page, /E-mail notifications are not available here for your account\./);
  });

  it('subscription form: create (POST) as Angular, then change (PUT), at least one frequency', async () => {
    const cookie = await login();
    const form = await (await site.get(`/communities/${COMMUNITY}/follow`, { Cookie: cookie })).text();
    assert.match(form, /<legend>Content:<\/legend>/);
    assert.match(form, /name="frequency\.D"/);
    const token = /name="_token" value="([^"]+)"/.exec(form)[1];
    const post = (fields) => fetch(`${site.base}/communities/${COMMUNITY}/follow`, {
      method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: new URLSearchParams({ _token: token, ...fields }),
    });

    let r = await post({});
    assert.equal(r.status, 422);
    assert.match(await r.text(), /ui-errors/);

    r = await post({ 'frequency.M': 'on', 'frequency.D': 'on' });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get('location'), `/communities/${COMMUNITY}`);
    const created = site.dspace.state.requests.find((x) => x.method === 'POST' && x.path === '/api/core/subscriptions');
    assert.equal(created.query.toString(), `resource=${COMMUNITY}&eperson_id=${ANN.uuid}`);
    assert.deepEqual(JSON.parse(created.text), {
      id: null, subscriptionType: 'content',
      subscriptionParameterList: [{ name: 'frequency', value: 'D' }, { name: 'frequency', value: 'M' }],
    });
    const back = await (await site.get(`/communities/${COMMUNITY}`, { Cookie: cookie })).text();
    assert.match(back, /class="flash flash-success"/);

    const again = await (await site.get(`/communities/${COMMUNITY}/follow`, { Cookie: cookie })).text();
    assert.match(again, /name="frequency\.D"[^>]*checked/);
    assert.match(again, /subscriptions|Subscriptions/);
    r = await post({ 'frequency.W': 'on' });
    assert.equal(r.status, 303);
    const updated = site.dspace.state.requests.find((x) => x.method === 'PUT');
    assert.equal(updated.path, '/api/core/subscriptions/9');
    assert.equal(updated.query.toString(), `resource=${COMMUNITY}&eperson_id=${ANN.uuid}`);
    assert.deepEqual(JSON.parse(updated.text), { id: 9, subscriptionType: 'content', subscriptionParameterList: [{ name: 'frequency', value: 'W' }] });
  });

  it('subscription form: login first, forbidden without canSubscribeDso', async () => {
    const r = await site.get(`/communities/${COMMUNITY}/follow`);
    assert.equal(r.status, 303);
    assert.match(r.headers.get('location'), /^\/login\?next=/);
    const cookie = await login();
    state.canSubscribe = false;
    assert.equal((await site.get(`/communities/${COMMUNITY}/follow`, { Cookie: cookie })).status, 403);
  });
});

describe('follow switched off, feed service off', () => {
  it('follow.enabled false: no menu, feed links stay', async () => {
    const site = await actsSite(['../../contrib/plugins/iplweb-follow/index.mjs'], { follow: { enabled: false } });
    backend(site.dspace);
    const page = await (await site.get(`/communities/${COMMUNITY}`)).text();
    await site.close();
    assert.doesNotMatch(page, /data-iplweb-follow/);
    assert.ok(page.includes(`title="Faculty &amp; Co (RSS)"`));
  });
  it('websvc.opensearch.enable false: no feeds, no RSS part; rssIcon true shows the icon', async () => {
    const site = await actsSite(['../../contrib/plugins/iplweb-follow/index.mjs'], { follow: { rssIcon: true } });
    backend(site.dspace, { opensearch: 'false' });
    const page = await (await site.get(`/communities/${COMMUNITY}`)).text();
    await site.close();
    assert.doesNotMatch(page, /rel="alternate"|data-follow-copy|<style>\.search-head/);
    assert.match(page, /data-iplweb-follow/);
  });
});
