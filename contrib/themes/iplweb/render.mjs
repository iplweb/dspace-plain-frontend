// dspace-iplweb appearance for dspace-plain-frontend: theme document → CSS
// and <html> attributes. The plain counterpart of dspace-iplweb's
// engine/render.ts: the same theme document and the same derived colours
// (engine/*.mjs are ported verbatim), painted onto plain's markup and its
// custom properties (--bg, --surface, --text, … of themes/plain/theme.css)
// instead of Bootstrap's and dspace-angular's.
//
// Pure functions (no I/O): index.mjs caches the result per theme version.
//
// Scoping: every rule is under html[data-ap] (the attribute is set only while
// a theme applies), so ?appearance=safe, which removes the attributes,
// brings back plain's default look. Colours of the mode shown first are on
// html[data-ap]:root; the other mode (when rendered) on
// html[data-ap][data-scheme="<mode>"]:root, plus a prefers-color-scheme media
// query when the theme follows the device. Both beat themes/plain's
// :root[data-scheme] rules, which stay underneath as the fallback look.

import { adminColors, adminContrastPairs } from './engine/admin.mjs';
import {
  away, contrast, darken, isDark, lighten, mix, readableHsl, readableOnAll, shade, solidFill, textOn, withAlpha,
} from './engine/color.mjs';
import { fontStack } from './engine/fonts.mjs';
import { defaultScheme, flatten, otherMode, schemeColors } from './engine/palette.mjs';
import { checkCustomCss } from './engine/sanitize.mjs';
import { paletteById, withPalette } from './engine/schemes.mjs';
import { layoutCss } from './layouts.mjs';
import { ORCID_GREEN, ORCID_RING } from '../../../plugins/item/author-links.mjs';

/** Max width of the page column (Angular's Bootstrap container at xl/xxl, narrow 860). */
export const WIDTHS = { narrow: '860px', standard: '1320px', wide: '1520px', full: 'none' };

/** Colours of one mode derived from the palette: what the CSS paints (cf. render.ts modeColors). */
export function modeColors(theme, c, mode) {
  const dark = mode === 'dark';
  const variant = theme.footer.variant;
  const topFooterBg = variant === 'light' ? c.surface : (dark ? lighten(c.surface, 0.04) : darken(c.surface, 0.04));
  const bannerFlat = flatten(c.bannerOverlay, '#000000');
  const fill = solidFill(c.primary);
  const cardBg = dark ? lighten(c.background, 0.05) : c.background;
  const navHoverBg = shade(c.navBg, 0.06);
  const secondary = solidFill(mix(c.muted, c.text, 0.3));
  // badges, chips and notices: a tint of the primary colour with its ink on top
  const accentBg = flatten(withAlpha(c.primary, dark ? 0.22 : 0.12), c.background);
  const headerInput = flatten(withAlpha(c.headerText, 0.15), c.headerBg);
  const footerBg = variant === 'light' ? c.surface
    : variant === 'dark' && !isDark(c.footerBg) ? darken(c.footerBg, 0.6) : c.footerBg;
  const footerText = variant === 'light' ? c.text
    : variant === 'dark' && !isDark(c.footerBg) ? '#f1f3f5' : c.footerText;
  const mark = dark ? '#5c4d00' : '#fff0a6';
  const inputBg = dark ? lighten(c.background, 0.06) : c.background;
  return {
    dark,
    fill,
    fillText: textOn(fill),
    secondary,
    cardBg,
    navBorder: withAlpha(c.navText, 0.15),
    topFooterBg,
    topFooterText: textOn(topFooterBg, c.text, '#f1f3f5'),
    footerBg,
    footerText: readableHsl(footerText, footerBg),
    bannerFlat,
    newsLink: bannerLink(c.accent, bannerFlat),
    // hover colours never read worse than the colour they replace (up to 7:1)
    navHover: contrast(c.accent, c.headerBg) >= Math.min(7, contrast(c.headerText, c.headerBg)) ? c.accent
      : away(c.headerText, c.headerBg, 0.25),
    inputBg,
    linkHover: away(c.link, c.background, 0.18),
    primaryInk: readableOnAll(fill, [c.background, c.surface, cardBg]),
    // keyboard focus rings (3:1 against what is around them, WCAG 1.4.11): the
    // primary colour on the page and in form fields, a shade of it that stands
    // out in the header and its drop-down menus
    focus: readableOnAll(fill, [c.background, c.surface, cardBg, dark ? lighten(c.background, 0.06) : c.background], 3),
    focusHeader: readableHsl(fill, c.headerBg, 3),
    focusNav: readableHsl(fill, c.navBg, 3),
    navHoverBg,
    navTextHover: readableHsl(c.navText, navHoverBg),
    navHeading: readableHsl(mix(c.navText, c.navBg, 0.3), c.navBg),
    accentBg,
    accentText: readableOnAll(readableHsl(c.primary, accentBg, 4.5), [accentBg]),
    headerInput,
    headerInputText: readableHsl(c.headerText, headerInput),
    mark,
    markText: textOn(mark, c.text, '#ffffff'),
    secondaryHover: away(c.surface, c.text, 0.08),
    ...portalColors(theme, c, { fill, fillText: textOn(fill), bannerFlat, cardBg, dark }),
  };
}

