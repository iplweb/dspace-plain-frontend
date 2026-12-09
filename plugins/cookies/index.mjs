// Cookie consent and analytics of dspace-angular 10.1 (Orejime 2, src/app/
// core/cookies/; GoogleAnalyticsService and MatomoService, src/app/statistics/):
//
//   consent notice            at the bottom of every page until the visitor
//                             has decided about every app (Orejime: no
//                             orejime-* cookie yet, or a new app since);
//                             also when only required cookies exist, as
//                             Angular. Orejime's markup and texts: the
//                             purposes, no privacy link (Angular gives the
//                             notice none), "That's ok" / "Decline" (saved
//                             in place: consent.js posts the form below with
//                             fetch), "Customize" (opens the settings); its
//                             look (Orejime's dark box) is the theme's
//   footer "Cookie settings"  the settings (Orejime's modal): with
//                             JavaScript a dialog over the page (consent.js
//                             loads it from /info/cookies), else that page
//   /info/cookies             what the site stores, by purpose; the optional
//                             apps (Google Analytics, Matomo, when configured)
//                             can be switched on and off; "Accept all" /
//                             "Decline all" tick or untick them in the dialog
//                             (Orejime), save at once on the page without it
//   POST /_plain/cookies      saves the choice: the Orejime cookie
//                             (orejime-anonymous / orejime-<uuid>) and, for a
//                             logged-in user, the EPerson metadata
//                             dspace.agreements.cookies (PATCH, as Angular);
//                             answers JSON to consent.js, else back to the
//                             page (POST-redirect-GET)
//   analytics                 consent.js loads gtag.js / analytics.js /
//                             matomo.js only after consent
//   correlation id            with consent to correlation-id a random id in
//                             the CORRELATION-ID cookie, sent to REST as
//                             X-CORRELATION-ID (Angular's LogInterceptor)
//
// Caching: anonymous pages are shared by everybody, so they must not depend
// on a visitor's choice. They carry only what is the same for all (the
// analytics configuration, the hidden notice); consent.js reads the
// orejime-anonymous cookie in the browser and decides there. Logged-in pages
// are never cached: the server puts the user's choice in the page. Without
// JavaScript nothing is tracked and the notice stays hidden; /info/cookies
// works without it.
//
// COOKIE_CONSENT=0 (Angular's info.enableCookieConsentPopup: false) removes
// the notice, the link and the page; like Angular, analytics then never
// load, as nobody can consent.

import { html, raw } from '../../src/core/html.mjs';
import { parseCookies, safeNext } from '../../src/core/server.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { addCspSources } from '../ops/csp.mjs';
import { analyticsConfig, analyticsCsp } from './analytics.mjs';
import { randomUUID } from 'node:crypto';

import {
  ANONYMOUS_COOKIE, CORRELATION_ID_COOKIE, choices, consentCookie, consentCookieName, consentOf, consentOperations,
  correlationCookies, correlationHeader, offeredApps, optionalApps, parseConsent, purposesOf,
} from './consent.mjs';

const PAGE = '/info/cookies';

/** The page being shown, for "back to where I was". */
const here = (ctx) => ctx.url.pathname + ctx.url.search;

/** A translated sentence with HTML in place of a {name} placeholder. */
function withHtml(ctx, key, name, value) {
  const [before, after = ''] = ctx.t(key, { [name]: '\u0000' }).split('\u0000');
  return html`${before}${value}${after}`;
}

/** Orejime's "To learn more, please read our privacy policy." */
function privacyText(ctx) {
  const link = html`<a href="/info/privacy">${ctx.t('ng:cookies.consent.content-modal.privacy-policy.name')}</a>`;
  return withHtml(ctx, 'ng:cookies.consent.content-modal.privacy-policy.text', 'privacyPolicy', link);
}

/** Purpose names of a list of apps, joined (Orejime's {purposes}). */
function purposeList(ctx, apps) {
  return purposesOf(apps).map((p) => ctx.t(`ng:cookies.consent.purpose.${p}`)).join(', ');
}

/** The form token of a logged-in visitor's forms. */
const tokenField = (ctx) => (ctx.session ? html`<input type="hidden" name="_token" value="${ctx.session.formToken}">` : '');

/** The real user (the administrator while impersonating), or null. */
const userOf = (ctx) => ctx.realUser ?? null;

/** Does the request come from consent.js (fetch), which wants JSON back? */
const wantsJson = (req) => (req.headers.accept ?? '').includes('application/json');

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

/** One app of the settings, as Orejime's AppItem: switch, title, labels, description, purpose. */
function appItem(ctx, app, consent) {
  const { t } = ctx;
  const on = app.required || consent[app.name] === true;
  // Angular's required apps are also optOut, so Orejime shows both labels
  const labels = app.required
    ? html` <span class="muted" title="${t('ng:cookies.consent.app.required.description')}">${t('ng:cookies.consent.app.required.title')}</span>
<span class="muted" title="${t('ng:cookies.consent.app.opt-out.description')}">${t('ng:cookies.consent.app.opt-out.title')}</span>`
    : '';
  return html`<li class="cookie-app">
<label><input type="checkbox" name="app" value="${app.name}"${on ? ' checked' : ''}${app.required ? ' disabled' : ''}>
<strong>${t(`ng:cookies.consent.app.title.${app.name}`)}</strong>${labels}</label>
<p class="muted">${t(`ng:cookies.consent.app.description.${app.name}`)}</p>
<p class="muted">${t('ng:cookies.consent.app.purpose')}: ${t(`ng:cookies.consent.purpose.${app.purpose}`)}</p>
</li>`;
}

