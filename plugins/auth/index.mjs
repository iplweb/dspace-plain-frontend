// Logging in and out, like dspace-angular's header login menu and /login page:
// password login through DSpace, external logins (Shibboleth, ORCID, OIDC,
// SAML; external.mjs) and the registration of ORCID users without an account
// (registration.mjs), the user menu, logout, "forgot password" and
// "register" requests. The rest of a logged-in visitor's work (cache bypass,
// token refresh, CSRF) is done by the core (src/core/auth.mjs, server.mjs).
//
// Config (plain.config.mjs): angularUrl — the dspace-angular UI, for the user
// menu entries whose plugins are not loaded.

import { createApi, list } from '../../src/core/api.mjs';
import { DSpaceError, sessionCookie } from '../../src/core/auth.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { safeNext } from '../../src/core/server.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { externalButtons, externalMethods, setupExternalLogin } from './external.mjs';
import messages from './messages.mjs';
import { setupExternalRegistration } from './registration.mjs';
import { secondStepForm, setupTwoFactor } from './two-factor.mjs';

const FEATURES_TTL_MS = 5 * 60 * 1000;

/**
 * What anonymous visitors may do on this site (register, reset a password)
 * and which login methods DSpace offers. The same for everybody, so kept in
 * memory and refreshed in the background; the header reads the last value.
 */
function createSiteInfo(app) {
  const state = { features: { registration: false, forgot: false }, methods: [{ name: 'password' }], at: 0 };
  let loading = null;

  async function load() {
    const api = createApi({ rest: app.config.rest, publicRest: app.config.publicRest });
    const sites = await api.get('/api/core/sites');
    const site = list(sites.body, 'sites')[0];
    if (site) {
      const uri = encodeURIComponent(api.objectUri(`/core/sites/${site.uuid}`));
      const check = (feature) => api.get(`/api/authz/authorizations/search/object?uri=${uri}&feature=${feature}`)
        .then((r) => (r.body?.page?.totalElements ?? 0) > 0);
      const [registration, forgot] = await Promise.all([check('epersonRegistration'), check('epersonForgotPassword')]);
      state.features = { registration, forgot };
    }
    state.methods = await app.dspaceAuth.methods();
    state.at = Date.now();
  }

  /** Refreshes when stale; never makes the caller wait unless `wait`. */
  function refresh(wait = false) {
    if (Date.now() - state.at > FEATURES_TTL_MS && !loading) {
      loading = load()
        .catch((error) => console.error('auth: site features:', error.message))
        .finally(() => {
          loading = null;
        });
    }
    return wait && loading ? loading.then(() => state) : Promise.resolve(state);
  }

  return { state, refresh };
}

/**
 * The login methods in DSpace's order, as dspace-angular's log-in component
 * lists them: the password form (also for LDAP, which logs in with the same
 * form post) and a button per external method. Without an interactive method
 * (only IP or X.509) the password form is still shown.
 */
function loginMethods(ctx, state, { next, form }) {
  const externals = new Set(externalMethods(state.methods));
  const parts = [];
  let password = false;
  for (const m of state.methods) {
    if ((m.name === 'password' || m.name === 'ldap') && !password) {
      password = true;
      parts.push(form);
    } else if (externals.has(m)) {
      parts.push(externalButtons(ctx, [m], next));
    }
  }
  if (!parts.length) {
    parts.push(form);
  }
  return parts.map((p, i) => (i ? html`<hr class="login-divider">${p}` : p));
}

/** Messages of /login?error=… (the form's own ones are shown inside it). */
const FORM_ERRORS = ['credentials', 'missing'];
const PAGE_ERRORS = ['expired', 'external', 'unavailable'];

