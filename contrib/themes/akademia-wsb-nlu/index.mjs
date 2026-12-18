// Akademia WSB-NLU: the look chosen by the university (proposal 2 banner,
// proposal 4 community tiles; brand book colours #0B335C / #B68E55 /
// #EAEAEA, font Outfit), on top of the `dspace` theme (the look of
// dspace-angular, which the university's panel keeps).
//
// Ported from the dspace-angular fork (branch akademia-wyglad-10:
// home-news, top-level-community-list, footer) and the DSpace Turbo theme
// motywy/akademia-wsb-nlu. Lives only on the wsb-nlu branch.
//
// Components: brand (the Akademia logo), homeNews (card with search next to
// the photo), homeCommunities (coloured tiles with item counts, all top
// communities on one page), footer (logo, university links, policies,
// address, "Repository indexed in:" logos, copyright). The rest is CSS.

import dspaceTheme from '../../../themes/dspace/index.mjs';
import { html, raw } from '../../../src/core/html.mjs';
import { markdownViewer } from '../../../plugins/common/markdown.mjs';
import { dspaceLink, PLAIN_VERSION } from '../../../plugins/common/footer-credit.mjs';

const PREFIX = '/_plugin/theme-akademia-wsb-nlu';

/** Texts of the theme (pl, en). */
const TEXTS = {
  pl: {
    heroTitle: 'Repozytorium Instytucjonalne',
    heroEyebrow: 'Akademia WSB-NLU',
    heroLead: 'Publikacje naukowe, czasopisma i prace dyplomowe Akademii.',
    searchPlaceholder: 'Szukaj publikacji, autorów, tytułów…',
    searchLabel: 'Przeszukaj repozytorium',
    searchButton: 'Szukaj',
    photoAlt: 'Student przy pracy nad publikacją',
    tilesTitle: 'Zbiory w Repozytorium WSB-NLU',
    tilesLead: 'Wybierz zbiór, którego kolekcje chcesz przeglądać',
    items: 'pozycji',
    logoAlt: 'Akademia WSB-NLU',
    universitySite: 'Strona Uczelni',
    news: 'Aktualności',
    library: 'Biblioteka',
    join: 'Dołącz do WSB-NLU',
    privacy: 'Polityka prywatności',
    cookiesPolicy: 'Polityka plików cookies',
    accessibility: 'Ustawienia dostępności',
    eua: 'Regulamin Repozytorium WSB-NLU',
    feedback: 'Prześlij uwagi',
    cookieSettings: 'Ustawienia plików cookies',
    name: 'Wyższa Szkoła Biznesu (WSB NLU) w Nowym Sączu',
    address: 'ul. Grunwaldzka 17, 33-300 Nowy Sącz',
    phone: 'tel. +48 18 44 99 100, NIP: 734-10-03-635',
    epuap: 'ePUAP WSB-NLU: skrytka o nazwie /WSB-NLU/SkrytkaESP',
    indexedIn: 'Repozytorium indeksowane w:',
    software: 'oprogramowanie DSpace',
    update: 'aktualizacja iplweb.pl',
    plain: 'dspace plain frontend',
    newTab: '(otwiera się w nowej karcie)',
  },
  en: {
    heroTitle: 'Institutional Repository',
    heroEyebrow: 'WSB-NLU Academy',
    heroLead: 'Research publications, journals and theses of the Academy.',
    searchPlaceholder: 'Search publications, authors, titles…',
    searchLabel: 'Search the repository',
    searchButton: 'Search',
    photoAlt: 'A student working on a publication',
    tilesTitle: 'Communities in the WSB-NLU Repository',
    tilesLead: 'Select a community to browse its collections',
    items: 'items',
    logoAlt: 'WSB-NLU Academy',
    universitySite: 'University website',
    news: 'News',
    library: 'Library',
    join: 'Join WSB-NLU',
    privacy: 'Privacy policy',
    cookiesPolicy: 'Cookie policy',
    accessibility: 'Accessibility settings',
    eua: 'WSB-NLU Repository Regulations',
    feedback: 'Send Feedback',
    cookieSettings: 'Cookie settings',
    name: 'WSB University (WSB-NLU) in Nowy Sącz',
    address: 'ul. Grunwaldzka 17, 33-300 Nowy Sącz, Poland',
    phone: 'phone +48 18 44 99 100, VAT ID: 734-10-03-635',
    epuap: 'ePUAP WSB-NLU: box /WSB-NLU/SkrytkaESP',
    indexedIn: 'Repository indexed in:',
    software: 'DSpace software',
    update: 'updated by iplweb.pl',
    plain: 'dspace plain frontend',
    newTab: '(opens in a new tab)',
  },
};
const T = (ctx) => TEXTS[ctx.lang] ?? TEXTS.pl;

