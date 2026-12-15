// dspace-iplweb appearance for dspace-plain-frontend: CSS of the layout
// variants, written against plain's markup (src/layout, plugins/home, search,
// browse, item). The plain counterpart of dspace-iplweb's engine/layouts.ts:
// same variants, same intent, different selectors. Only the fragments of the
// selected variants are emitted. Every rule is scoped by an attribute on
// <html> (data-ap-*), so removing the attributes (?appearance=safe) removes
// the variant.
//
// Page kinds (data-ap-page, set by index.mjs from the URL): home, search
// (search and browse pages), item (item and entity pages), other.

const MD = '(min-width: 768px)';
const LG = '(min-width: 992px)';
const H = (v) => `html[data-ap-header="${v}"]`;
const HOME = 'html[data-ap][data-ap-page="home"]';

/** Result lists of search and browse pages (not the home page's recent submissions). */
const RESULTS = ':is(html[data-ap] main :is(.results-section, .related-search) > .results, html[data-ap] main > .results)';
const ALL_RESULTS = RESULTS;

/** Cards made from plain's result cards (article.card: thumbnail + body). */
export function cardsCss(list, gallery) {
  const card = `${list} > .card`;
  return `
${list} { display: grid; grid-template-columns: repeat(var(--ap-cols, 3), minmax(0, 1fr)); gap: ${gallery ? '1rem' : '1.25rem'}; }
@media (max-width: 991.98px) { ${list} { --ap-cols: 2 !important; } }
@media (max-width: 479.98px) { ${list} { --ap-cols: 1 !important; } }
${card} { flex-direction: column; gap: 0; min-width: 0; padding: ${gallery ? '0' : '1rem'}; overflow: hidden;
  background: var(--ap-card-bg); border: 1px solid var(--ap-card-border); border-radius: var(--ap-radius-lg);
  box-shadow: var(--ap-shadow); transition: transform .15s ease, box-shadow .15s ease; }
${card}:hover { transform: translateY(-2px); box-shadow: var(--ap-shadow-hover); }
${card} > .thumb { width: 100% !important; max-width: none; aspect-ratio: ${gallery ? '1 / 1' : '4 / 3'}; object-fit: cover;
  margin: 0 0 ${gallery ? '0' : '.75rem'}; border: 0; border-radius: ${gallery ? '0' : 'var(--radius)'}; display: block; }
${card} h3 { font-size: 1.05rem; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
${card} .abstract { font-size: .875rem; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
${gallery ? `
${card} > .card-body { padding: .6rem .75rem .75rem; }
${card} .abstract, ${card} .badge, ${card} .authors { display: none; }
${card} .sub { font-size: .8rem; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
${card} h3 { font-size: .95rem; -webkit-line-clamp: 2; }
${card} > .thumb { transition: transform .4s ease; }
${card}:hover > .thumb { transform: scale(1.04); }
${card}:not(:has(> .thumb)) > .card-body { padding-top: 1rem; }` : ''}`;
}

/** Variant CSS for a validated theme (concatenated by render.mjs). */
export function layoutCss(theme) {
  const parts = [];
  const { header, home, results, item, footer, shape } = theme;

  // ------------------------------------------------------------- general
  parts.push(`
html[data-ap] body { overflow-x: clip; }
html[data-ap] { --ap-vw: 100vw; }
html[data-ap] .container { max-width: var(--width); }
${theme.layout.width === 'full' ? 'html[data-ap] .container { padding-left: clamp(1rem, 3vw, 3rem); padding-right: clamp(1rem, 3vw, 3rem); }' : ''}
html[data-ap] main { padding-top: calc(var(--ap-gap) + .6rem); }
html[data-ap] :focus-visible { outline: 3px solid var(--ap-focus); outline-offset: 2px; }
/* the focus ring in the colour that stands out from where it is drawn (contrastPairs: "focus ring …") */
html[data-ap] .site-header { --ap-focus: var(--ap-focus-header); }
html[data-ap] .site-header :is(.menu ul, .dropdown) { --ap-focus: var(--ap-focus-nav); }
html[data-ap] .site-footer { --ap-focus: currentColor; }
html[data-ap] :is(input, select, textarea):not([type=checkbox], [type=radio], [type=range], [type=color], .quick-search input) {
  background-color: var(--ap-input-bg); color: var(--text); }
html[data-ap] ::placeholder { color: var(--muted); opacity: 1; }
/* larger fonts must not push the search button out of a phone screen */
html[data-ap] .search-form > :is(input[type=search], select) { min-width: 0; }
@media (max-width: 479.98px) { html[data-ap] .search-form.with-scope { flex-wrap: wrap; } html[data-ap] .search-form.with-scope select { flex: 1 1 100%; max-width: none; } }
html[data-ap] :is(input[type=checkbox], input[type=radio], input[type=range], progress) { accent-color: var(--ap-primary); }
html[data-ap] :is(button, .button):not(.secondary, .scheme, .link, [class*="ap-"]):hover { background: var(--ap-primary-hover); color: var(--ap-primary-hover-text); }
html[data-ap] :is(button, .button):not(.secondary, .scheme, .link, [class*="ap-"]):active { background: var(--ap-primary-active); color: var(--ap-primary-active-text); }
html[data-ap] .button.secondary:hover { background: var(--ap-secondary-hover); color: var(--text); }
html[data-ap] mark { color: var(--ap-mark-text); }
html[data-ap] .facet, html[data-ap] .breadcrumbs ol { --link: var(--ap-link); }
html[data-ap] .facet { background: var(--ap-surface); }
html[data-ap] .results { gap: var(--ap-gap); }
html[data-ap] .card { padding: var(--ap-card-pad); background: var(--ap-card-bg); border-color: var(--ap-card-border); }
html[data-ap] .pagination .current { color: var(--primary-text); }
html[data-ap] .pagination a:hover { background: var(--ap-surface); color: var(--link-hover); }
html[data-ap] img.ap-logo { display: block; height: var(--ap-logo-h); width: auto; max-width: min(60vw, 22rem); object-fit: contain; }
html[data-ap] .site-header { border-bottom: var(--ap-accent-bar) solid var(--ap-accent); }
html[data-ap] .site-header .bar { min-height: max(3.6rem, calc(var(--ap-logo-h) + 1.25rem)); }
/* Hover colours of header links. In :where(), so they weigh no more than
   "html[data-ap] .site-header .main-nav > a": a site's own rule for a header
   control (customCss painting the login menu as a filled button) keeps its
   colours under the mouse instead of getting a link colour on its own fill. */
html[data-ap] .site-header :where(.main-nav > a, .menu > summary):hover { color: var(--ap-header-hover); }
html[data-ap] .site-header .main-nav [aria-current="page"] { box-shadow: inset 0 -3px 0 currentColor; }
html[data-ap] .site-header .quick-search input { background: var(--header-input-bg); color: var(--ap-header-input-text); }
html[data-ap] .site-header .quick-search input::placeholder { color: var(--ap-header-input-text); opacity: .8; }
html[data-ap] .site-header :is(.menu ul, .dropdown) { background: var(--ap-nav-bg); color: var(--ap-nav-text); border-color: var(--ap-nav-border); }
/* the user menu's "Log out" is a button (.linklike) and reads as the links above it */
html[data-ap] .site-header .menu ul :is(a, .linklike) { color: var(--ap-nav-text); }
html[data-ap] .site-header .menu ul :is(a, .linklike):hover { background: var(--ap-nav-bg-hover); color: var(--ap-nav-text-hover); }
html[data-ap] .site-header .dropdown :is(label, p, a:not(.button)) { color: var(--ap-nav-text); }
html[data-ap] .scheme { color: var(--ap-toggle-icon); }
html[data-ap]:not([data-ap-toggle]) .scheme { display: none; }
html[data-ap] .admin-sidebar { background: var(--ap-admin-bg); color: var(--ap-admin-text); }
html[data-ap] .admin-sidebar > summary { background: var(--ap-admin-header-bg); color: var(--ap-admin-header-text); border-bottom-color: var(--ap-admin-border); }
html[data-ap] .admin-sidebar :is(a, .group summary) { color: var(--ap-admin-text); }
html[data-ap] .admin-sidebar .icon { color: var(--ap-admin-icon); }
html[data-ap] .admin-sidebar .group details[open] { background: var(--ap-admin-open-bg); }
html[data-ap] .admin-sidebar :is(a, .group summary):hover { background: var(--ap-admin-hover-bg); color: var(--ap-admin-hover-text); }
html[data-ap] .admin-sidebar a[aria-current] { background: var(--ap-admin-active-bg); color: var(--ap-admin-active-text); box-shadow: inset 3px 0 0 var(--ap-admin-marker); }
html[data-ap] .admin-sidebar :focus-visible { outline-color: var(--ap-admin-focus); }`);

  // ------------------------------------------------------------- header
  if (header.sticky && header.variant !== 'side' && header.variant !== 'bottom') {
    parts.push(`
html[data-ap-sticky] .site-header { position: sticky; top: 0; z-index: 19; box-shadow: var(--ap-shadow); }`);
  }
  switch (header.variant) {
    case 'centered':
      parts.push(`
@media ${MD} {
  ${H('centered')} .site-header .bar { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    grid-template-areas: "search brand tools" "nav nav nav"; align-items: center; row-gap: .75rem; padding-top: 1rem; }
  ${H('centered')} .site-header .brand { grid-area: brand; justify-self: center; }
  ${H('centered')} .site-header .quick-search { grid-area: search; justify-self: start; margin: 0; width: 100%; max-width: 18rem; }
  ${H('centered')} .site-header .tools { grid-area: tools; justify-self: end; }
  ${H('centered')} .site-header .main-nav { grid-area: nav; justify-content: center; min-height: 3rem; flex-wrap: wrap;
    border-top: 1px solid transparent;
    border-image: linear-gradient(var(--ap-nav-border) 0 1px, var(--ap-nav-bg) 0) fill 0 / 0 / 0 100vmax; }
  ${H('centered')} .site-header .main-nav :is(a, summary) { color: var(--ap-nav-text); }
  ${H('centered')} .site-header .main-nav :where(> a, .menu > summary):hover { color: var(--ap-nav-text-hover); }
}`);
      break;
    case 'compact':
      parts.push(`
${H('compact')} .site-header .bar { min-height: max(2.6rem, calc(var(--ap-logo-h) + .5rem)); column-gap: .9rem; }
${H('compact')} .site-header .brand { font-size: 1.05rem; }
${H('compact')} .site-header .main-nav { gap: .8rem; font-size: .925rem; }
${H('compact')} .site-header .quick-search input { padding: .3rem .6rem; }`);
      break;
    case 'side':
      parts.push(`
@media ${LG} {
  ${H('side')} { --ap-vw: calc(100vw - var(--ap-side-width)); }
  ${H('side')} body { display: grid; grid-template-columns: var(--ap-side-width) minmax(0, 1fr); grid-template-rows: 1fr auto; }
  /* a column, not a bar: the core's narrow-header rules (container site-header) do not apply */
  ${H('side')} .site-header { container-type: normal; }
  ${H('side')} .site-header { grid-column: 1; grid-row: 1 / span 2; position: sticky; top: 0; align-self: start; height: 100vh;
    overflow-y: auto; z-index: 5; border-bottom: 0; box-shadow: var(--ap-shadow);
    border-right: var(--ap-accent-bar) solid var(--ap-accent); }
  ${H('side')} :is(main, .site-footer) { grid-column: 2; min-width: 0; }
  ${H('side')} main { width: 100%; }
  ${H('side')} .site-header .bar { flex-direction: column; align-items: stretch; height: 100%; max-width: none; margin: 0;
    padding: 1.75rem 1.25rem; gap: 1.5rem; }
  ${H('side')} .site-header .brand { white-space: normal; }
  ${H('side')} .site-header .main-nav { flex-direction: column; align-items: stretch; gap: .15rem; }
  ${H('side')} .site-header .main-nav :is(> a, .menu > summary) { display: block; padding: .55rem .75rem; border-radius: var(--radius); }
  ${H('side')} .site-header .main-nav :where(> a, .menu > summary):hover { background: var(--ap-nav-bg-hover); color: var(--ap-nav-text-hover); }
  ${H('side')} .site-header .main-nav [aria-current="page"] { box-shadow: inset 3px 0 0 currentColor; font-weight: 600; }
  ${H('side')} .site-header .menu ul { position: static; min-width: 0; margin: 0; padding: 0 0 0 .75rem; border: 0; box-shadow: none;
    background: transparent; }
  ${H('side')} .site-header .menu ul :is(a, .linklike) { color: var(--header-text); }
  ${H('side')} .site-header .quick-search { margin: 0; max-width: none; }
  ${H('side')} .site-header .tools { margin-top: auto; flex-wrap: wrap; row-gap: .5rem; }
  ${H('side')} .site-header .tools .dropdown { right: auto; left: 0; bottom: 100%; margin: 0 0 .5rem; }
}`);
      break;
    case 'bottom':
      parts.push(`
${H('bottom')} .site-header { position: fixed; left: 0; right: 0; bottom: 0; z-index: 19; border-bottom: 0;
  border-top: var(--ap-accent-bar) solid var(--ap-accent); box-shadow: 0 -6px 18px rgba(0, 0, 0, .12); }
${H('bottom')} body { padding-bottom: calc(max(3.6rem, calc(var(--ap-logo-h) + 1.25rem)) + var(--ap-accent-bar)); }
@media (max-width: 800px) { ${H('bottom')} body { padding-bottom: 9rem; } }
${H('bottom')} .site-header :is(.menu ul, .dropdown) { top: auto; bottom: 100%; margin: 0 0 .5rem; }`);
      break;
    case 'overlay':
      parts.push(`
@media ${MD} {
  ${H('overlay')}[data-ap-page="home"] body { position: relative; }
  ${H('overlay')}[data-ap-page="home"] .site-header { position: absolute; top: 0; left: 0; right: 0; z-index: 6; border-bottom: 0;
    background: linear-gradient(rgba(0, 0, 0, .6), rgba(0, 0, 0, 0)); --header-text: #ffffff; --ap-header-hover: #ffffff; --ap-focus-header: #ffffff;
    --ap-toggle-icon: #ffffff; --header-input-bg: rgba(255, 255, 255, .18); --ap-header-input-text: #ffffff; }
  ${H('overlay')}[data-ap-page="home"] main { padding-top: calc(max(3.6rem, calc(var(--ap-logo-h) + 1.25rem)) + 1.5rem); }
}`);
      if (home.order[0] === 'banner') {
        // the banner goes under the transparent header
        parts.push(`
@media ${MD} {
  ${H('overlay')}[data-ap-page="home"] main > .home-hero { margin-top: calc(-1 * (max(3.6rem, calc(var(--ap-logo-h) + 1.25rem)) + 1.5rem));
    padding-top: calc(max(3.6rem, calc(var(--ap-logo-h) + 1.25rem)) + 3rem); min-height: 62vh;
    display: flex; flex-direction: column; justify-content: flex-end; }
}`);
      }
      break;
    default:
      break;
  }
  if (header.megaMenu && header.variant !== 'side' && header.variant !== 'bottom') {
    parts.push(`
@media ${MD} {
  html[data-ap-mega] .site-header { position: relative; }
  html[data-ap-mega] .site-header .main-nav .menu { position: static; }
  html[data-ap-mega] .site-header .main-nav .menu ul { left: 0; right: 0; top: 100%; margin: 0; z-index: 1000; border: 0; border-radius: 0;
    border-top: 3px solid var(--ap-accent); box-shadow: 0 18px 30px rgba(0, 0, 0, .12);
    display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: .25rem 1.5rem;
    padding: 1.5rem max(1rem, calc((100% - var(--ap-cw)) / 2)); }
  html[data-ap-mega] .site-header .main-nav .menu ul a { font-size: 1.05rem; padding: .6rem .75rem; border-radius: var(--radius); }
}`);
  }

  // ---------------------------------------------------------- home page
  const order = home.order;
  const sections = {
    header: '.home-header',
    banner: '.home-hero',
    search: '.home-search',
    news: '[data-ap-section="news"]',
    communities: '.top-communities',
    recent: '.recent',
  };
  // One flex column: sections get the theme's order; what other plugins put
  // after the first section (home.top, home.bottom) comes last; alerts and
  // messages before the first section stay first.
  const homeRules = [
    `${HOME} main { display: flex; flex-direction: column; }`,
    `${HOME} main > :is(.home-header, .home-hero, .home-search) ~ * { order: 100; }`,
  ];
  for (const [key, sel] of Object.entries(sections)) {
    const i = order.indexOf(key);
    homeRules.push(i < 0 ? `${HOME} main > ${sel} { display: none !important; }` : `${HOME} main > ${sel} { order: ${i + 1}; }`);
  }
  // a plugin's part that belongs after a section (data-ap-after="banner": the
  // portal's statistics) moves with it: same order, later in the page
  for (const key of Object.keys(sections)) {
    const i = order.indexOf(key);
    homeRules.push(`${HOME} main > [data-ap-after="${key}"] { order: ${i < 0 ? 0 : i + 1}; }`);
  }
  parts.push(homeRules.join('\n'));
  parts.push(`${HOME} main > :is(.home-header, .home-search) { margin-top: .5rem; margin-bottom: 1rem; }`);

  // the banner: the home news text (dspace.cms.home-news) over the banner image
  const hero = `${HOME} main > .home-hero`;
  const bleed = 'calc((100% - var(--ap-vw)) / 2)';
  // the background out to the window's edges: a border image painted past the
  // box (ink, no scrolling, nothing clipped), not box-shadow + clip-path,
  // which would cut off what opens out of the banner (quick-search results)
  const fullBleed = (bg) => `background: ${bg}; border-image: conic-gradient(${bg} 0 0) fill 0 / / 0 100vmax;`;
  switch (home.banner) {
    case 'image':
    case 'tall':
      parts.push(`
${hero} { position: relative; isolation: isolate; margin: 2.5rem 0; padding: 1.75rem 2rem; border: 0; border-radius: 0;
  background: var(--ap-banner-overlay); color: var(--ap-banner-text); text-shadow: 0 1px 2px rgba(0, 0, 0, .35); }
${hero}::before { content: ""; position: absolute; z-index: -1; top: -2.5rem; bottom: -2.5rem; left: ${bleed}; right: ${bleed};
  background: var(--ap-banner-img) center / cover no-repeat, linear-gradient(135deg, var(--ap-primary), var(--ap-accent)); }
${hero} :is(a, a:hover) { color: var(--ap-banner-link); }
${hero} :is(h1, h2, h3) { color: inherit; }`);
      if (home.banner === 'tall') {
        parts.push(`${hero} { min-height: calc(70vh - 5rem); display: flex; flex-direction: column; justify-content: center; }`);
      }
      break;
    case 'split':
      parts.push(`
${hero} { position: relative; margin: 0 0 1.5rem; padding: 2rem 0; border: 0; border-radius: 0; color: var(--ap-text);
  ${fullBleed('var(--ap-surface)')} }
${hero} a { color: var(--ap-link); }
@media ${MD} {
  ${hero} { min-height: 420px; padding: 3rem calc(50% + 2rem) 3rem 0; display: flex; flex-direction: column; justify-content: center; }
  ${hero}::before { content: ""; position: absolute; top: 0; bottom: 0; left: 50%; right: ${bleed};
    background: var(--ap-banner-img) center / cover no-repeat, linear-gradient(135deg, var(--ap-primary), var(--ap-accent)); }
}`);
      break;
    case 'plain':
      parts.push(`
${hero} { margin: 0 0 1.5rem; padding: 2rem 0; border: 0; border-radius: 0; color: var(--ap-banner-plain-text);
  ${fullBleed('var(--ap-banner-plain-bg)')} }
${hero} :is(a, a:hover, h1, h2, h3) { color: inherit; }`);
      break;
    case 'none':
      parts.push(`${hero} { display: none !important; }`);
      break;
    default:
      break;
  }
  if (home.search === 'large') {
    parts.push(`
${HOME} .home-search .search-form { box-shadow: var(--ap-shadow-hover); border-radius: var(--ap-btn-radius); gap: 0; }
${HOME} .home-search .search-form :is(input[type=search], button) { font-size: 1.25rem; padding-top: .9rem; padding-bottom: .9rem; }
${HOME} .home-search .search-form input[type=search] { border-radius: var(--ap-btn-radius) 0 0 var(--ap-btn-radius); padding-left: 1.25rem; }
${HOME} .home-search .search-form button { border-radius: 0 var(--ap-btn-radius) var(--ap-btn-radius) 0; padding-left: 1.5rem; padding-right: 1.5rem; }`);
  }
  if (home.recent === 'cards') {
    parts.push(`${HOME} .recent .results { --ap-cols: 3; }`);
    parts.push(cardsCss(`${HOME} .recent .results`, false));
  } else if (home.recent === 'scroller') {
    const list = `${HOME} .recent .results`;
    parts.push(`
${list} { flex-direction: row; gap: 1rem; overflow-x: auto; scroll-snap-type: x mandatory; padding: .25rem .25rem 1rem; scrollbar-width: thin; }
${list} > .card { flex: 0 0 min(280px, 80%); flex-direction: column; scroll-snap-align: start; padding: 1rem; margin: 0;
  background: var(--ap-card-bg); border: 1px solid var(--ap-card-border); border-radius: var(--ap-radius-lg); box-shadow: var(--ap-shadow); }
${list} > .card > .thumb { width: 100% !important; aspect-ratio: 4 / 3; object-fit: cover; margin-bottom: .75rem; border: 0;
  border-radius: var(--radius); display: block; }
${list} > .card .abstract { display: none; }
${list} > .card h3 { font-size: 1rem; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }`);
  }
  if (home.communities === 'cards') {
    const ul = `${HOME} .top-communities ul.comcol-list`;
    parts.push(`
${ul} { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: 1rem; }
${ul} > li { margin: 0; padding: 1rem 1.25rem; background: var(--ap-card-bg); border: 1px solid var(--ap-card-border);
  border-left: 4px solid var(--ap-accent); border-radius: var(--ap-radius-lg); box-shadow: var(--ap-shadow); }
${ul} > li > a { font-weight: 600; font-size: 1.05rem; }
${ul} > li > br { display: none; }
${ul} > li > .muted { display: -webkit-box; margin-top: .35rem; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }`);
  }

  // ------------------------------------------------------- results pages
  parts.push(`${RESULTS} { --ap-cols: ${results.columns}; }`);
  if (!results.thumbnails && results.layout !== 'gallery') {
    parts.push(`${ALL_RESULTS} > .card > .thumb { display: none; }`);
  }
  switch (results.layout) {
    case 'compact':
      parts.push(`
${ALL_RESULTS} { gap: 0; }
${ALL_RESULTS} > .card { padding: .6rem 0; background: transparent; border: 0; border-bottom: 1px solid var(--ap-card-border); border-radius: 0; }
${ALL_RESULTS} > .card .abstract { display: none; }
${ALL_RESULTS} > .card h3 { font-size: 1rem; font-weight: 600; }
${ALL_RESULTS} > .card > .thumb { width: 64px !important; max-height: 80px; object-fit: contain; }`);
      break;
    case 'cards':
      parts.push(cardsCss(ALL_RESULTS, false));
      break;
    case 'gallery':
      parts.push(cardsCss(ALL_RESULTS, true));
      break;
    default:
      break;
  }
  // Browse by subject, author…: an even list (term left, count right), columns on wide screens.
  parts.push(`
html[data-ap] main > ul.entries { columns: 20rem 3; column-gap: 2.5rem; margin: .75rem 0 1.25rem; }
html[data-ap] main > ul.entries > li { padding: .5rem; border-bottom-color: var(--ap-card-border); align-items: baseline; }
html[data-ap] main > ul.entries > li:hover { background: var(--ap-surface); }
html[data-ap] main > ul.entries .count { font-variant-numeric: tabular-nums; }`);
  switch (results.filters) {
    case 'right':
      parts.push(`
@media (min-width: 801px) {
  html[data-ap] .search-layout { grid-template-columns: minmax(0, 1fr) 16rem; }
  html[data-ap] .search-layout > .facets { order: 2; }
}`);
      break;
    case 'top':
      parts.push(`
@media (min-width: 801px) {
  html[data-ap] .search-layout { grid-template-columns: minmax(0, 1fr); gap: 1rem; }
  html[data-ap] .search-layout > .facets { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: .75rem; align-items: start; }
  html[data-ap] .search-layout > .facets > :not(.facet) { grid-column: 1 / -1; margin: 0; }
  html[data-ap] .search-layout > .facets > .facet { margin: 0; }
  /* as in dspace-iplweb: the settings (sort, page size) are not shown with filters on top */
  html[data-ap] .search-layout > .facets > :is(.sort, .facets-title:nth-of-type(2)) { display: none; }
}`);
      break;
    case 'hidden':
      parts.push(`
@media (min-width: 801px) {
  html[data-ap] .search-layout { grid-template-columns: minmax(0, 1fr); }
  html[data-ap] .search-layout > .facets { display: none; }
}`);
      break;
    default:
      break;
  }

  // ------------------------------------------------------------ item page
  const ITEM = 'html[data-ap][data-ap-page="item"]';
  const grid = `${ITEM} .item-page > .side-main`;
  const aside = `${grid} > aside`;
  switch (item.layout) {
    case 'wide':
      parts.push(`
@media ${LG} { ${ITEM} main.container { max-width: min(1440px, 100%); } }
@media (min-width: 801px) { ${grid} { grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); } }`);
      break;
    case 'reversed':
      parts.push(`
@media (min-width: 801px) {
  ${grid} { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
  ${aside} { order: 2; padding-left: 1.5rem; border-left: 1px solid var(--ap-card-border); }
}`);
      break;
    case 'reading':
      parts.push(`
${ITEM} main.container { max-width: min(860px, 100%); }
${grid} { grid-template-columns: minmax(0, 1fr); }
${ITEM} .item-page { font-size: 1.05rem; line-height: 1.7; }
@media ${MD} {
  ${aside} { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); column-gap: 2rem; align-items: start;
    border-bottom: 1px solid var(--ap-card-border); margin-bottom: 1.5rem; padding-bottom: 1rem; }
  ${aside} > .thumb { grid-row: span 3; }
}`);
      break;
    case 'hero':
      parts.push(`
${grid} { grid-template-columns: minmax(0, 1fr); }
${aside} > .thumb { display: block; width: auto !important; max-width: 100%; max-height: 70vh; margin: 0 auto 2rem; border: 0;
  box-shadow: 0 10px 40px rgba(0, 0, 0, .35), 0 0 0 100vmax var(--ap-hero-bg); clip-path: inset(-2rem -100vmax); background: var(--ap-hero-bg); }
${aside}:has(> .thumb) { padding-top: 2rem; }
${aside} > .thumb.placeholder { display: none; }
@media ${MD} {
  ${aside} { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 2rem; align-items: start; }
  ${aside} > .thumb { grid-column: 1 / -1; }
}`);
      break;
    default:
      break;
  }

  // --------------------------------------------------------------- footer
  const f = 'html[data-ap] .site-footer';
  parts.push(`
${f} { background: var(--footer-bg); color: var(--footer-text); }
${f} .custom { background: var(--ap-top-footer-bg); color: var(--ap-top-footer-text); box-shadow: 0 0 0 100vmax var(--ap-top-footer-bg);
  clip-path: inset(0 -100vmax); margin: -1.5rem 0 1.25rem; padding: 1.25rem 0; }
${f} .custom a { color: inherit; }`);
  switch (footer.variant) {
    case 'minimal':
      parts.push(`
${f} { background: transparent; color: var(--ap-muted); border-top: 1px solid var(--ap-card-border); padding: 1rem 0; font-size: .875rem; }
${f} a { color: var(--ap-muted); }
${f} .custom { background: transparent; box-shadow: none; color: var(--ap-text); border-bottom: 1px solid var(--ap-card-border); margin-top: -1rem; }`);
      break;
    case 'centered':
      parts.push(`
${f} { text-align: center; padding: 1.5rem 0; }
${f} .footer-links { justify-content: center; }`);
      break;
    case 'dark':
    case 'light':
      parts.push(`
${f} .custom { background: var(--footer-bg); color: var(--footer-text); box-shadow: 0 0 0 100vmax var(--footer-bg);
  border-bottom: 1px solid var(--ap-footer-rule); }
${f} .custom a { text-decoration: underline; }`);
      break;
    default:
      break;
  }

  // ---------------------------------------------------------------- shape
  if (shape.shadow !== 'none') {
    parts.push(`
html[data-ap] :is(.card, .facet, .site-header .menu ul) { box-shadow: var(--ap-shadow); }`);
  }
  if (shape.density === 'spacious') {
    parts.push('html[data-ap] main { padding-bottom: 3.5rem; }');
  }
  return parts.join('\n');
}
