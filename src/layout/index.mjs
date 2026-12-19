// Core layout: the page document, header, footer and the shared building
// blocks (cards, lists, pagination, metadata fields). Every component can be
// replaced or wrapped by a theme or plugin with app.component(name, …).

import { isBackendDown, list, meta, metaAll } from '../core/api.mjs';
import { Html, escape, html, raw, solrHighlight } from '../core/html.mjs';
import { safeNext } from '../core/server.mjs';
import { usedNodes } from '../../plugins/browse/used.mjs';
import { safeHtml } from '../../plugins/common/sanitize.mjs';
import { cardLanguages, languageName, metaIn } from '../core/languages.mjs';
import { resultsForList } from '../core/result-abstracts.mjs';
import messages from './messages.mjs';
import { cardPeople, dsoUrl, hierarchyLabel, hierarchySegments, itemTitle, metaLang, withQuery } from './util.mjs';

/**
 * The browse indexes of the menu: a hierarchical one (e.g. srsc) only when
 * items use its vocabulary (or when that cannot be told), see
 * plugins/browse/used.mjs; the answer is kept for sharedTtlMs.
 */
async function menuBrowses(ctx, browses) {
  const shown = await Promise.all(browses.map(async (b) => (b.browseType === 'hierarchicalBrowse'
    ? (await usedNodes(ctx, b))?.any !== false
    : true)));
  return browses.filter((_, i) => shown[i]);
}

/** The address of the backend's sitemap index, the Sitemap: line of robots.txt. */
export function sitemapUrl(config) {
  return `${config.publicRest}/sitemaps/sitemap_index.xml`;
}

/** The standard robots.txt: robots may crawl everything but search, plain's own pages and statistics. */
export function standardRobotsTxt(sitemap) {
  return `User-agent: *\nDisallow: /search\nDisallow: /_plain/\nDisallow: /statistics/\n\nSitemap: ${sitemap}\n`;
}

/** Site object and browse indexes: same for every visitor, kept in memory. */
export async function loadChrome(ctx) {
  const [sites, browses] = await Promise.all([
    // the Site as the visitor: administrators see metadata hidden by metadata.hide.*
    ctx.api.get('/api/core/sites?projection=allLanguages', ctx.shared),
    ctx.publicApi.get('/api/discover/browses', ctx.shared).then((r) => menuBrowses(ctx, list(r.body, 'browses'))),
  ]);
  return {
    site: list(sites.body, 'sites')[0] ?? null,
    browses,
  };
}

/** Start of the head bundle's <script> tag (app.headScript). */
const HEAD_BUNDLE = '<script src="/_plain/head.';

/**
 * Inserts markup into <head> of a rendered document before the head bundle
 * (so its snippets see it), else before </head>. For wrappers of the
 * document component that add to <head> (e.g. the iplweb theme's stylesheet).
 */
export function beforeHeadBundle(document, markup) {
  const end = document.indexOf('</head>');
  const at = document.indexOf(HEAD_BUNDLE);
  const i = at >= 0 && (end < 0 || at < end) ? at : end;
  return i < 0 ? document : `${document.slice(0, i)}${markup}\n${document.slice(i)}`;
}

/** Page scripts or styles of a page: route option, page result and ctx.useScript/useStyle. */
function pageFiles(ctx, page, kind) {
  const ids = [...(ctx.route?.[kind] ?? []), ...(page[kind] ?? []),
    ...(kind === 'scripts' ? ctx.pageScripts ?? [] : ctx.pageStyles ?? [])];
  return [...new Set(ids)];
}

/** The URL that switches the language to `lang` and comes back to `here`. */
export function languageUrl(lang, here) {
  return `/_plain/lang?l=${lang}&next=${encodeURIComponent(here)}`;
}

/** A long identifier that may break after "/" and "." (not in the middle of its parts): escaped text with <wbr>. */
function breakable(text) {
  return raw(escape(text).replace(/([/.])(?=[^/.])/g, '$1<wbr>'));
}