/**
 * Services that index the repository: the footer row "Repository indexed
 * in:". href = the repository's page in that service; logos are local files.
 */
export const INDEXED_IN = [
  { name: 'Google Scholar', href: 'https://scholar.google.com/scholar?q=site%3Adspace.wsb-nlu.edu.pl&hl=pl&scisbd=1', logo: 'google-scholar.png' },
  { name: 'BASE', href: 'https://www.base-search.net/Search/Results?lookfor=repozytorium.wsb-nlu.edu.pl', logo: 'base.svg' },
  { name: 'OpenAIRE', href: 'https://explore.openaire.eu/search/dataprovider?datasourceId=opendoar____::7f7c351ee977c765aa8cd5c7020bc38f', logo: 'openaire.png' },
  // the Jisc logo does not carry the service's name: a label next to it
  { name: 'OpenDOAR', href: 'https://opendoar.ac.uk/repository/2734', logo: 'opendoar-jisc.svg', label: 'OpenDOAR' },
];

// Font Awesome Free 6 solid icons (CC BY 4.0), as the Angular tiles
const FA = {
  'book-open': ['576 512', 'M249.6 471.5c10.8 3.8 22.4-4.1 22.4-15.5V78.6c0-4.2-1.6-8.4-5-11C247.4 52 202.4 32 144 32C93.5 32 46.3 45.3 18.1 56.1C6.8 60.5 0 71.7 0 83.8V454.1c0 11.9 12.8 20.2 24.1 16.5C55.6 460.1 105.5 448 144 448c33.9 0 79 14 105.6 23.5zm76.8 0C353 462 398.1 448 432 448c38.5 0 88.4 12.1 119.9 22.6c11.3 3.8 24.1-4.6 24.1-16.5V83.8c0-12.1-6.8-23.3-18.1-27.6C529.7 45.3 482.5 32 432 32c-58.4 0-103.4 20-123 35.6c-3.3 2.6-5 6.8-5 11V456c0 11.4 11.7 19.3 22.4 15.5z'],
  lightbulb: ['384 512', 'M272 384c9.6-31.9 29.5-59.1 49.2-86.2l0 0c5.2-7.1 10.4-14.2 15.4-21.4c19.8-28.5 31.4-63 31.4-100.3C368 78.8 289.2 0 192 0S16 78.8 16 176c0 37.3 11.6 71.9 31.4 100.3c5 7.2 10.2 14.3 15.4 21.4l0 0c19.8 27.1 39.7 54.4 49.2 86.2H272zM192 512c44.2 0 80-35.8 80-80V416H112v16c0 44.2 35.8 80 80 80zM112 176c0 8.8-7.2 16-16 16s-16-7.2-16-16c0-61.9 50.1-112 112-112c8.8 0 16 7.2 16 16s-7.2 16-16 16c-44.2 0-80 35.8-80 80z'],
  newspaper: ['512 512', 'M96 96c0-35.3 28.7-64 64-64H448c35.3 0 64 28.7 64 64V416c0 35.3-28.7 64-64 64H80c-44.2 0-80-35.8-80-80V128c0-17.7 14.3-32 32-32s32 14.3 32 32V400c0 8.8 7.2 16 16 16s16-7.2 16-16V96zm64 24v80c0 13.3 10.7 24 24 24H296c13.3 0 24-10.7 24-24V120c0-13.3-10.7-24-24-24H184c-13.3 0-24 10.7-24 24zm208-8c0 8.8 7.2 16 16 16h48c8.8 0 16-7.2 16-16s-7.2-16-16-16H384c-8.8 0-16 7.2-16 16zm0 96c0 8.8 7.2 16 16 16h48c8.8 0 16-7.2 16-16s-7.2-16-16-16H384c-8.8 0-16 7.2-16 16zM160 304c0 8.8 7.2 16 16 16H432c8.8 0 16-7.2 16-16s-7.2-16-16-16H176c-8.8 0-16 7.2-16 16zm0 96c0 8.8 7.2 16 16 16H432c8.8 0 16-7.2 16-16s-7.2-16-16-16H176c-8.8 0-16 7.2-16 16z'],
  'graduation-cap': ['640 512', 'M320 32c-8.1 0-16.1 1.4-23.7 4.1L15.8 137.4C6.3 140.9 0 149.9 0 160s6.3 19.1 15.8 22.6l57.9 20.9C57.3 229.3 48 259.8 48 291.9v28.1c0 28.4-10.8 57.7-22.3 80.8c-6.5 13-13.9 25.8-22.5 37.6C0 442.7-.9 448.3 .9 453.4s6 8.9 11.2 10.2l64 16c4.2 1.1 8.7 .3 12.4-2s6.3-6.1 7.1-10.4c8.6-42.8 4.3-81.2-2.1-108.7C90.3 344.3 86 329.8 80 316.5V291.9c0-30.2 10.2-58.7 27.9-81.5c12.9-15.5 29.6-28 49.2-35.7l157-61.7c8.2-3.2 17.5 .8 20.7 9s-.8 17.5-9 20.7l-157 61.7c-12.4 4.9-23.3 12.4-32.2 21.6l159.6 57.6c7.6 2.7 15.6 4.1 23.7 4.1s16.1-1.4 23.7-4.1L624.2 182.6c9.5-3.4 15.8-12.5 15.8-22.6s-6.3-19.1-15.8-22.6L343.7 36.1C336.1 33.4 328.1 32 320 32zM128 408c0 35.3 86 72 192 72s192-36.7 192-72L496.7 262.6 354.5 314c-11.1 4-22.8 6-34.5 6s-23.5-2-34.5-6L143.3 262.6 128 408z'],
  flask: ['448 512', 'M288 0H160 128C110.3 0 96 14.3 96 32s14.3 32 32 32V196.8c0 11.8-3.3 23.5-9.5 33.5L10.3 406.2C3.6 417.2 0 429.7 0 442.6C0 480.9 31.1 512 69.4 512H378.6c38.3 0 69.4-31.1 69.4-69.4c0-12.8-3.6-25.4-10.3-36.4L329.5 230.4c-6.2-10.1-9.5-21.7-9.5-33.5V64c17.7 0 32-14.3 32-32s-14.3-32-32-32H288zM192 196.8V64h64V196.8c0 23.7 6.6 46.9 19 67.1L309.5 320h-171L173 263.9c12.4-20.2 19-43.4 19-67.1z'],
  'layer-group': ['576 512', 'M264.5 5.2c14.9-6.9 32.1-6.9 47 0l218.6 101c8.5 3.9 13.9 12.4 13.9 21.8s-5.4 17.9-13.9 21.8l-218.6 101c-14.9 6.9-32.1 6.9-47 0L45.9 149.8C37.4 145.8 32 137.3 32 128s5.4-17.9 13.9-21.8L264.5 5.2zM476.9 209.6l53.2 24.6c8.5 3.9 13.9 12.4 13.9 21.8s-5.4 17.9-13.9 21.8l-218.6 101c-14.9 6.9-32.1 6.9-47 0L45.9 277.8C37.4 273.8 32 265.3 32 256s5.4-17.9 13.9-21.8l53.2-24.6 152 70.2c23.4 10.8 50.4 10.8 73.8 0l152-70.2zm-152 198.2l152-70.2 53.2 24.6c8.5 3.9 13.9 12.4 13.9 21.8s-5.4 17.9-13.9 21.8l-218.6 101c-14.9 6.9-32.1 6.9-47 0L45.9 405.8C37.4 401.8 32 393.3 32 384s5.4-17.9 13.9-21.8l53.2-24.6 152 70.2c23.4 10.8 50.4 10.8 73.8 0z'],
  'building-columns': ['512 512', 'M243.4 2.6l-224 96c-14 6-21.8 21-18.7 35.8S16.8 160 32 160v8c0 13.3 10.7 24 24 24H456c13.3 0 24-10.7 24-24v-8c15.2 0 28.3-10.7 31.3-25.6s-4.8-29.9-18.7-35.8l-224-96c-8-3.4-17.2-3.4-25.2 0zM128 224H64V420.3c-.6 .3-1.2 .7-1.8 1.1l-48 32c-11.7 7.8-17 22.4-12.9 35.9S17.9 512 32 512H480c14.1 0 26.5-9.2 30.6-22.7s-1.1-28.1-12.9-35.9l-48-32c-.6-.4-1.2-.7-1.8-1.1V224H384V416H344V224H280V416H232V224H168V416H128V224zM256 64a32 32 0 1 1 0 64 32 32 0 1 1 0-64z'],
  'location-dot': ['384 512', 'M215.7 499.2C267 435 384 279.4 384 192C384 86 298 0 192 0S0 86 0 192c0 87.4 117 243 168.3 307.2c12.3 15.3 35.1 15.3 47.4 0zM192 128a64 64 0 1 1 0 128 64 64 0 1 1 0-128z'],
  camera: ['512 512', 'M149.1 64.8L138.7 96H64C28.7 96 0 124.7 0 160V416c0 35.3 28.7 64 64 64H448c35.3 0 64-28.7 64-64V160c0-35.3-28.7-64-64-64H373.3L362.9 64.8C356.4 45.2 338.1 32 317.4 32H194.6c-20.7 0-39 13.2-45.5 32.8zM256 192a96 96 0 1 1 0 192 96 96 0 1 1 0-192z'],
  'folder-open': ['576 512', 'M88.7 223.8L0 375.8V96C0 60.7 28.7 32 64 32H181.5c17 0 33.3 6.7 45.3 18.7l26.5 26.5c12 12 28.3 18.7 45.3 18.7H416c35.3 0 64 28.7 64 64v32H144c-22.8 0-43.8 12.1-55.3 31.8zm27.6 16.1C122.1 230 132.6 224 144 224H544c11.5 0 22 6.1 27.7 16.1s5.7 22.2-.1 32.1l-112 192C453.9 474 443.4 480 432 480H32c-11.5 0-22-6.1-27.7-16.1s-5.7-22.2 .1-32.1l112-192z'],
  search: ['512 512', 'M416 208c0 45.9-14.9 88.3-40 122.7L502.6 457.4c12.5 12.5 12.5 32.8 0 45.3s-32.8 12.5-45.3 0L330.7 376c-34.4 25.2-76.8 40-122.7 40C93.1 416 0 322.9 0 208S93.1 0 208 0S416 93.1 416 208zM208 352a144 144 0 1 0 0-288 144 144 0 1 0 0 288z'],
};
const icon = (name, cls = '') => {
  const [box, d] = FA[name] ?? FA['folder-open'];
  return raw(`<svg class="fa-icon ${cls}" viewBox="0 0 ${box}" aria-hidden="true" focusable="false"><path fill="currentColor" d="${d}"/></svg>`);
};

