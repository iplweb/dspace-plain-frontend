// External login methods (Shibboleth, ORCID, OIDC, SAML), as dspace-angular's
// LogInExternalProviderComponent and its "check the auth cookie" start-up:
//
// 1. /login/external/<method> fetches the methods DSpace offers (GET
//    /api/authn/status, WWW-Authenticate), remembers where to come back to in
//    a short-lived cookie of this site (plain_external_login: a random nonce
//    and the local path), and sends the browser to the method's location
//    (Angular's getExternalServerRedirectUrl, with our return address).
// 2. After the login at the provider DSpace sets a temporary cookie
//    (Authorization-cookie, HttpOnly, on the REST API's domain, path
//    /server/api/authn) and redirects the browser to redirectUrl (Shibboleth)
//    or to dspace.ui.url (ORCID, OIDC, SAML). On "/" the pending cookie sends
//    the browser on to /login/external/return. A failed login ends the
//    pending one, so the next visit to "/" goes straight home, as in
//    Angular: DSpace's /error page (failed ORCID login; failed OIDC login
//    from DSpace 10.2 or dspace-iplweb's backend), /external-login/<token>
//    (ORCID without an account) and the return page itself when DSpace has
//    no login (OIDC failures of DSpace 10.1 and SAML failures end on
//    DSpace's own error; an abandoned login) all clear the cookie.
// 3. That page runs a small script in the browser, because only the browser
//    holds DSpace's cookie: GET /api/security/csrf, GET /api/authn/status and
//    POST /api/authn/login, all with credentials (Angular: initXSRFToken,
//    checkAuthenticationCookie, refreshAuthenticationToken(null)). DSpace
//    answers the last one with the JWT in the Authorization header and drops
//    its cookie.
// 4. The script posts the JWT to POST /login/external with the nonce; the
//    server checks the nonce against its cookie (no login CSRF), the token with
//    GET /api/authn/status, and starts the session. The token never appears in
//    a URL or a log.
//
// Requirement (docs/authentication.md): the browser must send DSpace's
// cookies to the REST API from this site, i.e. this site and PUBLIC_REST are
// the same site (same host behind one proxy, or subdomains of one domain),
// the REST API uses HTTPS, and this site is dspace.ui.url or listed in
// rest.cors.allowed-origins.

import { randomBytes } from 'node:crypto';

import { DSpaceError, externalLoginUrl } from '../../src/core/auth.mjs';
import { html } from '../../src/core/html.mjs';
import { parseCookies, safeNext } from '../../src/core/server.mjs';
import { siteOrigin } from '../../src/layout/util.mjs';

/** Methods with a redirect flow (Angular's AUTH_METHOD_FOR_DECORATOR_MAP → LogInExternalProviderComponent). */
export const EXTERNAL_METHODS = ['shibboleth', 'orcid', 'oidc', 'saml'];

const PENDING_COOKIE = 'plain_external_login';
const PENDING_MAX_AGE_S = 15 * 60; // time to log in at the provider (MFA included)
const RETURN_PATH = '/login/external/return';
const NONCE = /^[\w-]{20,100}$/;
/** What external-login.js reports when DSpace has no login in its cookie. */
const NO_DSPACE_LOGIN = /^not authenticated at DSpace\b/;

/** The external methods DSpace offers, in its order, once each (Angular's AuthMethodsService). */
export function externalMethods(methods) {
  const seen = new Set();
  return methods.filter((m) => EXTERNAL_METHODS.includes(m.name) && m.location && !seen.has(m.name) && seen.add(m.name));
}

function pendingCookie(value, secure) {
  const attrs = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  return value ? `${PENDING_COOKIE}=${value}; Max-Age=${PENDING_MAX_AGE_S}; ${attrs}` : `${PENDING_COOKIE}=; Max-Age=0; ${attrs}`;
}

/** { nonce, next } of the login in progress, from the request's cookie, or null. */
function readPending(req) {
  const value = parseCookies(req.headers.cookie)[PENDING_COOKIE];
  const [nonce, next] = (value ?? '').split('.');
  if (!NONCE.test(nonce ?? '')) {
    return null;
  }
  return { nonce, next: safeNext(Buffer.from(next ?? '', 'base64url').toString('utf8')) };
}

/**
 * Set-Cookie that ends a pending external login, or null when there is none.
 * A failed ORCID login ends on /error, or on /external-login/<token> for a
 * user without an account (registration.mjs), instead of "/"; without this
 * the next visit to "/" would be sent to the return page and fail.
 */
export function endPendingLogin(ctx) {
  return readPending(ctx.req) ? pendingCookie(null, ctx.secureCookies) : null;
}

/** Path that starts the login with an external method and comes back to `next` (Angular's getExternalServerRedirectUrl). */
export function externalLoginPath(method, next) {
  return `/login/external/${encodeURIComponent(method)}?next=${encodeURIComponent(next)}`;
}

