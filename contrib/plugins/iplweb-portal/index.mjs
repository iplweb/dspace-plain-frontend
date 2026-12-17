// A repository portal home page: utility bar, brand block, statistics,
// quick-search chips, community cards, recent items with badges and covers,
// a browse box and a call-to-action box, footer columns. Configured by one
// JSON file; each part is off until configured.
//
// Enable: PLUGINS=…,iplweb-portal and write <SITE_DIR>/portal.json (or point
// PORTAL_FILE at another file, relative to the project root). Without the
// file nothing changes. Documentation: docs/portal.md.
//
// Parts (keys of the file):
//   topbar       a bar above the header: language menu, larger text (A+),
//                light/dark switch, links to other sites
//   brand        logo + divider + two-line site name in the header
//   nav          a "Home" link first in the header menu, more links after it
//   hero         the home banner (the theme's banner variant): eyebrow, title,
//                lead and a search box with a scope (the Site's home news, when
//                an administrator wrote one, replaces the three texts)
//   popular      "Popular:" search chips (the most frequent keywords in the
//                page's language, never visitors' queries; popular.mjs) and the
//                advanced search link
//   stats        a bar of counters (items, authors, items with full text,
//                collections, new items this year / in 30 days, downloads and
//                item views this year / in total from the statistics Solr
//                core, visitors online now counted in memory: online.mjs),
//                each hidden below its minimum
//   communities  top-level communities as cards: icon, description, item
//                count, "Browse →"; or their collections (show)
//   recent       recent items with a type badge (dc.type), an open-access
//                badge (access status) and a generated cover without thumbnail
//   browse       a "Browse" box with counts (authors, titles, date range, keywords)
//   authors      a call-to-action box ("For authors": title, text, button)
//   footer       footer columns (logo, address lines, links) and a copyright line
//
// Colours come from the theme's custom properties: with the iplweb theme
// they are derived from the palette in light and dark mode and checked for
// contrast (contrib/themes/iplweb/render.mjs, portalColors); other themes get
// fallbacks built on plain's own properties.

import { existsSync } from 'node:fs';
import path from 'node:path';

import { isBackendDown, list, meta, metaAll } from '../../../src/core/api.mjs';
import { ROOT, siteDir } from '../../../src/core/catalog.mjs';
import { html, raw } from '../../../src/core/html.mjs';
import { metaIn } from '../../../src/core/languages.mjs';
import { FRAGMENT_PARAM } from '../../../src/core/server.mjs';
import { languageUrl, loadChrome } from '../../../src/layout/index.mjs';
import { dsoUrl, itemTitle } from '../../../src/layout/util.mjs';
import { useAngularMessages } from '../../../plugins/common/i18n.mjs';
import { markdownViewer } from '../../../plugins/common/markdown.mjs';
import { LANGUAGE_LABELS } from '../../../plugins/common/site-admin.mjs';
import { loadPortal, textIn } from './config.mjs';
import { popularCache, tagHref, termKey } from './popular.mjs';
import {
  accessStatus, browseCounts, communityCount, counters, itemCount,
} from './data.mjs';
import { iconSvg } from './icons.mjs';
import messages from './messages.mjs';
import { createOnlineTracker } from './online.mjs';
import { PORTAL_FIELD, siteSource } from './source.mjs';
import { setupEditor } from './editor/index.mjs';
import { envFlag } from '../../../src/core/settings.mjs';

const PREFIX = '/_plugin/iplweb-portal';
const LOGO_TYPES = ['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif'];
const COVERS = 4;
const ARROW = ' →';

/** "7 582": thousands always grouped (Polish groups only from 10 000 by default). */
/**
 * Flags of the other language (topbar.language "flags"): inline SVG, no requests,
 * no style attributes (CSP); emoji flags show as letters on Windows.
 */
const FLAGS = {
  pl: '<svg viewBox="0 0 16 10" aria-hidden="true" focusable="false"><rect width="16" height="5" fill="#ffffff"/><rect y="5" width="16" height="5" fill="#dc143c"/></svg>',
  en: '<svg viewBox="0 0 60 30" aria-hidden="true" focusable="false"><rect width="60" height="30" fill="#012169"/>'
    + '<path d="M0 0L60 30M60 0L0 30" stroke="#ffffff" stroke-width="6"/><path d="M0 0L60 30M60 0L0 30" stroke="#c8102e" stroke-width="2"/>'
    + '<path d="M30 0V30M0 15H60" stroke="#ffffff" stroke-width="10"/><path d="M30 0V30M0 15H60" stroke="#c8102e" stroke-width="6"/></svg>',
};

/** The attribute of a part painted with the theme's banner colour ("colors": "banner"). */
function onBanner(part) {
  return raw(part?.colors === 'banner' ? ' data-colors="banner"' : '');
}

export function formatCount(n, lang) {
  return new Intl.NumberFormat(lang, { useGrouping: 'always' }).format(n);
}

