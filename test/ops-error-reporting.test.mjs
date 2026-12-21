// Error reporting (plugins/iplweb-error-reporting) against a fake Sentry
// envelope endpoint and a fake DSpace: scrubbing, envelopes, render.error,
// endpoint errors, browser reports (origin, rate limit, sampling, filters).

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { html } from '../src/core/html.mjs';
import { createServer } from '../src/core/server.mjs';
import { proxy } from '../plugins/common/rest.mjs';
import errorReporting, { createLimiter, createReporter } from '../contrib/plugins/iplweb-error-reporting/index.mjs';
import {
  createRepeatFilter, isIgnored, scrubEvent, scrubQuery, scrubText, scrubUrl,
} from '../contrib/plugins/iplweb-error-reporting/scrub.mjs';
import {
  envelope, errorReportingSettings, exceptionValues, parseDsn, parseStack,
} from '../contrib/plugins/iplweb-error-reporting/sentry.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

// A fake Sentry/GlitchTip envelope endpoint: records every envelope POSTed
// to /api/<project>/envelope/; respond(fn) changes the answer (e.g. 429).
async function fakeSentry() {
  const received = [];
  let respond = () => ({ status: 200 });
  const waiters = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    const lines = text.split('\n');
    const record = {
      method: req.method,
      path: req.url,
      headers: req.headers,
      text,
      envelope: JSON.parse(lines[0]),
      item: JSON.parse(lines[1]),
      event: JSON.parse(lines[2]),
    };
    received.push(record);
    const answer = respond(record);
    res.writeHead(answer.status, { 'Content-Type': 'application/json', ...answer.headers });
    res.end(JSON.stringify({ id: record.event.event_id }));
    for (const waiter of waiters.splice(0)) {
      waiter();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    received,
    dsn: `http://publickey123@127.0.0.1:${port}/7`,
    respond(fn) {
      respond = fn;
    },
    /** Resolves when `count` envelopes have arrived (or after timeoutMs). */
    async waitFor(count, timeoutMs = 2000) {
      const deadline = Date.now() + timeoutMs;
      while (received.length < count && Date.now() < deadline) {
        await new Promise((r) => {
          waiters.push(r);
          setTimeout(r, 50);
        });
      }
      return received.length >= count;
    },
    close: () => new Promise((r) => {
      server.closeAllConnections();
      server.close(r);
    }),
  };
}

let dspace;
let sentry;
before(async () => {
  dspace = await fakeDSpace();
  sentry = await fakeSentry();
});
after(async () => {
  await dspace.close();
  await sentry.close();
});

async function startSite({ env = {}, options = {}, setup = () => {} } = {}) {
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 60000, inlineCss: true, pageSize: 10, plugins: [],
    errorReporting: {
      settings: errorReportingSettings({ SENTRY_DSN: sentry.dsn, SENTRY_ENVIRONMENT: 'test', ...env }),
      processHandlers: false,
      ...options,
    },
  };
  const app = createApp(config);
  await app.use(new URL('../src/layout/index.mjs', import.meta.url).href);
  await setup(app);
  await app.use(errorReporting);
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app, base, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}

// ---- scrubbing (same rules as dspace-iplweb's error-reporting.model.ts) ----

test('scrubText: e-mails, IPs, bearer tokens, JWTs, secret assignments', () => {
  assert.equal(scrubText('user ann@example.org from 10.1.2.3'), 'user [email] from [ip]');
  assert.equal(scrubText('Authorization: Bearer abcdefgh12345678'), 'Authorization: Bearer [redacted]');
  assert.equal(scrubText('jwt eyJhbGciOi.eyJzdWIiOiIx.sig'), 'jwt [jwt]');
  assert.equal(scrubText('password=hunter2&x=1'), 'password=[redacted]&x=1');
  assert.equal(scrubText('{"token":"abc","ok":"1"}'), '{"token":"[redacted]","ok":"1"}');
  assert.equal(scrubText('plain_session=w1.abcdef; plain_lang=pl'), 'plain_session=[redacted]; plain_lang=pl');
  assert.equal(scrubText('_token=xyz'), '_token=[redacted]');
});