/** Icons and colours of the top community tiles, by handle (as the Angular fork). */
export const TILE_STYLES = {
  '11199/12': { icon: 'book-open', color: 'navy' }, // Biblioteka WSB-NLU
  '11199/23': { icon: 'lightbulb', color: 'gold' }, // Centrum Innowatyki
  '11199/14': { icon: 'newspaper', color: 'blue' }, // Czasopisma naukowe
  '11199/39': { icon: 'graduation-cap', color: 'deep' }, // Prace dyplomowe
  '11199/533': { icon: 'flask', color: 'navy' }, // Projekty badawcze
  '11199/301': { icon: 'layer-group', color: 'gold' }, // Serie wydawnicze
  '11199/15': { icon: 'building-columns', color: 'blue' }, // Wydział Nauk Społecznych i Informatyki
  '11199/288': { icon: 'location-dot', color: 'deep' }, // Wydział Zamiejscowy w Tarnowie
  '11199/7392': { icon: 'camera', color: 'navy' }, // Z życia uczelni
};
const PALETTE = ['navy', 'gold', 'blue', 'deep'];

export function tileStyle(community, index) {
  return TILE_STYLES[community.handle] ?? { icon: 'folder-open', color: PALETTE[index % PALETTE.length] };
}

/** Community names are bilingual ("Prace dyplomowe / Diploma Theses"): the part in the UI language. */
export function tileName(name, lang) {
  const parts = String(name ?? '').split(' / ');
  return (lang === 'en' && parts.length > 1 ? parts[1] : parts[0]).trim();
}