/** Initials for a generated cover: the site name's capital letters ("Akademia Pożarnicza" -> "AP"), at most 4. */
export function initials(name) {
  const words = String(name).split(/[\s-]+/).filter((w) => /^\p{Lu}/u.test(w));
  return (words.length > 1 ? words.map((w) => w[0]).join('') : String(name).slice(0, 4)).slice(0, 4).toUpperCase();
}

/** A stable small number for a text (which of the cover colours). */
export function coverIndex(text) {
  let h = 0;
  for (const ch of String(text)) {
    h = (h * 31 + ch.codePointAt(0)) >>> 0;
  }
  return (h % COVERS) + 1;
}

/** The label of a dc.type value: the configuration's, else DSpace's form label (ng:<value>), else the value. */
function typeLabel(ctx, value, types) {
  if (types[value]) {
    return textIn(types[value], ctx.lang, ctx.config.languages);
  }
  const label = ctx.t(`ng:${value}`);
  return label === `ng:${value}` ? value : label;
}

/** An external link gets a marker and a hidden note for screen readers. */
function linkTo(ctx, l, cls = '') {
  const label = textIn(l.label, ctx.lang, ctx.config.languages);
  return l.external
    ? html`<a${cls ? html` class="${cls}"` : ''} href="${l.href}" rel="noopener">${label}<span aria-hidden="true"> ↗</span><span class="portal-sr"> ${ctx.t('portal.external')}</span></a>`
    : html`<a${cls ? html` class="${cls}"` : ''} href="${l.href}">${label}</a>`;
}

/**
 * The collections of the top communities, when they are the home page's cards
 * (communities.show "collections", or "auto" and one top community), else
 * null: each community's by title, in the communities' order, those named in
 * communities.order (uuid, handle or name) first; at most communities.size.
 * Read through the shared REST cache, as the communities.
 */
export async function cardCollections(ctx, communities, data) {
  const { show, size, order } = communities;
  if (show === 'communities' || (show === 'auto' && data.pageInfo?.totalElements !== 1)) {
    return null;
  }
  let top = data.communities ?? [];
  if (show === 'collections' && data.pageInfo?.totalElements > top.length) {
    const r = await ctx.api.get('/api/core/communities/search/top?size=50&sort=dc.title,ASC', ctx.shared);
    if (r.ok) {
      top = list(r.body, 'communities');
    }
  }
  const lists = await Promise.all(top.map(async (c) => {
    const r = await ctx.api.get(`/api/core/communities/${c.uuid}/collections?size=${size}&sort=dc.title,ASC`, ctx.shared);
    return r.ok ? list(r.body, 'collections') : [];
  }));
  const rank = (c) => {
    const i = order.findIndex((k) => k === c.uuid || k === c.handle || k === c.name || metaAll(c, 'dc.title').includes(k));
    return i < 0 ? order.length : i;
  };
  // a stable sort: the named ones first, the others as DSpace lists them
  return lists.flat().map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map(({ c }) => c).slice(0, size);
}

/** data-count of the community cards: "1"–"4", "many" from 5 (portal.css lays them out). */
export function cardCount(n) {
  return n >= 5 ? 'many' : String(Math.max(1, n));
}

/** The attributes of <html> for portal.layout ('' when it changes nothing). */
export function layoutAttributes({ widths, measure }) {
  let out = '';
  if (widths?.length) {
    out += ` data-portal-width="${widths[0]}"`;
    if (widths.length > 1) {
      out += ` data-portal-steps="${widths.slice(1).join(' ')}"`;
    }
  }
  if (measure) {
    out += ` data-portal-measure style="--portal-measure: ${measure}ch"`;
  }
  return out;
}