test('scrubUrl / scrubQuery: user info, fragments, secret params, token paths', () => {
  assert.equal(scrubUrl('https://u:p@x.org/a?token=1&q=ok#frag'), 'https://x.org/a?token=[redacted]&q=ok');
  assert.equal(scrubUrl('/register/abc123?email=a%40b.pl'), '/register/[redacted]?email=[redacted]');
  assert.equal(scrubUrl('/request-a-copy/t0k3n'), '/request-a-copy/[redacted]');
  assert.equal(scrubQuery('authentication-token=x&page=2&code=9'), 'authentication-token=[redacted]&page=2&code=[redacted]');
  assert.equal(scrubQuery('%E0%A4%A=1'), '%E0%A4%A=1', 'malformed escapes are kept');
});

test('scrubEvent: drops user, cookies, bodies and private headers; noise is dropped', () => {
  const event = scrubEvent({
    message: 'failed for ann@example.org',
    user: { email: 'ann@example.org' },
    request: {
      url: 'http://x/items/1?token=abc', cookies: 'a=b', data: 'password=x', query_string: 'token=abc&page=1',
      headers: { Cookie: 'plain_session=w0.x', Authorization: 'Bearer x', 'User-Agent': 'UA', 'X-Forwarded-For': '1.2.3.4', Referer: 'http://x/?token=1' },
    },
    breadcrumbs: [{ message: 'GET http://x/?token=1 for ann@example.org', data: { url: 'http://x/?code=1' } }],
    tags: { who: 'ann@example.org' },
  });
  assert.equal(event.message, 'failed for [email]');
  assert.equal(event.user, undefined);
  assert.deepEqual(event.request, {
    url: 'http://x/items/1?token=[redacted]', query_string: 'token=[redacted]&page=1', headers: { 'User-Agent': 'UA' },
  });
  assert.equal(event.breadcrumbs[0].message, 'GET http://x/?token=[redacted] for [email]');
  assert.equal(event.breadcrumbs[0].data.url, 'http://x/?code=[redacted]');
  assert.equal(event.tags.who, '[email]');
  assert.equal(scrubEvent({ message: 'x' }, { originalException: { status: 404 } }), null);
  assert.equal(scrubEvent({ message: 'x' }, { originalException: { status: 500 } })?.message, 'x');
});

test('filters: ignored messages, extension frames, repeats within a minute', () => {
  assert.ok(isIgnored({ exception: { values: [{ type: 'Error', value: 'ResizeObserver loop limit exceeded' }] } }));
  assert.ok(isIgnored({
    exception: { values: [{ type: 'TypeError', value: 'x', stacktrace: { frames: [{ abs_path: 'chrome-extension://abc/x.js' }] } }] },
  }));
  assert.ok(!isIgnored({ exception: { values: [{ type: 'TypeError', value: 'x is undefined' }] } }));
  let now = 0;
  const isNew = createRepeatFilter(60000, 2, () => now);
  const e = (v) => ({ exception: { values: [{ type: 'Error', value: v }] } });
  assert.ok(isNew(e('a')));
  assert.ok(!isNew(e('a')));
  now = 60000;
  assert.ok(isNew(e('a')), 'again after a minute');
  const limit = createLimiter(2, 60000, 10, () => now);
  assert.deepEqual([limit('ip'), limit('ip'), limit('ip'), limit('other')], [true, true, false, true]);
});

// ---- protocol ----------------------------------------------------------------