/** 9898 → "9 898" (no-break space, Polish typography). */
export const formatCount = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');

export default {
  name: 'theme-akademia-wsb-nlu',
  setup(app) {
    // the dspace theme first: Angular's layout, header, result cards, pagination
    dspaceTheme.setup(app);
    app.asset(`${PREFIX}/fonts`, new URL('./fonts/', import.meta.url));
    app.asset(`${PREFIX}/images`, new URL('./images/', import.meta.url));
    app.style(new URL('./theme.css', import.meta.url));

    const img = (name) => app.assetUrl(`${PREFIX}/images/${name}`);
    app.slot('head', () => html`<link rel="preload" href="${PREFIX}/fonts/outfit-latin.woff2" as="font" type="font/woff2" crossorigin>`);

    app.component('brand', (ctx) => html`<a class="brand" href="/"><img class="header-logo akademia-logo" src="${img('logo-poziome.svg')}" alt="${T(ctx).logoAlt}" width="150" height="42"></a>`);

    // proposal 2: a light card with the title and a search box, next to the photo;
    // the Site's home news (dspace.cms.home-news), when written, below it
    app.component('homeNews', (ctx, news) => {
      const t = T(ctx);
      return html`<section class="akademia-hero">
  <div class="hero">
    <div class="hero-card">
      <h1>${t.heroTitle}</h1>
      <div class="eyebrow">${t.heroEyebrow}</div>
      <p class="lead">${t.heroLead}</p>
      <form class="hero-search" role="search" action="/search" method="get">
        ${icon('search')}
        <input type="search" name="query" aria-label="${t.searchLabel}" placeholder="${t.searchPlaceholder}">
        <button type="submit">${t.searchButton}</button>
      </form>
    </div>
    <div class="hero-photo" role="img" aria-label="${t.photoAlt}" style="background-image: url('${img('baner-tymczasowy.jpg')}')"></div>
  </div>
  ${news ? html`<div class="home-news-metadata cms">${markdownViewer(ctx, news)}</div>` : ''}
</section>`;
    });

    // proposal 4: every top community as a coloured tile with its item count
    app.hook('home.loaded', async (ctx, data) => {
      const r = await ctx.api.get('/api/core/communities/search/top?size=100&sort=dc.title,ASC', ctx.shared);
      if (r.ok) {
        data.akademiaCommunities = r.body?._embedded?.communities ?? [];
      } else {
        console.error(`theme-akademia-wsb-nlu: top communities: HTTP ${r.status}`);
      }
    });
    app.component('homeCommunities', (ctx, data, next) => {
      const all = data.akademiaCommunities;
      if (!all) {
        return next(ctx, data); // REST failed: the plain list with its pages
      }
      const t = T(ctx);
      return html`<section class="top-communities akademia-tiles">
  <h2>${t.tilesTitle}</h2>
  <p class="lead">${t.tilesLead}</p>
  <ul class="tiles">${all.map((c, i) => {
    const style = tileStyle(c, i);
    const n = c.archivedItemsCount;
    return html`<li><a class="tile tile-${style.color}" href="/communities/${c.uuid}">${icon(style.icon, 'tile-icon')}
      ${Number.isFinite(n) && n >= 0 ? html`<span class="count">${formatCount(n)}<span class="visually-hidden"> ${t.items}</span></span>` : ''}
      <span class="name">${tileName(c.name, ctx.lang)}</span></a></li>`;
  })}</ul>
</section>`;
    });

    // the footer of the Angular fork: logo, university links, policies, address,
    // the services that index the repository, the copyright line
    app.component('footer', (ctx) => {
      const t = T(ctx);
      const ext = (href, label) => html`<a href="${href}" target="_blank" rel="noopener noreferrer">${label}<span class="visually-hidden"> ${t.newTab}</span></a>`;
      const year = new Date().getFullYear();
      const cookieSettings = app.cookieSettingsUrl?.(ctx);
      return html`<footer class="site-footer akademia-footer">
<div class="container">
  <div class="footer-columns">
    <div class="footer-logo-col"><img src="${img('logo-poziome-biale.svg')}" alt="${t.logoAlt}" class="footer-logo" width="180" height="50" loading="lazy"></div>
    <ul class="footer-list">
      <li>${ext('https://www.wsb-nlu.edu.pl/', t.universitySite)}</li>
      <li>${ext('https://www.wsb-nlu.edu.pl/pl/aktualnosci', t.news)}</li>
      <li>${ext('https://www.wsb-nlu.edu.pl/pl/biblioteka', t.library)}</li>
      <li>${ext('https://www.wsb-nlu.edu.pl/pl/dolacz-do-nas', t.join)}</li>
    </ul>
    <ul class="footer-list">
      <li><a href="/info/privacy">${t.privacy}</a></li>
      <li><a href="/info/cookies">${t.cookiesPolicy}</a></li>
      <li><a href="/info/accessibility">${t.accessibility}</a></li>
      <li><a href="/info/end-user-agreement">${t.eua}</a></li>
      ${ctx.plainChrome?.feedback ? html`<li><a href="/info/feedback">${t.feedback}</a></li>` : ''}
      ${cookieSettings ? html`<li><a href="${cookieSettings}">${t.cookieSettings}</a></li>` : ''}
    </ul>
    <address class="footer-address">
      <p>${t.name}</p>
      <p>${t.address}</p>
      <p>${t.phone}</p>
      <p>${t.epuap}</p>
    </address>
  </div>
  ${ctx.slot('footer')}
  <div class="footer-indexed-in">
    <h2 id="footer-indexed-in-title">${t.indexedIn}</h2>
    <ul aria-labelledby="footer-indexed-in-title">${INDEXED_IN.map((s) => html`<li><a class="indexed-chip" href="${s.href}" target="_blank" rel="noopener" title="${s.name}"><img src="${img(`indeksowanie/${s.logo}`)}" alt="${s.label ? '' : s.name}" height="32" loading="lazy">${s.label ? html`<span class="indexed-label">${s.label}</span>` : ''}<span class="visually-hidden"> ${t.newTab}</span></a></li>`)}</ul>
  </div>
  <p class="copyright">${dspaceLink(ctx.t, ctx.config, ' rel="noopener"')}
    ${ctx.t('ng:footer.copyright', { year })}
    <a href="https://www.lyrasis.org/" rel="noopener">${ctx.t('ng:footer.link.lyrasis')}</a>
    | <a href="https://dspace.iplweb.pl" rel="noopener">${t.update}</a>
    | <a href="https://github.com/iplweb/dspace-plain-frontend" rel="noopener">${ctx.config?.credits?.versions ? `${t.plain} ${PLAIN_VERSION}` : t.plain}</a></p>
</div>
</footer>`;
    });
  },
};