/** Dark backgrounds of the generated covers of items without a thumbnail (contrib/plugins/iplweb-portal). */
export const COVER_COLORS = ['#7a1f2b', '#2f4a3a', '#3b4a63'];

/**
 * Colours of the home page parts of contrib/plugins/iplweb-portal (utility
 * bar, the banner with eyebrow, lead and quick-search chips, open-access
 * badges, generated covers, the call-to-action box), derived like the rest.
 */
function portalColors(theme, c, { fill, fillText, bannerFlat, cardBg, dark }) {
  // text on the portal's coloured parts: 7:1 (AAA) in the visitor's high contrast
  const min = theme.highContrast ? 7 : 4.5;
  // the banner the portal's text sits on: the theme's banner variant
  const banner = theme.home.banner;
  const heroBg = banner === 'image' || banner === 'tall' ? bannerFlat : banner === 'split' ? c.surface : fill;
  const heroText = banner === 'image' || banner === 'tall' ? c.bannerText : banner === 'split' ? c.text : fillText;
  const chip = shade(fill, 0.12);
  const oaBg = flatten(withAlpha('#16a34a', dark ? 0.28 : 0.16), cardBg);
  const searchBtn = solidFill(c.link);
  return {
    topbarBg: fill,
    topbarText: fillText,
    topbarChip: chip,
    topbarChipText: readableHsl(fillText, chip, min),
    heroBg,
    heroText: readableHsl(heroText, heroBg, min),
    heroEyebrow: readableHsl(c.accent, heroBg, min),
    heroMuted: readableHsl(mix(heroText, heroBg, 0.15), heroBg, min),
    searchBtn,
    searchBtnText: textOn(searchBtn),
    oaBg,
    oaText: readableHsl(dark ? '#86efac' : '#14532d', oaBg, min),
    covers: [fill, ...COVER_COLORS].map((bg) => [bg, textOn(bg)]),
    ctaBg: fill,
    ctaTitle: readableHsl(c.accent, fill, min),
    ctaText: readableHsl(mix(fillText, fill, 0.15), fill, min),
    ctaButton: fillText,
    ctaButtonText: readableHsl(fill, fillText),
    ...bannerColours(c, bannerFlat, min),
  };
}

/**
 * The portal's "colors": "banner" parts (utility bar, banner, call-to-action
 * box) on the theme's banner colour (bannerOverlay, bannerText) instead of the
 * primary colour: a dark banner in a mode whose primary colour has to be light
 * enough for buttons and links on the page.
 */
function bannerColours(c, bg, min = 4.5) {
  const text = readableHsl(c.bannerText, bg, min);
  const chip = shade(bg, 0.12);
  return {
    onBannerBg: bg,
    onBannerText: text,
    onBannerAccent: readableHsl(c.accent, bg, min),
    onBannerMuted: readableHsl(mix(text, bg, 0.15), bg, min),
    onBannerChip: chip,
    onBannerChipText: readableHsl(text, chip, min),
    onBannerButtonText: readableHsl(bg, text, min),
  };
}