test('DSN, settings, envelope, stack frames', () => {
  assert.deepEqual(parseDsn('https://key@glitchtip.example.org/sub/12'), {
    publicKey: 'key', projectId: '12', origin: 'https://glitchtip.example.org',
    envelopeUrl: 'https://glitchtip.example.org/sub/api/12/envelope/',
  });
  assert.equal(parseDsn('https://glitchtip.example.org/12'), null, 'no key');
  assert.equal(parseDsn('not a url'), null);
  assert.equal(errorReportingSettings({}).dsn, '');
  assert.equal(errorReportingSettings({ SENTRY_DSN: 'off' }).dsn, '');
  assert.equal(errorReportingSettings({ SENTRY_DSN: 'https://k@h/1', SENTRY_DSN_FRONTEND: 'none' }).dsn, '');
  const bad = errorReportingSettings({ SENTRY_DSN: 'nonsense' });
  assert.equal(bad.dsn, '');
  assert.equal(bad.problems.length, 1);
  const settings = errorReportingSettings({
    SENTRY_DSN: 'https://k@h/1', PUBLIC_URL: 'https://repo.example.org/', SENTRY_BROWSER_SAMPLE_RATE: '0.25',
  });
  assert.equal(settings.serverName, 'repo.example.org');
  assert.match(settings.release, /^dspace-plain-frontend@\d+\.\d+\.\d+/);
  assert.equal(settings.browserSampleRate, 0.25);
  assert.equal(errorReportingSettings({ SENTRY_DSN: 'https://k@h/1', SENTRY_RELEASE: 'r1' }).release, 'r1');

  const text = envelope({ event_id: 'a'.repeat(32), message: 'zażółć' }, 'https://k@h/1').split('\n');
  assert.deepEqual(JSON.parse(text[0]).event_id, 'a'.repeat(32));
  assert.deepEqual(JSON.parse(text[1]), { type: 'event', length: Buffer.byteLength(text[2]) });

  const v8 = parseStack('TypeError: x\n    at render (file:///app/plugins/x.mjs:10:5)\n    at async Promise.all (index 0)\n    at file:///app/src/main.mjs:3:1');
  assert.equal(v8.length, 3);
  assert.deepEqual(v8[2], { function: 'render', abs_path: 'file:///app/plugins/x.mjs', lineno: 10, colno: 5, filename: '/app/plugins/x.mjs', in_app: true });
  assert.equal(v8[0].lineno, 3, 'oldest call first');
  const gecko = parseStack('go@https://x.org/_plain/app.js:1:200\n@https://x.org/a.js:2:3');
  assert.deepEqual(gecko.map((f) => [f.function, f.lineno]), [['?', 2], ['go', 1]]);
  const values = exceptionValues(new Error('outer', { cause: new RangeError('inner') }));
  assert.deepEqual(values.map((v) => v.type), ['RangeError', 'Error'], 'cause first, the error itself last');
});

test('transport: pauses after HTTP 429 from the server', async () => {
  const calls = [];
  const reporter = createReporter({
    settings: errorReportingSettings({ SENTRY_DSN: 'https://k@sentry.invalid/1' }),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response('', { status: 429, headers: { 'X-Sentry-Rate-Limits': '60:error:organization' } });
    },
  });
  reporter.captureException(new Error('first'));
  await reporter.flush(1000);
  reporter.captureException(new Error('second'));
  await reporter.flush(1000);
  assert.equal(calls.length, 1, 'the second event is not sent while paused');
  assert.equal(calls[0].url, 'https://sentry.invalid/api/1/envelope/');
  assert.match(calls[0].init.headers['X-Sentry-Auth'], /sentry_key=k,/);
  assert.equal(reporter.transport.stats.dropped, 2);
});

// ---- the plugin in a site ---------------------------------------------------------

test('off without a DSN: nothing registered, the bundle unchanged', async () => {
  const site = await startSite({ env: { SENTRY_DSN: '' } });
  try {
    assert.equal(site.app.errorReporter, undefined);
    assert.doesNotMatch(site.app.bundle().js, /_plain\/errors/);
    const r = await fetch(`${site.base}/_plain/errors`, { method: 'POST', body: '{}' });
    assert.equal(r.status, 405);
  } finally {
    await site.close();
  }
});

