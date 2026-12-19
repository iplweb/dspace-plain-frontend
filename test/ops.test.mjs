// Operations (plugins/ops): health endpoints, security headers, the CSP of
// pages and error pages, proxy trust, the access log, graceful shutdown and
// cluster mode (sessions reach their worker), against a fake DSpace.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createApp } from '../src/core/app.mjs';
import { html, raw } from '../src/core/html.mjs';
import { createServer } from '../src/core/server.mjs';
import ops from '../plugins/ops/index.mjs';
import { inlineStyleHashes, pagePolicy, parseDirectives } from '../plugins/ops/csp.mjs';
import { applyForwarded, logPath, trustFilter, wrapListener } from '../plugins/ops/http.mjs';
import { startWorker, workerSessionStore } from '../plugins/ops/serve.mjs';
import { opsSettings, workerCount } from '../plugins/ops/settings.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let dspace;
before(async () => {
  dspace = await fakeDSpace();
});
after(() => dspace.close());

function baseConfig(extra = {}) {
  return {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'auto', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 60000, inlineCss: true,
    pageSize: 10, plugins: [], angularUrl: 'https://ng.example.org/ui', ...extra,
  };
}

/** A site with the layout, a test page, and the ops plugin; wrapped like serve.mjs does. */
async function startSite({ opsConfig = {}, log = () => {}, setup = () => {} } = {}) {
  const app = createApp(baseConfig({ ops: opsConfig }));
  await app.use(new URL('../src/layout/index.mjs', import.meta.url).href);
  app.route('/page', () => ({
    title: 'P',
    body: html`<p>page</p><script>console.log("inline")</script><style>p{color:red}</style>`,
  }));
  app.route('/slow', async () => {
    await new Promise((r) => setTimeout(r, 300));
    return { title: 'slow', body: html`<p>slow</p>`, cacheable: false };
  });
  await setup(app);
  await app.use(ops);
  const server = createServer(app);
  const core = server.listeners('request')[0];
  server.removeAllListeners('request');
  server.on('request', wrapListener(app, core, { log }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app, base, server, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}

const sha = (text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

// ---- health ------------------------------------------------------------------

test('/healthz always, /readyz follows the REST API and shutdown', async () => {
  const site = await startSite({ opsConfig: { readyCacheMs: 0 } });
  try {
    let r = await fetch(`${site.base}/healthz`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal((await r.json()).status, 'ok');
    r = await fetch(`${site.base}/readyz`);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).rest.status, 200);
    assert.equal((await fetch(`${site.base}/readyz`, { method: 'HEAD' })).status, 200);

    site.app.config.rest = 'http://127.0.0.1:9/server'; // nothing listens there
    r = await fetch(`${site.base}/readyz`);
    assert.equal(r.status, 503);
    assert.equal((await r.json()).status, 'rest unavailable');
    assert.equal((await fetch(`${site.base}/healthz`)).status, 200, 'liveness does not depend on the backend');
    site.app.config.rest = dspace.rest;

    site.app.ops.draining = true;
    r = await fetch(`${site.base}/readyz`);
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('connection'), 'close');
  } finally {
    await site.close();
  }
});

test('/readyz caches the answer for READY_CACHE_MS', async () => {
  const site = await startSite({ opsConfig: { readyCacheMs: 60000 } });
  try {
    const count = () => dspace.state.requests.filter((r) => r.path === '/api').length;
    const before = count();
    await Promise.all([1, 2, 3].map(() => fetch(`${site.base}/readyz`).then((r) => r.arrayBuffer())));
    await fetch(`${site.base}/readyz`);
    assert.equal(count() - before, 1);
  } finally {
    await site.close();
  }
});

// ---- headers and CSP ----------------------------------------------------------------

test('pages: security headers and a CSP with no inline scripts allowed, the hashes of their inline styles', async () => {
  const site = await startSite();
  try {
    const r = await fetch(`${site.base}/page`);
    const body = await r.text();
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
    const csp = parseDirectives(r.headers.get('content-security-policy'));
    // the colour-scheme script is in the head bundle; an inline script (as injected) is not allowed
    assert.match(body, /<script src="\/_plain\/head\.[\w-]+\.js"><\/script>\n<\/head>/);
    assert.deepEqual(csp['script-src'], ["'self'"]);
    assert.ok(csp['style-src-elem'].includes(sha('p{color:red}')));
    assert.ok(csp['style-src-elem'].includes(sha(site.app.assets.inlineCss)), 'the inlined stylesheet');
    assert.ok(!csp['script-src'].includes("'unsafe-inline'"));
    assert.deepEqual(csp['frame-ancestors'], ["'self'"]);
    assert.deepEqual(csp['object-src'], ["'none'"]);
    assert.deepEqual(csp['form-action'], ["'self'", 'https://ng.example.org']);
    // from the cache: the same policy
    const again = await fetch(`${site.base}/page`);
    assert.equal(again.headers.get('x-cache'), 'hit');
    assert.equal(again.headers.get('content-security-policy'), r.headers.get('content-security-policy'));
    // error pages (rendered with a copy of the page) get theirs from the request layer
    const missing = await fetch(`${site.base}/nothing-here`);
    assert.equal(missing.status, 404);
    const errorBody = await missing.text();
    const errorCsp = parseDirectives(missing.headers.get('content-security-policy'));
    assert.doesNotMatch(errorBody, /<script>/);
    assert.deepEqual(errorCsp['script-src'], ["'self'"]);
    assert.ok(errorCsp['style-src-elem'].includes(sha(site.app.assets.inlineCss)));
    // non-HTML responses: no CSP, but nosniff
    const health = await fetch(`${site.base}/healthz`);
    assert.equal(health.headers.get('content-security-policy'), null);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  } finally {
    await site.close();
  }
});

test('CSP: report-only, extra sources, off; other frame-ancestors; HSTS behind HTTPS', async () => {
  let site = await startSite({
    opsConfig: {
      csp: 'report-only', cspExtra: 'img-src https://img.example.org; frame-src https://www.youtube.com',
      frameAncestors: 'https://portal.example.org', hstsMaxAge: 31536000, trustProxy: 'loopback',
    },
  });
  try {
    const r = await fetch(`${site.base}/page`, { headers: { 'X-Forwarded-Proto': 'https' } });
    assert.equal(r.headers.get('content-security-policy'), null);
    const csp = parseDirectives(r.headers.get('content-security-policy-report-only'));
    assert.ok(csp['img-src'].includes('https://img.example.org'));
    assert.deepEqual(csp['frame-src'], ["'self'", 'https://www.youtube.com']); // 'self' of default-src kept
    assert.deepEqual(csp['frame-ancestors'], ['https://portal.example.org']);
    assert.equal(r.headers.get('x-frame-options'), null, 'cannot express a list of origins');
    assert.equal(r.headers.get('strict-transport-security'), 'max-age=31536000');
  } finally {
    await site.close();
  }
  site = await startSite({ opsConfig: { csp: 'off', securityHeaders: false } });
  try {
    const r = await fetch(`${site.base}/page`);
    assert.equal(r.headers.get('content-security-policy'), null);
    assert.equal(r.headers.get('x-content-type-options'), null);
  } finally {
    await site.close();
  }
});

test('the policy sees the final document, whatever wraps it after the ops plugin', async () => {
  const site = await startSite({
    setup(app) {
      app.use({
        name: 'late-wrapper',
        setup(a) {
          // registered after ops would normally wrap it; ops wraps at renderComponent
          queueMicrotask(() => a.component('document', async (ctx, page, next) => {
            const out = String(await next(ctx, page));
            return raw(out.replace('</body>', '<script>late()</script><style>.late{}</style></body>'));
          }));
        },
      });
    },
  });
  try {
    const r = await fetch(`${site.base}/page`);
    assert.match(await r.text(), /late\(\)/);
    assert.ok(parseDirectives(r.headers.get('content-security-policy'))['style-src-elem'].includes(sha('.late{}')));
    assert.deepEqual(parseDirectives(r.headers.get('content-security-policy'))['script-src'], ["'self'"], 'not hashed: blocked');
  } finally {
    await site.close();
  }
});

test('inlineStyleHashes: styles only, never scripts; pagePolicy merges extra directives', () => {
  const hashes = inlineStyleHashes('<script src="/a.js"></script><script>x()</script><script type="application/ld+json">{}</script><style media="x">a{}</style>');
  assert.deepEqual(hashes, { styles: [sha('a{}')] });
  const policy = parseDirectives(pagePolicy(opsSettings({}, { cspExtra: 'script-src https://cdn.example.org' }), hashes));
  assert.deepEqual(policy['script-src'], ["'self'", 'https://cdn.example.org']);
  assert.deepEqual(policy['style-src-elem'], ["'self'", sha('a{}')]);
});

test('CSP_EXTRA: a directive the policy does not set keeps what it fell back to', () => {
  const policy = parseDirectives(pagePolicy(opsSettings({}, {
    cspExtra: 'frame-src https://www.youtube-nocookie.com; worker-src blob:; script-src-elem https://cdn.example.org; img-src; upgrade-insecure-requests',
  }), { styles: [] }));
  // frames of the site itself (the IIIF viewer) stay allowed
  assert.deepEqual(policy['frame-src'], ["'self'", 'https://www.youtube-nocookie.com']);
  assert.deepEqual(policy['worker-src'], ["'self'", 'blob:']);
  assert.deepEqual(policy['script-src-elem'], ["'self'", 'https://cdn.example.org']);
  // an empty fetch directive changes nothing; a directive without sources by design is kept
  assert.deepEqual(policy['img-src'], ["'self'", 'data:', 'https:']);
  assert.deepEqual(policy['upgrade-insecure-requests'], []);
});

// ---- proxy trust ------------------------------------------------------------------

test('TRUST_PROXY: loopback, private, ranges, all, none', () => {
  const loopback = trustFilter('loopback');
  assert.ok(loopback('127.0.0.1') && loopback('::1') && loopback('::ffff:127.0.0.1'));
  assert.ok(!loopback('10.0.0.1'));
  const priv = trustFilter('private');
  assert.ok(priv('10.1.2.3') && priv('172.20.0.5') && priv('192.168.1.1') && priv('fd00::1') && priv('127.0.0.1'));
  assert.ok(!priv('8.8.8.8') && !priv('172.32.0.1'));
  const list = trustFilter('203.0.113.0/24, 2001:db8::1');
  assert.ok(list('203.0.113.9') && list('2001:db8::1') && !list('203.0.114.1'));
  assert.ok(trustFilter('all')('8.8.8.8'));
  assert.ok(!trustFilter('0')('127.0.0.1'));
  assert.throws(() => trustFilter('nonsense'), /TRUST_PROXY/);
});

test('forwarded headers: used from trusted proxies, removed otherwise', () => {
  const request = (peer, headers) => ({ socket: { remoteAddress: peer }, headers: { host: 'internal:4400', ...headers } });
  const headers = {
    'x-forwarded-for': '198.51.100.7, 10.0.0.2', 'x-forwarded-proto': 'https, http', 'x-forwarded-host': 'repo.example.org',
  };
  let req = request('::ffff:10.0.0.3', { ...headers });
  applyForwarded(req, trustFilter('private'));
  assert.equal(req.clientIp, '198.51.100.7', 'the first address the proxies did not add');
  assert.equal(req.headers['x-forwarded-proto'], 'https');
  assert.equal(req.headers.host, 'repo.example.org');

  req = request('198.51.100.9', { ...headers });
  applyForwarded(req, trustFilter('loopback'));
  assert.equal(req.clientIp, '198.51.100.9');
  assert.equal(req.headers['x-forwarded-proto'], undefined, 'secure cookies cannot be faked');
  assert.equal(req.headers['x-forwarded-for'], undefined);
  assert.equal(req.headers.host, 'internal:4400');
});

// ---- access log ---------------------------------------------------------------------

test('access log: one JSON line per request, secrets redacted, health checks skipped', async () => {
  const lines = [];
  const site = await startSite({ opsConfig: { accessLog: true }, log: (line) => lines.push(JSON.parse(line)) });
  try {
    await (await fetch(`${site.base}/page?token=abc&page=2`, { headers: { 'User-Agent': 'UA/1' } })).text();
    await (await fetch(`${site.base}/healthz`)).text();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(lines.length, 1);
    const [line] = lines;
    assert.equal(line.method, 'GET');
    assert.equal(line.path, '/page?token=[redacted]&page=2');
    assert.equal(line.status, 200);
    assert.equal(line.ip, '127.0.0.1');
    assert.equal(line.ua, 'UA/1');
    assert.equal(line.cache, 'miss');
    assert.equal(typeof line.ms, 'number');
    assert.ok(line.bytes > 0);
    assert.match(line.time, /^\d{4}-\d\d-\d\dT/);
  } finally {
    await site.close();
  }
  assert.equal(logPath('/a?email=x%40y&q=1&api_key=2'), '/a?email=[redacted]&q=1&api_key=[redacted]');
});

// ---- graceful shutdown ----------------------------------------------------------------

test('shutdown: requests in progress finish, new connections are refused, readyz says so', async () => {
  const { app: started, server, shutdown } = await startWorker({
    config: { ...baseConfig(), plugins: ['./plugins/home/index.mjs'] },
    log: () => {},
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  started.route('/slow', async () => {
    await new Promise((r) => setTimeout(r, 300));
    return { title: 'slow', body: html`<p>slow</p>`, cacheable: false };
  });
  const slow = fetch(`${base}/slow`);
  await new Promise((r) => setTimeout(r, 50));
  const done = shutdown('test');
  assert.equal(started.ops.draining, true);
  const response = await slow;
  assert.equal(response.status, 200, 'the request in progress finished');
  assert.equal(response.headers.get('connection'), 'close');
  await done;
  await assert.rejects(fetch(`${base}/healthz`), /fetch failed/);
});

test('settings: WORKERS', () => {
  assert.equal(workerCount(undefined), 1);
  assert.equal(workerCount('4'), 4);
  assert.ok(workerCount('auto') >= 1);
  assert.equal(workerCount('nonsense'), 1);
  assert.equal(opsSettings({ CSP: 'report-only' }).csp, 'report-only');
  assert.equal(opsSettings({ CSP: '0' }).csp, 'off');
  assert.equal(opsSettings({}).csp, 'on');
});

test('worker session store: ids name the worker', () => {
  const store = workerSessionStore(3, {});
  const session = store.create({ jwt: 'x', user: { uuid: 'u' } });
  assert.match(session.id, /^w3\./);
  assert.equal(store.get(session.id), session);
  assert.equal(store.get(session.id.replace('w3.', 'w4.')), null);
  store.delete(session.id);
  assert.equal(store.get(session.id), null);
});

// ---- cluster ----------------------------------------------------------------------------

/** GET on a fresh connection (so the cluster may give it to any worker). */
function freshGet(url, cookie) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { agent: false, headers: { Cookie: cookie ?? '', Connection: 'close' } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res));
    });
    req.on('error', reject);
  });
}