/** Links on the banner box: the accent when it reads like body text (up to 7:1), else a readable shade of it. */
function bannerLink(accent, box) {
  const own = readableHsl(accent, box, 7);
  return contrast(own, box) >= 4.5 ? own : textOn(box, darken(accent, 0.6), lighten(accent, 0.7));
}

/** A button's resting, hover and active text/background (hover and active move away from the text). */
export function buttonStates(bg) {
  const fg = textOn(bg);
  const hover = away(bg, fg, 0.15);
  const active = away(bg, fg, 0.22);
  return [['', textOn(bg), bg], [' (hover)', textOn(hover), hover], [' (active)', textOn(active), active]];
}

/**
 * Every text/background pair the colour CSS of one mode paints on plain's
 * markup (page, cards, facets, forms, header and its menus, footer, banner
 * variants, buttons, badges, pagination, admin sidebar). The renderer warns
 * about each one below its ratio and the tests require none to be.
 */
export function contrastPairs(theme, mode) {
  const c = schemeColors(theme, mode);
  const d = modeColors(theme, c, mode);
  const out = [];
  const add = (what, fg, bg, min = 4.5, under = c.background) => {
    const flat = flatten(bg, under);
    out.push({ what, fg, bg: flat, min, ratio: contrast(flatten(fg, flat), flat) });
  };
  const minimal = theme.footer.variant === 'minimal';
  const banded = theme.footer.variant === 'dark' || theme.footer.variant === 'light';

  add('text', c.text, c.background);
  add('muted text', c.muted, c.background);
  add('links', c.link, c.background);
  add('links (hover)', d.linkHover, c.background);
  add('primary colour as UI accent (checkboxes, outlines, focus)', c.primary, c.background, 3);
  add('text on surfaces (facets, breadcrumbs, secondary buttons)', c.text, c.surface);
  add('links on surfaces (facets)', c.link, c.surface);
  add('muted text on surfaces (facet counts)', c.muted, c.surface);
  add('card text', c.text, d.cardBg);
  add('card links', c.link, d.cardBg);
  add('card muted text', c.muted, d.cardBg);
  add('form fields', c.text, d.inputBg);
  add('form placeholders', c.muted, d.inputBg);
  add('header text', c.headerText, c.headerBg);
  add('header links (hover, current page)', d.navHover, c.headerBg);
  add('header search field', d.headerInputText, d.headerInput, 4.5, c.headerBg);
  add('menu bar and drop-down text', c.navText, c.navBg);
  add('menu text (hover)', d.navTextHover, d.navHoverBg, 4.5, c.navBg);
  add('menu headings', d.navHeading, c.navBg);
  if (minimal) {
    add('footer text', c.muted, c.background);
    add('top footer text', c.text, c.background);
  } else {
    add('footer text', d.footerText, d.footerBg);
    add('top footer text', banded ? d.footerText : d.topFooterText, banded ? d.footerBg : d.topFooterBg);
  }
  add('banner text', c.bannerText, d.bannerFlat);
  add('banner links', d.newsLink, d.bannerFlat);
  add('plain banner text', d.fillText, d.fill);
  add('split banner text', c.text, c.surface);
  add('split banner links', c.link, c.surface);
  add('pagination', c.link, c.background);
  add('pagination (current page)', d.fillText, d.fill);
  for (const [state, fg, bg] of buttonStates(d.fill)) add(`primary buttons${state}`, fg, bg);
  add('secondary buttons', c.text, c.surface);
  add('secondary buttons (hover)', c.text, d.secondaryHover);
  add('outline / primary-coloured text', d.primaryInk, c.background);
  add('outline / primary-coloured text on surfaces', d.primaryInk, c.surface);
  add('badges, filter chips, notices', d.accentText, d.accentBg);
  add('search highlights', d.markText, d.mark);
  add('light/dark switch icon', c.headerText, c.headerBg, 3);
  // keyboard focus (the ring) and the header's states: every state a control
  // can be in must read, not only its resting colours
  add('focus ring on the page', d.focus, c.background, 3);
  add('focus ring on surfaces', d.focus, c.surface, 3);
  add('focus ring on cards', d.focus, d.cardBg, 3);
  add('focus ring in form fields', d.focus, d.inputBg, 3);
  add('focus ring in the header', d.focusHeader, c.headerBg, 3);
  add('focus ring in drop-down menus', d.focusNav, c.navBg, 3);
  for (const [state, fg, bg] of buttonStates(d.fill)) add(`header login button (portal nav.login "button")${state}`, fg, bg);
  // contrib/plugins/iplweb-portal
  add('utility bar text', d.topbarText, d.topbarBg);
  add('utility bar buttons', d.topbarChipText, d.topbarChip);
  // the bar's buttons under the mouse and pressed get the primary buttons' states
  add('utility bar buttons (hover)', buttonStates(d.fill)[1][1], buttonStates(d.fill)[1][2]);
  add('utility bar focus ring', d.topbarText, d.topbarBg, 3);
  add('banner text (portal)', d.heroText, d.heroBg);
  add('banner eyebrow (portal)', d.heroEyebrow, d.heroBg);
  add('banner lead and "Popular" (portal)', d.heroMuted, d.heroBg);
  add('banner search button (portal)', d.searchBtnText, d.searchBtn);
  // the scope select joined to the button: its text, the focus ring inside both, the open list
  add('banner search scope select (portal)', d.searchBtnText, d.searchBtn);
  add('banner search button and scope focus ring (portal)', d.searchBtnText, d.searchBtn, 3);
  add('banner search scope options (portal)', c.text, d.inputBg);
  add('banner search box edge to the button (portal)', d.searchBtn, d.inputBg, 3);
  add('open-access badges', d.oaText, d.oaBg);
  for (const [i, [bg, fg]] of d.covers.entries()) add(`generated covers (${i + 1})`, fg, bg);
  add('call-to-action box title', d.ctaTitle, d.ctaBg);
  add('call-to-action box text', d.ctaText, d.ctaBg);
  add('call-to-action box button', d.ctaButtonText, d.ctaButton);
  add('banner-coloured parts: text (portal)', d.onBannerText, d.onBannerBg);
  add('banner-coloured parts: accent (portal)', d.onBannerAccent, d.onBannerBg);
  add('banner-coloured parts: lead (portal)', d.onBannerMuted, d.onBannerBg);
  add('banner-coloured parts: utility bar buttons (portal)', d.onBannerChipText, d.onBannerChip);
  add('banner-coloured parts: box button (portal)', d.onBannerButtonText, d.onBannerText);
  add('banner-coloured parts: focus ring (portal)', d.onBannerText, d.onBannerBg, 3);
  add('banner focus ring (portal)', d.heroText, d.heroBg, 3);
  // the ORCID iD icon after authors on item pages (fixed brand colours): its edge is the green
  // circle or its dark green ring, whichever stands out from the background
  for (const [where, bg] of [['the page', c.background], ['surfaces', c.surface], ['cards', d.cardBg]]) {
    const flat = flatten(bg, c.background);
    add(`ORCID iD icon on ${where}`, contrast(ORCID_GREEN, flat) >= contrast(ORCID_RING, flat) ? ORCID_GREEN : ORCID_RING, bg, 3);
  }
  // plugins/statistics (statistics.css): the world map's scale is --primary mixed into --bg, the
  // most viewed countries in the full colour must stand out from the page and from the countries
  // without views (page-coloured, only outlined); the month bars are --primary in an outlined,
  // page-coloured track
  add('statistics map (most viewed countries) and month bars', d.fill, c.background, 3); // --primary is d.fill
  for (const [what, fg, bg, min] of adminContrastPairs(adminColors(theme, c, mode))) add(what, fg, bg, min);
  return out;
}

