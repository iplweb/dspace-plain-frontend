// "Follow" on community and collection pages: e-mail subscriptions and the RSS
// feed.
//
// dspace-iplweb "Follow" (docs/parity-iplweb.md I3; dspace-iplweb
// docs/follow.md): on community and collection pages, next to the title, a
// menu with
//   - e-mail notifications: DSpace's own subscriptions (daily / weekly /
//     monthly). Logged in: "E-mail me about new items", or "Change
//     notifications" when subscribed, opening /communities/<uuid>/follow (the
//     form of Angular's subscription dialog, same REST calls). Not logged in:
//     a hint and "Log in", which comes back to the page. Administrators also
//     see where the e-mails come from;
//   - the RSS feed of the community or collection (newest items first): its
//     address in a field to copy; follow.js adds "Copy RSS feed address"
//     (Clipboard API).
// It also puts the feeds' <link rel="alternate"> (RSS + Atom) into the head of
// community and collection pages (instead of the search tab's Atom link),
// adds the RSS twin of the search page's Atom link plus the OpenSearch service
// link, and hides the "RSS" link of search results unless
// DSPACE_FOLLOW_RSSICON=true (dspace-iplweb's follow.rssIcon, off by default:
// the feeds stay). DSPACE_FOLLOW_ENABLED=false hides the menu only.
// Everything about feeds depends on websvc.opensearch.enable.

import { list } from '../../../src/core/api.mjs';
import { uriFeatures } from '../../../src/core/authz.mjs';
import { html, raw } from '../../../src/core/html.mjs';
import { isUuid } from '../../../src/layout/util.mjs';
import { useAngularMessages } from '../../../plugins/common/i18n.mjs';
import {
  emailState, feedLinks, feedUrl, FREQUENCIES, followSettings, returnPath, serviceEnabled, settingsFromEnv,
  subscriptionBody,
} from './model.mjs';

const messages = {
  en: {
    'iplweb.follow.button': 'Follow',
    'iplweb.follow.button.label': 'Follow new items: e-mail notifications or RSS feed',
    'iplweb.follow.email.heading': 'E-mail notifications',
    'iplweb.follow.email.subscribe': 'E-mail me about new items',
    'iplweb.follow.email.manage': 'Change notifications',
    'iplweb.follow.email.active': 'You get e-mails about new items here.',
    'iplweb.follow.email.login-hint': 'Log in to get an e-mail about new items here: daily, weekly or monthly.',
    'iplweb.follow.email.login': 'Log in',
    'iplweb.follow.email.unavailable': 'E-mail notifications are not available here for your account.',
    'iplweb.follow.email.loading': 'Checking…',
    'iplweb.follow.email.admin-hint': 'Administrators: the e-mails are sent by the scheduled tasks (Cronicle, dspace_subscription_*) and need the mail settings of the configurator.',
    'iplweb.follow.rss.heading': 'RSS feed',
    'iplweb.follow.rss.copy': 'Copy RSS feed address',
    'iplweb.follow.rss.hint': 'Paste it into a feed reader (e.g. Feedly, Inoreader, Thunderbird) or a website to see new items.',
    'iplweb.follow.rss.copied': 'Feed address copied',
    'iplweb.follow.rss.copy-manually': 'Copy the address (Ctrl+C):',
  },
  pl: {
    'iplweb.follow.button': 'Obserwuj',
    'iplweb.follow.button.label': 'Obserwuj nowe pozycje: powiadomienia e-mailem lub kanał RSS',
    'iplweb.follow.email.heading': 'Powiadomienia e-mailem',
    'iplweb.follow.email.subscribe': 'Powiadamiaj mnie o nowych pozycjach',
    'iplweb.follow.email.manage': 'Zmień powiadomienia',
    'iplweb.follow.email.active': 'Dostajesz e-maile o nowych pozycjach.',
    'iplweb.follow.email.login-hint': 'Zaloguj się, aby dostawać e-mailem informacje o nowych pozycjach: codziennie, co tydzień lub co miesiąc.',
    'iplweb.follow.email.login': 'Zaloguj się',
    'iplweb.follow.email.unavailable': 'Powiadomienia e-mailem nie są tu dostępne dla Twojego konta.',
    'iplweb.follow.email.loading': 'Sprawdzam…',
    'iplweb.follow.email.admin-hint': 'Dla administratorów: e-maile wysyłają zadania zaplanowane (Cronicle, dspace_subscription_*), potrzebne są ustawienia poczty w konfiguratorze.',
    'iplweb.follow.rss.heading': 'Kanał RSS',
    'iplweb.follow.rss.copy': 'Kopiuj adres kanału RSS',
    'iplweb.follow.rss.hint': 'Wklej go do czytnika RSS (np. Feedly, Inoreader, Thunderbird) lub na stronę WWW, aby widzieć nowe pozycje.',
    'iplweb.follow.rss.copied': 'Adres kanału skopiowany',
    'iplweb.follow.rss.copy-manually': 'Skopiuj adres (Ctrl+C):',
  },
};