const LABEL_PART = /^([a-z]{2,3}(?:-[A-Za-z0-9]+)?)\s*=\s*(.*)$/s;

/**
 * Own button labels of the external methods (LOGIN_LABEL_OIDC, LOGIN_LABEL_SAML,
 * LOGIN_LABEL_SHIBBOLETH, LOGIN_LABEL_ORCID): { method: { lang | '*': text } }.
 * A value is one text for every language ("Log in with Microsoft 365") or
 * texts by language separated by "|" ("pl=Zaloguj przez Microsoft 365|en=Log in
 * with Microsoft 365"); the languages it leaves out keep the translation.
 */
export function loginLabelsFromEnv(env, warn = (message) => console.warn(`[plain] ${message}`)) {
  const labels = {};
  for (const method of EXTERNAL_METHODS) {
    const key = `LOGIN_LABEL_${method.toUpperCase()}`;
    const value = String(env[key] ?? '').trim();
    if (!value) {
      continue;
    }
    const parts = value.split('|').map((p) => p.trim()).filter(Boolean);
    const byLang = parts.map((p) => LABEL_PART.exec(p));
    if (byLang.every(Boolean)) {
      labels[method] = Object.fromEntries(byLang.map(([, lang, text]) => [lang, text.trim()]).filter(([, text]) => text));
    } else if (byLang.some(Boolean)) {
      warn(`${key}: mixes "lang=text" parts and plain text; ignored, the button keeps its translation`);
    } else {
      labels[method] = { '*': value };
    }
  }
  return labels;
}

/** Text of an external method's button: the site's own label, else the translation (ng:login.form.<method>). */
export function externalLabel(ctx, method) {
  const own = ctx.config?.login?.labels?.[method];
  return own?.[ctx.lang] ?? own?.['*'] ?? ctx.t(`ng:login.form.${method}`);
}

/** Links that start an external login (the login page and the header menu). */
export function externalButtons(ctx, methods, next) {
  const list = externalMethods(methods);
  if (!list.length) {
    return '';
  }
  const query = next && next !== '/' ? `?next=${encodeURIComponent(next)}` : '';
  return html`<div class="external-logins">${list.map((m) => html`<a class="button external-login" rel="nofollow"
href="/login/external/${m.name}${query}">${externalLabel(ctx, m.name)}</a>`)}</div>`;
}

/** Codes of failed external logins on /error (DSpace's OidcLoginFilter, OrcidLoginFilter). */
const LOGIN_ERROR = /^(?:oidc|orcid)\./;

/**
 * Text of /error's code: this plugin's own (auth.error-page.<code>: the OIDC
 * reasons, which dspace-angular 10.1 has no text for; a site may reword them
 * in its i18n/<lang>.json as plain:auth.error-page.<code>), else Angular's
 * (ng:error-page.<code>), else for an unknown OIDC reason the generic one.
 */
function errorText(t, code) {
  for (const key of [`auth.error-page.${code}`, `ng:error-page.${code}`]) {
    const text = t(key);
    if (text && text !== key) {
      return text;
    }
  }
  return code.startsWith('oidc.') ? t('auth.error-page.oidc.generic-error') : '';
}