/** Modes the CSS is rendered for: both while visitors may switch or the device decides. */
export function renderedModes(theme) {
  const def = defaultScheme(theme);
  if (theme.scheme.toggle || def === 'system') {
    return [theme.mode, otherMode(theme.mode)];
  }
  return [def];
}

/** The mode shown before the visitor chooses ('system': the theme's own until the media query says otherwise). */
export function initialMode(theme) {
  const def = defaultScheme(theme);
  return def === 'system' ? theme.mode : def;
}

const block = (selector, vars) => `${selector} {\n${Object.entries(vars).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`;

/** Custom properties of one mode (plain's and the theme's own --ap-*). */
function modeVars(theme, c, mode) {
  const d = modeColors(theme, c, mode);
  const admin = adminColors(theme, c, mode);
  const [, [, hoverText, hoverBg], [, activeText, activeBg]] = buttonStates(d.fill);
  return {
    'color-scheme': mode,
    // plain (themes/plain/theme.css)
    '--bg': c.background,
    '--surface': d.cardBg,
    '--text': c.text,
    '--muted': c.muted,
    '--muted-bg': c.surface,
    '--border': c.border,
    '--link': c.link,
    '--link-hover': d.linkHover,
    '--primary': d.fill,
    '--primary-text': d.fillText,
    '--accent-bg': d.accentBg,
    '--accent-text': d.accentText,
    '--mark': d.mark,
    '--header-bg': c.headerBg,
    '--header-text': c.headerText,
    '--header-input-bg': d.headerInput,
    '--footer-bg': d.footerBg,
    '--footer-text': d.footerText,
    // the theme's own
    '--ap-primary': c.primary,
    '--ap-accent': c.accent,
    '--ap-link': c.link,
    '--ap-text': c.text,
    '--ap-muted': c.muted,
    '--ap-surface': c.surface,
    '--ap-card-bg': d.cardBg,
    '--ap-card-border': c.border,
    '--ap-input-bg': d.inputBg,
    '--ap-primary-ink': d.primaryInk,
    '--ap-primary-hover': hoverBg,
    '--ap-primary-hover-text': hoverText,
    '--ap-primary-active': activeBg,
    '--ap-primary-active-text': activeText,
    '--ap-secondary-hover': d.secondaryHover,
    '--ap-mark-text': d.markText,
    '--ap-header-input-text': d.headerInputText,
    '--ap-header-hover': d.navHover,
    '--ap-nav-bg': c.navBg,
    '--ap-nav-text': c.navText,
    '--ap-nav-bg-hover': d.navHoverBg,
    '--ap-nav-text-hover': d.navTextHover,
    '--ap-nav-heading': d.navHeading,
    '--ap-nav-border': d.navBorder,
    '--ap-footer-rule': withAlpha(d.footerText, 0.15),
    '--ap-top-footer-bg': d.topFooterBg,
    '--ap-top-footer-text': d.topFooterText,
    '--ap-hero-bg': d.dark ? darken(c.background, 0.35) : mix(c.surface, c.text, 0.88),
    '--ap-banner-text': c.bannerText,
    '--ap-banner-overlay': c.bannerOverlay,
    '--ap-banner-link': d.newsLink,
    '--ap-banner-plain-bg': d.fill,
    '--ap-banner-plain-text': d.fillText,
    '--ap-focus': d.focus,
    '--ap-focus-header': d.focusHeader,
    '--ap-focus-nav': d.focusNav,
    '--ap-toggle-icon': c.headerText,
    // contrib/plugins/iplweb-portal
    '--ap-topbar-bg': d.topbarBg,
    '--ap-topbar-text': d.topbarText,
    '--ap-topbar-chip': d.topbarChip,
    '--ap-topbar-chip-text': d.topbarChipText,
    '--ap-hero-text': d.heroText,
    '--ap-hero-eyebrow': d.heroEyebrow,
    '--ap-hero-muted': d.heroMuted,
    '--ap-search-btn': d.searchBtn,
    '--ap-search-btn-text': d.searchBtnText,
    '--ap-oa-bg': d.oaBg,
    '--ap-oa-text': d.oaText,
    ...Object.fromEntries(d.covers.flatMap(([bg, fg], i) => [[`--ap-cover-${i + 1}`, bg], [`--ap-cover-text-${i + 1}`, fg]])),
    '--ap-cta-bg': d.ctaBg,
    '--ap-cta-title': d.ctaTitle,
    '--ap-cta-text': d.ctaText,
    '--ap-cta-button': d.ctaButton,
    '--ap-cta-button-text': d.ctaButtonText,
    '--ap-on-banner-bg': d.onBannerBg,
    '--ap-on-banner-text': d.onBannerText,
    '--ap-on-banner-accent': d.onBannerAccent,
    '--ap-on-banner-muted': d.onBannerMuted,
    '--ap-on-banner-chip': d.onBannerChip,
    '--ap-on-banner-chip-text': d.onBannerChipText,
    '--ap-on-banner-button-text': d.onBannerButtonText,
    // administrator sidebar (plugins/admin-menu)
    '--ap-admin-bg': admin.bg,
    '--ap-admin-text': admin.text,
    '--ap-admin-icon': admin.icon,
    '--ap-admin-header-bg': admin.headerBg,
    '--ap-admin-header-text': admin.headerText,
    '--ap-admin-hover-bg': admin.hoverBg,
    '--ap-admin-hover-text': admin.hoverText,
    '--ap-admin-open-bg': admin.openBg,
    '--ap-admin-active-bg': admin.activeBg,
    '--ap-admin-active-text': admin.activeText,
    '--ap-admin-marker': admin.marker,
    '--ap-admin-focus': admin.focus,
    '--ap-admin-border': admin.border,
  };
}

