// An error no handler catches (here: thrown by an endpoint) answers with the
// site's own error page, not the bare "Internal error" text: 503 with
// Retry-After when DSpace does not answer, 500 otherwise.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
let site;

const refused = () => {
  const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8080'), { code: 'ECONNREFUSED' });
  return new TypeError('fetch failed', { cause });
};

before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  await app.use({
    name: 'test-throwing-endpoints',
    setup(a) {
      a.endpoint('GET', '/_test/backend-down', async () => {
        throw refused();
      });
      a.endpoint('GET', '/_test/bug', async () => {
        throw new Error('boom');
      });
    },
  });
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});

const get = (path, lang = 'en') => fetch(`${site.base}${path}`, { headers: { 'Accept-Language': lang } });

test('DSpace not answering: the site\'s 503 page with Retry-After', async () => {
  const r = await get('/_test/backend-down');
  assert.equal(r.status, 503);
  assert.match(r.headers.get('content-type'), /^text\/html/);
  assert.equal(r.headers.get('retry-after'), '30');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const body = await r.text();
  assert.match(body, /<!doctype html>/i);
  assert.doesNotMatch(body, /^Internal error$/);
});

test('any other uncaught error: the site\'s 500 page, in the visitor\'s language', async () => {
  const r = await get('/_test/bug', 'pl');
  assert.equal(r.status, 500);
  assert.match(r.headers.get('content-type'), /^text\/html/);
  assert.equal(r.headers.get('retry-after'), null);
  const body = await r.text();
  assert.match(body, /<html[^>]* lang="pl"/);
});
