// The look of stock dspace-angular 10.1 (its "dspace" theme): Nunito, the
// white header with the DSpace logo and a green line, the grey breadcrumb
// bar, the home banner, Bootstrap 5 sizes and colours. The default theme.
//
// Sizes and colours come from dspace-angular's src/themes/dspace/styles and
// src/styles (Bootstrap 5 with DSpace's variables) and were checked against a
// running dspace-angular 10.1 with computed styles. Self-hosted: Nunito (OFL,
// fonts/LICENSE-nunito.txt), the DSpace logo and the banner photo
// (images/, from dspace-angular, BSD-3-Clause; photo by @inspiredimages,
// Pexels). No external requests.
//
// Components it changes (wrapping, so other plugins' changes survive where
// the markup allows): brand (the logo), languageSwitch (a globe menu),
// header (the system-wide alert above it, a menu button for phones, Angular's
// label of the browse menu), itemCard,
// dsoCard and typeBadge (Angular's list elements), field (keywords on one
// line), pagination (Angular's). The rest is CSS (theme.css).

import { meta } from '../../src/core/api.mjs';
import { escape, html, raw } from '../../src/core/html.mjs';
import { cardLanguages, metaIn } from '../../src/core/languages.mjs';
import { languageUrl } from '../../src/layout/index.mjs';
import { cardPeople, dsoUrl, itemTitle, withQuery } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../../plugins/common/i18n.mjs';
import { markdownViewer } from '../../plugins/common/markdown.mjs';
import { safeHtml } from '../../plugins/common/sanitize.mjs';

const PREFIX = '/_plugin/theme-dspace';

/** The name of a language in that language ("Polski", "English"). */
export function languageName(lang) {
  try {
    const name = new Intl.DisplayNames([lang], { type: 'language' }).of(lang);
    return name ? name.charAt(0).toLocaleUpperCase(lang) + name.slice(1) : lang;
  } catch (error) {
    if (error instanceof RangeError) {
      return lang; // not a valid language tag
    }
    throw error;
  }
}

/** Solr highlight: escape everything, then turn <em> back into <mark> (as the core itemCard). */
const highlight = (text) => raw(escape(text).replace(/&lt;em&gt;/g, '<mark>').replace(/&lt;\/em&gt;/g, '</mark>'));

const ICON = {
  globe: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0Zm5.9 7.5h-2.4a12.6 12.6 0 0 0-1-4.6 6.5 6.5 0 0 1 3.4 4.6ZM8 1.6c.7.9 1.4 2.7 1.5 5.9h-3C6.6 4.3 7.3 2.5 8 1.6ZM5.5 2.9a12.6 12.6 0 0 0-1 4.6H2.1a6.5 6.5 0 0 1 3.4-4.6ZM2.1 8.5h2.4c.1 1.8.4 3.4 1 4.6a6.5 6.5 0 0 1-3.4-4.6ZM8 14.4c-.7-.9-1.4-2.7-1.5-5.9h3c-.1 3.2-.8 5-1.5 5.9Zm2.5-1.3c.6-1.2.9-2.8 1-4.6h2.4a6.5 6.5 0 0 1-3.4 4.6Z"/></svg>',
  // fa-circle-info (Font Awesome Free 6, CC BY 4.0)
  info: '<svg class="fa-icon" viewBox="0 0 512 512" aria-hidden="true"><path fill="currentColor" d="M256 512A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM216 336h24V272H216c-13.3 0-24-10.7-24-24s10.7-24 24-24h48c13.3 0 24 10.7 24 24v88h8c13.3 0 24 10.7 24 24s-10.7 24-24 24H216c-13.3 0-24-10.7-24-24s10.7-24 24-24zm40-208a32 32 0 1 1 0 64 32 32 0 1 1 0-64z"/></svg>',
  bars: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M1 3h14v2H1zm0 4h14v2H1zm0 4h14v2H1z"/></svg>',
};