/** Colour CSS of every rendered mode, plus contrast warnings. */
function colorCss(theme, warnings) {
  const modes = renderedModes(theme);
  const first = initialMode(theme);
  const css = [];
  for (const mode of modes) {
    const c = schemeColors(theme, mode);
    for (const p of contrastPairs(theme, mode)) {
      if (p.ratio < p.min) {
        warnings.push(`${mode === theme.mode ? '' : `${mode} mode: `}low contrast (${p.ratio.toFixed(1)}:1, needs ${p.min}:1) for ${p.what}`);
      }
    }
    const vars = modeVars(theme, c, mode);
    if (mode === first) {
      css.push(block('html[data-ap]:root', vars));
    } else {
      css.push(block(`html[data-ap][data-scheme="${mode}"]:root`, vars));
      if (defaultScheme(theme) === 'system') {
        css.push(`@media (prefers-color-scheme: ${mode}) {\n${block('html[data-ap]:not([data-scheme]):root', vars)}\n}`);
      }
    }
  }
  css.push(highContrastCss(theme, warnings));
  return css.join('\n');
}

/**
 * The visitor's high contrast (plugins/accessibility: <html data-contrast="high">):
 * the theme with the high-contrast palette in place of its own colours (its
 * layout, fonts and custom CSS kept), in each mode the theme renders. The
 * selectors outrank the theme's own mode rules (one more attribute).
 */