export default {
  name: 'iplweb-portal',
  setup(app) {
    const { config } = app;
    const dir = siteDir(config);
    const file = process.env.PORTAL_FILE ? path.resolve(ROOT, process.env.PORTAL_FILE) : path.join(dir, 'portal.json');
    const { config: filePortal, errors } = loadPortal(file);
    for (const e of errors) {
      console.error(`portal: ${file}: ${e}`);
    }
    console.log(filePortal
      ? `portal: ${file}: ${Object.keys(filePortal).join(', ') || 'nothing configured'}`
      : `portal: ${file} not found; the Site's ${PORTAL_FIELD} is shown when set`);
    // what only the server may set (addresses it fetches): never from the Site object
    const server = {
      solr: process.env.PORTAL_SOLR || filePortal?.stats?.solr || null,
      solrCore: process.env.PORTAL_SOLR_CORE || filePortal?.stats?.solrCore || 'statistics',
    };
    const fromSite = siteSource(server);

    /**
     * The configuration of this request (ctx.portal): the editor's draft in
     * its preview frame, else the Site's published one, else the file's; {}
     * when there is none (every part falls back on plain's own).
     */
    async function resolvePortal(ctx) {
      if (ctx.portal === undefined) {
        let config = app.portalPreview?.(ctx) ?? null;
        if (!config) {
          try {
            config = fromSite((await loadChrome(ctx)).site);
          } catch (error) {
            // the REST API is down (the 503 page): the file's configuration
            if (!isBackendDown(error)) {
              throw error;
            }
          }
        }
        ctx.portal = config ?? filePortal ?? {};
      }
      return ctx.portal;
    }
    const P = (ctx) => ctx.portal ?? {};

    // ---- visitors online now (stats counter "online") --------------------------
    // every page a person loads, whatever the configuration (cheap), so the
    // number is right as soon as the counter is switched on. Anonymous
    // visitors before the page cache (interceptors run for every page
    // request of theirs), logged-in ones in a guard (their pages are never
    // cached). Not counted: other methods, the server's own paths (/_plain/,
    // /_plugin/), files (a dot in the last segment), fragments asked for by
    // page scripts, requests that do not accept HTML (scripts, feeds),
    // robots (online.mjs).
    const online = createOnlineTracker();
    const visit = (req, url) => {
      if (req.method === 'GET' && !url.pathname.startsWith('/_') && !/\.[^/]*$/.test(url.pathname)
        && !url.searchParams.has(FRAGMENT_PARAM) && /\btext\/html\b/i.test(req.headers.accept ?? '')) {
        // the client address as the ops plugin derives it (TRUST_PROXY), else the peer
        online.record(req.clientIp ?? req.socket?.remoteAddress ?? '', req.headers['user-agent']);
      }
    };
    app.intercept((req, url) => {
      visit(req, url);
      return null;
    });
    app.guard((ctx) => {
      if (ctx.session && ctx.fragment === null) {
        visit(ctx.req, ctx.url);
      }
    });

    app.iplwebPortal = {
      field: PORTAL_FIELD, file, filePortal, server, resolve: resolvePortal, online,
    };
    useAngularMessages(app);
    app.messages(messages);
    // the home page editor (/admin/home-page), unless switched off
    if (envFlag(true, process.env.PORTAL_EDITOR)) {
      setupEditor(app);
    }
    app.style(new URL('./portal.css', import.meta.url));
    const tx = (ctx, value) => textIn(value, ctx.lang, ctx.config.languages);

    // the logo of the site directory, for the footer (the header has its own)
    const logoExt = LOGO_TYPES.find((ext) => existsSync(path.join(dir, 'branding', `logo.${ext}`)));
    if (logoExt) {
      app.asset(`${PREFIX}/logo.${logoExt}`, path.join(dir, 'branding', `logo.${logoExt}`));
    }
    const logoUrl = () => app.branding?.logoUrl ?? (logoExt ? app.assetUrl(`${PREFIX}/logo.${logoExt}`) : null);

    // ---- page width and line length (layout) ------------------------------------
    // on <html>: the column's widths (rules in portal.css, one per allowed
    // step) and the measure of reading text (a custom property: style-src-attr)
    // (the configuration of the page is resolved here, before the header and footer are made)
    app.component('document', async (ctx, page, next) => {
      const { layout } = await resolvePortal(ctx);
      const attrs = layout ? layoutAttributes(layout) : '';
      const out = await next(ctx, page);
      return attrs ? raw(String(out).replace(/<html\b/, `<html${attrs}`)) : out;
    });

    // ---- utility bar, brand block, menu ---------------------------------------
    // the scripts do nothing on a page without their buttons
    app.script(new URL('./portal.js', import.meta.url));
    app.script(new URL('./phone-menu.js', import.meta.url));
    app.script(new URL('./search-toggle.js', import.meta.url));
    // before the first paint, like the colour scheme: cached pages are the same for everybody
    // (plugins/accessibility, when loaded, brings its own: its panel takes the A+ button's place)
    app.slot('head', (ctx) => (P(ctx).topbar?.textSize && !app.accessibilityPanel
      ? raw('<script>try{var z=localStorage.getItem("plain-text-size");'
        + 'if(z)document.documentElement.setAttribute("data-text-size",z)}'
        + 'catch(e){if(!(e instanceof DOMException))throw e}</script>')
      : ''));
    {
      app.component('header', (ctx, chrome, next) => {
        const { topbar, nav } = P(ctx);
        if (!topbar && !nav) {
          return next(ctx, chrome);
        }
        let out = String(next(ctx, chrome));
        if (nav) {
          out = out.replace(/<nav class="main-nav"[\s\S]*?<\/nav>/, (block) => {
            // nav.search false: no search box in the header on any page (as on the
            // home page with the banner's search), the same header everywhere
            let marked = block.replace(/<nav class="main-nav"/, `<nav class="main-nav" data-portal-nav${nav.search ? '' : ' data-portal-no-search'}${nav.size === 'large' ? ' data-portal-size="large"' : ''}`);
            // entries of other plugins this site does not want in the menu (nav.hide: path prefixes)
            for (const prefix of nav.hide) {
              marked = marked.replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>[\s\S]*?<\/a>/g,
                (link, href) => (href === prefix || href.startsWith(`${prefix}/`) || href.startsWith(`${prefix}?`) ? '' : link));
            }
            return marked;
          });
        }
        if (nav && !nav.search) {
          // no search box in the header: a magnifier before the login (or user) menu
          // opens it under the header (portal.js; "/" too); without JavaScript a link to /search
          const toggle = searchToggleHtml(ctx);
          const at = out.search(/<details class="menu (?:login|user)-menu/);
          out = at >= 0 ? `${out.slice(0, at)}${toggle}${out.slice(at)}`
            : out.replace(/(<div class="tools">)/, (tag) => `${tag}${toggle}`);
        }
        if (nav?.size === 'large') {
          // portal.css keeps logo, menu and login on one row (or the menu on a row of its own)
          out = out.replace('<header class="site-header"', '<header class="site-header" data-portal-size="large"');
        }
        if (nav?.login === 'button') {
          out = out.replace('<details class="menu login-menu">', '<details class="menu login-menu portal-login-button">');
        }
        if (nav?.phone === 'menu') {
          // one row on a phone: logo, search, menu button; the rest opens under
          // the button (portal.css, without JavaScript too: <details> and :has)
          out = out.replace('<header class="site-header"', '<header class="site-header" data-portal-phone="menu"')
            .replace(/(<nav class="main-nav")/, (tag) => `${phoneButtonsHtml(ctx)}${tag}`)
            .replace(/(<\/div>\s*<\/header>)\s*$/, (end) => `${topbar ? phoneExtraHtml(ctx) : ''}${end}`);
        }
        if (nav?.home) {
          // aria-current before href: the theme's own marking leaves it alone
          const here = ctx.url.pathname === '/';
          out = out.replace(/(<nav class="main-nav"[^>]*>)/, (tag) => `${tag}${html`<a class="portal-home"${here ? raw(' aria-current="page"') : ''} href="/">${ctx.t('portal.home')}</a>`}`);
        }
        return raw(`${topbar ? topbarHtml(ctx) : ''}${out}`);
      });
    }
    function searchToggleHtml(ctx) {
      const label = ctx.t('portal.menu.search');
      return html`<a class="portal-search-toggle" href="/search" data-quick-search-open data-placeholder="${ctx.t('portal.search.type')}" data-placeholder-keys="${ctx.t('portal.search.type.keys')}" title="${label} (/)" aria-label="${label}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></a>`;
    }
    function phoneButtonsHtml(ctx) {
      const { t } = ctx;
      // the search button opens the menu at its search box (phone-menu.js); without JavaScript it is the search page
      return html`<div class="portal-phone-buttons">
  <a class="portal-phone-search" href="/search" data-portal-phone-search title="${t('portal.menu.search')}" aria-label="${t('portal.menu.search')}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></a>
  <details class="portal-phone-menu"><summary title="${t('portal.menu')}" aria-label="${t('portal.menu')}"><svg class="open" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg><svg class="close" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></summary></details>
</div>`;
    }
    // the utility bar's tools and links inside the phone menu (the bar itself is hidden there)
    function phoneExtraHtml(ctx) {
      const { topbar } = P(ctx);
      return html`<div class="portal-phone-extra">${raw(String(topbarToolsHtml(ctx)).replace(' data-instant-region="portal-langs"', ''))}${topbar.links.length ? html`<nav class="portal-phone-links" aria-label="${ctx.t('portal.footer')}">${topbar.links.map((l) => linkTo(ctx, l))}</nav>` : ''}</div>`;
    }
    function topbarToolsHtml(ctx) {
      const { t } = ctx;
      const { topbar } = P(ctx);
      const here = ctx.url.pathname + ctx.url.search;
      const langs = topbar.languages && ctx.config.languages.length > 1;
      const scheme = topbar.scheme && ctx.config.colorScheme === 'auto';
      // plugins/accessibility: its panel instead of the A+ and light/dark buttons
      const panel = app.accessibilityPanel && (topbar.scheme || topbar.textSize);
      const label = (l) => LANGUAGE_LABELS[l] ?? l.toUpperCase();
      return html`<div class="portal-topbar-tools" role="group" aria-label="${t('portal.topbar')}">
    ${langs && topbar.language === 'flags' ? ctx.config.languages.filter((l) => l !== ctx.lang).map((l) => html`<a class="portal-flag" href="${languageUrl(l, here)}" hreflang="${l}" lang="${l}" rel="nofollow" title="${label(l)}" aria-label="${label(l)}">${FLAGS[l] ? raw(FLAGS[l]) : l.toUpperCase()}</a>`) : ''}
    ${langs && topbar.language !== 'flags' ? html`<details class="portal-langs" data-instant-region="portal-langs"><summary class="portal-chip" aria-label="${t('portal.language')}: ${label(ctx.lang)}"><span lang="${ctx.lang}">${label(ctx.lang)}</span></summary>
      <ul>${ctx.config.languages.filter((l) => l !== ctx.lang).map((l) => html`<li><a href="${languageUrl(l, here)}" hreflang="${l}" lang="${l}" rel="nofollow">${label(l)}</a></li>`)}</ul></details>` : ''}
    ${panel ? ctx.c.accessibility('topbar') : ''}
    ${!panel && topbar.textSize ? html`<button type="button" class="portal-chip portal-round" data-text-size-toggle hidden title="${t('portal.text-size')}" aria-label="${t('portal.text-size')}">A+</button>` : ''}
    ${!panel && scheme ? html`<button type="button" class="portal-chip portal-round scheme" data-scheme-toggle title="${t('portal.scheme')}" aria-label="${t('portal.scheme')}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg></button>` : ''}
  </div>`;
    }
    function topbarHtml(ctx) {
      const { t } = ctx;
      const { topbar } = P(ctx);
      const langs = topbar.languages && ctx.config.languages.length > 1;
      // "with-scheme": the header's own switch (or accessibility panel) is hidden, the bar has it
      const scheme = app.accessibilityPanel ? Boolean(topbar.scheme || topbar.textSize) : topbar.scheme && ctx.config.colorScheme === 'auto';
      return html`<div class="portal-topbar${langs ? ' with-langs' : ''}${scheme ? ' with-scheme' : ''}${topbar.style === 'smallcaps' ? ' portal-smallcaps' : ''}${topbar.size === 'large' ? ' portal-large' : ''}"${onBanner(topbar)}><div class="container">
  ${topbarToolsHtml(ctx)}
  ${topbar.links.length ? html`<nav class="portal-topbar-links${topbar.linksOnPhone ? '' : ' wide-only'}" aria-label="${t('portal.footer')}">${topbar.links.map((l) => linkTo(ctx, l))}</nav>` : ''}
</div></div>`;
    }
    // the logo plugins (iplweb-site, the iplweb theme) replace the content of
    // <a class="brand">; the name is a second link next to it
    app.component('brand', (ctx, next) => {
      const { brand } = P(ctx);
      return brand
        ? html`<div class="portal-brand">${next(ctx)}<span class="portal-brand-sep" aria-hidden="true"></span><a class="portal-brand-name" href="/" tabindex="-1" aria-hidden="true">${tx(ctx, brand.title)}${brand.subtitle ? html`<small>${tx(ctx, brand.subtitle)}</small>` : ''}</a></div>`
        : next(ctx);
    });
    app.slot('header.nav', (ctx) => (P(ctx).nav?.links ?? []).map((l) => linkTo(ctx, l)));

    // ---- home page data ---------------------------------------------------------
    // the chips from the repository's data (popular.source "auto"), computed once an
    // hour; one cache per set of chip settings (the file's, the Site's, a draft's)
    const popularCaches = new Map();
    const popularTagsOf = (popular) => {
      if (popular?.source !== 'auto') {
        return null;
      }
      const key = JSON.stringify(popular, (k, v) => (v instanceof Set ? [...v].sort() : v));
      if (!popularCaches.has(key)) {
        if (popularCaches.size >= 4) {
          popularCaches.delete(popularCaches.keys().next().value);
        }
        popularCaches.set(key, popularCache(popular));
      }
      return popularCaches.get(key);
    };
    app.hook('home.loaded', async (ctx, data) => {
      const { popular, stats, communities, recent, browse } = await resolvePortal(ctx);
      const popularTags = popularTagsOf(popular);
      const browses = data.chrome.browses ?? [];
      const jobs = [];
      if (communities && communities.size !== data.pageInfo.size) {
        jobs.push(ctx.api.get(`/api/core/communities/search/top?page=${data.page - 1}&size=${communities.size}&sort=dc.title,ASC`, ctx.shared)
          .then((r) => {
            if (r.ok) {
              data.communities = r.body?._embedded?.communities ?? [];
              data.pageInfo = r.body?.page ?? data.pageInfo;
            }
          }));
      }
      await Promise.all(jobs);
      const portalData = {};
      // the collections of the top communities as the cards (communities.show)
      const collections = communities && await cardCollections(ctx, communities, data);
      if (collections) {
        portalData.collections = collections;
      }
      const cards = collections ?? data.communities;
      await Promise.all([
        stats && counters(ctx, stats, browses, { online }).then((c) => { portalData.counters = c; }),
        communities?.counts && Promise.all(cards.map((c) => communityCount(ctx, c)))
          .then((n) => { portalData.communityCounts = n; }),
        recent?.openAccess && data.recent && Promise.all(data.recent.map((item) => accessStatus(ctx, item)))
          .then((s) => { portalData.access = s; }),
        browse?.counts && browseCounts(ctx, browse.indexes, browses).then((c) => { portalData.browseCounts = c; }),
        browse?.minimum && itemCount(ctx).then((n) => { portalData.browseHidden = n === null || n < browse.minimum; }),
        popularTags && popularTags(ctx).then((tags) => { portalData.popular = tags; }),
      ]);
      data.portal = portalData;
    });

    // ---- banner, chips, statistics ---------------------------------------------
    function popularHtml(ctx) {
      const { popular } = P(ctx);
      if (!popular) {
        return '';
      }
      // from the data; else (no data, source "manual") the configured queries
      let tags = ctx.home?.portal?.popular ?? [];
      if (!tags.length) {
        tags = popular.queries.map((q) => tx(ctx, q)).filter((q) => q && !popular.exclude.has(termKey(q)))
          .map((q) => ({ kind: 'query', label: q, value: q }));
      }
      if (!tags.length && !popular.advanced) {
        return '';
      }
      return html`<p class="portal-popular">${tags.length ? html`<span>${ctx.t('portal.popular')}</span>
  ${tags.map((tag) => html`<a class="portal-tag" href="${tagHref(tag, popular.subjectFacet)}">${tag.label}</a>`)}` : ''}
  ${popular.advanced ? html`<a class="portal-advanced" href="${popular.advanced}">${ctx.t('portal.advanced')}</a>` : ''}</p>`;
    }

    /**
     * The scope part of the joined search button, read after it: [🔍 Search in:]
     * [the whole repository ▾]. The select is named by a visually hidden label
     * ("Search scope"); it is as wide as the longest name (--scope-ch, in
     * characters: field-sizing is not everywhere), where that does not fit the
     * name is cut with an ellipsis, the full one in the option's title.
     */
    function scopeHtml(ctx, scopes) {
      const { t } = ctx;
      const everywhere = t('portal.search.everywhere');
      const longest = Math.max(everywhere.length, ...scopes.map((c) => String(c.name ?? '').length));
      return html`<span class="portal-scope" style="--scope-ch: ${Math.min(longest, 60)}"><label class="portal-sr" for="portal-search-scope">${t('portal.search.scope')}</label><select id="portal-search-scope" name="scope"><option value="">${everywhere}</option>${scopes.map((c) => html`<option value="${c.uuid}" title="${c.name}">${c.name}</option>`)}</select></span>`;
    }

    function heroHtml(ctx, news) {
      const { hero } = P(ctx);
      const data = ctx.home ?? {};
      const { t } = ctx;
      const placeholder = hero.placeholder ? tx(ctx, hero.placeholder) : t('portal.search.placeholder');
      // the same as the cards: the top communities or their collections
      const scopes = hero.scope ? data.portal?.collections ?? data.communities ?? [] : [];
      const title = hero.title ? tx(ctx, hero.title).split('\n') : [];
      return html`<section class="home-hero portal-hero"${onBanner(hero)}>
  ${news ? html`<div class="cms">${markdownViewer(ctx, news)}</div>` : html`
  ${hero.eyebrow ? html`<p class="portal-eyebrow">${tx(ctx, hero.eyebrow)}</p>` : ''}
  ${title.length ? html`<h1 class="portal-title">${title.map((line, i) => html`${i ? html`<br>` : ''}${line}`)}</h1>` : ''}
  ${hero.lead ? html`<p class="portal-lead">${tx(ctx, hero.lead)}</p>` : ''}`}
  <form class="portal-search" action="/search" role="search">
    <input type="search" name="query" data-quick-search placeholder="${placeholder}" aria-label="${placeholder}">
    <div class="portal-search-go"><button type="submit"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>${scopes.length ? t('portal.search.in') : t('portal.search.button')}</button>${scopes.length ? scopeHtml(ctx, scopes) : ''}</div>
  </form>
  ${popularHtml(ctx)}
</section>`;
    }

    function statsHtml(ctx) {
      const { stats } = P(ctx);
      const list = ctx.home?.portal?.counters ?? [];
      if (!list.length) {
        return '';
      }
      const vars = { year: new Date().getFullYear(), minutes: stats.onlineMinutes };
      const label = (id) => (stats.labels[id]
        ? tx(ctx, stats.labels[id]).replace(/\{(year|minutes)\}/g, (_, name) => vars[name])
        : ctx.t(`portal.stats.${id}`, vars));
      // data-count: how many tiles, for the columns of the grid (portal.css)
      return html`<section class="portal-stats" data-ap-after="banner" aria-label="${stats.title ? tx(ctx, stats.title) : ctx.t('portal.stats')}"><dl class="portal-stats-list" data-count="${list.length}">
${list.map((c) => html`<div class="portal-stat${c.id === 'online' ? ' portal-stat-online' : ''}"><dt>${label(c.id)}</dt><dd>${formatCount(c.value, ctx.lang)}</dd></div>`)}
</dl></section>`;
    }

    app.component('homeNews', (ctx, news, next) => {
      const { hero, stats } = P(ctx);
      return html`${hero ? heroHtml(ctx, news) : next(ctx, news)}${stats ? statsHtml(ctx) : ''}`;
    });
    // without the banner: the chips under the home page's own search box
    app.component('searchForm', (ctx, options, next) => {
      const { hero, popular } = P(ctx);
      return popular && ctx.route?.pattern === '/' && !hero && ctx.home
        ? html`${next(ctx, options)}${popularHtml(ctx)}` : next(ctx, options);
    });

    // ---- community cards ----------------------------------------------------------
    // a card's icon: by uuid, handle or name (the name shown, in the visitor's language, or any other of its titles)
    const iconFor = (communities, c) => communities.icons[c.uuid] ?? communities.icons[c.handle] ?? communities.icons[c.name]
      ?? metaAll(c, 'dc.title').map((name) => communities.icons[name]).find(Boolean) ?? communities.defaultIcon;
    // the same icons on the sheets of the communities and collections without a logo among the
    // search results (covers and cards views); the configuration is resolved before they are drawn
    app.hook('search.loaded', async (ctx) => { await resolvePortal(ctx); });
    app.component('comcolIcon', (ctx, dso, next) => {
      const { communities } = P(ctx);
      const icon = communities && iconFor(communities, dso);
      return icon ? raw(iconSvg(icon)) : next(ctx, dso);
    });
    const plural = (ctx, n) => ctx.t(`portal.count.${new Intl.PluralRules(ctx.lang).select(n)}`);
    {
      app.component('homeCommunities', (ctx, data, next) => {
        const { communities } = P(ctx);
        if (!communities) {
          return next(ctx, data);
        }
        const { t } = ctx;
        const counts = data.portal?.communityCounts ?? [];
        const iconOf = (c) => iconFor(communities, c);
        // collections instead of the top communities: one list, no pages
        const collections = data.portal?.collections;
        const cards = collections ?? data.communities;
        const p = collections ? { totalPages: 1 } : data.pageInfo;
        const pageLink = (n) => (n === 1 ? '/' : `/?tl.page=${n}`);
        return html`<section class="top-communities portal-collections">
  <div class="portal-head"><h2>${communities.title ? tx(ctx, communities.title) : t('portal.communities')}</h2><a href="/community-list">${t('portal.communities.all')}${ARROW}</a></div>
  <ul class="portal-cards" data-count="${cardCount(cards.length)}">${cards.map((c, i) => {
    const icon = iconOf(c);
    const description = communities.descriptions ? metaIn(c, 'dc.description.abstract', ctx.lang).replace(/<[^>]+>/g, '') : '';
    const n = counts[i];
    return html`<li class="portal-card">
    ${icon ? html`<span class="portal-icon">${raw(iconSvg(icon))}</span>` : ''}
    <h3><a href="/${collections ? 'collections' : 'communities'}/${c.uuid}">${c.name}</a></h3>
    ${description ? html`<p>${description.length > 220 ? `${description.slice(0, 220)}…` : description}</p>` : ''}
    <div class="portal-card-foot">${Number.isFinite(n) && n > 0 ? html`<span class="portal-count"><b>${formatCount(n, ctx.lang)}</b> ${plural(ctx, n)}</span>` : html`<span></span>`}<span class="portal-go" aria-hidden="true">${t('portal.browse-link')}${ARROW}</span></div>
  </li>`;
  })}</ul>
  ${p.totalPages > 1 ? html`<nav class="pagination" aria-label="${t('pagination')}">
    ${data.page > 1 ? html`<a class="prev" href="${pageLink(data.page - 1)}">«</a>` : ''}
    ${Array.from({ length: p.totalPages }, (_, i) => (i + 1 === data.page ? html`<span class="current" aria-current="page">${i + 1}</span>` : html`<a href="${pageLink(i + 1)}">${i + 1}</a>`))}
    ${data.page < p.totalPages ? html`<a class="next" href="${pageLink(data.page + 1)}">»</a>` : ''}
  </nav>` : ''}
</section>`;
      });
    }

    // ---- recent items, browse box, call to action ------------------------------------
    function itemHtml(ctx, item, status) {
      const { t } = ctx;
      const { recent } = P(ctx);
      const type = meta(item, 'dc.type');
      const year = /^\d{4}/.exec(meta(item, 'dc.date.issued'))?.[0] ?? '';
      const authorsList = [...metaAll(item, 'dc.contributor.author'), ...metaAll(item, 'dc.creator')];
      const editors = metaAll(item, 'dc.contributor.editor');
      // "Nowak, Anna" -> "Anna Nowak" (one comma only: not "Nowak, A., Kowalski, B.")
      const people = (authorsList.length ? authorsList : editors).map((n) => (/^[^,]+,[^,]+$/.test(n) ? n.split(',').reverse().map((x) => x.trim()).join(' ') : n));
      const peopleText = people.length
        ? `${!authorsList.length && editors.length ? `${t('portal.edited')} ` : ''}${people.slice(0, 3).join(', ')}${people.length > 3 ? ' …' : ''}`
        : '';
      const source = [meta(item, 'dc.publisher'), year].filter(Boolean).join(', ');
      const href = item._embedded?.thumbnail?._links?.content?.href;
      const label = recent.covers?.label ? tx(ctx, recent.covers.label) : initials(ctx.config.siteName);
      const cover = href
        ? html`<img class="portal-thumb" src="${ctx.c.contentUrl(href)}" alt="" width="64" height="84" loading="lazy" decoding="async">`
        : recent.covers
          ? html`<span class="portal-cover portal-cover-${coverIndex(type || item.uuid)}" aria-hidden="true"><span>${label}</span><span>${year}</span></span>`
          : html`<span class="portal-thumb placeholder" aria-hidden="true"></span>`;
      return html`<li class="portal-item">${cover}<div>
  ${(recent.typeBadge && type) || status === 'open.access' ? html`<p class="portal-badges">${recent.typeBadge && type ? html`<span class="portal-type">${typeLabel(ctx, type, recent.types)}</span>` : ''}${status === 'open.access' ? html`<span class="portal-oa">${t('portal.open-access')}</span>` : ''}</p>` : ''}
  <h3><a href="${dsoUrl(item)}">${itemTitle(item)}</a></h3>
  ${peopleText || source ? html`<p class="portal-meta">${[peopleText, source].filter(Boolean).join(' · ')}</p>` : ''}
</div></li>`;
    }

    function asideHtml(ctx, data) {
      const { t } = ctx;
      const { browse, authors } = P(ctx);
      const browses = data.chrome.browses ?? [];
      const counts = data.portal?.browseCounts ?? {};
      // the box is left out in a repository with fewer items than browse.minimum
      const shown = browse && !data.portal?.browseHidden ? browse.indexes.filter((id) => browses.some((b) => b.id === id)) : [];
      const label = (id) => {
        const own = ctx.t(`portal.browse.${id}`);
        return own === `portal.browse.${id}` ? t(`browse.by.${id}`) : own;
      };
      const value = (id) => {
        const v = counts[id];
        // nothing to show for 0 or an unknown count (an empty repository)
        return typeof v === 'number' ? (v > 0 ? formatCount(v, ctx.lang) : '') : v ?? '';
      };
      return html`<aside class="portal-aside">
  ${shown.length ? html`<nav class="portal-browse" aria-labelledby="portal-browse-title"><h2 id="portal-browse-title">${browse.title ? tx(ctx, browse.title) : t('portal.browse')}</h2>
    <ul>${shown.map((id) => html`<li><a href="/browse/${id}">${label(id)}${value(id) ? html` <span>${value(id)}</span>` : ''}</a></li>`)}</ul></nav>` : ''}
  ${authors ? html`<div class="portal-cta"${onBanner(authors)}>
    ${authors.title ? html`<h2>${tx(ctx, authors.title)}</h2>` : ''}
    ${authors.text ? html`<p>${tx(ctx, authors.text)}</p>` : ''}
    ${authors.button ? linkTo(ctx, authors.button, 'portal-cta-button') : ''}
  </div>` : ''}
</aside>`;
    }

    {
      app.component('homeRecent', (ctx, data, next) => {
        const { recent, browse, authors } = P(ctx);
        if (!recent && !browse && !authors) {
          return next(ctx, data);
        }
        const { t } = ctx;
        const items = data.recent ?? [];
        const list = recent
          ? html`<div class="portal-recent-list">
  <div class="portal-head"><h2>${recent.title ? tx(ctx, recent.title) : t('portal.recent')}</h2><a href="/search?sort=dc.date.accessioned,DESC">${t('portal.recent.more')}${ARROW}</a></div>
  ${items.length ? html`<ol class="portal-items">${items.map((item, i) => itemHtml(ctx, item, data.portal?.access?.[i]))}</ol>` : html`<p class="empty">${t('results.none')}</p>`}
</div>`
          : html`<div class="portal-recent-list">${raw(String(next(ctx, data)).replace(/^\s*<section class="recent">|<\/section>\s*$/g, ''))}</div>`;
        const aside = browse || authors ? asideHtml(ctx, data) : '';
        return html`<section class="recent portal-recent"><div class="portal-two${aside ? '' : ' single'}">${list}${aside}</div></section>`;
      });
    }

    // ---- footer ---------------------------------------------------------------------
    {
      app.slot('footer', (ctx) => {
        const { footer } = P(ctx);
        if (!footer) {
          return '';
        }
        const logo = logoUrl();
        const year = new Date().getFullYear();
        return html`${footer.columns.length ? html`<div class="portal-footer">${footer.columns.map((col) => html`<div class="portal-footer-col">
  ${col.logo && logo ? html`<p class="portal-footer-logo"><img src="${logo}" alt="${ctx.config.siteName}"></p>` : ''}
  ${col.title ? html`<h2>${tx(ctx, col.title)}</h2>` : ''}
  ${col.lines.length ? html`<p>${col.lines.map((l, i) => html`${i ? html`<br>` : ''}${tx(ctx, l)}`)}</p>` : ''}
  ${col.links.length ? html`<ul>${col.links.map((l) => html`<li>${linkTo(ctx, l)}</li>`)}</ul>` : ''}
</div>`)}</div>` : ''}
${footer.copyright ? html`<p class="portal-copyright">${tx(ctx, footer.copyright).replace('{year}', year)}</p>` : ''}`;
      });
    }
  },
};