test('cluster: 2 workers, a logged-in session works on every connection, SIGTERM stops all', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'plain-ops-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  writeFileSync(path.join(dir, 'config.mjs'), `export default ${JSON.stringify({
    ...baseConfig({ port, endUserAgreement: false, cache: { max: 0 } }),
    plugins: ['./plugins/auth/index.mjs', './plugins/account/index.mjs'],
  })};\n`);
  const child = spawn(process.execPath, [path.join(ROOT, 'plugins/ops/serve.mjs')], {
    cwd: ROOT, env: { ...process.env, CONFIG: path.join(dir, 'config.mjs'), WORKERS: '2', ACCESS_LOG: 'json' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 100; i += 1) {
      if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    // /healthz odpowiada, gdy słucha pierwszy worker; drugi może jeszcze startować
    // (na wolnych maszynach CI), więc pytamy aż do 10 s, dopóki nie odpowiedzą oba.
    const pids = new Set();
    for (let i = 0; i < 200 && pids.size < 2; i += 1) {
      const r = await fetch(`${base}/healthz`, { headers: { Connection: 'close' } });
      pids.add((await r.json()).pid);
      if (pids.size < 2) await new Promise((r2) => setTimeout(r2, 50));
    }
    assert.equal(pids.size, 2, 'two workers answer');

    const login = await fetch(`${base}/login`, {
      method: 'POST', redirect: 'manual', headers: { Origin: base },
      body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/profile' }),
    });
    assert.equal(login.status, 303);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.match(cookie, /^plain_session=w[01]\./);
    for (let i = 0; i < 10; i += 1) {
      const r = await freshGet(`${base}/profile`, cookie);
      assert.equal(r.statusCode, 200, `request ${i}: still logged in`);
    }
    assert.match(output, /"via":"worker"/, 'some requests were passed to the session\'s worker');
  } finally {
    child.kill('SIGTERM');
    const code = await exited;
    rmSync(dir, { recursive: true, force: true });
    assert.equal(code, 0, output.slice(-2000));
  }
  assert.match(output, /SIGTERM: stopping 2 workers/);
});