export function highContrastTheme(theme) {
  return { ...withPalette(theme, paletteById('accessible')), highContrast: true };
}
function highContrastCss(theme, warnings) {
  const hc = highContrastTheme(theme);
  const modes = renderedModes(theme);
  const first = initialMode(theme);
  const css = [];
  for (const mode of modes) {
    for (const p of contrastPairs(hc, mode)) {
      if (p.ratio < p.min) {
        warnings.push(`high contrast, ${mode} mode: low contrast (${p.ratio.toFixed(1)}:1, needs ${p.min}:1) for ${p.what}`);
      }
    }
    const vars = modeVars(hc, schemeColors(hc, mode), mode);
    if (mode === first) {
      const other = modes.length > 1 ? `:not([data-scheme="${otherMode(mode)}"])` : '';
      css.push(block(`html[data-ap][data-contrast="high"]${other}:root`, vars));
    } else {
      css.push(block(`html[data-ap][data-contrast="high"][data-scheme="${mode}"]:root`, vars));
      if (defaultScheme(theme) === 'system') {
        css.push(`@media (prefers-color-scheme: ${mode}) {\n${block('html[data-ap][data-contrast="high"]:not([data-scheme]):root', vars)}\n}`);
      }
    }
  }
  return css.join('\n');
}

/**
 * Renders a validated theme. `assets` gives what the pure engine cannot know:
 *   fontFaces(fontId) -> '@font-face …' rules of a bundled font ('' for system fonts)
 *   bannerUrl         -> URL of the home banner image, or '' (banners then use colours only)
 * Returns { css, attrs, fonts, warnings }: attrs go on <html>, fonts are the
 * ids of the bundled fonts in use.
 */
