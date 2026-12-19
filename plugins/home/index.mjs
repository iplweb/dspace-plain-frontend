// Home page, as in dspace-angular 10.1: header text (site metadata
// dspace.cms.home-header), news (dspace.cms.home-news), search box, top-level
// communities with their descriptions (5 per page, ?tl.page=N), the five most
// recent submissions and a link to all of them. Plugins may load more data
// (hook home.loaded, also in ctx.home) and wrap the parts (components
// homeNews, homeCommunities, homeRecent). When COAR Notify is on, the
// LDN inbox is announced in the head and the Link header (HomeCoarComponent).

import { attachThumbnails, list } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { metaIn } from '../../src/core/languages.mjs';
import { loadChrome } from '../../src/layout/index.mjs';
import { metaLang, searchObjects } from '../../src/layout/util.mjs';
import { inboxLinks } from '../common/coar.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { markdownViewer } from '../common/markdown.mjs';

const RECENT = 5; // default of config.homeRecent (HOME_RECENT)
const COMMUNITIES = 5;

export default {
  name: 'home',
  setup(app) {
    useAngularMessages(app);
    app.style(new URL('./home.css', import.meta.url));
    // the news (ds-home-news): a theme may replace it, e.g. with a banner shown also without news
    app.component('homeNews', (ctx, news) => (news ? html`<section class="home-hero cms">${markdownViewer(ctx, news)}</section>` : ''));

    // the top-level communities (ds-top-level-community-list): a plugin may wrap it (cards, counts)
    app.component('homeCommunities', (ctx, { communities: top, page, pageInfo: p }) => {
      const { t } = ctx;
      const from = p.number * p.size + 1;
      const to = Math.min(p.totalElements, from + top.length - 1);
      const pageLink = (n) => (n === 1 ? '/' : `/?tl.page=${n}`);
      return html`<section class="top-communities">
  <h2>${t('ng:home.top-level-communities.head')}</h2>
  <p class="lead">${t('ng:home.top-level-communities.help')}</p>
  ${p.totalElements ? html`<p class="showing">${t('ng:pagination.showing.label')}${t('ng:pagination.showing.detail', { range: `${from} - ${to}`, total: p.totalElements })}</p>` : ''}
  <ul class="plain comcol-list">${top.map((c) => html`<li><a href="/communities/${c.uuid}">${c.name}</a>${metaIn(c, 'dc.description.abstract', ctx.lang) ? html`<br><span class="muted">${metaIn(c, 'dc.description.abstract', ctx.lang)}</span>` : ''}</li>`)}</ul>
  ${p.totalPages > 1 ? html`<nav class="pagination" aria-label="${t('pagination')}">
    ${page > 1 ? html`<a class="prev" href="${pageLink(page - 1)}">«</a>` : ''}
    ${Array.from({ length: p.totalPages }, (_, i) => (i + 1 === page ? html`<span class="current" aria-current="page">${i + 1}</span>` : html`<a href="${pageLink(i + 1)}">${i + 1}</a>`))}
    ${page < p.totalPages ? html`<a class="next" href="${pageLink(page + 1)}">»</a>` : ''}
  </nav>` : ''}
</section>`;
    });
    // the recent submissions (ds-recent-item-list): a plugin may wrap it
    app.component('homeRecent', (ctx, { recent }) => html`<section class="recent">
  <h2>${ctx.t('ng:home.recent-submissions.head')}</h2>
  ${ctx.c.resultList(recent)}
  <p><a class="button secondary" href="/search?sort=dc.date.accessioned,DESC">${ctx.t('ng:vocabulary-treeview.load-more')} …</a></p>
</section>`);

    app.route('/', async (ctx) => {
      const { t } = ctx;
      const page = Math.max(1, Number.parseInt(ctx.query.get('tl.page') ?? '1', 10) || 1);
      const recentSize = ctx.config.homeRecent ?? RECENT;
      const [chrome, communities, recent, inbox] = await Promise.all([
        loadChrome(ctx),
        ctx.api.get(`/api/core/communities/search/top?page=${page - 1}&size=${COMMUNITIES}&sort=dc.title,ASC`, ctx.shared),
        recentSize > 0 ? ctx.api.get(`/api/discover/search/objects?sort=dc.date.accessioned,DESC&page=0&size=${recentSize}`
          + '&dsoType=ITEM') : null,
        inboxLinks(ctx),
      ]);
      const recentObjects = recent ? await attachThumbnails(ctx.api, searchObjects(recent.body), ctx.shared) : [];
      const top = list(communities.body, 'communities');
      // what the page shows; plugins may load more for their components (hook home.loaded)
      const data = {
        chrome,
        page,
        communities: top,
        pageInfo: communities.body?.page ?? { number: 0, size: COMMUNITIES, totalElements: top.length, totalPages: 1 },
        recent: recent ? recentObjects : null,
        header: metaLang(chrome.site, 'dspace.cms.home-header', ctx.lang),
        news: metaLang(chrome.site, 'dspace.cms.home-news', ctx.lang),
      };
      ctx.home = data; // for components that need more than their arguments (homeNews)
      await ctx.app.runHooks('home.loaded', ctx, data);
      // ds-search-form: the placeholder is also the field's aria-label, the button "Search" (search.form.search)
      const placeholder = t('ng:home.search-form.placeholder');
      const header = data.header ? html`<div class="home-header cms">${markdownViewer(ctx, data.header)}</div>` : '';
      const news = ctx.c.homeNews(data.news);
      // every page has a level-1 heading (WCAG 1.3.1, 2.4.6): the home page's
      // comes from its parts (the dspace theme's news, iplweb-portal's banner);
      // without one, the site's name, for screen readers only
      const parts = [
        header, news,
        html`<div class="home-search">${ctx.c.searchForm({ placeholder, inputLabel: placeholder, label: t('ng:search.form.search') })}</div>`,
        ctx.slot('home.top', data), ctx.c.homeCommunities(data), data.recent ? ctx.c.homeRecent(data) : '', ctx.slot('home.bottom', data),
      ];
      const heading = parts.some((p) => /<h1[\s>]/.test(String(p))) ? '' : html`<h1 class="visually-hidden">${ctx.config.siteName}</h1>`;
      return {
        title: t('ng:home.title'),
        head: inbox.head,
        headers: inbox.header ? { Link: inbox.header } : {},
        body: html`
${heading}${parts.map((p, i) => html`${i ? '\n' : ''}${p}`)}`,
      };
    });
    app.route('/home', async (ctx) => ({ redirect: `/${ctx.url.search}`, status: 301 }));
  },
};