function loginForm(ctx, { next, email = '', error = '', idPrefix = 'login' }) {
  const { t } = ctx;
  // After a failed attempt both fields are marked invalid and point at the
  // message, so a screen reader says it again on each of them.
  const invalid = error ? html` aria-invalid="true" aria-describedby="${idPrefix}-error"` : '';
  return html`<form class="login-form" method="post" action="/login">
<input type="hidden" name="next" value="${next}">
${error ? html`<p class="form-error" id="${idPrefix}-error" role="alert">${error}</p>` : ''}
<label for="${idPrefix}-email">${t('auth.email')}</label>
<input id="${idPrefix}-email" type="email" name="email" value="${email}" autocomplete="username" required${invalid}>
<label for="${idPrefix}-password">${t('auth.password')}</label>
<input id="${idPrefix}-password" type="password" name="password" autocomplete="current-password" required${invalid}>
<button type="submit" class="button">${t('auth.login')}</button>
</form>`;
}

function extraLinks(ctx, info) {
  const { t } = ctx;
  if (!info.features.forgot && !info.features.registration) {
    return '';
  }
  return html`<p class="links">${info.features.forgot ? html`<a href="/forgot">${t('auth.forgot')}</a>` : ''}
${info.features.registration ? html`<a href="/register">${t('auth.register')}</a>` : ''}</p>`;
}

/** Renders a whole page from an endpoint (for form posts that show the form again). */
async function sendPage(res, ctx, page, status = 200, headers = {}) {
  const body = String(await ctx.c.document(page));
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    ...headers,
  });
  res.end(body);
}

