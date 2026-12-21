// Helpers for plugins that talk to the REST API outside the page renderer:
// anonymous POSTs (CSRF), reading request bodies and streaming backend
// responses (files, sitemaps, feeds) through this server.

import http from 'node:http';
import https from 'node:https';

/** CSRF token for anonymous POSTs, shared by all visitors and refreshed when DSpace rejects it. */
export function createCsrf(rest) {
  let token = null;
  return {
    async get(refresh = false) {
      if (token && !refresh) {
        return token;
      }
      const response = await fetch(`${rest}/api/security/csrf`, { signal: AbortSignal.timeout(5000) });
      token = response.headers.get('dspace-xsrf-token');
      return token;
    },
  };
}

const csrfByRest = new Map();

/** One CSRF holder per REST base, shared by all plugins. */
export function csrfFor(rest) {
  if (!csrfByRest.has(rest)) {
    csrfByRest.set(rest, createCsrf(rest));
  }
  return csrfByRest.get(rest);
}

/** Reads a request body up to `max` bytes (RangeError when larger). */
export function readBody(req, max = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) {
        reject(new RangeError('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Parses an application/x-www-form-urlencoded body. */
export async function readForm(req, max) {
  return new URLSearchParams(await readBody(req, max));
}

/** Address chain for X-Forwarded-For, so DSpace statistics see the visitor, not this server. */
export function forwardedFor(req) {
  return [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ');
}

/**
 * Anonymous POST/PUT of JSON to the REST API with the CSRF token handled here.
 * @returns {Promise<{status: number, ok: boolean, body: any}>}
 */
export async function sendJson(ctx, req, method, path, payload, { headers = {} } = {}) {
  const csrf = csrfFor(ctx.config.rest);
  const send = async (token) => fetch(`${ctx.config.rest}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-XSRF-TOKEN': token,
      Cookie: `DSPACE-XSRF-COOKIE=${token}`,
      'X-Forwarded-For': forwardedFor(req),
      'User-Agent': req.headers['user-agent'] ?? '',
      ...headers,
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  let answer = await send(await csrf.get());
  if (answer.status === 403) {
    answer = await send(await csrf.get(true));
  }
  const text = await answer.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
      body = text; // HTML error page of the servlet container
    }
  }
  return { status: answer.status, ok: answer.ok, body };
}

const PASS_REQUEST = ['range', 'if-range', 'if-none-match', 'if-modified-since', 'user-agent', 'accept', 'referer'];
const DROP_RESPONSE = new Set(['connection', 'keep-alive', 'transfer-encoding', 'set-cookie',
  'access-control-allow-origin', 'access-control-allow-credentials', 'access-control-expose-headers', 'vary']);

/**
 * Streams a backend URL to the visitor. Calls onError(status) instead of
 * sending, when the backend answers with one of the `intercept` statuses.
 * A visitor who goes away mid-transfer (closed tab, a download manager or a
 * PDF viewer that switches to range requests, a bot) is not an error: the
 * backend request is dropped and the promise resolves. Only a backend that
 * breaks off while the visitor still waits rejects.
 */
export function proxy(req, res, target, { intercept = [], onError, headers = {}, rewrite } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(target);
    const outgoing = { 'X-Forwarded-For': forwardedFor(req), ...headers };
    for (const name of PASS_REQUEST) {
      if (req.headers[name]) {
        outgoing[name] = req.headers[name];
      }
    }
    const client = url.protocol === 'https:' ? https : http;
    let visitorGone = false;
    const upstream = client.request(url, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers: outgoing }, (answer) => {
      if (intercept.includes(answer.statusCode) && onError) {
        answer.resume();
        Promise.resolve(onError(answer.statusCode)).then(resolve, reject);
        return;
      }
      const out = {};
      for (const [name, value] of Object.entries(answer.headers)) {
        if (!DROP_RESPONSE.has(name)) {
          out[name] = value;
        }
      }
      if (out.location && rewrite) {
        out.location = rewrite(out.location);
      }
      res.writeHead(answer.statusCode, out);
      answer.pipe(res);
      answer.on('end', resolve);
      answer.on('error', (error) => {
        if (visitorGone) {
          resolve(); // "aborted" (ECONNRESET) after upstream.destroy() below
          return;
        }
        // the backend broke off: cut the visitor's connection too, or the
        // browser waits for the rest of Content-Length (keep-alive) forever
        res.destroy();
        reject(error);
      });
    });
    upstream.on('error', (error) => {
      if (visitorGone) {
        resolve(); // we cut the backend request ourselves: nobody to answer
        return;
      }
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Backend unavailable');
      console.error('proxy', target, error.message);
      resolve();
    });
    // the visitor went away: stop reading from the backend
    res.on('close', () => {
      if (!res.writableFinished) {
        visitorGone = true;
        upstream.destroy();
      }
    });
    upstream.end();
  });
}

/** Turns a REST content URL (…/api/core/bitstreams/<id>/content) into one served by this frontend. */
export function localContent(href) {
  const m = /\/api\/core\/bitstreams\/([0-9a-f-]{36})\/content/i.exec(href ?? '');
  return m ? `/bitstreams/${m[1]}/content` : href;
}

/** Renders a full HTML page (layout and all) from an endpoint. */
export async function sendPage(ctx, res, status, page) {
  const body = String(await ctx.c.document({ ...page, status }));
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/** Any object (item, collection, community) by UUID, with one search request; null when not found. */
export async function findByUuid(ctx, uuid, cache) {
  if (!/^[0-9a-f-]{36}$/i.test(uuid ?? '')) {
    return null;
  }
  const r = await ctx.api.get(`/api/discover/search/objects?query=${encodeURIComponent(`search.resourceid:${uuid}`)}&size=1`, cache);
  return r.body?._embedded?.searchResult?._embedded?.objects?.[0]?._embedded?.indexableObject ?? null;
}