export default {
  name: 'theme-dspace',
  setup(app) {
    useAngularMessages(app);
    app.asset(`${PREFIX}/fonts`, new URL('./fonts/', import.meta.url));
    app.asset(`${PREFIX}/images`, new URL('./images/', import.meta.url));
    app.style(new URL('./theme.css', import.meta.url));
    app.script(new URL('./theme.js', import.meta.url));

    const logo = app.assetUrl(`${PREFIX}/images/dspace-logo.svg`);
    // ds-js before the first paint: the phone menu is folded only when theme.js can open it
    app.slot('head', () => html`<link rel="preload" href="${PREFIX}/fonts/files/nunito-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<script>document.documentElement.classList.add("ds-js")</script>`);

    // Angular: <img id="header-logo" src="assets/images/dspace-logo.svg"> in a link to the home page;
    // the link stays exactly <a class="brand" href="/"> (iplweb-site puts its logo there)
    app.component('brand', (ctx) => html`<a class="brand" href="/"><img class="header-logo" src="${logo}" alt="${ctx.t('ng:menu.header.image.logo')}" width="55" height="40"></a>`);

    // ds-home-news of Angular's dspace theme (src/themes/dspace/app/home-page/home-news): the photo the
    // width of the window, the text on a dark band with soft edges, the photo credit; the site's news
    // (dspace.cms.home-news) when it has one, otherwise the theme's own text, in English as in Angular
    const banner = (name) => app.assetUrl(`${PREFIX}/images/${name}`);
    app.component('homeNews', (ctx, news) => html`<div class="home-news">
  <div class="container">
    <div class="home-news-content"${news || ctx.lang === 'en' ? '' : raw(' lang="en"')}>
      ${news ? html`<div class="container cms">${markdownViewer(ctx, news)}</div>` : raw(`<div class="d-flex">
        <div>
          <h1 class="display-2">DSpace 10</h1>
          <p>${ICON.info} This site is running DSpace 10. For more information, see the <a href="https://wiki.lyrasis.org/display/DSDOC10x/Release+Notes">DSpace 10 Release Notes</a>.</p>
          <p class="lead">DSpace is the world leading open source repository platform that enables
            organisations to:</p>
        </div>
        <div>
          <ul>
            <li>easily ingest documents, audio, video, datasets and their corresponding Dublin Core metadata</li>
            <li>open up this content to local and global audiences, thanks to the OAI-PMH interface and Google Scholar optimizations</li>
            <li>issue permanent urls and trustworthy identifiers, including optional integrations with handle.net and DataCite DOI</li>
          </ul>
          <p>Join an international community of <a href="https://wiki.lyrasis.org/display/DSPACE/DSpace+Positioning" target="_blank">leading institutions using DSpace</a>.</p>
          <p>The test user accounts below have their password set to the name of this
            software in lowercase.</p>
          <ul>
            <li>Demo Site Administrator = dspacedemo+admin&#64;gmail.com</li>
            <li>Demo Community Administrator = dspacedemo+commadmin&#64;gmail.com</li>
            <li>Demo Collection Administrator = dspacedemo+colladmin&#64;gmail.com</li>
            <li>Demo Submitter = dspacedemo+submit&#64;gmail.com</li>
          </ul>
        </div>
      </div>`)}
    </div>
  </div>
  <picture class="background-image">
    <source type="image/webp" srcset="${banner('banner.webp')} 2000w, ${banner('banner-half.webp')} 1200w, ${banner('banner-tall.webp')} 768w">
    <img alt="" src="${banner('banner.webp')}">
  </picture>
  <small class="credits">Photo by <a href="https://www.pexels.com/@inspiredimages">&#64;inspiredimages</a></small>
</div>`);

    // Angular's lang-switch: a globe button with a menu of language names
    app.component('languageSwitch', (ctx) => {
      if (ctx.config.languages.length < 2) {
        return '';
      }
      const here = ctx.url.pathname + ctx.url.search;
      const label = ctx.t('ng:nav.language');
      return html`<details class="menu lang-menu"><summary title="${label}" aria-label="${label}">${raw(ICON.globe)}</summary>
<ul>${ctx.config.languages.map((l) => html`<li><a href="${languageUrl(l, here)}" hreflang="${l}" lang="${l}" rel="nofollow"${l === ctx.lang ? raw(' aria-current="true" class="active"') : ''}>${languageName(l)}</a></li>`)}</ul></details>`;
    });

    // The system-wide alert goes above the header (Angular); the copy the
    // chrome plugin puts at the top of <main> is hidden by theme.css. On
    // phones the navigation folds under a menu button (theme.js; without
    // JavaScript the button is hidden and the navigation stays open).
    app.component('header', (ctx, chrome, next) => {
      const alerts = (ctx.plainChrome?.alerts ?? []).map((a) => html`<div class="ds-system-alert" role="alert"><div class="container">${safeHtml(a.message)}</div></div>`);
      const toggle = html`<button type="button" class="nav-toggle" data-nav-toggle aria-expanded="false" aria-controls="main-nav" aria-label="${ctx.t('ng:nav.toggle')}">${raw(ICON.bars)}</button>`;
      const header = String(next(ctx, chrome))
        .replace('<nav class="main-nav"', '<nav class="main-nav" id="main-nav"')
        // the browse menu's label: Angular's BrowseMenuProvider top section (menu.section.browse_global)
        .replace(/(<details class="menu"><summary>)[^<]*(<\/summary>)/, (_, open, close) => `${open}${escape(ctx.t('ng:menu.section.browse_global'))}${close}`)
        .replace(/(<div class="tools">[\s\S]*)(<\/div>\s*<\/div>\s*<\/header>)$/, (_, tools, end) => `${tools}${toggle}${end}`);
      return html`${alerts}${raw(header)}`;
    });

    // The type badge of list elements: the search plugin's (entity types), or "Item"
    app.component('typeBadge', (ctx, dso, next) => (next
      ? next(ctx, dso)
      : html`<span class="badge">${dso.type === 'item' || !dso.type ? ctx.t('ng:item.listelement.badge') : ctx.t(`type.${dso.type}`)}</span>`));

    // Angular's item-search-result-list-element: thumbnail column, type
    // badge, title, "(publisher, date) authors", abstract of three lines
    app.component('itemCard', (ctx, item) => {
      const { t } = ctx;
      const hl = item.hitHighlights ?? {};
      const title = hl['dc.title']?.[0] ? highlight(hl['dc.title'][0]) : itemTitle(item);
      // the authors, or the editors of an edited volume with "(ed.)"
      const people = cardPeople(ctx, item);
      const date = meta(item, 'dc.date.issued');
      const publisher = meta(item, 'dc.publisher');
      const abstract = hl['dc.description.abstract']?.[0]
        ? highlight(`…${hl['dc.description.abstract'][0]}…`)
        : metaIn(item, 'dc.description.abstract', ctx.lang);
      // the title's and the abstract's own language when it is not the page's (WCAG 3.1.2)
      const { titleLang, abstractLang } = cardLanguages(item, ctx.lang);
      const person = item.entityType === 'Person';
      const sub = person
        ? [meta(item, 'person.jobTitle'), meta(item, 'person.affiliation.name')].filter(Boolean).join(', ')
        : html`${publisher || date ? html`(${publisher ? html`<span class="item-list-publisher">${publisher}</span>${date ? ', ' : ''}` : ''}${date ? html`<span class="item-list-date">${date}</span>` : ''}) ` : ''}${people ? html`<span class="item-list-authors">${people}</span>` : ''}`;
      const thumb = ctx.c.thumbnail(item, { width: 125, placeholder: false });
      const badge = ctx.c.typeBadge(item);
      return html`<article class="card ds-result">
<a class="ds-thumb" href="${dsoUrl(item)}" tabindex="-1" aria-hidden="true"${String(thumb) ? html` data-placeholder="${t('ng:thumbnail.default.placeholder')}"` : ''}>${String(thumb) ? thumb : html`<span class="thumbnail-placeholder">${t('ng:thumbnail.default.placeholder')}</span>`}</a>
<div class="card-body">
  ${badge}<h3><a href="${dsoUrl(item)}"${titleLang ? html` lang="${titleLang}"` : ''}>${title}</a></h3>
  ${String(sub) ? html`<p class="sub">${sub}</p>` : ''}
  ${abstract ? html`<p class="abstract"${abstractLang ? html` lang="${abstractLang}"` : ''}>${abstract}</p>` : ''}
</div>
</article>`;
    });

    // Keywords on one line, separated by commas (Angular: separator ", " for dc.subject)
    app.component('field', (ctx, ...args) => {
      const next = args.pop(); // callers may leave the options out
      const [label, values, options = {}] = args;
      return options.field === 'dc.subject'
        ? raw(String(next(ctx, label, values, { ...options, inline: true })).replace(/(<\/a>); (<a )/g, '$1, $2'))
        : next(ctx, label, values, options);
    });

    // ngb-pagination as Angular shows it: « 1 2 … 10 … 52 », the current page dark
    app.component('pagination', (ctx, { page, totalPages, param = 'page' }) => {
      if (!totalPages || totalPages < 2) {
        return '';
      }
      const link = (n, label, aria) => html`<a href="${withQuery(ctx.url, { [param]: n > 0 ? n + 1 : null })}"${aria ? html` aria-label="${aria}"` : ''}>${label}</a>`;
      const edge = (n, label, aria, enabled) => (enabled ? link(n, label, aria) : html`<span class="disabled" aria-hidden="true">${label}</span>`);
      const size = 10;
      let from = Math.max(0, page - Math.floor(size / 2));
      const to = Math.min(totalPages - 1, from + size - 1);
      from = Math.max(0, to - size + 1);
      const numbers = [];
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
${edge(page - 1, '«', ctx.t('prev'), page > 0)}${numbers}${edge(page + 1, '»', ctx.t('next'), page < totalPages - 1)}
</nav>`;
    });

    // Angular's community / collection list element in search results
    app.component('dsoCard', (ctx, dso) => {
      const description = metaIn(dso, 'dc.description.abstract', ctx.lang);
      return html`<article class="card ds-result dso">
<div class="card-body">
  <span class="badge">${ctx.t(`type.${dso.type}`)}</span>
  <h3><a href="${dsoUrl(dso)}">${dso.name}</a></h3>
  ${description ? html`<p class="abstract">${description.replace(/<[^>]+>/g, '')}</p>` : ''}
</div>
</article>`;
    });
  },
};