export function renderTheme(theme, assets = {}) {
  const warnings = [];
  const t = theme.typography;
  const radius = theme.shape.radius;
  const btnRadius = theme.shape.buttons === 'pill' ? '50rem' : theme.shape.buttons === 'square' ? '0' : `${radius}px`;
  const shadow = {
    none: ['none', 'none'],
    soft: ['0 1px 2px rgba(0, 0, 0, .06), 0 4px 14px rgba(0, 0, 0, .06)', '0 4px 10px rgba(0, 0, 0, .08), 0 12px 28px rgba(0, 0, 0, .10)'],
    strong: ['0 2px 6px rgba(0, 0, 0, .14), 0 10px 30px rgba(0, 0, 0, .14)', '0 6px 14px rgba(0, 0, 0, .18), 0 18px 40px rgba(0, 0, 0, .18)'],
  }[theme.shape.shadow];
  const fonts = [...new Set([t.body, t.headings])];
  const fontFaces = fonts.map((id) => assets.fontFaces?.(id) ?? '').filter(Boolean);
  const width = WIDTHS[theme.layout.width];
  const banner = assets.bannerUrl ? `url("${String(assets.bannerUrl).replace(/["\\\n<>]/g, '')}")` : 'none';

  const vars = {
    '--font': fontStack(t.body),
    '--font-heading': fontStack(t.headings),
    '--font-size': `${t.baseSize}px`,
    '--radius': `${radius}px`,
    '--shadow': shadow[0] === 'none' ? '0 4px 14px rgba(0, 0, 0, .12)' : shadow[1],
    '--width': width === 'none' ? '100%' : width,
    '--ap-cw': width === 'none' ? '100%' : `min(${width}, 100%)`,
    '--ap-shadow': shadow[0],
    '--ap-shadow-hover': shadow[1],
    '--ap-btn-radius': btnRadius,
    '--ap-radius-lg': `${Math.round(radius * 1.4)}px`,
    '--ap-logo-h': `${theme.header.logoHeight}px`,
    '--ap-accent-bar': theme.header.accentBar ? '5px' : '0px',
    '--ap-side-width': '17rem',
    '--ap-gap': theme.shape.density === 'compact' ? '.35rem' : theme.shape.density === 'spacious' ? '1.25rem' : '.6rem',
    '--ap-card-pad': theme.shape.density === 'compact' ? '.55rem' : theme.shape.density === 'spacious' ? '1.1rem' : '.8rem',
    '--ap-line-height': String(t.lineHeight),
    '--ap-banner-img': banner,
  };

  const headings = 'h1, h2, h3, h4, h5, h6';
  const css = [
    `/* dspace-iplweb appearance: ${String(theme.name).replace(/[*/<>]/g, '')} */`,
    ...fontFaces,
    block('html[data-ap]:root', vars),
    colorCss(theme, warnings),
    `html[data-ap] body { line-height: ${t.lineHeight}; }`,
    `html[data-ap] :is(${headings}) { font-family: var(--font-heading); font-weight: ${t.headingWeight};
  letter-spacing: ${t.headingSpacing}em; text-transform: ${t.headingCase === 'uppercase' ? 'uppercase' : 'none'};
  font-variant: ${t.headingCase === 'small-caps' ? 'small-caps' : 'normal'}; }`,
    'html[data-ap] :is(button, .button) { border-radius: var(--ap-btn-radius); }',
    layoutCss(theme),
  ];

  if (theme.customCss) {
    const check = checkCustomCss(theme.customCss, theme.customCssExternal);
    if (check.ok) {
      css.push(`/* custom CSS */\n${check.css}`);
    } else {
      warnings.push(...check.errors.map((e) => `custom CSS not applied: ${e}`));
    }
  }

  const def = defaultScheme(theme);
  const attrs = {
    'data-ap': theme.preset || 'custom',
    'data-ap-header': theme.header.variant,
    'data-ap-banner': theme.home.banner,
    'data-ap-results': theme.results.layout,
    'data-ap-filters': theme.results.filters,
    'data-ap-item': theme.item.layout,
    'data-ap-footer': theme.footer.variant,
    'data-ap-width': theme.layout.width,
    'data-ap-scheme': def,
  };
  if (theme.scheme.toggle) attrs['data-ap-toggle'] = '';
  if (theme.header.sticky) attrs['data-ap-sticky'] = '';
  if (theme.header.megaMenu) attrs['data-ap-mega'] = '';
  return { css: css.join('\n'), attrs, fonts: fonts.filter((id) => assets.fontFaces?.(id)), warnings };
}
