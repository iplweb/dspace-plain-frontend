// HTTP server: routing, language, page cache, compression, ETags.

import { createHash } from 'node:crypto';
import http from 'node:http';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

import { createApi, isBackendDown } from './api.mjs';
import {
  DSpaceError, REFRESH_BEFORE_MS, SESSION_COOKIE, createDSpaceAuth, createSessionStore, jwtExpiry,
  sessionCookie,
} from './auth.mjs';
import { createPageCache } from './cache.mjs';
import { html, raw } from './html.mjs';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const BROTLI_OPTIONS = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } };

function hash(text) {
  return createHash('sha1').update(text).digest('base64url').slice(0, 16);
}

function parseCookies(header) {
  const out = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
  }
  return out;
}

function pickLanguage(req, languages) {
  const cookie = parseCookies(req.headers.cookie).ungular_lang;
  if (languages.includes(cookie)) {
    return cookie;
  }
  for (const part of (req.headers['accept-language'] ?? '').split(',')) {
    const code = part.split(';')[0].trim().toLowerCase().split('-')[0];
    if (languages.includes(code)) {
      return code;
    }
  }
  return languages[0];
}

const FORM_LIMIT = 1024 * 1024;

/** Reads an application/x-www-form-urlencoded body (at most 1 MB). */
async function readForm(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > FORM_LIMIT) {
      throw new HttpError(413);
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

/** Thrown by handlers (ctx.redirect) to answer with a redirect. */
export class Redirect extends Error {
  constructor(location, status = 303) {
    super(`Redirect to ${location}`);
    this.location = location;
    this.status = status;
  }
}

/** A local path to come back to after login (never another site). */
export function safeNext(next, fallback = '/') {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')
    ? next : fallback;
}

/** Thrown by handlers (ctx.fail) to answer with an error page. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message ?? `HTTP ${status}`);
    this.status = status;
  }
}

export function createServer(app) {
  const { config } = app;
  const cache = createPageCache(config.cache);
  app.pageCache = cache;
  app.sessions ??= createSessionStore(config.session);
  app.dspaceAuth ??= createDSpaceAuth({ rest: config.rest });
  const { sessions, dspaceAuth } = app;

  /** Is the request from this site (Origin, else Referer)? Protects form posts. */
  function sameOrigin(req) {
    const source = req.headers.origin ?? req.headers.referer;
    if (!source || source === 'null') {
      return !req.headers.origin; // no Origin and no Referer: allow (SameSite cookie still applies)
    }
    try {
      return new URL(source).host === req.headers.host;
    } catch (error) {
      if (error instanceof TypeError) {
        return false;
      }
      throw error;
    }
  }

  function secureCookies(req) {
    return config.secureCookies || req.headers['x-forwarded-proto'] === 'https';
  }

  /**
   * The visitor's session, with a DSpace token that is still valid (refreshed
   * when it is about to expire), or null.
   */
  async function resolveSession(id) {
    const session = sessions.get(id);
    if (!session) {
      return null;
    }
    const left = jwtExpiry(session.jwt) * 1000 - Date.now();
    if (left <= 0) {
      sessions.delete(session.id);
      return null;
    }
    if (left < REFRESH_BEFORE_MS) {
      session.refreshing ??= dspaceAuth.refresh(session)
        .then((jwt) => {
          session.jwt = jwt;
        })
        .catch((error) => {
          if (error instanceof DSpaceError && (error.status === 401 || error.status === 403)) {
            sessions.delete(session.id);
            return;
          }
          // DSpace unreachable: keep the current token until it expires
          console.error('token refresh failed:', error.message);
        })
        .finally(() => {
          session.refreshing = null;
        });
      await session.refreshing;
      return sessions.get(session.id) ? session : null;
    }
    return session;
  }
  const bundle = app.bundle();
  const cssHash = hash(bundle.css);
  const jsHash = hash(bundle.js);
  const assets = {
    [`/_ungular/app.${cssHash}.css`]: { type: 'text/css; charset=utf-8', body: bundle.css },
    [`/_ungular/app.${jsHash}.js`]: { type: 'text/javascript; charset=utf-8', body: bundle.js },
  };
  for (const asset of Object.values(assets)) {
    asset.br = zlib.brotliCompressSync(asset.body, BROTLI_OPTIONS);
    asset.gz = zlib.gzipSync(asset.body);
  }
  app.assets = {
    css: config.inlineCss ? null : `/_ungular/app.${cssHash}.css`,
    inlineCss: config.inlineCss ? bundle.css : null,
    js: bundle.js.trim() ? `/_ungular/app.${jsHash}.js` : null,
  };

  function makeContext(req, url, lang, params, session = null) {
    const ctx = {
      app,
      config,
      req,
      url,
      query: url.searchParams,
      params,
      lang,
      t: app.translator(lang),
      api: createApi({ rest: config.rest, publicRest: config.publicRest, token: session?.jwt }),
      shared: { shared: config.sharedTtlMs },
      /** The logged-in visitor's session, or null for anonymous visitors. */
      session,
      user: session?.user ?? null,
      sessions,
      dspaceAuth,
      fail(status, message) {
        throw new HttpError(status, message);
      },
      redirect(location, status = 303) {
        throw new Redirect(location, status);
      },
      /** Sends the visitor to the login page unless logged in. */
      requireLogin() {
        if (!session) {
          throw new Redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
        }
        return session;
      },
      /** The posted form; checks that it comes from this site and, for logged-in visitors, its token. */
      async readForm({ checkToken = true } = {}) {
        if (!sameOrigin(req)) {
          throw new HttpError(403, 'Cross-site form post');
        }
        const form = await readForm(req);
        if (checkToken && session && form.get('_token') !== session.formToken) {
          throw new HttpError(403, 'Form token mismatch');
        }
        return form;
      },
      /** Sends a changing request to DSpace as the logged-in visitor (CSRF handled). */
      dspace(method, path, options) {
        if (!session) {
          throw new HttpError(401);
        }
        return dspaceAuth.send(session.csrf, session.jwt, method, path, options);
      },
      /** A message shown on the next page the visitor sees. */
      flash(text, kind = 'info') {
        session?.flash.push({ text, kind });
      },
      takeFlash() {
        if (!session || !session.flash.length) {
          return [];
        }
        const messages = session.flash;
        session.flash = [];
        return messages;
      },
      secureCookies: secureCookies(req),
      slot: (name, ...args) => app.renderSlot(ctx, name, ...args),
      hasSlot: (name) => app.hasSlot(name),
      html,
      raw,
    };
    ctx.c = app.componentProxy(ctx);
    return ctx;
  }

  async function renderDocument(ctx, page) {
    const document = await ctx.c.document(page);
    return String(document);
  }

  async function errorPage(ctx, status, error) {
    const page = await ctx.c.errorPage(status, error);
    return { status, body: await renderDocument(ctx, { ...page, status }), headers: {}, cacheable: false };
  }

  /** Renders one page into { status, body, headers, cacheable, timing }. */
  async function produce(req, url, lang, match, session = null) {
    const ctx = makeContext(req, url, lang, match ? match.params : {}, session);
    const t0 = performance.now();
    let page;
    try {
      if (!match) {
        throw new HttpError(404);
      }
      page = await match.route.handler(ctx);
      if (!page) {
        throw new HttpError(404);
      }
    } catch (error) {
      if (error instanceof Redirect) {
        return { status: error.status, body: '', headers: { Location: error.location }, cacheable: false };
      }
      if (error instanceof HttpError) {
        return errorPage(ctx, error.status, error);
      }
      if (error instanceof DSpaceError && (error.status === 401 || error.status === 403)) {
        return errorPage(ctx, 403, error);
      }
      if (isBackendDown(error)) {
        console.error(url.pathname, 'backend unavailable:', error.cause ?? error.message);
        return errorPage(ctx, 503, error);
      }
      console.error(url.pathname, error);
      return errorPage(ctx, 500, error);
    }
    if (page.redirect) {
      return {
        status: page.status ?? 302, body: '', headers: { Location: page.redirect },
        cacheable: page.cacheable ?? true,
      };
    }
    const t1 = performance.now();
    const body = await renderDocument(ctx, page);
    const t2 = performance.now();
    const status = page.status ?? 200;
    return {
      status,
      body,
      headers: page.headers ?? {},
      cacheable: status === 200 && page.cacheable !== false,
      etag: `W/"${hash(body)}"`,
      restCalls: ctx.api.log.length,
      timing: `rest;dur=${(t1 - t0).toFixed(1)}, render;dur=${(t2 - t1).toFixed(1)}`,
    };
  }

  async function encoded(value, encoding) {
    if (!value.body || encoding === 'identity') {
      return value.body;
    }
    value.encoded ??= {};
    value.encoded[encoding] ??= encoding === 'br'
      ? brotli(value.body, BROTLI_OPTIONS)
      : gzip(value.body);
    return value.encoded[encoding];
  }

  function chooseEncoding(req) {
    const accept = req.headers['accept-encoding'] ?? '';
    if (/\bbr\b/.test(accept)) {
      return 'br';
    }
    if (/\bgzip\b/.test(accept)) {
      return 'gzip';
    }
    return 'identity';
  }

  async function sendPage(req, res, value, state, extraHeaders = {}) {
    const headers = {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Cache': state,
      Vary: 'Accept-Encoding, Accept-Language, Cookie',
      ...value.headers,
      ...extraHeaders,
    };
    if (value.restCalls !== undefined && state !== 'hit' && state !== 'stale') {
      headers['X-Rest-Calls'] = String(value.restCalls);
      headers['Server-Timing'] = value.timing;
    }
    if (value.etag) {
      headers.ETag = value.etag;
      if (req.headers['if-none-match'] === value.etag) {
        res.writeHead(304, headers);
        res.end();
        return;
      }
    }
    const encoding = chooseEncoding(req);
    const body = await encoded(value, encoding);
    if (encoding !== 'identity' && value.body) {
      headers['Content-Encoding'] = encoding;
    }
    headers['Content-Length'] = Buffer.byteLength(body ?? '');
    res.writeHead(value.status, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  function sendAsset(req, res, asset) {
    const encoding = chooseEncoding(req);
    const body = encoding === 'br' ? asset.br : encoding === 'gzip' ? asset.gz : asset.body;
    const headers = {
      'Content-Type': asset.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      Vary: 'Accept-Encoding',
      'Content-Length': Buffer.byteLength(body),
    };
    if (encoding !== 'identity') {
      headers['Content-Encoding'] = encoding;
    }
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const asset = assets[url.pathname];
    if (asset) {
      sendAsset(req, res, asset);
      return;
    }
    const lang = pickLanguage(req, config.languages);
    // Logged-in visitors: a session cookie pointing to a live session. Anonymous
    // visitors skip this entirely (one cookie lookup).
    const sessionId = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const session = sessionId ? await resolveSession(sessionId) : null;
    const extraHeaders = {};
    if (sessionId && !session) {
      extraHeaders['Set-Cookie'] = sessionCookie(null, { secure: secureCookies(req) }); // ended or unknown
    }
    const endpoint = app.findEndpoint(req.method, url.pathname);
    if (endpoint) {
      const ctx = makeContext(req, url, lang, {}, session);
      try {
        await endpoint.handler(req, res, ctx);
      } catch (error) {
        if (error instanceof Redirect) {
          res.writeHead(error.status, { Location: error.location, 'Cache-Control': 'no-store', ...extraHeaders });
          res.end();
          return;
        }
        if (error instanceof HttpError) {
          await sendPage(req, res, await errorPage(ctx, error.status, error), 'off', extraHeaders);
          return;
        }
        throw error;
      }
      return;
    }
    const match = app.match(url.pathname);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      // forms: only routes that declare the method, never cached
      if (!match || !(match.route.methods ?? []).includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, HEAD', ...extraHeaders });
        res.end();
        return;
      }
      const value = await produce(req, url, lang, match, session);
      await sendPage(req, res, value, 'off', { 'Cache-Control': 'private, no-store', ...extraHeaders });
      return;
    }
    if (session) {
      // never cached, never served from the cache: the page may show what only this user may see
      const value = await produce(req, url, lang, match, session);
      await sendPage(req, res, value, 'private', { 'Cache-Control': 'private, no-store', ...extraHeaders });
      return;
    }
    const key = `${lang}|${url.pathname}${url.search}`;
    const { value, state } = match && match.route.cache !== false
      ? await cache.get(key, () => produce(req, url, lang, match))
      : { value: await produce(req, url, lang, match), state: 'off' };
    await sendPage(req, res, value, state, extraHeaders);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(req.method, req.url, error);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal error');
    });
  });
  server.keepAliveTimeout = 65000;
  server.pageCache = cache;
  return server;
}

export { parseCookies };
