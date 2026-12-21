// HTTP server: routing, language, page cache, compression, ETags.

import { createHash } from 'node:crypto';
import http from 'node:http';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

import { DSpaceError, createApi, isBackendDown } from './api.mjs';
import {
  REFRESH_BEFORE_MS, SESSION_COOKIE, createDSpaceAuth, createSessionStore, jwtExpiry, sessionCookie,
} from './auth.mjs';
import { objectFeatures, siteUuid } from './authz.mjs';
import { createPageCache } from './cache.mjs';
import { html, raw } from './html.mjs';
import { resolveMenus } from './menu.mjs';
import { DEFAULT_LIMITS, MultipartError, boundaryOf, parseMultipart } from './multipart.mjs';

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
  const cookie = parseCookies(req.headers.cookie).plain_lang;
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

/**
 * Reads a posted form into URLSearchParams: application/x-www-form-urlencoded,
 * or multipart/form-data without files (a file part is an error: use
 * ctx.readMultipart() for uploads). At most `limit` bytes.
 */
async function readForm(req, limit = FORM_LIMIT) {
  const type = req.headers['content-type'] ?? '';
  if (boundaryOf(type)) {
    const form = new URLSearchParams();
    for await (const part of parseMultipart(req, type, { fieldBytes: limit })) {
      if (part.filename !== undefined) {
        if (part.filename === '') {
          await part.skip(); // an empty file input
          continue;
        }
        throw new HttpError(400, 'Unexpected file in the form');
      }
      form.append(part.name, part.value);
    }
    return form;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      throw new HttpError(413);
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

/** Thrown by handlers (ctx.redirect) to answer with a redirect. */
export class Redirect extends Error {
  constructor(location, status = 303, headers = {}) {
    super(`Redirect to ${location}`);
    this.location = location;
    this.status = status;
    this.headers = headers;
  }
}

/**
 * A local path to come back to (after login, a language switch, a form):
 * never another site. Browsers read "/\host" as "//host" and drop tabs and
 * line breaks from addresses ("/\t/host"), so a backslash or a control
 * character anywhere makes the value unsafe.
 */
export function safeNext(next, fallback = '/') {
  // eslint-disable-next-line no-control-regex
  return typeof next === 'string' && /^\/(?![/\\])/.test(next) && !/[\\\u0000-\u001f\u007f]/.test(next)
    ? next : fallback;
}

function rethrowMultipart(error) {
  if (error instanceof MultipartError) {
    throw new HttpError(error.status, error.message);
  }
  throw error;
}

/**
 * Thrown by ctx.sendFragment: the answer is this piece of HTML alone, without
 * the layout (live search: the results or one facet, see docs/live-search.md).
 */
export class FragmentResponse extends Error {
  constructor(body) {
    super('Fragment');
    this.body = body;
  }
}

/** The query parameter naming the part of a page asked for (it needs the X-Plain-Fragment header). */
export const FRAGMENT_PARAM = '_fragment';
/** The cookie the browser script sets: the visitor runs JavaScript (src/layout/client.js). */
export const JS_COOKIE = 'plain_js';

/** Thrown by handlers (ctx.fail) to answer with an error page. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message ?? `HTTP ${status}`);
    this.status = status;
  }
}

/** Does the request come from a browser that ran plain's script (the plain_js cookie)? */
export function clientRunsJs(req) {
  return parseCookies(req.headers.cookie)[JS_COOKIE] === '1';
}

/**
 * The site features of a visitor in one request. DSpace fails the whole
 * request when one feature's check fails (or the request may fail): then each
 * feature is asked on its own, so one broken check does not deny the others.
 * @returns {Promise<Set<string>>}
 */
export async function siteFeatures(api, uuid, names) {
  let all = null;
  try {
    all = await objectFeatures(api, 'core.sites', uuid, names);
  } catch (error) {
    console.error('site features', error);
  }
  if (all && !all.failed) {
    return all;
  }
  const one = await Promise.all(names.map((name) => objectFeatures(api, 'core.sites', uuid, [name]).catch((error) => {
    console.error('site feature', name, error);
    return new Set();
  })));
  return new Set(one.flatMap((granted) => (granted.failed ? [] : [...granted])));
}

export function createServer(app) {
  const { config } = app;
  const cache = createPageCache(config.cache);
  app.pageCache = cache;
  app.sessions ??= createSessionStore(config.session);
  app.dspaceAuth ??= createDSpaceAuth({ rest: config.rest });
  const { sessions, dspaceAuth } = app;
  if (!config.publicUrl && process.env.NODE_ENV === 'production') {
    console.warn('PUBLIC_URL is not set: the site\'s address is taken from each request (Host), '
      + 'and pages that show it (item pages, sharing, news) are not cached. Set PUBLIC_URL (README, Configuration).');
  }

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
  const userCssHash = hash(bundle.userCss);
  const userJsHash = hash(bundle.userJs);
  const headJsHash = hash(bundle.headJs);
  const assets = {
    [`/_plain/app.${cssHash}.css`]: { type: 'text/css; charset=utf-8', body: bundle.css },
    [`/_plain/app.${jsHash}.js`]: { type: 'text/javascript; charset=utf-8', body: bundle.js },
    [`/_plain/user.${userCssHash}.css`]: { type: 'text/css; charset=utf-8', body: bundle.userCss },
    [`/_plain/user.${userJsHash}.js`]: { type: 'text/javascript; charset=utf-8', body: bundle.userJs },
    [`/_plain/head.${headJsHash}.js`]: { type: 'text/javascript; charset=utf-8', body: bundle.headJs },
  };
  for (const asset of Object.values(assets)) {
    asset.br = zlib.brotliCompressSync(asset.body, BROTLI_OPTIONS);
    asset.gz = zlib.gzipSync(asset.body);
  }
  app.assets = {
    css: config.inlineCss ? null : `/_plain/app.${cssHash}.css`,
    inlineCss: config.inlineCss ? bundle.css : null,
    js: bundle.js.trim() ? `/_plain/app.${jsHash}.js` : null,
    // loaded only by pages of logged-in visitors (app.style(file, { scope: 'user' }))
    userCss: bundle.userCss.trim() ? `/_plain/user.${userCssHash}.css` : null,
    userJs: bundle.userJs.trim() ? `/_plain/user.${userJsHash}.js` : null,
    // app.headScript snippets: blocking, the last element of <head>
    headJs: bundle.headJs.trim() ? `/_plain/head.${headJsHash}.js` : null,
  };
  const limits = { ...DEFAULT_LIMITS, formBytes: FORM_LIMIT, ...config.limits };

  function makeContext(req, requestUrl, lang, params, session = null) {
    const impersonating = session?.impersonating ?? null;
    // a part of the page asked for by a page script (?_fragment=…): the
    // parameter goes (from a copy: the cache may render again from the
    // request's URL), so links rendered from ctx.url do not carry it
    const fragment = requestUrl.searchParams.get(FRAGMENT_PARAM);
    const url = fragment === null ? requestUrl : new URL(requestUrl);
    url.searchParams.delete(FRAGMENT_PARAM);
    let publicApi = null;
    const restHeaders = app.restHeadersFor(req, session);
    let features = null;
    let menus = null;
    const ctx = {
      app,
      config,
      req,
      url,
      query: url.searchParams,
      params,
      lang,
      t: app.translator(lang),
      /** REST as the visitor: with the session's token, CSRF pair and impersonation. */
      api: createApi({
        rest: config.rest,
        publicRest: config.publicRest,
        headers: restHeaders,
        token: session?.jwt,
        csrf: session?.csrf,
        onBehalfOf: impersonating?.uuid,
        rateLimitRetry: config.rateLimitRetry,
        lang,
      }),
      /** REST as an anonymous visitor (may use the shared cache), also on logged-in pages. */
      get publicApi() {
        publicApi ??= session ? createApi({
          rest: config.rest, publicRest: config.publicRest, headers: restHeaders, rateLimitRetry: config.rateLimitRetry, lang,
        }) : ctx.api;
        return publicApi;
      },
      shared: { shared: config.sharedTtlMs },
      /**
       * The part of the page a page script asked for (?_fragment=…, with the
       * X-Plain-Fragment header), or null for a whole page. A handler that
       * can render that part alone answers with ctx.sendFragment(html).
       */
      fragment,
      /**
       * Does the visitor run JavaScript (the plain_js cookie)? Only for routes
       * with the option { varyClient: true }: their anonymous pages are cached
       * apart for the two kinds of visitors. False elsewhere.
       */
      clientJs: false,
      /** Answers with this HTML alone (no layout): the part named by ctx.fragment. */
      sendFragment(body) {
        throw new FragmentResponse(body);
      },
      /** The logged-in visitor's session, or null for anonymous visitors. */
      session,
      /**
       * The user pages are shown for: { uuid, name, email, language, agreed }.
       * While an administrator impersonates somebody, that person (with
       * impersonatedBy: the administrator).
       */
      user: impersonating ? { ...impersonating, impersonatedBy: session.user } : session?.user ?? null,
      /** The user who logged in (the administrator while impersonating). */
      realUser: session?.user ?? null,
      sessions,
      dspaceAuth,
      limits,
      fail(status, message) {
        throw new HttpError(status, message);
      },
      /** Answers with a redirect (303 after a form post: POST-redirect-GET); headers e.g. Set-Cookie. */
      redirect(location, status = 303, headers = {}) {
        throw new Redirect(location, status, headers);
      },
      /** Sends the visitor to the login page unless logged in. */
      requireLogin() {
        if (!session) {
          throw new Redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
        }
        return session;
      },
      /** Throws 403 unless the user has the site feature (logs in first if anonymous). */
      async requireFeature(...names) {
        ctx.requireLogin();
        const granted = await ctx.features();
        if (!names.every((n) => granted.has(n))) {
          throw new HttpError(403);
        }
      },
      /** Checks that a form post comes from this site (Origin, else Referer). */
      checkOrigin() {
        if (!sameOrigin(req)) {
          throw new HttpError(403, 'Cross-site form post');
        }
      },
      /**
       * The posted form (URLSearchParams); checks that it comes from this site
       * and, for logged-in visitors, its _token. Multipart forms without files
       * are read too.
       */
      async readForm({ checkToken = true, maxBytes = limits.formBytes } = {}) {
        // a form is only ever posted: a GET (a prefetch, a crawler, a typed
        // address) of a handler that reads one must never act
        if (req.method === 'GET' || req.method === 'HEAD') {
          throw new HttpError(405, 'Form expected');
        }
        ctx.checkOrigin();
        const form = await readForm(req, maxBytes).catch(rethrowMultipart);
        if (checkToken && session && form.get('_token') !== session.formToken) {
          throw new HttpError(403, 'Form token mismatch');
        }
        return form;
      },
      /**
       * A multipart upload, part by part (see src/core/multipart.mjs):
       *   for await (const part of ctx.readMultipart()) { part.value | part.stream }
       * Fields are strings; a file part's stream must be read (or it is
       * skipped) before the next part. For logged-in visitors the _token
       * field must come before the first file (put it first in the form;
       * the forms kit does).
       */
      readMultipart({ checkToken = true, fileBytes = limits.fileBytes, fieldBytes = limits.formBytes } = {}) {
        ctx.checkOrigin();
        const type = req.headers['content-type'] ?? '';
        if (!boundaryOf(type)) {
          throw new HttpError(400, 'Expected multipart/form-data');
        }
        const parts = parseMultipart(req, type, { ...limits, fileBytes, fieldBytes });
        const needToken = checkToken && session;
        return (async function* checked() {
          let tokenOk = !needToken;
          try {
            for await (const part of parts) {
              if (part.filename === undefined) {
                if (part.name === '_token' && needToken) {
                  if (part.value !== session.formToken) {
                    throw new HttpError(403, 'Form token mismatch');
                  }
                  tokenOk = true;
                }
              } else if (!tokenOk) {
                throw new HttpError(403, 'Form token missing before the file');
              }
              yield part;
            }
          } catch (error) {
            rethrowMultipart(error);
          }
          if (!tokenOk) {
            throw new HttpError(403, 'Form token mismatch');
          }
        }());
      },
      /**
       * Granted site features of the current user (one request per page, all
       * features registered with app.siteFeatures and app.menu). Anonymous: empty.
       */
      features() {
        if (!features) {
          // the Site through the visitor's client: the same request as the layout's loadChrome
          features = session
            ? siteUuid(ctx.api, ctx.shared).then((uuid) => (uuid
              ? siteFeatures(ctx.api, uuid, app.siteFeatureNames())
              : new Set()))
            : Promise.resolve(new Set());
        }
        return features;
      },
      /** Is a site feature granted? (await ctx.can('administratorOf')) */
      async can(feature) {
        return (await ctx.features()).has(feature);
      },
      /** Resolves every menu for this page (the layout calls it for logged-in visitors). */
      async loadMenus() {
        menus ??= await resolveMenus(ctx);
        return menus;
      },
      /** Resolved entries of a menu (after loadMenus; [] before). */
      menu(menuId) {
        return menus?.[menuId] ?? [];
      },
      /**
       * Starts a session for a login result ({ jwt, csrf, user } from
       * dspaceAuth.login) and returns the Set-Cookie header value.
       */
      beginSession(result) {
        if (session) {
          sessions.delete(session.id);
        }
        const created = sessions.create(result);
        ctx.newSession = created;
        return sessionCookie(created, { secure: ctx.secureCookies });
      },
      /** A message shown on the next page the visitor sees. */
      flash(text, kind = 'info') {
        (ctx.newSession ?? session)?.flash.push({ text, kind });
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
      /** The matched route (with its options), or null (endpoints, 404). */
      route: null,
      /** Page scripts/styles (app.pageScript/pageStyle ids) this page asked for while rendering. */
      pageScripts: [],
      pageStyles: [],
      /** Loads a page script (app.pageScript id) on this page. */
      useScript(id) {
        if (!ctx.pageScripts.includes(id)) {
          ctx.pageScripts.push(id);
        }
      },
      /** Loads a page stylesheet (app.pageStyle id) on this page. */
      useStyle(id) {
        if (!ctx.pageStyles.includes(id)) {
          ctx.pageStyles.push(id);
        }
      },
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
    ctx.route = match?.route ?? null;
    ctx.clientJs = Boolean(ctx.route?.varyClient) && clientRunsJs(req);
    const t0 = performance.now();
    // what the page will ask anyway, started now (logged-in visitors: anonymous
    // pages come from the shared cache); not for forms, fragments or unknown paths
    if (session && match && (req.method === 'GET' || req.method === 'HEAD') && ctx.fragment === null) {
      app.runPrefetch(ctx);
    }
    let page;
    try {
      if (!match) {
        throw new HttpError(404);
      }
      await app.runGuards(ctx, match.route);
      page = await match.route.handler(ctx);
      if (!page) {
        throw new HttpError(404);
      }
    } catch (error) {
      if (error instanceof FragmentResponse && ctx.fragment !== null) {
        return fragmentAnswer(ctx, error.body, performance.now() - t0);
      }
      if (error instanceof Redirect) {
        return {
          status: error.status, body: '', headers: { Location: error.location, ...error.headers }, cacheable: false,
        };
      }
      if (error instanceof HttpError) {
        return errorPage(ctx, error.status, error);
      }
      if (error instanceof MultipartError) {
        return errorPage(ctx, error.status, error);
      }
      if (error instanceof DSpaceError && (error.status === 401 || error.status === 403)) {
        return errorPage(ctx, 403, error);
      }
      if (error instanceof DSpaceError && error.status === 429) {
        return errorPage(ctx, 503, error); // REST is rate limited even after the retries
      }
      if (isBackendDown(error)) {
        console.error(url.pathname, 'backend unavailable:', error.cause ?? error.message);
        app.emit('render.error', { error, status: 503, ctx, req, url });
        return errorPage(ctx, 503, error);
      }
      console.error(url.pathname, error);
      app.emit('render.error', { error, status: 500, ctx, req, url });
      return errorPage(ctx, 500, error);
    }
    if (page.redirect) {
      return {
        status: page.status ?? 302, body: '', headers: { ...page.headers, Location: page.redirect },
        cacheable: (page.cacheable ?? true) && !ctx.originFromRequest,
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
      // the site's address from the Host header (no PUBLIC_URL): not for other visitors
      cacheable: status === 200 && page.cacheable !== false && !ctx.originFromRequest,
      etag: `W/"${hash(body)}"`,
      restCalls: ctx.api.log.length,
      timing: `rest;dur=${(t1 - t0).toFixed(1)}, render;dur=${(t2 - t1).toFixed(1)}`,
    };
  }

  /**
   * A fragment: the HTML alone, never indexed, never shown as a page (the
   * browser script checks X-Plain-Fragment). Page scripts and styles the
   * fragment asked for (ctx.useScript, a map view) are listed in
   * X-Plain-Scripts / X-Plain-Styles for the script to load.
   */
  function fragmentAnswer(ctx, html, ms) {
    const body = String(html ?? '');
    const headers = {
      'X-Plain-Fragment': ctx.fragment,
      'X-Robots-Tag': 'noindex, nofollow',
      Vary: 'Accept-Encoding, Accept-Language, Cookie, X-Plain-Fragment',
      // revalidated each time (ETag); a logged-in visitor's are never stored (handle)
      'Cache-Control': 'no-cache',
    };
    const scripts = ctx.pageScripts.map((id) => app.pageFileUrl('js', id));
    const styles = ctx.pageStyles.map((id) => app.pageFileUrl('css', id));
    if (scripts.length) {
      headers['X-Plain-Scripts'] = scripts.join(' ');
    }
    if (styles.length) {
      headers['X-Plain-Styles'] = styles.join(' ');
    }
    return {
      status: 200,
      body,
      headers,
      cacheable: !ctx.originFromRequest,
      etag: `W/"${hash(body)}"`,
      restCalls: ctx.api.log.length,
      timing: `rest;dur=${ms.toFixed(1)}`,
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
    if (req.method === 'GET' || req.method === 'HEAD') {
      const file = app.staticAssets.find(url.pathname, url.search);
      if (file) {
        app.staticAssets.send(req, res, file, chooseEncoding(req));
        return;
      }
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
      ctx.endpoint = endpoint; // { method, path, … }: e.g. error reports name the endpoint, not the URL
      try {
        await endpoint.handler(req, res, ctx);
      } catch (error) {
        if (error instanceof Redirect) {
          res.writeHead(error.status, {
            Location: error.location, 'Cache-Control': 'no-store', ...extraHeaders, ...error.headers,
          });
          res.end();
          return;
        }
        if (error instanceof HttpError || error instanceof MultipartError) {
          await sendPage(req, res, await errorPage(ctx, error.status, error), 'off', extraHeaders);
          return;
        }
        if (error instanceof DSpaceError && (error.status === 401 || error.status === 403)) {
          await sendPage(req, res, await errorPage(ctx, 403, error), 'off', extraHeaders);
          return;
        }
        app.emit('render.error', { error, status: 500, ctx, req, url });
        throw error;
      }
      return;
    }
    if (!session && (req.method === 'GET' || req.method === 'HEAD')) {
      const location = app.interception(req, url);
      if (location && location !== url.pathname + url.search) {
        res.writeHead(303, { Location: location, 'Cache-Control': 'no-store', ...extraHeaders });
        res.end();
        return;
      }
    }
    if (url.searchParams.has(FRAGMENT_PARAM) && !req.headers['x-plain-fragment']) {
      // a fragment is only for the page script that asks for it: a typed or
      // followed address with ?_fragment= gets the page itself
      const page = new URL(url);
      page.searchParams.delete(FRAGMENT_PARAM);
      res.writeHead(303, { Location: page.pathname + page.search, 'Cache-Control': 'no-store', ...extraHeaders });
      res.end();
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
    // routes that render otherwise for visitors running JavaScript (the
    // search: filters filled in by the page script) keep two cached copies
    const variant = match?.route.varyClient && clientRunsJs(req) ? '+js' : '';
    const key = `${lang}${variant}|${url.pathname}${url.search}`;
    const { value, state } = match && match.route.cache !== false
      ? await cache.get(key, () => produce(req, url, lang, match))
      : { value: await produce(req, url, lang, match), state: 'off' };
    await sendPage(req, res, value, state, extraHeaders);
  }

  /**
   * The answer to an error no handler caught (an endpoint, the logged-in
   * path): the site's own error page, 503 with Retry-After when DSpace does not
   * answer, else 500. Plain text only when that page cannot be rendered either
   * or the response has already started.
   */
  async function uncaught(req, res, error) {
    const down = isBackendDown(error);
    if (down) {
      console.error(req.method, req.url, 'backend unavailable:', error.cause ?? error.message);
    } else {
      console.error(req.method, req.url, error);
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    const status = down ? 503 : 500;
    try {
      const url = new URL(req.url, 'http://localhost');
      const ctx = makeContext(req, url, pickLanguage(req, config.languages), {}, null);
      const headers = { 'Cache-Control': 'no-store', ...(down ? { 'Retry-After': '30' } : {}) };
      await sendPage(req, res, await errorPage(ctx, status, error), 'off', headers);
    } catch (renderError) {
      console.error(req.method, req.url, 'error page failed:', renderError);
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      }
      res.end(down ? 'Service unavailable' : 'Internal error');
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => uncaught(req, res, error));
  });
  server.keepAliveTimeout = 65000;
  server.pageCache = cache;
  return server;
}

export { parseCookies };