export function setupExternalLogin(app) {
  app.pageScript('external-login', new URL('./external-login.js', import.meta.url));

  // DSpace sends the browser back to dspace.ui.url after ORCID, OIDC and SAML
  // logins (and Shibboleth without redirectUrl); the home page is cached, so
  // this runs before the cache. A pending login expires after 15 minutes.
  app.intercept((req, url) => (url.pathname === '/' && readPending(req) ? RETURN_PATH : null));

  // 1. Start: to the provider.
  app.route('/login/external/:method', async (ctx) => {
    const next = safeNext(ctx.query.get('next'));
    if (ctx.user) {
      ctx.redirect(next);
    }
    if (!EXTERNAL_METHODS.includes(ctx.params.method)) {
      ctx.fail(404);
    }
    const back = `${siteOrigin(ctx)}${RETURN_PATH}`;
    // GET /api/authn/status (WWW-Authenticate), as the browser would send it from our return page
    const method = externalMethods(await ctx.dspaceAuth.methods({ referer: back })).find((m) => m.name === ctx.params.method);
    if (!method) {
      ctx.redirect(`/login?error=unavailable&next=${encodeURIComponent(next)}`);
    }
    // a relative location (Shibboleth without lazy sessions: /server/shibboleth-login) is on the REST API's host
    const target = new URL(externalLoginUrl(method.location, back), ctx.config.publicRest).href;
    const nonce = randomBytes(24).toString('base64url');
    ctx.redirect(target, 303, {
      'Set-Cookie': pendingCookie(`${nonce}.${Buffer.from(next).toString('base64url')}`, ctx.secureCookies),
    });
  }, { cache: false });

  // 3. Back from the provider: the browser exchanges DSpace's cookie for the token.
  app.route(RETURN_PATH, (ctx) => {
    const pending = readPending(ctx.req);
    if (ctx.user || !pending) {
      ctx.redirect(ctx.user ? pending?.next ?? '/' : '/login?error=external', 303,
        { 'Set-Cookie': pendingCookie(null, ctx.secureCookies) });
    }
    const { t } = ctx;
    return {
      title: t('auth.external.title'),
      bodyClass: 'page-login',
      scripts: ['external-login'],
      headers: { 'Cache-Control': 'private, no-store' },
      cacheable: false,
      body: html`<section class="login-page">
<h1>${t('auth.external.title')}</h1>
<form id="external-login" data-instant="reload" method="post" action="/login/external" data-rest="${ctx.config.publicRest}">
<input type="hidden" name="nonce" value="${pending.nonce}">
<input type="hidden" name="token" value="">
<input type="hidden" name="problem" value="">
<p id="external-login-wait" role="status" hidden>${t('auth.external.wait')}</p>
</form>
<noscript><p class="form-error">${t('auth.external.noscript')}</p>
<p><a href="/login?next=${encodeURIComponent(pending.next)}">${t('auth.login')}</a></p></noscript>
</section>`,
    };
  }, { cache: false });

  // 4. The token from the browser: check it, start the session.
  app.endpoint('POST', '/login/external', async (req, res, ctx) => {
    const form = await ctx.readForm({ checkToken: false });
    const pending = readPending(req);
    if (!pending || form.get('nonce') !== pending.nonce) {
      ctx.fail(403, 'External login: no login in progress or a nonce mismatch');
    }
    const clear = pendingCookie(null, ctx.secureCookies);
    const failed = () => ctx.redirect(`/login?error=external&next=${encodeURIComponent(pending.next)}`, 303, { 'Set-Cookie': clear });
    const token = (form.get('token') ?? '').trim();
    if (!token && NO_DSPACE_LOGIN.test(form.get('problem') ?? '')) {
      // DSpace logged nobody in (it showed its own error, or the visitor
      // gave up at the provider): home, as Angular's "/" without DSpace's cookie
      console.warn('external login: no login at DSpace; back to the home page');
      ctx.redirect('/', 303, { 'Set-Cookie': clear });
    }
    if (!token) {
      // the script reports why (no DSpace cookie, network/CORS error); never the token
      console.error('external login: no token from the browser:', (form.get('problem') ?? '').slice(0, 200) || 'unknown');
      failed();
    }
    let result;
    try {
      result = await ctx.dspaceAuth.adopt(token);
    } catch (error) {
      if (error instanceof DSpaceError && (error.status === 401 || error.status === 403)) {
        console.error('external login: DSpace did not accept the token:', error.status);
        failed();
      }
      throw error;
    }
    const cookie = ctx.beginSession(result);
    ctx.flash(ctx.t('auth.welcome', { name: result.user.name }), 'success');
    ctx.redirect(pending.next, 303, { 'Set-Cookie': [cookie, clear] });
  });

  // dspace-angular's error page (page-error): DSpace sends failed ORCID logins
  // to dspace.ui.url/error?status=401&code=orcid.generic-error, and failed
  // OIDC logins (DSpace 10.2, dspace-iplweb's 10.1) to ...&code=oidc.<reason>.
  // That ends the pending login; with its Set-Cookie the page must never be
  // shared, hence not cached at all (cache: false also keeps concurrent
  // renders apart).
  app.route('/error', (ctx) => {
    const pending = readPending(ctx.req);
    const end = endPendingLogin(ctx);
    const status = /^[1-5]\d\d$/.test(ctx.query.get('status') ?? '') ? ctx.query.get('status') : '500';
    const code = /^[\w.-]{1,80}$/.test(ctx.query.get('code') ?? '') ? ctx.query.get('code') : '';
    const { t } = ctx;
    const text = code ? errorText(t, code) : '';
    const login = LOGIN_ERROR.test(code);
    return {
      title: t(`ng:error-page.description.${status}`),
      status: Number(status) >= 400 ? Number(status) : 200,
      cacheable: false,
      headers: end ? { 'Set-Cookie': end, 'Cache-Control': 'private, no-store' } : {},
      body: html`<section class="page-error">
<h1>${status}</h1>
<h2><small>${t(`ng:error-page.description.${status}`)}</small></h2>
${text ? html`<p${login ? html` role="alert"` : ''}>${text}</p>` : ''}
<p>${login ? html`<a class="button" href="/login?next=${encodeURIComponent(pending?.next ?? '/')}">${t('auth.error-page.login-again')}</a> ` : ''}<a class="button" href="/">${t('ng:404.link.home-page')}</a></p>
</section>`,
    };
  }, { cache: false });
}
