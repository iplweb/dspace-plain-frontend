// Cookie consent and analytics of dspace-angular 10.1 (Orejime, src/app/core/
// cookies/; GoogleAnalyticsService and MatomoService, src/app/statistics/):
//
//   footer "Cookie settings"  -> /info/cookies (Angular: the Orejime dialog)
//   /info/cookies             what the site stores, by purpose; the optional
//                             apps (Google Analytics, Matomo, when configured)
//                             can be switched on and off
//   POST /_plain/cookies      saves the choice: the Orejime cookie
//                             (orejime-anonymous / orejime-<uuid>) and, for a
//                             logged-in user, the EPerson metadata
//                             dspace.agreements.cookies (PATCH, as Angular);
//                             then back to the page (POST-redirect-GET)
//   consent notice            at the bottom of every page while the visitor
//                             has not decided about the optional apps
//                             (consent.js reveals it; Accept / Decline post
//                             the form above, Customize opens /info/cookies)
//   analytics                 consent.js loads gtag.js / analytics.js /
//                             matomo.js only after consent
//
// Caching: anonymous pages are shared by everybody, so they must not depend
// on a visitor's choice. They carry only what is the same for all (the
// analytics configuration, the hidden notice); consent.js reads the
// orejime-anonymous cookie in the browser and decides there. Logged-in pages
// are never cached: the server puts the user's choice in the page. Without
// JavaScript nothing is tracked and the notice stays hidden; /info/cookies
// works without it.
//
// With nothing to consent to (no analytics configured) pages get no notice
// and no script, as before. COOKIE_CONSENT=0 (Angular's
// info.enableCookieConsentPopup: false) removes the link and the page; like
// Angular, analytics then never load, as nobody can consent.

import { html, raw } from '../../src/core/html.mjs';
import { parseCookies, safeNext } from '../../src/core/server.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { addCspSources } from '../ops/csp.mjs';
import { analyticsConfig, analyticsCsp } from './analytics.mjs';
import {
  ANONYMOUS_COOKIE, choices, consentCookie, consentCookieName, consentOf, consentOperations, offeredApps,
  optionalApps, parseConsent,
} from './consent.mjs';
import messages from './messages.mjs';

const PAGE = '/info/cookies';
const PURPOSES = ['functional', 'statistical'];

/** The page being shown, for "back to where I was". */
const here = (ctx) => ctx.url.pathname + ctx.url.search;

/** A translated sentence with an HTML link in place of a {name} placeholder. */
function withLink(ctx, key, name, link) {
  const [before, after = ''] = ctx.t(key, { [name]: '\u0000' }).split('\u0000');
  return html`${before}${link}${after}`;
}

/** Purpose names of a list of apps, joined (Orejime's {purposes}). */
function purposeList(ctx, apps) {
  return [...new Set(apps.map((a) => a.purpose))].map((p) => ctx.t(`ng:cookies.consent.purpose.${p}`)).join(', ');
}

/** The real user (the administrator while impersonating), or null. */
const userOf = (ctx) => ctx.realUser ?? null;

/**
 * Stores a logged-in user's choice in the EPerson as Angular's
 * setSettingsForUser does. Angular diffs its cached EPerson; the session
 * keeps no metadata, so the EPerson is read first (as the end user agreement
 * does). Not while impersonating: the choice is the administrator's, and
 * REST calls then act as the other user.
 */
async function storeForUser(ctx, consent) {
  const user = userOf(ctx);
  ctx.session.user = { ...ctx.session.user, consent: JSON.stringify(consent) };
  if (ctx.session.impersonating) {
    return;
  }
  // GET /api/eperson/epersons/<uuid>, then PATCH it with the difference
  // (dspace.agreements.cookies), only when there is one
  const person = await ctx.api.get(`/api/eperson/epersons/${user.uuid}`);
  if (!person.ok) {
    console.error('cookie consent: could not read EPerson', user.uuid, person.status);
    return;
  }
  const ops = consentOperations(person.body?.metadata, consent);
  if (!ops.length) {
    return;
  }
  const result = await ctx.api.patch(`/api/eperson/epersons/${user.uuid}`, ops);
  if (!result.ok) {
    console.error('cookie consent: could not store the choice in the EPerson', user.uuid, result.status);
  }
}