export default {
  name: 'auth',
  setup(app) {
    useAngularMessages(app);
    app.messages(messages);
    app.style(new URL('./auth.css', import.meta.url));
    app.style(new URL('./user.css', import.meta.url), { scope: 'user' });
    const info = createSiteInfo(app);
    setupExternalLogin(app);
    setupTwoFactor(app);
    // "Connect to an existing user" on /external-login/<token>: Angular's
    // ds-log-in without the method of the registration, coming back to `next`
    setupExternalRegistration(app, {
      async loginBox(ctx, next, exclude) {
        const state = await info.refresh(true);
        const methods = state.methods.filter((m) => m.name !== exclude);
        if (!methods.some((m) => m.name === 'password' || m.name === 'ldap') && !externalMethods(methods).length) {
          return '';
        }
        return loginMethods(ctx, { ...state, methods }, { next, form: loginForm(ctx, { next, idPrefix: 'connect-login' }) });
      },
    });

    // Angular's user menu (shared/auth-nav-menu/user-menu). Pages this frontend
    // does not have yet point to dspace-angular; a plugin that adds one
    // replaces the link: app.menu('user', { id: 'mydspace', href: '/mydspace' }).
    app.menu('user', { id: 'profile', label: 'ng:nav.profile', angular: '/profile', order: 10 });
    app.menu('user', { id: 'mydspace', label: 'ng:nav.mydspace', angular: '/mydspace', order: 20 });
    app.menu('user', { id: 'subscriptions', label: 'ng:nav.subscriptions', angular: '/subscriptions', order: 30 });

    // Header: login menu for visitors, user menu for logged-in users.
    app.slot('header.tools', (ctx) => {
      const { t } = ctx;
      info.refresh();
      if (ctx.user) {
        // Angular's user menu: name and email, Profile, MyDSpace, Subscriptions, Log out
        return html`<details class="menu user-menu"><summary>${ctx.user.name}</summary>
<ul aria-label="${t('ng:nav.user-profile-menu-and-logout')}">
  <li class="who"><span>${ctx.user.name}</span><span class="muted">${ctx.user.email}</span></li>
  ${ctx.menu('user').map((e) => html`<li><a href="${e.href}"${e.current ? raw(' aria-current="page"') : ''}>${t(e.label)}${e.external ? html`<span aria-hidden="true"> ↗</span>` : ''}</a></li>`)}
  ${ctx.slot('user.menu')}
  <li><form method="post" action="/logout"><input type="hidden" name="_token" value="${ctx.session.formToken}"><button type="submit" class="linklike">${t('auth.logout')}</button></form></li>
</ul></details>`;
      }
      const here = ctx.url.pathname === '/login' ? '/' : ctx.url.pathname + ctx.url.search;
      return html`<details class="menu login-menu"><summary>${t('auth.login')}</summary>
<div class="dropdown">${loginMethods(ctx, info.state, { next: here, form: loginForm(ctx, { next: here, idPrefix: 'hdr-login' }) })}
${extraLinks(ctx, info.state)}</div></details>`;
    });

    // Messages left for the next page (saved, logged out…).
    app.slot('page.top', (ctx) => ctx.takeFlash().map((m) => html`<p class="flash flash-${m.kind}" role="status">${m.text}</p>`));

    app.route('/login', async (ctx) => {
      const next = safeNext(ctx.query.get('next'));
      if (ctx.user) {
        return { redirect: next, cacheable: false };
      }
      const state = await info.refresh(true);
      const { t } = ctx;
      const error = ctx.query.get('error');
      return {
        title: t('auth.login'),
        bodyClass: 'page-login',
        body: html`<section class="login-page">
<h1>${t('auth.login.title')}</h1>
${PAGE_ERRORS.includes(error) ? html`<p class="form-error" role="alert">${t(`auth.error.${error}`)}</p>` : ''}
${loginMethods(ctx, state, { next, form: loginForm(ctx, { next, error: FORM_ERRORS.includes(error) ? t(`auth.error.${error}`) : '' }) })}
${extraLinks(ctx, state)}
</section>`,
      };
    });

    app.endpoint('POST', '/login', async (req, res, ctx) => {
      const form = await ctx.readForm({ checkToken: false });
      const next = safeNext(form.get('next'));
      const email = (form.get('email') ?? '').trim();
      const password = form.get('password') ?? '';
      const page = async (error, status) => sendPage(res, ctx, {
        title: ctx.t('auth.login'),
        body: html`<section class="login-page"><h1>${ctx.t('auth.login.title')}</h1>
${loginForm(ctx, { next, email, error })}</section>`,
      }, status);
      if (!email || !password) {
        await page(ctx.t('auth.error.missing'), 400);
        return;
      }
      let result;
      try {
        result = await ctx.dspaceAuth.login(email, password);
      } catch (error) {
        if (error instanceof DSpaceError && error.twoFactor?.ticket) {
          await sendPage(res, ctx, secondStepPage(ctx, error.twoFactor, next));
          return;
        }
        if (error instanceof DSpaceError && (error.status === 401 || error.status === 403)) {
          await page(ctx.t('auth.error.credentials'), 401);
          return;
        }
        throw error;
      }
      welcome(res, ctx, result, next);
    });

    /** Logged in: starts the session and goes on to `next`. */
    function welcome(res, ctx, result, next) {
      const cookie = ctx.beginSession(result);
      ctx.flash(ctx.t('auth.welcome', { name: result.user.name }), 'success');
      res.writeHead(303, { Location: next, 'Set-Cookie': cookie, 'Cache-Control': 'no-store' });
      res.end();
    }

    // Two-factor login (two-factor.mjs): the password was right, DSpace asks
    // for a code or a security key. The page carries DSpace's ticket for the
    // second step; the password is not kept anywhere.
    function secondStepPage(ctx, step, next) {
      return {
        title: ctx.t('twofactor.login.title'),
        bodyClass: 'page-login',
        ui: true,
        scripts: ['two-factor'],
        body: html`<section class="login-page"><h1>${ctx.t('twofactor.login.title')}</h1>
${secondStepForm(ctx, step, next)}
<p class="links"><a href="/login?next=${encodeURIComponent(next)}">${ctx.t('twofactor.login.restart')}</a></p></section>`,
      };
    }

    // reloading the page of the second step, or its address typed in
    app.route('/login/two-factor', (ctx) => ctx.redirect('/login'), { cache: false });

    app.endpoint('POST', '/login/two-factor', async (req, res, ctx) => {
      const form = await ctx.readForm({ checkToken: false });
      const next = safeNext(form.get('next'));
      let result;
      try {
        result = await ctx.dspaceAuth.loginSecondStep({
          ticket: form.get('ticket') ?? '', code: (form.get('code') ?? '').trim(), assertion: form.get('assertion') ?? '',
        });
      } catch (error) {
        if (!(error instanceof DSpaceError) || (error.status !== 401 && error.status !== 403)) {
          throw error;
        }
        if (error.twoFactor?.ticket) {
          await sendPage(res, ctx, secondStepPage(ctx, error.twoFactor, next), 401);
          return;
        }
        await sendPage(res, ctx, {
          title: ctx.t('auth.login'),
          body: html`<section class="login-page"><h1>${ctx.t('auth.login.title')}</h1>
${loginForm(ctx, { next, error: ctx.t('twofactor.error.expired') })}</section>`,
        }, 401);
        return;
      }
      welcome(res, ctx, result, next);
    });

    app.endpoint('POST', '/logout', async (req, res, ctx) => {
      if (ctx.session) {
        await ctx.readForm();
        try {
          await ctx.dspaceAuth.logout(ctx.session);
        } catch (error) {
          // the local session ends anyway; DSpace forgets the token when it expires
          console.error('logout at DSpace failed:', error.message);
        }
        ctx.sessions.delete(ctx.session.id);
      }
      res.writeHead(303, {
        Location: '/',
        'Set-Cookie': sessionCookie(null, { secure: ctx.secureCookies }),
        'Cache-Control': 'no-store',
      });
      res.end();
    });

    // "Forgot password" and "Register": DSpace e-mails a link (to the UI set in
    // dspace.ui.url) where the visitor sets the password.
    for (const kind of ['forgot', 'register']) {
      const feature = kind === 'forgot' ? 'forgot' : 'registration';
      const formPage = (ctx, { email = '', error = '', done = false } = {}) => ({
        title: ctx.t(`auth.${kind}.title`),
        body: html`<section class="login-page"><h1>${ctx.t(`auth.${kind}.title`)}</h1>
${done ? html`<p class="flash flash-success" role="status">${ctx.t(`auth.${kind}.sent`, { email })}</p>`
    : html`<p>${ctx.t(`auth.${kind}.intro`)}</p>
<form class="login-form" method="post" action="/${kind}">
${error ? html`<p class="form-error" role="alert">${error}</p>` : ''}
<label for="${kind}-email">${ctx.t('auth.email')}</label>
<input id="${kind}-email" type="email" name="email" value="${email}" autocomplete="email" required>
<button type="submit" class="button">${ctx.t(`auth.${kind}.submit`)}</button></form>`}
</section>`,
      });

      app.route(`/${kind}`, async (ctx) => {
        const state = await info.refresh(true);
        if (!state.features[feature]) {
          ctx.fail(404);
        }
        return formPage(ctx);
      });

      app.endpoint('POST', `/${kind}`, async (req, res, ctx) => {
        const form = await ctx.readForm({ checkToken: false });
        const email = (form.get('email') ?? '').trim();
        const state = await info.refresh(true);
        if (!state.features[feature]) {
          ctx.fail(404);
        }
        const csrf = await ctx.dspaceAuth.newCsrf();
        const type = kind === 'forgot' ? 'forgot' : 'register';
        const response = await ctx.dspaceAuth.send(csrf, null, 'POST',
          `/api/eperson/registrations?accountRequestType=${type}`,
          { body: JSON.stringify({ email }), contentType: 'application/json' });
        if (response.ok) {
          await response.arrayBuffer();
          await sendPage(res, ctx, formPage(ctx, { email, done: true }));
          return;
        }
        const error = await ctx.dspaceAuth.errorFrom(response);
        await sendPage(res, ctx, formPage(ctx, { email, error: error.message }), response.status);
      });
    }
  },
};