const ICON_BELL = html`<svg class="iplweb-follow-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M12 2a6 6 0 0 0-6 6v4.5L4 16v1h16v-1l-2-3.5V8a6 6 0 0 0-6-6zm-2.5 17a2.5 2.5 0 0 0 5 0z"/></svg>`;
const ICON_MAIL = html`<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="m3 7 9 6 9-6" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
const ICON_LOGIN = html`<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M14 4h5v16h-5M4 12h11m-4-4 4 4-4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_RSS = html`<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="6" cy="18" r="2"/><path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`;

/** Community and collection pages (every tab): kind, plural, uuid. */
const PAGE = /^\/(communities|collections)\/([0-9a-fA-F-]{36})(?:\/|$)/;
const KIND = { communities: 'community', collections: 'collection' };

export default {
  name: 'iplweb-follow',
  setup(app) {
    useAngularMessages(app);
    app.messages(messages);
    app.pageScript('iplweb-follow', new URL('./follow.js', import.meta.url));
    app.pageStyle('iplweb-follow', new URL('./follow.css', import.meta.url));
    app.siteFeatures('administratorOf');
    const settings = app.config.follow ? followSettings(app.config) : settingsFromEnv(process.env);

    /** The two OpenSearch properties (shared cache): { rss, atom } feed builders, or null when off. */
    async function feedService(ctx) {
      const [enable, context] = await Promise.all([
        ctx.api.get('/api/config/properties/websvc.opensearch.enable', ctx.shared),
        ctx.api.get('/api/config/properties/websvc.opensearch.svccontext', ctx.shared),
      ]);
      if (!enable.ok || !serviceEnabled(enable.body?.values)) {
        return null;
      }
      const svc = context.ok ? context.body?.values?.[0] : undefined;
      return svc ? { base: ctx.config.publicRest, svc } : null;
    }

    /** The subscriptions of the user to this object (Angular's getSubscriptionsByPersonDSO). */
    async function subscriptionsOf(ctx, uuid) {
      const r = await ctx.api.get(`/api/core/subscriptions/search/findByEPersonAndDso?resource=${uuid}&eperson_id=${ctx.user.uuid}`);
      return r.ok ? list(r.body, 'subscriptions') : [];
    }

    // Before a community/collection page is rendered (slots are synchronous):
    // the feed and, for logged-in users, the state of the e-mail part.
    app.guard(async (ctx) => {
      const m = PAGE.exec(ctx.url.pathname);
      if (!m) {
        return;
      }
      const uuid = m[2].toLowerCase();
      const service = await feedService(ctx);
      const state = {
        uuid,
        kind: KIND[m[1]],
        plural: m[1],
        feed: service ? { rss: feedUrl(service.base, service.svc, uuid, 'rss'), atom: feedUrl(service.base, service.svc, uuid, 'atom') } : null,
        email: emailState(Boolean(ctx.user)),
        admin: false,
      };
      if (ctx.user && settings.enabled) {
        const uri = ctx.api.objectUri(`/core/${m[1]}/${uuid}`);
        const [granted, admin] = await Promise.all([uriFeatures(ctx.api, uri, ['canSubscribeDso']), ctx.can('administratorOf')]);
        const can = granted.has('canSubscribeDso');
        state.admin = admin;
        state.email = emailState(true, can, can ? (await subscriptionsOf(ctx, uuid)).length > 0 : undefined);
      }
      ctx.iplwebFollow = state;
    });

    // ---- head: feed autodiscovery ------------------------------------------------

    app.slot('head', (ctx, page) => {
      const out = [];
      const f = ctx.iplwebFollow;
      const comcol = f && page.dso?.uuid === f.uuid;
      if (comcol && f.feed) {
        out.push(feedLinks(page.dso.name, f.feed.rss, f.feed.atom)
          .map((l) => html`<link rel="${l.rel}" type="${l.type}" title="${l.title}" href="${l.href}">`));
      }
      const search = /\bpage-search\b/.test(page.bodyClass ?? '');
      if (search && page.head) {
        // the search page's Atom link of the current search: add its RSS twin
        // and the OpenSearch service, as upstream's ds-rss
        const atom = /<link rel="alternate" type="application\/atom\+xml" title="[^"]*" href="([^"]+)">/.exec(String(page.head));
        if (atom) {
          const rss = atom[1].replace(/([?&])format=atom\b/, '$1format=rss');
          out.push(raw(`<link rel="alternate" type="application/rss+xml" title="Sitewide RSS feed" href="${rss}">`));
          // the OpenSearch description (upstream points at …/search/service, which DSpace answers with 404)
          out.push(html`<link rel="search" type="application/opensearchdescription+xml" title="${ctx.config.siteName}" href="/opensearch/service">`);
        }
      }
      if (!settings.rssIcon && (search || comcol)) {
        // follow.rssIcon: false hides the RSS link of search results; the feeds stay
        out.push(raw('<style>.search-head a.rss{display:none}</style>'));
      }
      return out;
    });

    // Community/collection pages: the feeds above replace the search tab's
    // Atom link (as dspace-iplweb's patched ds-rss adds none where the follow
    // button has its own).
    app.component('document', (ctx, page, next) => {
      const f = ctx.iplwebFollow;
      if (f?.feed && page.dso?.uuid === f.uuid && page.head) {
        const head = String(page.head).replace(/<link rel="alternate" type="application\/atom\+xml"[^>]*>/g, '');
        return next(ctx, { ...page, head: raw(head) });
      }
      return next(ctx, page);
    });

    if (!settings.enabled) {
      return;
    }

    // ---- the menu ----------------------------------------------------------------

    function loginHref(ctx) {
      const back = returnPath(ctx.url.pathname + ctx.url.search);
      if (app.plugins.includes('auth')) {
        return `/login?next=${encodeURIComponent(back)}`;
      }
      return ctx.config.loginUrl || '';
    }

    function emailPart(ctx, f) {
      const { t } = ctx;
      const follow = `/${f.plural}/${f.uuid}/follow`;
      switch (f.email) {
        case 'anonymous': {
          const login = loginHref(ctx);
          return html`<p class="iplweb-follow-note" data-test="iplweb-follow-login-hint">${t('iplweb.follow.email.login-hint')}</p>
${login ? html`<a class="iplweb-follow-item" href="${login}" data-test="iplweb-follow-login">${ICON_LOGIN}<span>${t('iplweb.follow.email.login')}</span></a>` : ''}`;
        }
        case 'subscribe':
          return html`<a class="iplweb-follow-item" href="${follow}" data-test="iplweb-follow-subscribe">${ICON_MAIL}<span>${t('iplweb.follow.email.subscribe')}</span></a>`;
        case 'manage':
          return html`<p class="iplweb-follow-note iplweb-follow-active"><span aria-hidden="true">✓</span> ${t('iplweb.follow.email.active')}</p>
<a class="iplweb-follow-item" href="${follow}" data-test="iplweb-follow-subscribe">${ICON_MAIL}<span>${t('iplweb.follow.email.manage')}</span></a>`;
        case 'unavailable':
          return html`<p class="iplweb-follow-note">${t('iplweb.follow.email.unavailable')}</p>`;
        default:
          return html`<p class="iplweb-follow-note" aria-busy="true">${t('iplweb.follow.email.loading')}</p>`;
      }
    }

    function adminHint(ctx) {
      return html`<p class="iplweb-follow-note iplweb-follow-admin" data-test="iplweb-follow-admin-hint">${ctx.t('iplweb.follow.email.admin-hint')}</p>`;
    }

    function menu(ctx, dso) {
      const f = ctx.iplwebFollow;
      if (!f || f.uuid !== dso.uuid) {
        return '';
      }
      const { t } = ctx;
      const id = `iplweb-follow-${dso.uuid}`;
      ctx.useScript('iplweb-follow');
      ctx.useStyle('iplweb-follow');
      return html`<details class="iplweb-follow" data-iplweb-follow>
<summary class="iplweb-follow-toggle" title="${t('iplweb.follow.button.label')}" data-test="iplweb-follow">${ICON_BELL}<span class="iplweb-follow-text">${t('iplweb.follow.button')}</span></summary>
<div class="iplweb-follow-menu" data-test="iplweb-follow-menu">
<h2 class="iplweb-follow-heading" id="${id}-email">${t('iplweb.follow.email.heading')}</h2>
${emailPart(ctx, f)}
${f.admin ? adminHint(ctx) : ''}
${f.feed ? html`<hr class="iplweb-follow-divider">
<h2 class="iplweb-follow-heading">${t('iplweb.follow.rss.heading')}</h2>
<button type="button" class="iplweb-follow-item" data-follow-copy hidden data-test="iplweb-follow-copy">${ICON_RSS}<span>${t('iplweb.follow.rss.copy')}</span></button>
<p class="iplweb-follow-note">${t('iplweb.follow.rss.hint')}</p>
<div class="iplweb-follow-manual" data-follow-manual>
<label for="${id}-url">${t('iplweb.follow.rss.copy-manually')}</label>
<input id="${id}-url" type="text" readonly value="${f.feed.rss}" data-follow-url data-test="iplweb-follow-url">
</div>` : ''}
<span class="iplweb-follow-sr" aria-live="polite" data-follow-status data-copied="${t('iplweb.follow.rss.copied')}" data-manual="${t('iplweb.follow.rss.copy-manually')}"></span>
</div>
</details>`;
    }

    app.slot('community.actions', menu, { order: 10 });
    app.slot('collection.actions', menu, { order: 10 });

    // ---- the subscription form (Angular's SubscriptionModalComponent) --------------

    async function followPage(ctx, plural) {
      ctx.requireLogin();
      const uuid = (ctx.params.id ?? '').toLowerCase();
      if (!isUuid(uuid)) {
        ctx.fail(404);
      }
      const { t } = ctx;
      const found = await ctx.api.get(`/api/core/${plural}/${uuid}`);
      if (found.status === 401 || found.status === 403) {
        ctx.fail(403);
      }
      if (!found.ok) {
        ctx.fail(404);
      }
      const dso = found.body;
      const back = `/${plural}/${uuid}`;
      const granted = await uriFeatures(ctx.api, ctx.api.objectUri(`/core/${plural}/${uuid}`), ['canSubscribeDso']);
      if (!granted.has('canSubscribeDso')) {
        ctx.fail(403);
      }
      const existing = (await subscriptionsOf(ctx, uuid)).find((s) => s.subscriptionType === 'content');
      const current = (existing?.subscriptionParameterList ?? []).filter((p) => p.name === 'frequency').map((p) => p.value);

      let chosen = current;
      let error = '';
      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        chosen = FREQUENCIES.filter((f) => form.get(`frequency.${f}`) === 'on');
        if (!chosen.length) {
          error = t('ng:context-menu.actions.subscription.frequency.required');
        } else if (existing && chosen.join() === FREQUENCIES.filter((f) => current.includes(f)).join()) {
          ctx.redirect(back); // nothing changed
        } else {
          const query = `?resource=${uuid}&eperson_id=${ctx.user.uuid}`;
          const r = existing
            ? await ctx.api.put(`/api/core/subscriptions/${existing.id}${query}`, subscriptionBody(existing.id, chosen))
            : await ctx.api.post(`/api/core/subscriptions${query}`, subscriptionBody(null, chosen));
          const action = existing ? 'update' : 'create';
          if (r.ok) {
            ctx.flash(t(`ng:subscriptions.modal.${action}.success`, { type: r.body?.subscriptionType ?? 'content' }), 'success');
          } else {
            console.error(`iplweb-follow: ${action} subscription to ${uuid} failed:`, r.status, r.error?.message);
            ctx.flash(t(`ng:subscriptions.modal.${action}.error`), 'error');
          }
          ctx.redirect(back);
        }
      }
      const typeLabel = t(`type.${dso.type}`);
      return {
        title: `${t('ng:subscriptions.modal.title')}: ${dso.name}`,
        status: error ? 422 : 200,
        bodyClass: 'page-iplweb-follow',
        body: html`${ctx.c.breadcrumbs([{ href: back, label: dso.name }, { label: t('ng:subscriptions.modal.title') }])}
<section class="iplweb-follow-page">
<h1>${t('ng:subscriptions.modal.title')}</h1>
<p class="iplweb-follow-object"><strong>${dso.name}</strong> <span class="badge">${typeLabel}</span></p>
${ctx.c.uiForm({
    action: `${back}/follow`,
    error,
    body: html`<fieldset class="ui-field"><legend>${t('ng:subscriptions.modal.new-subscription-form.type.content')}:</legend>
${FREQUENCIES.map((f) => ctx.c.uiCheckbox({ name: `frequency.${f}`, label: t(`ng:subscriptions.modal.new-subscription-form.frequency.${f}`), checked: chosen.includes(f) }))}
</fieldset>
${existing ? html`<p class="muted">${t('ng:subscriptions.modal.delete-info')}</p>` : ''}`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="${back}">${t('ng:subscriptions.modal.close')}</a>
<button type="submit" class="button">${t('ng:subscriptions.modal.new-subscription-form.submit')}</button></div>`,
  })}
${(await ctx.can('administratorOf')) ? html`<p class="muted iplweb-follow-admin">${t('iplweb.follow.email.admin-hint')}</p>` : ''}
</section>`,
      };
    }

    app.route('/communities/:id/follow', (ctx) => followPage(ctx, 'communities'), { methods: ['POST'], cache: false });
    app.route('/collections/:id/follow', (ctx) => followPage(ctx, 'collections'), { methods: ['POST'], cache: false });
  },
};