function settingsPage(ctx, analytics) {
  const { t } = ctx;
  const apps = offeredApps(analytics);
  const optional = optionalApps(apps);
  const consent = consentOf(parseCookies(ctx.req.headers.cookie), userOf(ctx)) ?? {};
  const next = safeNext(ctx.query.get('next'), '/');
  const title = t('ng:cookies.consent.content-modal.title');
  const policy = html`<a href="/info/privacy">${t('ng:cookies.consent.content-modal.privacy-policy.name')}</a>`;
  const app = (a) => html`<li class="cookie-app">
<label><input type="checkbox" name="app" value="${a.name}"${a.required || consent[a.name] === true ? ' checked' : ''}${a.required ? ' disabled' : ''}>
<strong>${t(`ng:cookies.consent.app.title.${a.name}`)}</strong>${a.required ? html` <span class="muted" title="${t('ng:cookies.consent.app.required.description')}">${t('ng:cookies.consent.app.required.title')}</span>` : ''}</label>
<p class="muted">${t(`ng:cookies.consent.app.description.${a.name}`)}</p>
</li>`;
  return {
    title,
    cacheable: false,
    head: html`<meta name="robots" content="noindex">`,
    body: html`${ctx.c.breadcrumbs([{ label: t('ng:footer.link.cookies') }])}
<h1>${title}</h1>
<p>${t('ng:cookies.consent.content-modal.description')}</p>
<p>${withLink(ctx, 'ng:cookies.consent.content-modal.privacy-policy.text', 'privacyPolicy', policy)}</p>
<form class="cookie-settings" method="post" action="/_plain/cookies">
${ctx.session ? html`<input type="hidden" name="_token" value="${ctx.session.formToken}">` : ''}
<input type="hidden" name="next" value="${next}">
${PURPOSES.map((purpose) => {
    const list = apps.filter((a) => a.purpose === purpose);
    return list.length ? html`<fieldset><legend>${t(`ng:cookies.consent.purpose.${purpose}`)}</legend>
<ul class="cookie-apps">${list.map(app)}</ul></fieldset>` : '';
  })}
${optional.length
    ? html`<p class="cookie-actions"><button type="submit" name="action" value="decline-all" class="button secondary">${t('ng:cookies.consent.decline-all')}</button>
<button type="submit" name="action" value="save" class="button secondary">${t('ng:cookies.consent.accept-selected')}</button>
<button type="submit" name="action" value="accept-all" class="button">${t('ng:cookies.consent.accept-all')}</button></p>`
    : html`<p class="muted">${t('cookies.only-required')}</p>`}
</form>`,
  };
}

