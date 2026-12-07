// dspace-ungular-frontend server: plain Node, no dependencies.
//
//   ?mode=ssr (default)  the server asks REST and sends finished HTML, no JS
//   ?mode=csr            the server sends an empty shell, the browser asks REST
//                        and renders with the same modules (shared/*.mjs)
//
// /server/* is passed to the DSpace backend, so the browser talks to REST on
// the same origin (no CORS setup needed on the backend).
//
// Environment: PORT (4300), REST (http://localhost:8086/server — what the server
// calls), PUBLIC_REST (the URL the backend knows itself by, default REST),
// CACHE_MAX (0 = no page cache), CACHE_TTL_MS (60000).

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApi } from './shared/api.mjs';
import { e } from './shared/render.mjs';
import { route } from './shared/routes.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4300);
const REST = process.env.REST ?? 'http://localhost:8086/server';
const PUBLIC_REST = process.env.PUBLIC_REST ?? REST;
const CACHE_MAX = Number(process.env.CACHE_MAX ?? 0);
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS ?? 60000);
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };

/** Insertion-ordered Map as an LRU cache of rendered pages. */
const cache = new Map();

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit || Date.now() - hit.at > CACHE_TTL_MS) {
    return null;
  }
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function cachePut(key, value) {
  cache.delete(key);
  cache.set(key, { ...value, at: Date.now() });
  while (cache.size > CACHE_MAX) {
    cache.delete(cache.keys().next().value);
  }
}

function document(title, body, script = '') {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)}</title>
<link rel="stylesheet" href="/static/style.css">
</head><body><div id="app">${body}</div>${script}</body></html>`;
}

async function renderPage(url, res) {
  const r = route(url.pathname);
  if (!r) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(document('Not found', '<main><h1>Not found</h1></main>'));
    return;
  }
  if (url.searchParams.get('mode') === 'csr') {
    const config = JSON.stringify({ publicBase: PUBLIC_REST }).replace(/</g, '\\u003c');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(document('DSpace', '', `<script id="cfg" type="application/json">${config}</script>
<script type="module" src="/static/client.mjs"></script>`));
    return;
  }
  const key = url.pathname + url.search;
  const cached = CACHE_MAX > 0 ? cacheGet(key) : null;
  if (cached) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Cache': 'hit' });
    res.end(cached.html);
    return;
  }
  const t0 = performance.now();
  const api = createApi(REST, { publicBase: PUBLIC_REST });
  const data = await r.load(api, ...r.args);
  const t1 = performance.now();
  const out = r.render(data);
  const html = document(out.title, out.html);
  const t2 = performance.now();
  const status = data.status && data.status !== 200 ? 404 : 200;
  if (status === 200 && CACHE_MAX > 0) {
    cachePut(key, { html });
  }
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Cache': 'miss',
    'X-Rest-Calls': String(api.log.length),
    'Server-Timing': `rest;dur=${(t1 - t0).toFixed(1)}, render;dur=${(t2 - t1).toFixed(1)}`,
  });
  res.end(html);
}

async function serveStatic(pathname, res) {
  const file = path.normalize(path.join(ROOT, pathname));
  const allowed = [path.join(ROOT, 'static') + path.sep, path.join(ROOT, 'shared') + path.sep];
  if (!allowed.some((dir) => file.startsWith(dir))) {
    res.writeHead(404).end();
    return;
  }
  try {
    const info = await stat(file);
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'max-age=3600',
    });
    createReadStream(file).pipe(res);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
    res.writeHead(404).end();
  }
}

function proxyToBackend(req, res) {
  const target = new URL(REST);
  const upstream = http.request({
    host: target.hostname,
    port: target.port,
    method: req.method,
    path: req.url,
    headers: { ...req.headers, host: target.host },
  }, (answer) => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  upstream.on('error', (error) => {
    console.error('backend proxy:', error);
    res.writeHead(502).end();
  });
  req.pipe(upstream);
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let work;
  if (url.pathname.startsWith('/server/')) {
    proxyToBackend(req, res);
    return;
  } else if (url.pathname.startsWith('/static/') || url.pathname.startsWith('/shared/')) {
    work = serveStatic(url.pathname, res);
  } else {
    work = renderPage(url, res);
  }
  work.catch((error) => {
    console.error(req.url, error);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
    }
    res.end('Internal error');
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`dspace-ungular-frontend http://localhost:${PORT}  REST ${REST}  cache ${CACHE_MAX}`);
});