/**
 * The settings (Orejime's consent modal): a page without JavaScript; with
 * it consent.js shows #cookie-settings in a dialog over the page. Not cached:
 * the switches show the visitor's choice. The parts of Orejime's modal:
 * header (title, description), body ("Accept all" / "Decline all" when
 * something can be switched, then the apps by purpose, in the order of the
 * apps: Angular's createCategories), footer (Save).
 */
function settingsPage(ctx, analytics) {
  const { t } = ctx;
  const apps = offeredApps(analytics);
  const consent = consentOf(parseCookies(ctx.req.headers.cookie), userOf(ctx)) ?? {};
  const title = t('ng:cookies.consent.content-modal.title');
  const toggles = optionalApps(apps).length
    ? html`<p class="cookie-actions cookie-toggles"><button type="submit" name="action" value="accept-all" class="button secondary cookie-enable-all" data-toggle="true">${t('ng:cookies.consent.accept-all')}</button>
<button type="submit" name="action" value="decline-all" class="button secondary cookie-disable-all" data-toggle="false">${t('ng:cookies.consent.decline-all')}</button></p>`
    : '';
  return {
    title,
    cacheable: false,
    head: html`<meta name="robots" content="noindex">`,
    body: html`${ctx.c.breadcrumbs([{ label: t('ng:footer.link.cookies') }])}
<div id="cookie-settings" class="cookie-settings">
<div class="cookie-settings-header">
<h1 id="cookie-settings-title">${title}</h1>
<p>${t('ng:cookies.consent.content-modal.description')} ${privacyText(ctx)}</p>
</div>
<form method="post" action="/_plain/cookies">
${tokenField(ctx)}
<input type="hidden" name="next" value="${safeNext(ctx.query.get('next'), '/')}">
<div class="cookie-settings-body">
${toggles}
${purposesOf(apps).map((purpose) => html`<fieldset><legend>${t(`ng:cookies.consent.purpose.${purpose}`)}</legend>
<ul class="cookie-apps">${apps.filter((a) => a.purpose === purpose).map((a) => appItem(ctx, a, consent))}</ul></fieldset>`)}
</div>
<div class="cookie-settings-footer">
<p class="cookie-actions"><button type="submit" name="action" value="save" class="button cookie-save">${t('ng:cookies.consent.save')}</button></p>
</div>
</form>
</div>`,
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
    'data-apps': apps.map((a) => a.name).join(' '),
    ...(google ? { 'data-ga': google.key } : {}),
    ...(matomo ? { 'data-matomo-url': matomo.trackerUrl, 'data-matomo-site': matomo.siteId } : {}),
    ...decision,
    'data-settings': PAGE,
    'data-close': t('ng:cookies.consent.close'),
  };
  const attrHtml = raw(Object.entries(attrs).map(([k, v]) => ` ${k}="${html`${v}`}"`).join(''));
  const purposes = html`<strong class="cookie-consent-purposes">${purposeList(ctx, apps)}</strong>`;
  return html`<div id="cookie-consent" class="cookie-consent" role="region" aria-label="${t('ng:footer.link.cookies')}" hidden${attrHtml}>
<form class="container" method="post" action="/_plain/cookies">
${tokenField(ctx)}
<input type="hidden" name="next" value="${here(ctx)}">
<p class="cookie-consent-description">${withHtml(ctx, 'ng:cookies.consent.content-notice.description', 'purposes', purposes)}</p>
<p class="cookie-consent-update" hidden>${t('ng:cookies.consent.update')}</p>
<p class="cookie-actions"><button type="submit" name="action" value="accept-all" class="button cookie-accept">${t('ng:cookies.consent.ok')}</button>
<button type="submit" name="action" value="decline-all" class="button secondary cookie-decline">${t('ng:cookies.consent.decline')}</button>
<a class="cookie-learn-more" href="${PAGE}?next=${encodeURIComponent(here(ctx))}">${t('ng:cookies.consent.content-notice.learnMore')}</a></p>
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
    app.style(new URL('./cookies.css', import.meta.url));
    app.pageScript('cookie-consent', new URL('./consent.js', import.meta.url));
    app.cookieSettingsUrl = (ctx) => `${PAGE}?next=${encodeURIComponent(here(ctx))}`;

    // X-CORRELATION-ID on the visitor's REST requests, with consent (Angular's LogInterceptor)
    app.restHeaders((req, session) => correlationHeader(parseCookies(req.headers.cookie), session?.user ?? null));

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
      ctx.plainCookies = { analytics, apps };
      if (optionalApps(apps).length) {
        addCspSources(ctx, analyticsCsp(analytics));
      }
      const user = userOf(ctx);
      if (user && user.consent == null && !ctx.session.consentCopied) {
        ctx.session.consentCopied = true; // once per session, whatever the outcome
        const anonymous = parseConsent(parseCookies(ctx.req.headers.cookie)[ANONYMOUS_COOKIE]);
        if (anonymous) {
          await storeForUser(ctx, anonymous);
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
      const secure = ctx.secureCookies;
      const cookie = [
        consentCookie(consentCookieName(user?.uuid), consent, { secure }),
        ...correlationCookies(consent, parseCookies(req.headers.cookie)[CORRELATION_ID_COOKIE], randomUUID(), { secure }),
      ];
      if (wantsJson(req)) {
        // consent.js saved in place (Orejime saves without leaving the page)
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'Set-Cookie': cookie,
        });
        res.end(JSON.stringify({ consent }));
        return;
      }
      ctx.redirect(safeNext(form.get('next'), PAGE), 303, { 'Set-Cookie': cookie });
    });
  },
};
