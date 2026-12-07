// Logging in and out, like dspace-angular's header login menu and /login page:
// password login through DSpace, the user menu, logout, "forgot password" and
// "register" requests. The rest of a logged-in visitor's work (cache bypass,
// token refresh, CSRF) is done by the core (src/core/auth.mjs, server.mjs).
//
// Config (ungular.config.mjs): angularUrl — the dspace-angular UI, for the pages
// this frontend does not have yet (profile, MyDSpace, other login methods).

import { createApi, list } from '../../src/core/api.mjs';
import { DSpaceError, sessionCookie } from '../../src/core/auth.mjs';
import { html } from '../../src/core/html.mjs';
import { safeNext } from '../../src/core/server.mjs';
import messages from './messages.mjs';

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

function angular(ctx, path) {
  const base = ctx.config.angularUrl || ctx.config.loginUrl?.replace(/\/login\/?$/, '') || '';
  return base ? `${base.replace(/\/$/, '')}${path}` : null;
}

function loginForm(ctx, { next, email = '', error = '', idPrefix = 'login' }) {
  const { t } = ctx;
  return html`<form class="login-form" method="post" action="/login">
<input type="hidden" name="next" value="${next}">
${error ? html`<p class="form-error" role="alert">${error}</p>` : ''}
<label for="${idPrefix}-email">${t('auth.email')}</label>
<input id="${idPrefix}-email" type="email" name="email" value="${email}" autocomplete="username" required>
<label for="${idPrefix}-password">${t('auth.password')}</label>
<input id="${idPrefix}-password" type="password" name="password" autocomplete="current-password" required>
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
    app.messages(messages);
    app.style(new URL('./auth.css', import.meta.url));
    const info = createSiteInfo(app);

    // Header: login menu for visitors, user menu for logged-in users.
    app.slot('header.tools', (ctx) => {
      const { t } = ctx;
      info.refresh();
      if (ctx.user) {
        const profile = angular(ctx, '/profile');
        const mydspace = angular(ctx, '/mydspace');
        return html`<details class="menu user-menu"><summary>${ctx.user.name}</summary>
<ul>
  ${ctx.slot('user.menu')}
  ${mydspace ? html`<li><a href="${mydspace}">${t('auth.mydspace')}</a></li>` : ''}
  ${profile ? html`<li><a href="${profile}">${t('auth.profile')}</a></li>` : ''}
  <li><form method="post" action="/logout"><input type="hidden" name="_token" value="${ctx.session.formToken}"><button type="submit" class="linklike">${t('auth.logout')}</button></form></li>
</ul></details>`;
      }
      const here = ctx.url.pathname === '/login' ? '/' : ctx.url.pathname + ctx.url.search;
      return html`<details class="menu login-menu"><summary>${t('auth.login')}</summary>
<div class="dropdown">${loginForm(ctx, { next: here, idPrefix: 'hdr-login' })}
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
      const others = state.methods.filter((m) => m.name !== 'password');
      const elsewhere = angular(ctx, `/login`);
      return {
        title: t('auth.login'),
        bodyClass: 'page-login',
        body: html`<section class="login-page">
<h1>${t('auth.login.title')}</h1>
${loginForm(ctx, { next, error: ctx.query.get('error') ? t(`auth.error.${ctx.query.get('error')}`) : '' })}
${extraLinks(ctx, state)}
${others.length ? html`<div class="other-methods"><h2>${t('auth.other')}</h2>
<ul>${others.map((m) => html`<li>${elsewhere ? html`<a href="${elsewhere}">${t(`auth.method.${m.name}`)}</a>` : t(`auth.method.${m.name}`)}</li>`)}</ul>
<p class="hint">${t('auth.other.hint')}</p></div>` : ''}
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
        if (error instanceof DSpaceError && (error.status === 401 || error.status === 403)) {
          await page(ctx.t('auth.error.credentials'), 401);
          return;
        }
        throw error;
      }
      if (ctx.session) {
        ctx.sessions.delete(ctx.session.id);
      }
      const session = ctx.sessions.create(result);
      session.flash.push({ text: ctx.t('auth.welcome', { name: result.user.name }), kind: 'success' });
      res.writeHead(303, {
        Location: next,
        'Set-Cookie': sessionCookie(session, { secure: ctx.secureCookies }),
        'Cache-Control': 'no-store',
      });
      res.end();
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