/** The consent notice (hidden; consent.js shows it) with what consent.js needs to know. */
function notice(ctx, analytics, apps) {
  const { t } = ctx;
  const user = userOf(ctx);
  const { google, matomo } = analytics;
  // logged-in pages are not cached: the server knows the choice; anonymous
  // pages are shared, so the browser reads the cookie
  const decision = user
    ? { 'data-consent': JSON.stringify(consentOf(parseCookies(ctx.req.headers.cookie), user) ?? {}) }
    : { 'data-cookie': ANONYMOUS_COOKIE };
  const attrs = {
    'data-apps': optionalApps(apps).map((a) => a.name).join(' '),
    ...(google ? { 'data-ga': google.key } : {}),
    ...(matomo ? { 'data-matomo-url': matomo.trackerUrl, 'data-matomo-site': matomo.siteId } : {}),
    ...decision,
  };
  const attrHtml = raw(Object.entries(attrs).map(([k, v]) => ` ${k}="${html`${v}`}"`).join(''));
  const policy = html`<a href="/info/privacy">${t('ng:cookies.consent.content-modal.privacy-policy.name')}</a>`;
  return html`<div id="cookie-consent" class="cookie-consent" role="region" aria-label="${t('ng:footer.link.cookies')}" hidden${attrHtml}>
<form class="container" method="post" action="/_plain/cookies">
${ctx.session ? html`<input type="hidden" name="_token" value="${ctx.session.formToken}">` : ''}
<input type="hidden" name="next" value="${here(ctx)}">
<p class="cookie-consent-update" hidden>${t('ng:cookies.consent.update')}</p>
<p>${t('ng:cookies.consent.content-notice.description', { purposes: purposeList(ctx, apps) })}
${withLink(ctx, 'ng:cookies.consent.content-modal.privacy-policy.text', 'privacyPolicy', policy)}</p>
<p class="cookie-actions"><button type="submit" name="action" value="accept-all" class="button">${t('ng:cookies.consent.ok')}</button>
<button type="submit" name="action" value="decline-all" class="button secondary">${t('ng:cookies.consent.decline')}</button>
<a href="${PAGE}?next=${encodeURIComponent(here(ctx))}">${t('ng:cookies.consent.content-notice.learnMore')}</a></p>
</form>
</div>`;
}

export default {
  name: 'cookies',
  setup(app) {
    if (app.config.cookieConsent === false) {
      return;
    }
    useAngularMessages(app);
    app.messages(messages);
    app.style(new URL('./cookies.css', import.meta.url));
    app.pageScript('cookie-consent', new URL('./consent.js', import.meta.url));
    app.cookieSettingsUrl = (ctx) => `${PAGE}?next=${encodeURIComponent(here(ctx))}`;

    // footer: Angular's "Cookie settings" button, first in the list
    app.slot('footer.links', (ctx) => html`<a href="${app.cookieSettingsUrl(ctx)}">${ctx.t('ng:footer.link.cookies')}</a>`);

    // before a page is drawn: the analytics configuration (shared cache), the
    // CSP sources it needs, and Angular's initializeUser for a logged-in user
    // without stored choices (the anonymous choice is copied into the EPerson)
    app.component('document', async (ctx, page, next) => {
      if (page?.status === 503) {
        return next(ctx, page); // drawn without the REST API
      }
      const analytics = await analyticsConfig(ctx);
      const apps = offeredApps(analytics);
      if (optionalApps(apps).length) {
        ctx.plainCookies = { analytics, apps };
        addCspSources(ctx, analyticsCsp(analytics));
        const user = userOf(ctx);
        if (user && user.consent == null && !ctx.session.consentCopied) {
          ctx.session.consentCopied = true; // once per session, whatever the outcome
          const anonymous = parseConsent(parseCookies(ctx.req.headers.cookie)[ANONYMOUS_COOKIE]);
          if (anonymous) {
            await storeForUser(ctx, anonymous);
          }
        }
      }
      return next(ctx, page);
    });

    app.slot('body.end', (ctx) => {
      if (!ctx.plainCookies || ctx.url.pathname === PAGE) { // the settings page asks itself
        return '';
      }
      ctx.useScript('cookie-consent');
      return notice(ctx, ctx.plainCookies.analytics, ctx.plainCookies.apps);
    });

    app.route(PAGE, async (ctx) => settingsPage(ctx, await analyticsConfig(ctx)), { cache: false });

    app.endpoint('POST', '/_plain/cookies', async (req, res, ctx) => {
      const form = await ctx.readForm();
      const apps = offeredApps(await analyticsConfig(ctx));
      const action = form.get('action');
      const accept = action === 'accept-all' ? 'all' : action === 'decline-all' ? 'none' : new Set(form.getAll('app'));
      const consent = choices(apps, accept);
      const user = userOf(ctx);
      if (user) {
        await storeForUser(ctx, consent);
      }
      const cookie = consentCookie(consentCookieName(user?.uuid), consent, { secure: ctx.secureCookies });
      ctx.redirect(safeNext(form.get('next'), PAGE), 303, { 'Set-Cookie': cookie });
    });
  },
};