test('a failing page and a failing endpoint are reported, scrubbed, once a minute', async () => {
  sentry.received.length = 0;
  const site = await startSite({
    setup(app) {
      app.route('/boom', () => {
        throw new Error('render failed for ann@example.org with token=abc123');
      });
      app.route('/fine', () => ({ title: 'ok', body: html`<p>ok</p>` }));
      app.endpoint('GET', '/_test/endpoint', () => {
        throw new TypeError('endpoint broke');
      });
    },
  });
  try {
    const page = await fetch(`${site.base}/boom?authentication-token=secret1&page=2`, {
      headers: { Cookie: 'plain_session=w0.abc; plain_lang=en', 'User-Agent': 'TestUA', Authorization: 'Bearer abcdefghijk' },
    });
    assert.equal(page.status, 500);
    assert.ok(await sentry.waitFor(1));
    const { path, headers, envelope: head, item, event } = sentry.received[0];
    assert.equal(path, '/api/7/envelope/');
    assert.equal(headers['content-type'], 'application/x-sentry-envelope');
    assert.match(headers['x-sentry-auth'], /^Sentry sentry_version=7, sentry_key=publickey123, sentry_client=dspace-plain-frontend/);
    assert.equal(head.event_id, event.event_id);
    assert.equal(item.type, 'event');
    assert.match(event.event_id, /^[0-9a-f]{32}$/);
    assert.equal(event.environment, 'test');
    assert.match(event.release, /^dspace-plain-frontend@/);
    assert.equal(event.platform, 'node');
    assert.equal(event.level, 'error');
    assert.deepEqual(event.tags, { component: 'ssr', 'http.status': '500', logged_in: 'no' });
    assert.equal(event.transaction, '/boom');
    const exception = event.exception.values.at(-1);
    assert.equal(exception.type, 'Error');
    assert.equal(exception.value, 'render failed for [email] with token=[redacted]');
    assert.ok(exception.stacktrace.frames.some((f) => f.in_app && /test\/ops-error-reporting/.test(f.filename)));
    assert.match(event.request.url, /^http:\/\/\[ip\]:\d+\/boom$/, 'IP addresses are scrubbed, also in host names');
    assert.equal(event.request.query_string, 'authentication-token=[redacted]&page=2');
    assert.deepEqual(Object.keys(event.request.headers).sort(), ['accept-language', 'host', 'user-agent']);
    assert.doesNotMatch(JSON.stringify(event), /plain_session|abcdefghijk|secret1|ann@example/);

    await fetch(`${site.base}/boom`);
    assert.equal((await fetch(`${site.base}/fine`)).status, 200);
    await site.app.errorReporter.flush(1000);
    assert.equal(sentry.received.length, 1, 'the same error again within a minute is not sent; 200 pages never');

    const endpoint = await fetch(`${site.base}/_test/endpoint`);
    assert.equal(endpoint.status, 500);
    assert.ok(await sentry.waitFor(2));
    assert.equal(sentry.received[1].event.exception.values.at(-1).value, 'endpoint broke');
    assert.equal(sentry.received[1].event.transaction, '/_test/endpoint');
  } finally {
    await site.close();
  }
});

test('REST API down: reported as a warning with status 503', async () => {
  sentry.received.length = 0;
  const down = await fakeDSpace();
  await down.close(); // a port nothing listens on
  const site = await startSite({
    setup(app) {
      app.config.rest = down.rest;
      app.route('/needs-rest', async (ctx) => {
        await ctx.api.get('/api/core/items/x');
        return { title: 'x', body: '' };
      });
    },
  });
  try {
    assert.equal((await fetch(`${site.base}/needs-rest`)).status, 503);
    assert.ok(await sentry.waitFor(1));
    assert.equal(sentry.received[0].event.level, 'warning');
    assert.equal(sentry.received[0].event.tags['http.status'], '503');
  } finally {
    await site.close();
  }
});

// A backend serving a large file slowly: the first chunk at once, the rest
// later; breakOff() ends every transfer in progress without finishing it.
async function slowFileBackend() {
  const open = new Set();
  const started = [];
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': String(10 * 1024 * 1024) });
    res.write(Buffer.alloc(64 * 1024));
    open.add(res);
    res.on('close', () => open.delete(res));
    for (const waiter of started.splice(0)) {
      waiter();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    open,
    started: () => new Promise((r) => started.push(r)),
    breakOff: () => open.forEach((res) => res.socket.destroy()),
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}

async function untilClosed(set, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (set.size && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 20));
  }
  return set.size === 0;
}

test('a download the visitor breaks off is not an error; one the backend breaks off is, grouped by endpoint', async () => {
  sentry.received.length = 0;
  const backend = await slowFileBackend();
  const errors = [];
  const site = await startSite({
    setup(app) {
      app.endpoint('GET', '/_test/files/*', (req, res, ctx) => proxy(req, res, `${backend.url}${ctx.url.pathname}`));
    },
  });
  const consoleError = console.error;
  console.error = (...args) => errors.push(args.map(String).join(' '));
  try {
    // the visitor goes away after the first bytes (as on repozytorium.apoz.edu.pl,
    // GlitchTip "Error: aborted", one issue per file UUID)
    const visitor = new AbortController();
    const started = backend.started();
    const download = await fetch(`${site.base}/_test/files/7db0b691-a674-477f-a13e-00afd09b8126/download`, { signal: visitor.signal });
    assert.equal(download.status, 200);
    await started;
    await download.body.getReader().read();
    visitor.abort();
    assert.ok(await untilClosed(backend.open), 'the backend transfer is dropped');
    await new Promise((r) => setTimeout(r, 100));
    await site.app.errorReporter.flush(500);
    assert.equal(sentry.received.length, 0, 'nothing reported');
    assert.deepEqual(errors, [], 'nothing logged');

    // the backend breaks off while the visitor still waits: a real error
    for (const uuid of ['d3833a9c-e56d-4da1-8d4a-d0ad281278ed', '94f046df-7141-42f9-9b69-ec31178a8162']) {
      const begun = backend.started();
      const broken = await fetch(`${site.base}/_test/files/${uuid}/download`);
      await begun;
      backend.breakOff();
      await assert.rejects(broken.arrayBuffer(), 'the visitor gets an incomplete file');
    }
    assert.ok(await sentry.waitFor(1));
    await site.app.errorReporter.flush(500);
    assert.equal(sentry.received.length, 1, 'two files, one issue: the same error within a minute is sent once');
    const { event } = sentry.received[0];
    assert.equal(event.exception.values.at(-1).value, 'aborted');
    assert.equal(event.transaction, '/_test/files/*', 'grouped by the endpoint, not by the file UUID');
  } finally {
    console.error = consoleError;
    await site.close();
    await backend.close();
  }
});