/** Values of a metadata field, made into links where they look like identifiers. */
function metadataValue(ctx, field, value) {
  const text = String(value);
  if (/^10\.\d{4,9}\//.test(text) || field === 'dc.identifier.doi') {
    const doi = text.replace(/^https?:\/\/(dx\.)?doi\.org\//, '');
    return html`<a href="https://doi.org/${doi}" rel="noopener">${breakable(text)}</a>`;
  }
  if (/^https?:\/\/\S+$/.test(text)) {
    return html`<a href="${text}" rel="noopener">${breakable(text)}</a>`;
  }
  if (/^hdl:|^\d+(\.\d+)*\/\S+$/.test(text) && field.includes('identifier')) {
    return html`<a href="https://hdl.handle.net/${text.replace(/^hdl:/, '')}" rel="noopener">${text}</a>`;
  }
  // a hierarchical vocabulary's value: its last segment, the whole path as the tooltip
  return hierarchySegments(text) ? hierarchyLabel(text) : text;
}

export default {
  name: 'layout',
  setup(app) {
    app.messages(messages);
    app.style(new URL('./layout.css', import.meta.url));
    // site, browse indexes and site features: needed by every page's layout
    app.prefetch((ctx) => Promise.all([loadChrome(ctx), ctx.features()]));
    app.script(new URL('./client.js', import.meta.url));
    if (app.config.colorScheme === 'auto') {
      app.headScript(new URL('./scheme-head.js', import.meta.url));
    }

    // Language switch: /_plain/lang?l=pl&next=/items/…
    app.endpoint('GET', '/_plain/lang', (req, res, ctx) => {
      const lang = ctx.query.get('l');
      const next = safeNext(ctx.query.get('next'));
      const headers = { Location: next, 'Cache-Control': 'no-store' };
      if (ctx.config.languages.includes(lang)) {
        headers['Set-Cookie'] = `plain_lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`;
      }
      res.writeHead(303, headers);
      res.end();
    });

    // A browser with the plain_js cookie (client.js) whose scripts are off
    // now: forget the cookie and go back, the page then renders without
    // placeholders (the search's filters; a <noscript> link points here)
    app.endpoint('GET', '/_plain/nojs', (req, res, ctx) => {
      const next = safeNext(ctx.query.get('next'));
      res.writeHead(303, { Location: next, 'Cache-Control': 'no-store', 'Set-Cookie': 'plain_js=; Path=/; Max-Age=0; SameSite=Lax' });
      res.end();
    });

    // robots.txt: the text of the robotsTxt component, which a plugin may
    // replace (e.g. iplweb-site-texts: a text administrators edit). Kept for
    // a few minutes only, so an edited text reaches robots soon.
    app.component('robotsTxt', (ctx) => standardRobotsTxt(sitemapUrl(ctx.config)));
    app.endpoint('GET', '/robots.txt', async (req, res, ctx) => {
      const text = String(await ctx.c.robotsTxt());
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'max-age=300' });
      res.end(text.endsWith('\n') ? text : `${text}\n`);
    });

    app.component('document', async (ctx, page) => {
      // the 503 page must render without the REST API
      const chrome = await loadChrome(ctx).catch((error) => {
        if (page.status === 503 && isBackendDown(error)) {
          return { site: null, browses: [] };
        }
        throw error;
      });
      ctx.chrome = chrome;
      if (ctx.user) {
        await ctx.loadMenus(); // header and sidebar read ctx.menu(…)
      }
      const { config, app: a } = ctx;
      // logged-in visitors (and pages that ask, e.g. forms for anonymous visitors) get the forms kit
      const ui = Boolean(ctx.user || page.ui);
      const siteName = config.siteName;
      const title = page.title ? `${page.title} | ${siteName}` : siteName;
      const forced = config.colorScheme === 'auto' ? null : config.colorScheme;
      return html`<!doctype html>
<html lang="${ctx.lang}"${forced ? html` data-scheme="${forced}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${a.assets.inlineCss ? html`<style>${raw(a.assets.inlineCss)}</style>` : html`<link rel="stylesheet" href="${a.assets.css}">`}
${ui && a.assets.userCss ? html`<link rel="stylesheet" href="${a.assets.userCss}">` : ''}
${pageFiles(ctx, page, 'styles').map((id) => html`<link rel="stylesheet" href="${a.pageFileUrl('css', id)}">`)}
${page.head}
${ctx.slot('head', page)}
${a.assets.headJs ? html`<script src="${a.assets.headJs}"></script>` : ''}
</head>
<body class="${page.bodyClass ?? ''}">
<a class="skip" href="#main">${ctx.t('skip')}</a>
${ui ? ctx.slot('body.start', page) : ''}
${ctx.c.header(chrome)}
<main id="main" class="container">
${ctx.slot('page.top', page)}
${page.body}
</main>
${ctx.c.footer(chrome)}
${ctx.slot('body.end', page)}
${a.assets.js ? html`<script src="${a.assets.js}" defer></script>` : ''}
${ui && a.assets.userJs ? html`<script src="${a.assets.userJs}" defer></script>` : ''}
${pageFiles(ctx, page, 'scripts').map((id) => html`<script src="${a.pageFileUrl('js', id)}" defer></script>`)}
</body>
</html>`;
    });

    /** The site name (or logo) linking to the home page, at the start of the header. */
    app.component('brand', (ctx) => html`<a class="brand" href="/">${ctx.config.siteName}</a>`);

    /** The language switch in the header (nothing with one language): links to /_plain/lang. */
    app.component('languageSwitch', (ctx) => {
      if (ctx.config.languages.length < 2) {
        return '';
      }
      const here = ctx.url.pathname + ctx.url.search;
      // The code is shown ("EN"); a screen reader also hears the name, in its
      // own language ("EN (English)"), and which one is current.
      const name = (l) => html`${l.toUpperCase()}<span class="visually-hidden"> (${languageName(l)})</span>`;
      return html`<nav class="langs" data-instant-region="langs" aria-label="${ctx.t('language')}">${ctx.config.languages.map((l) => (l === ctx.lang
        ? html`<strong lang="${l}" aria-current="true">${name(l)}</strong>`
        : html`<a href="${languageUrl(l, here)}" hreflang="${l}" lang="${l}" rel="nofollow">${name(l)}</a>`))}</nav>`;
    });

    /**
     * The display settings in the header: the light/dark switch, which
     * plugins/accessibility replaces with its panel. `variant`: where it is
     * ("header", or "topbar" in iplweb-portal's utility bar).
     */
    app.component('accessibility', (ctx, variant) => (ctx.config.colorScheme === 'auto'
      ? html`<button type="button" class="scheme" data-scheme-toggle title="${ctx.t('scheme')}" aria-label="${ctx.t('scheme')}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg></button>`
      : ''));

    app.component('header', (ctx, chrome) => {
      const { t } = ctx;
      const browses = chrome.browses.map((b) => html`<li><a href="/browse/${b.id}">${t(`browse.by.${b.id}`)}</a></li>`);
      return html`<header class="site-header">
<div class="container bar">
  ${ctx.c.brand()}
  <nav class="main-nav" aria-label="${t('nav')}">
    <a href="/community-list">${t('nav.communities')}</a>
    <details class="menu"><summary>${t('nav.browse')}</summary><ul>${browses}${ctx.slot('header.browse')}</ul></details>
    ${ctx.slot('header.nav')}
  </nav>
  ${ctx.c.headerSearch()}
  <div class="tools">
    ${ctx.c.languageSwitch()}
    ${ctx.c.accessibility('header')}
    ${ctx.hasSlot('header.tools') ? ctx.slot('header.tools') : ctx.config.loginUrl ? html`<a class="login" href="${ctx.config.loginUrl}">${t('login')}</a>` : ''}
  </div>
</div>
</header>`;
    });

    /**
     * The search form in the header (a quick-search plugin may replace it).
     * Search fields carry data-quick-search: a quick-search plugin's script
     * attaches its results dropdown to every field so marked.
     */
    app.component('headerSearch', (ctx) => html`<form class="quick-search" action="/search" role="search">
    <input type="search" name="query" data-quick-search placeholder="${ctx.t('search.placeholder')}" aria-label="${ctx.t('search')}">
  </form>`);

    /**
     * The title row of an object page: the heading, and the contributions of
     * the slot `slotName` (Share, Cite, Follow… buttons) next to it. Without
     * contributions, just the heading.
     */
    app.component('titleRow', (ctx, heading, slotName, ...args) => {
      if (!ctx.hasSlot(slotName)) {
        return heading;
      }
      const actions = ctx.slot(slotName, ...args);
      return html`<div class="title-row">${heading}<div class="object-actions">${actions}</div></div>`;
    });

    app.component('footer', (ctx, chrome) => {
      const custom = metaLang(chrome.site, 'dspace.cms.footer', ctx.lang);
      return html`<footer class="site-footer">
<div class="container">
  ${custom ? html`<div class="custom">${safeHtml(custom)}</div>` : ''}
  ${ctx.slot('footer')}
  <nav class="footer-links">
    ${ctx.slot('footer.links')}
    <a href="/info/end-user-agreement">${ctx.t('info.eua')}</a>
    <a href="/info/privacy">${ctx.t('info.privacy')}</a>
    <span>${ctx.t('footer.powered')}</span>
  </nav>
</div>
</footer>`;
    });

    app.component('errorPage', (ctx, status) => ({
      title: ctx.t(`error.${status}.title`),
      body: html`<div class="error-page"><h1>${status} · ${ctx.t(`error.${status}.title`)}</h1>
<p>${ctx.t(`error.${status}.text`)}</p><p><a href="/">${ctx.t('error.home')}</a></p></div>`,
    }));

    /** crumbs: [{ href, label }] — the last one is the current page. */
    app.component('breadcrumbs', (ctx, crumbs) => html`<nav class="breadcrumbs" aria-label="${ctx.t('breadcrumbs')}"><ol>
<li><a href="/">${ctx.t('home')}</a></li>
${crumbs.map((c, i) => (i === crumbs.length - 1 || !c.href
    ? html`<li aria-current="page">${c.label}</li>`
    : html`<li><a href="${c.href}">${c.label}</a></li>`))}
</ol></nav>`);

    /** page: 0-based; uses ?<param>=N (1-based, param "page" by default) on the current URL. */
    app.component('pagination', (ctx, { page, totalPages, param = 'page' }) => {
      if (!totalPages || totalPages < 2) {
        return '';
      }
      const link = (n, label, cls = '') => html`<a class="${cls}" href="${withQuery(ctx.url, { [param]: n > 0 ? n + 1 : null })}">${label}</a>`;
      const numbers = [];
      const from = Math.max(0, page - 2);
      const to = Math.min(totalPages - 1, page + 2);
      if (from > 0) {
        numbers.push(link(0, '1'), from > 1 ? html`<span class="gap">…</span>` : '');
      }
      for (let n = from; n <= to; n += 1) {
        numbers.push(n === page ? html`<span class="current" aria-current="page">${n + 1}</span>` : link(n, String(n + 1)));
      }
      if (to < totalPages - 1) {
        numbers.push(to < totalPages - 2 ? html`<span class="gap">…</span>` : '', link(totalPages - 1, String(totalPages)));
      }
      return html`<nav class="pagination" aria-label="${ctx.t('pagination')}">
${page > 0 ? link(page - 1, ctx.t('prev'), 'prev') : ''}${numbers}${page < totalPages - 1 ? link(page + 1, ctx.t('next'), 'next') : ''}
</nav>`;
    });

    /** placeholder: show an empty box when there is no thumbnail (keeps lists aligned). */
    app.component('thumbnail', (ctx, dso, { width = 90, placeholder = true } = {}) => {
      const href = dso?._embedded?.thumbnail?._links?.content?.href;
      if (href) {
        return html`<img class="thumb" src="${href}" alt="" width="${width}" loading="lazy" decoding="async">`;
      }
      return placeholder
        ? html`<span class="thumb placeholder" style="width:${width}px" aria-hidden="true"></span>` : '';
    });

    /** Solr highlight: the hits in <mark>, the text escaped once (src/core/html.mjs). */
    const highlight = solrHighlight;

    app.component('itemCard', (ctx, item) => {
      const hl = item.hitHighlights ?? {};
      const title = hl['dc.title']?.[0] ? highlight(hl['dc.title'][0]) : itemTitle(item);
      // the authors, or the editors of an edited volume with "(ed.)"
      const people = cardPeople(ctx, item, { max: 6 });
      const date = meta(item, 'dc.date.issued');
      const type = item.entityType && item.entityType !== 'Publication' && item.entityType !== 'none'
        ? html`<span class="badge">${ctx.t(`entity.${item.entityType}`)}</span>` : '';
      const abstract = hl['dc.description.abstract']?.[0]
        ? highlight(`…${hl['dc.description.abstract'][0]}…`)
        : metaIn(item, 'dc.description.abstract', ctx.lang).slice(0, 240);
      // the title's and the abstract's own language when it is not the page's (WCAG 3.1.2)
      const { titleLang, abstractLang } = cardLanguages(item, ctx.lang);
      const extra = item.entityType === 'Person'
        ? [meta(item, 'person.jobTitle'), meta(item, 'person.affiliation.name')].filter(Boolean).join(' · ')
        : meta(item, 'dc.publisher');
      const isEntity = item.entityType && !['Publication', 'none'].includes(item.entityType);
      // the thumbnail links to the item, as in Angular's item-search-result-list-element
      // (skipped by keyboard and screen readers: the title is the same link)
      const thumb = ctx.c.thumbnail(item, { width: isEntity ? 60 : 90, placeholder: !isEntity });
      return html`<article class="card">
${String(thumb) ? html`<a class="thumb-link" href="${dsoUrl(item)}" tabindex="-1" aria-hidden="true">${thumb}</a>` : ''}
<div class="card-body">
  ${type}<h3><a href="${dsoUrl(item)}"${titleLang ? html` lang="${titleLang}"` : ''}>${title}</a></h3>
  ${people ? html`<p class="authors">${people}</p>` : ''}
  ${date || extra ? html`<p class="sub">${[date, extra].filter(Boolean).join(' · ')}</p>` : ''}
  ${abstract ? html`<p class="abstract"${abstractLang ? html` lang="${abstractLang}"` : ''}>${abstract}${abstract.length >= 240 ? '…' : ''}</p>` : ''}
</div>
</article>`;
    });

    app.component('dsoCard', (ctx, dso) => {
      const description = metaIn(dso, 'dc.description.abstract', ctx.lang);
      return html`<article class="card dso">
<div class="card-body">
  <span class="badge">${ctx.t(`type.${dso.type}`)}</span>
  <h3><a href="${dsoUrl(dso)}">${dso.name}</a></h3>
  ${description ? html`<p class="abstract">${description.replace(/<[^>]+>/g, '').slice(0, 200)}</p>` : ''}
</div>
</article>`;
    });

    // HIDE_RESULT_ABSTRACTS: the cards get items without the abstract (src/core/result-abstracts.mjs)
    app.component('resultList', (ctx, objects) => (objects.length
      ? html`<div class="results">${resultsForList(ctx, objects).map((o) => (o.type === 'item' ? ctx.c.itemCard(o) : ctx.c.dsoCard(o)))}</div>`
      : html`<p class="empty">${ctx.t('results.none')}</p>`));

    /** The URL a browser loads a bitstream's content from (plugins/bitstreams: through this server). */
    app.component('contentUrl', (ctx, href) => href);

    /** The type badge of a result ("Item", "Person", "Community"…); the search plugin and themes replace it. */
    app.component('typeBadge', (ctx, dso) => {
      const entity = dso.entityType && !['Publication', 'none'].includes(dso.entityType);
      return html`<span class="badge">${entity ? ctx.t(`entity.${dso.entityType}`) : ctx.t(`type.${dso.type ?? 'item'}`)}</span>`;
    });

    /**
     * The title and the metadata lines of a result's card (grid and covers
     * view): [text, class] pairs, as Angular's *-search-result-grid-element.
     */
    const cardContent = (ctx, dso) => {
      let title;
      let lines = [];
      let authors = [];
      if (dso.type === 'item') {
        const hl = dso.hitHighlights ?? {};
        title = hl['dc.title']?.[0] ? highlight(hl['dc.title'][0]) : itemTitle(dso);
        const first = (field) => metaIn(dso, field, ctx.lang);
        switch (dso.entityType) {
          case 'Person':
            lines = [[first('person.email'), 'muted'], [first('person.jobTitle')]];
            break;
          case 'OrgUnit':
            lines = [[first('organization.foundingDate'), 'muted'],
              [[first('organization.address.addressCountry'), first('organization.address.addressLocality')].filter(Boolean).join(', ')]];
            break;
          case 'Project':
            lines = [[first('dc.description'), 'muted']];
            break;
          case 'Journal':
            lines = [[[first('creativework.editor'), first('creativework.publisher')].filter(Boolean).join(', '), 'muted'], [first('dc.description')]];
            break;
          default: {
            // date, then dc.contributor.author, dc.creator and the other dc.contributor.* (Angular's order)
            const others = Object.keys(dso.metadata ?? {}).filter((k) => k.startsWith('dc.contributor.') && k !== 'dc.contributor.author');
            authors = [...metaAll(dso, 'dc.contributor.author'), ...metaAll(dso, 'dc.creator'), ...others.flatMap((k) => metaAll(dso, k))];
            const abstract = hl['dc.description.abstract']?.[0]
              ? highlight(`…${hl['dc.description.abstract'][0]}…`) : first('dc.description.abstract');
            lines = [[[first('dc.date.issued'), ...authors].filter(Boolean).join(', '), 'muted authors'], [abstract, 'abstract']];
          }
        }
      } else {
        title = dso.name;
        lines = [[metaIn(dso, 'dc.description.abstract', ctx.lang).replace(/<[^>]+>/g, ''), 'abstract']];
      }
      return { title, lines, authors, year: dso.type === 'item' ? String(meta(dso, 'dc.date.issued') ?? '').slice(0, 4) : '' };
    };
    const isComcol = (dso) => dso.type === 'community' || dso.type === 'collection';
    /** Items in a community or collection (archivedItemsCount; the search plugin counts them in the covers and cards views), '' when not known. */
    const itemCountText = (ctx, dso) => {
      const n = dso.archivedItemsCount;
      if (!Number.isFinite(n) || n < 0) {
        return '';
      }
      const key = `cover.count.${new Intl.PluralRules(ctx.lang).select(n)}`;
      const word = ctx.t(key);
      // a language without that plural form among the messages: its "other"
      return `${new Intl.NumberFormat(ctx.lang).format(n)} ${word === key ? ctx.t('cover.count.other') : word}`;
    };
    /**
     * An icon for the sheet of a community or collection without a logo
     * (SVG markup, aria-hidden), '' for none; contrib iplweb-portal gives the
     * icons of its home page cards.
     */
    app.component('comcolIcon', () => '');
    /**
     * What a cover sheet shows under the image, or alone without one: for an
     * item a title page of authors, title and year; for a community or a
     * collection without a logo a sheet in the primary colour with its icon
     * (comcolIcon), name and item count, so it does not pass for a book.
     */
    const coverSheet = (ctx, dso, { image, title, names, year }, cls = '') => {
      if (!image && isComcol(dso)) {
        const icon = ctx.c.comcolIcon(dso);
        const count = itemCountText(ctx, dso);
        return html`<span class="${cls}cover-page cover-page-comcol" aria-hidden="true"><span class="cover-comcol">${icon ? html`<span class="cover-comcol-icon">${icon}</span>` : ''}<span class="cover-comcol-name">${title}</span>${count ? html`<span class="cover-comcol-count">${count}</span>` : ''}</span></span>`;
      }
      // the title page is there under the image too: shown when the image does not load (themes/dspace)
      const generated = html`<span class="cover-generated">${names ? html`<span class="cover-generated-authors">${names}</span>` : ''}<span class="cover-generated-title">${title}</span>${year ? html`<span class="cover-generated-year">${year}</span>` : ''}</span>`;
      return html`<span class="${cls}cover-page${image ? ' has-image' : ''}" aria-hidden="true">${generated}${image ? html`<img src="${image}" alt="" loading="lazy" decoding="async">` : ''}</span>`;
    };
    /** The address of a result's thumbnail (an item) or logo (a community, a collection), null without one. */
    const cardImage = (ctx, dso) => {
      const content = dso._embedded?.thumbnail?._links?.content?.href ?? dso._embedded?.logo?._links?.content?.href;
      return content ? ctx.c.contentUrl(content) : null;
    };

    /**
     * One result as a card of the grid view (after Angular's
     * *-search-result-grid-element): the whole thumbnail (or logo) on top,
     * scaled to fit, the type badge, the title, a few lines of metadata. The
     * title is the card's one link, stretched over the whole card, so a click
     * anywhere on it opens the result (Angular's "View" button is left out).
     */
    app.component('gridCard', (ctx, dso) => {
      const { t } = ctx;
      const href = dsoUrl(dso);
      const image = cardImage(ctx, dso);
      // data-placeholder: what a script may show instead of an image that does not load (themes/dspace)
      const thumb = html`<div class="grid-thumb" aria-hidden="true"${image ? html` data-placeholder="${t('thumbnail.none')}"` : ''}>${image
        ? html`<img src="${image}" alt="" loading="lazy" decoding="async">`
        : html`<span class="grid-thumb-placeholder">${t('thumbnail.none')}</span>`}</div>`;
      const { title, lines } = cardContent(ctx, dso);
      return html`<article class="grid-card">
${thumb}
<div class="card-body">
  ${ctx.c.typeBadge(dso)}
  <h3 class="card-title"><a class="card-link" href="${href}">${title}</a></h3>
  ${lines.filter(([text]) => text && String(text)).map(([text, cls]) => html`<p class="card-text${cls ? ` ${cls}` : ''}">${text}</p>`)}
</div>
</article>`;
    });

    /**
     * One result as a page of the covers view (?view=covers): the whole
     * thumbnail on a sheet of A4 proportions, scaled to fit; without one, a
     * title page made of the title, the authors and the year. Under it the
     * title and a line of year and authors. The whole card is one link.
     */
    app.component('coverCard', (ctx, dso) => {
      const href = dsoUrl(dso);
      const image = cardImage(ctx, dso);
      const { title, authors, year } = cardContent(ctx, dso);
      const names = authors.slice(0, 3).join('; ') + (authors.length > 3 ? ' …' : '');
      const comcol = isComcol(dso);
      // a community or collection: its item count, under its logo (without one the sheet shows it)
      const byline = comcol
        ? (image ? itemCountText(ctx, dso) : '')
        : [year, authors.length ? authors[0] + (authors.length > 1 ? ' …' : '') : ''].filter(Boolean).join(' · ');
      // the type badge only where it tells something: not on every publication
      const plainItem = dso.type === 'item' && (!dso.entityType || ['Publication', 'none'].includes(dso.entityType));
      return html`<article class="cover-card"><a class="cover-link" href="${href}">
${coverSheet(ctx, dso, { image, title, names, year })}
<span class="cover-caption">${plainItem ? '' : ctx.c.typeBadge(dso)}<span class="cover-title">${title}</span>${byline ? html`<span class="cover-meta">${byline}</span>` : ''}</span>
</a></article>`;
    });

    /**
     * One result as a horizontal card (?view=cards): the whole cover on a
     * small sheet of A4 proportions on the left (the covers view's sheet,
     * with its title page when there is no image), on the right the type
     * badge (not on publications), the title, the authors, year and
     * publisher, and the abstract, faded out where it is too long. The
     * title's link covers the whole card.
     */
    app.component('rowCard', (ctx, dso) => {
      const href = dsoUrl(dso);
      const image = cardImage(ctx, dso);
      const { title, lines, authors, year } = cardContent(ctx, dso);
      const plainItem = dso.type === 'item' && (!dso.entityType || ['Publication', 'none'].includes(dso.entityType));
      const names = authors.slice(0, 3).join('; ') + (authors.length > 3 ? ' …' : '');
      let text;
      if (dso.type === 'item' && (plainItem || authors.length)) {
        const abstract = lines.find(([, cls]) => cls === 'abstract')?.[0];
        const facts = [year, metaIn(dso, 'dc.publisher', ctx.lang)].filter(Boolean).join(' · ');
        text = [[names, 'authors'], [facts, 'muted'], [abstract, 'abstract']];
      } else if (isComcol(dso)) {
        // a community or collection: its item count over the description
        text = [[itemCountText(ctx, dso), 'muted'], ...lines];
      } else {
        text = lines;
      }
      return html`<article class="row-card">
${coverSheet(ctx, dso, { image, title, names, year }, 'row-card-cover ')}
<div class="row-card-body">
  ${plainItem ? '' : ctx.c.typeBadge(dso)}
  <h3 class="card-title"><a class="card-link" href="${href}">${title}</a></h3>
  ${text.filter(([value]) => value && String(value)).map(([value, cls]) => html`<p class="card-text${cls ? ` ${cls}` : ''}">${value}</p>`)}
</div>
</article>`;
    });

    /** The results as horizontal cards, two columns where there is room (?view=cards of the search pages). */
    app.component('resultCards', (ctx, objects) => (objects.length
      ? html`<div class="results-cards">${resultsForList(ctx, objects).map((o) => ctx.c.rowCard(o))}</div>`
      : html`<p class="empty">${ctx.t('results.none')}</p>`));

    /**
     * The results as pages with their covers (?view=covers of the search
     * pages). columns: at most this many in a row (2 to 6, COVERS_COLUMNS);
     * fewer on a narrow page.
     */
    app.component('resultCovers', (ctx, objects, { columns = 4 } = {}) => (objects.length
      ? html`<div class="results-covers cols-${Math.min(6, Math.max(2, Number(columns) || 4))}">${resultsForList(ctx, objects).map((o) => ctx.c.coverCard(o))}</div>`
      : html`<p class="empty">${ctx.t('results.none')}</p>`));

    /** The results as a grid of cards (?view=grid of the search pages). */
    app.component('resultGrid', (ctx, objects) => (objects.length
      ? html`<div class="results-grid">${resultsForList(ctx, objects).map((o) => html`<div class="grid-element">${ctx.c.gridCard(o)}</div>`)}</div>`
      : html`<p class="empty">${ctx.t('results.none')}</p>`));

    app.component('metadataValue', metadataValue);

    /** A labelled metadata field; values are strings, or { href, label, after } (after: Html put after the link). */
    app.component('field', (ctx, label, values, { field = '', inline = false } = {}) => {
      const shown = values.filter((v) => v !== '' && v != null);
      if (!shown.length) {
        return '';
      }
      const one = (v) => (typeof v === 'object' && !(v instanceof Html)
        ? html`<a href="${v.href}">${v.label instanceof Html ? v.label
          : /^https?:\/\/\S+$/.test(v.label) ? breakable(v.label) : hierarchyLabel(v.label)}</a>${v.after ?? ''}`
        : ctx.c.metadataValue(field, v));
      return html`<div class="field"><h2>${label}</h2>${inline
        ? html`<p>${shown.map((v, i) => html`${i ? '; ' : ''}${one(v)}`)}</p>`
        : shown.map((v) => html`<div class="value">${one(v)}</div>`)}</div>`;
    });

    /**
     * The search box. Options: query, scope, placeholder, label (the
     * button's text; default "Search"), inputLabel (the field's aria-label;
     * default "Search").
     */
    app.component('searchForm', (ctx, {
      query = '', scope = '', placeholder, label, inputLabel,
    } = {}) => html`<form class="search-form" action="/search" role="search">
${scope ? html`<input type="hidden" name="scope" value="${scope}">` : ''}
<input type="search" name="query" value="${query}" data-quick-search placeholder="${placeholder ?? ctx.t('search.placeholder')}" aria-label="${inputLabel ?? ctx.t('search')}">
<button type="submit">${label ?? ctx.t('search')}</button>
</form>`);
  },
};