test('browser reports: forwarded with component=browser, origin checked, limited, sampled, filtered', async () => {
  sentry.received.length = 0;
  const site = await startSite({ env: { SENTRY_BROWSER_RATE_LIMIT: '3' } });
  const post = (body, headers = {}) => fetch(`${site.base}/_plain/errors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: site.base, 'User-Agent': 'Mozilla/5.0 Test', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  try {
    assert.match(site.app.bundle().js, /\/_plain\/errors/, 'the browser script is in the bundle');
    let r = await post({
      kind: 'error', type: 'TypeError', message: "Cannot read properties of undefined (reading 'x') for ann@example.org",
      stack: `TypeError: boom\n    at go (${site.base}/_plain/app.abc.js:1:20)\n    at chrome-extension://zzz/inject.js:1:1`,
      url: `${site.base}/register/tok123?email=ann%40example.org#top`,
    });
    assert.equal(r.status, 204);
    assert.ok(await sentry.waitFor(1));
    const { event } = sentry.received[0];
    assert.equal(event.platform, 'javascript');
    assert.deepEqual(event.tags, { component: 'browser', mechanism: 'onerror' });
    assert.equal(event.exception.values[0].value, "Cannot read properties of undefined (reading 'x') for [email]");
    assert.equal(event.request.url, `${site.base.replace('127.0.0.1', '[ip]')}/register/[redacted]?email=[redacted]`);
    assert.equal(event.request.headers['User-Agent'], 'Mozilla/5.0 Test');
    assert.equal(event.transaction, '/register/[redacted]');
    const frames = event.exception.values[0].stacktrace.frames;
    assert.equal(frames.at(-1).function, 'go');
    assert.equal(frames.at(-1).in_app, true);

    assert.equal((await post({ message: 'x' }, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post('{nope')).status, 400);
    assert.equal((await post({ message: 'x'.repeat(20000) })).status, 413);
    assert.equal((await post({ message: 'x' }, { 'Content-Type': 'text/plain' })).status, 415);
    // ignored and extension errors are accepted but not sent
    assert.equal((await post({ message: 'ResizeObserver loop limit exceeded' })).status, 204);
    assert.equal((await post({ type: 'Error', message: 'third' })).status, 204);
    assert.equal((await post({ type: 'Error', message: 'fourth' })).status, 429, 'over the per-visitor limit (3/min)');
    await site.app.errorReporter.flush(1000);
    assert.deepEqual(sentry.received.map((r) => r.event.exception.values[0].value).slice(1), ['third']);
  } finally {
    await site.close();
  }
});

test('browser reports: sample rate', async () => {
  sentry.received.length = 0;
  const site = await startSite({ env: { SENTRY_BROWSER_SAMPLE_RATE: '0.5' }, options: { random: () => 0.7 } });
  try {
    const r = await fetch(`${site.base}/_plain/errors`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.base },
      body: JSON.stringify({ type: 'Error', message: 'sampled out' }),
    });
    assert.equal(r.status, 204);
    await site.app.errorReporter.flush(500);
    assert.equal(sentry.received.length, 0);
  } finally {
    await site.close();
  }
});

test('SENTRY_BROWSER=0: server errors only', async () => {
  const site = await startSite({ env: { SENTRY_BROWSER: '0' } });
  try {
    assert.ok(site.app.errorReporter);
    assert.doesNotMatch(site.app.bundle().js, /_plain\/errors/);
  } finally {
    await site.close();
  }
});
