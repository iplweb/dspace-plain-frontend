// The configuration of contrib/plugins/iplweb-portal: one JSON file of the
// site directory (<SITE_DIR>/portal.json, or PORTAL_FILE). Every part is off
// until its key is present, so an installation without the file looks as
// before. Texts are a string (every language) or { "pl": …, "en": … }.
// Problems are reported in the log ("portal: …") and the faulty part is left
// out; the rest still applies.

import { readFileSync } from 'node:fs';

import { ICONS } from './icons.mjs';
import { ONLINE_MINUTES } from './online.mjs';
import { termKey } from './popular.mjs';

export const COUNTERS = ['items', 'authors', 'fulltext', 'downloads', 'downloadsTotal', 'views', 'viewsTotal',
  'newThisYear', 'new30', 'collections', 'online'];
/** Counters read from DSpace's statistics Solr core: left out without the server's Solr address. */
export const SOLR_COUNTERS = ['downloads', 'downloadsTotal', 'views', 'viewsTotal'];
/** The minimum of a counter without one configured ("online" counts the visitor too). */
export const DEFAULT_MINIMUM = { online: 2 };
/** Keys of popular that belonged to the search-query source, removed: reported and ignored. */
export const REMOVED_POPULAR_KEYS = ['solr', 'solrCore', 'days', 'minCount', 'maxLength', 'checkResults'];
export const BROWSE_DEFAULT = ['author', 'title', 'dateissued', 'subject'];
const SECTIONS = ['layout', 'topbar', 'brand', 'nav', 'hero', 'popular', 'stats', 'communities', 'recent', 'browse', 'authors', 'footer'];
// communities.show: what the home page's cards are
export const CARD_KINDS = ['communities', 'collections', 'auto'];
/**
 * Widths (px) the page column may step to (layout.widths): portal.css has a
 * rule for each, so that the steps need no inline style.
 */
export const WIDTH_STEPS = [960, 1024, 1140, 1280, 1320, 1440, 1536, 1600, 1720, 1920];
/** Longest line of reading text (layout.measure), in characters (ch). */
export const MEASURE = { min: 45, max: 100, default: 75 };

const isText = (v) => typeof v === 'string' || (v && typeof v === 'object' && !Array.isArray(v)
  && Object.values(v).every((x) => typeof x === 'string'));
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
/** Links of the site (/path), http(s) or mailto/tel: nothing that runs script. */
export const isSafeHref = (v) => typeof v === 'string' && /^(\/(?!\/)|https?:\/\/|mailto:|tel:|#)/i.test(v.trim());

/**
 * The text in a language: its own, else the first language's, else any.
 * `languages` is the site's list (default first).
 */
export function textIn(value, lang, languages = []) {
  if (typeof value === 'string') {
    return value;
  }
  if (!isObject(value)) {
    return '';
  }
  return value[lang] ?? value[languages[0]] ?? Object.values(value)[0] ?? '';
}

/** A link { label, href, external? }, or null (reported). */
function link(v, where, errors) {
  if (!isObject(v) || !isText(v.label) || !isSafeHref(v.href)) {
    errors.push(`${where}: a link needs "label" (text) and "href" (/path, http(s)://, mailto: or tel:)`);
    return null;
  }
  return { label: v.label, href: v.href.trim(), external: v.external === true || (v.external !== false && /^https?:/i.test(v.href)) };
}

function links(list, where, errors) {
  if (!Array.isArray(list)) {
    errors.push(`${where} must be a list of links`);
    return [];
  }
  return list.map((v, i) => link(v, `${where}[${i}]`, errors)).filter(Boolean);
}

function texts(obj, keys, where, errors) {
  const out = {};
  for (const key of keys) {
    if (obj[key] === undefined) {
      continue;
    }
    if (isText(obj[key])) {
      out[key] = obj[key];
    } else {
      errors.push(`${where}.${key} must be a text ("…" or {"pl": "…", "en": "…"})`);
    }
  }
  return out;
}

const flag = (v, def) => (typeof v === 'boolean' ? v : def);

/** Validates a parsed configuration: { config, errors }. Unknown or broken parts are left out. */
/** "primary" (the theme's primary colour, default) or "banner" (its banner colour): what a dark part is painted with. */
function colors(value, where, errors) {
  if (value === undefined || value === 'primary' || value === 'banner') {
    return value ?? 'primary';
  }
  errors.push(`${where}.colors: "primary" or "banner"`);
  return 'primary';
}

/** One of the values listed (the first is the default). */
function oneOf(value, allowed, where, errors) {
  if (value === undefined || allowed.includes(value)) {
    return value ?? allowed[0];
  }
  errors.push(`${where}: one of ${allowed.map((v) => `"${v}"`).join(', ')}`);
  return allowed[0];
}

/**
 * layout: { widths: [1280, 1536], measure: 75 }. widths: the page column
 * (header, banner, sections, footer, every page) is as wide as the largest of
 * them that fits the window, and at most the first below that (Tailwind's
 * container: 1280 px from a 1280 px window up, 1536 px from 1536 px up).
 * measure: the longest line of reading text (abstracts, news and info pages,
 * descriptions) in characters, so that a wide column does not make long lines;
 * false for none.
 */
function pageLayout(layout, errors) {
  const out = { widths: null, measure: MEASURE.default };
  if (layout.widths !== undefined) {
    const list = Array.isArray(layout.widths) ? layout.widths : [layout.widths];
    const ok = list.length > 0 && list.every((w) => WIDTH_STEPS.includes(w));
    if (ok) {
      out.widths = [...new Set(list)].sort((a, b) => a - b);
    } else {
      errors.push(`layout.widths: a list of widths in px, each one of ${WIDTH_STEPS.join(', ')}; the theme's width used`);
    }
  }
  if (layout.measure === false) {
    out.measure = null;
  } else if (layout.measure !== undefined) {
    if (Number.isInteger(layout.measure) && layout.measure >= MEASURE.min && layout.measure <= MEASURE.max) {
      out.measure = layout.measure;
    } else {
      errors.push(`layout.measure: a whole number of characters from ${MEASURE.min} to ${MEASURE.max}, or false; ${MEASURE.default} used`);
    }
  }
  return out;
}

/**
 * Validates a portal configuration: { config, errors }. `server` holds the
 * settings that only the server's own file or environment may give, for a
 * configuration from the Site object (an administrator's edit): its
 * stats.solr (an address this server would fetch) is ignored and
 * server.solr / server.solrCore are used instead.
 */
export function validatePortal(data, { server = null } = {}) {
  const errors = [];
  const config = {};
  if (!isObject(data)) {
    return { config, errors: ['the file must hold a JSON object'] };
  }
  for (const key of Object.keys(data)) {
    if (!SECTIONS.includes(key) && !key.startsWith('$') && !key.startsWith('_')) {
      errors.push(`unknown part "${key}" ignored (known: ${SECTIONS.join(', ')})`);
    }
  }
  const part = (key) => {
    const v = data[key];
    if (v === undefined || v === false || v === null) {
      return null;
    }
    if (v === true) {
      return {};
    }
    if (!isObject(v)) {
      errors.push(`"${key}" must be an object (or true)`);
      return null;
    }
    return v;
  };

  const layout = part('layout');
  if (layout) {
    config.layout = pageLayout(layout, errors);
  }

  const topbar = part('topbar');
  if (topbar) {
    config.topbar = {
      languages: flag(topbar.languages, true),
      textSize: flag(topbar.textSize, true),
      scheme: flag(topbar.scheme, true),
      links: topbar.links === undefined ? [] : links(topbar.links, 'topbar.links', errors),
      linksOnPhone: flag(topbar.linksOnPhone, false),
      colors: colors(topbar.colors, 'topbar', errors),
      language: oneOf(topbar.language, ['menu', 'flags'], 'topbar.language', errors),
      style: oneOf(topbar.style, ['plain', 'smallcaps'], 'topbar.style', errors),
      // "large": the text at 16 px and the bar 50 px high (a university site's bar)
      size: oneOf(topbar.size, ['normal', 'large'], 'topbar.size', errors),
    };
  }

  const brand = part('brand');
  if (brand) {
    const t = texts(brand, ['title', 'subtitle'], 'brand', errors);
    if (t.title) {
      config.brand = t;
    } else {
      errors.push('brand: "title" is needed');
    }
  }

  const nav = part('nav');
  if (nav) {
    let hide = nav.hide ?? [];
    if (!Array.isArray(hide) || !hide.every((h) => typeof h === 'string' && h.startsWith('/'))) {
      errors.push('nav.hide must be a list of paths ("/statistics")');
      hide = [];
    }
    config.nav = {
      home: flag(nav.home, false), hide, search: flag(nav.search, true), links: nav.links === undefined ? [] : links(nav.links, 'nav.links', errors),
      // "button": the login menu as a filled button (primary colours with their hover and pressed states)
      login: oneOf(nav.login, ['link', 'button'], 'nav.login', errors),
      // "large": the menu entries at 16 px, medium weight
      size: oneOf(nav.size, ['normal', 'large'], 'nav.size', errors),
      // "menu": on a phone the header is one row (logo, search, menu button) and
      // the menu, search box, login and utility bar open under the menu button;
      // "stack" (default): everything stays on the page, row under row
      phone: oneOf(nav.phone, ['stack', 'menu'], 'nav.phone', errors),
    };
  }

  const hero = part('hero');
  if (hero) {
    config.hero = {
      ...texts(hero, ['eyebrow', 'title', 'lead', 'placeholder'], 'hero', errors),
      scope: flag(hero.scope, true),
      colors: colors(hero.colors, 'hero', errors),
    };
  }

  const popular = part('popular');
  if (popular) {
    const queries = Array.isArray(popular.queries) ? popular.queries.filter((q, i) => {
      if (isText(q)) return true;
      errors.push(`popular.queries[${i}] must be a text`);
      return false;
    }) : [];
    if (popular.queries !== undefined && !Array.isArray(popular.queries)) {
      errors.push('popular.queries must be a list of texts');
    }
    let advanced = popular.advanced ?? true;
    if (typeof advanced === 'string' && !isSafeHref(advanced)) {
      errors.push('popular.advanced must be true, false or a link (/path or http(s)://)');
      advanced = true;
    }
    const number = (key, def, min, max) => {
      const v = popular[key];
      if (v === undefined) return def;
      if (Number.isInteger(v) && v >= min && v <= max) return v;
      errors.push(`popular.${key} must be a whole number from ${min} to ${max}; ${def} used`);
      return def;
    };
    let exclude = popular.exclude ?? [];
    if (!Array.isArray(exclude) || !exclude.every((e) => typeof e === 'string')) {
      errors.push('popular.exclude must be a list of texts');
      exclude = [];
    }
    // visitors' own search queries are never shown (anybody could type anything); the keys of that source are gone
    const removed = REMOVED_POPULAR_KEYS.filter((key) => popular[key] !== undefined);
    if (removed.length) {
      errors.push(`popular: ${removed.join(', ')} ignored: search queries are no longer shown as chips, only keywords and "queries"`);
    }
    config.popular = {
      queries, advanced: advanced === true ? '/search' : advanced || null,
      // "auto": the most frequent keywords (then "queries" when there are none), "manual": always "queries"
      source: oneOf(popular.source, ['auto', 'manual'], 'popular.source', errors),
      size: number('size', 6, 1, 20),
      minLength: number('minLength', 3, 1, 100),
      cacheMinutes: number('cacheMinutes', 60, 1, 7 * 24 * 60),
      subjects: flag(popular.subjects, true),
      preferKeywords: flag(popular.preferKeywords, true),
      subjectFacet: typeof popular.subjectFacet === 'string' && /^[\w.-]+$/.test(popular.subjectFacet) ? popular.subjectFacet : 'subject',
      // the metadata field of the facet's values (and its qualified ones): their language tags
      subjectField: typeof popular.subjectField === 'string' && /^[a-z][\w-]*\.[\w-]+(\.[\w-]+)?$/i.test(popular.subjectField) ? popular.subjectField : 'dc.subject',
      exclude: new Set(exclude.map(termKey).filter(Boolean)),
    };
  }

  const stats = part('stats');
  if (stats) {
    let counters = stats.counters ?? ['items', 'authors', 'fulltext'];
    if (!Array.isArray(counters)) {
      errors.push('stats.counters must be a list');
      counters = [];
    }
    counters = counters.filter((c) => {
      if (COUNTERS.includes(c)) return true;
      errors.push(`stats.counters: unknown counter "${c}" (known: ${COUNTERS.join(', ')})`);
      return false;
    });
    const minimum = {};
    const min = stats.minimum;
    for (const c of counters) {
      const v = typeof min === 'number' ? min : min?.[c] ?? DEFAULT_MINIMUM[c] ?? 1;
      minimum[c] = Number.isFinite(v) && v >= 0 ? v : DEFAULT_MINIMUM[c] ?? 1;
    }
    // the Site's configuration may not name an address for this server to fetch
    const solr = server ? server.solr : stats.solr;
    const solrCore = server ? server.solrCore : stats.solrCore;
    const needSolr = counters.filter((c) => SOLR_COUNTERS.includes(c));
    if (needSolr.length && !(typeof solr === 'string' && /^https?:\/\//.test(solr))) {
      errors.push(`stats: ${needSolr.map((c) => `"${c}"`).join(', ')} need${needSolr.length === 1 ? 's' : ''} "solr" (e.g. "http://solr:8983/solr"); left out`);
      counters = counters.filter((c) => !SOLR_COUNTERS.includes(c));
    }
    let onlineMinutes = ONLINE_MINUTES.default;
    if (stats.onlineMinutes !== undefined) {
      if (Number.isInteger(stats.onlineMinutes) && stats.onlineMinutes >= ONLINE_MINUTES.min && stats.onlineMinutes <= ONLINE_MINUTES.max) {
        onlineMinutes = stats.onlineMinutes;
      } else {
        errors.push(`stats.onlineMinutes: a whole number of minutes from ${ONLINE_MINUTES.min} to ${ONLINE_MINUTES.max}; ${ONLINE_MINUTES.default} used`);
      }
    }
    const labels = {};
    for (const [c, v] of Object.entries(isObject(stats.labels) ? stats.labels : {})) {
      if (COUNTERS.includes(c) && isText(v)) labels[c] = v;
      else errors.push(`stats.labels.${c} ignored`);
    }
    config.stats = {
      counters, minimum, labels, onlineMinutes, solr: typeof solr === 'string' ? solr.replace(/\/+$/, '') : null,
      solrCore: typeof solrCore === 'string' && /^[\w-]+$/.test(solrCore) ? solrCore : 'statistics',
      title: isText(stats.title) ? stats.title : null,
    };
  }

  const communities = part('communities');
  if (communities) {
    const icons = {};
    for (const [key, name] of Object.entries(communities.icons ?? {})) {
      if (ICONS[name]) icons[key] = name;
      else errors.push(`communities.icons["${key}"]: unknown icon "${name}" (known: ${Object.keys(ICONS).join(', ')})`);
    }
    let defaultIcon = communities.defaultIcon ?? 'folder';
    if (defaultIcon && !ICONS[defaultIcon]) {
      errors.push(`communities.defaultIcon: unknown icon "${defaultIcon}"`);
      defaultIcon = 'folder';
    }
    const size = Number(communities.size ?? 6);
    // the cards: the top communities, or their collections (a repository of
    // one community), "auto" = the collections when there is one top community
    let show = communities.show ?? 'communities';
    if (!CARD_KINDS.includes(show)) {
      errors.push(`communities.show: "${show}" is not one of ${CARD_KINDS.join(', ')}`);
      show = 'communities';
    }
    let order = communities.order ?? [];
    if (!Array.isArray(order) || !order.every((k) => typeof k === 'string')) {
      errors.push('communities.order: a list of uuids, handles or names');
      order = [];
    }
    config.communities = {
      ...texts(communities, ['title'], 'communities', errors),
      icons, defaultIcon: defaultIcon || null, size: Number.isInteger(size) && size > 0 && size <= 50 ? size : 6,
      counts: flag(communities.counts, true), descriptions: flag(communities.descriptions, true),
      show, order,
    };
  }

  const recent = part('recent');
  if (recent) {
    const covers = recent.covers === false ? null : isObject(recent.covers) ? recent.covers : {};
    config.recent = {
      ...texts(recent, ['title'], 'recent', errors),
      typeBadge: flag(recent.typeBadge, true),
      openAccess: flag(recent.openAccess, true),
      covers: covers ? { label: isText(covers.label) ? covers.label : null } : null,
      types: isObject(recent.types) ? Object.fromEntries(Object.entries(recent.types).filter(([, v]) => isText(v))) : {},
    };
  }

  const browse = part('browse');
  if (browse) {
    const indexes = browse.indexes ?? BROWSE_DEFAULT;
    config.browse = {
      ...texts(browse, ['title'], 'browse', errors),
      indexes: Array.isArray(indexes) ? indexes.filter((i) => typeof i === 'string' && /^[\w-]+$/.test(i)) : BROWSE_DEFAULT,
      counts: flag(browse.counts, true),
      minimum: Number.isFinite(browse.minimum) && browse.minimum >= 0 ? browse.minimum : 0,
    };
  }

  const authors = part('authors');
  if (authors) {
    const t = texts(authors, ['title', 'text'], 'authors', errors);
    const button = authors.button === undefined ? null : link(authors.button, 'authors.button', errors);
    if (t.title || t.text) {
      config.authors = { ...t, button, colors: colors(authors.colors, 'authors', errors) };
    } else {
      errors.push('authors: "title" or "text" is needed');
    }
  }

  const footer = part('footer');
  if (footer) {
    const columns = (Array.isArray(footer.columns) ? footer.columns : []).map((col, i) => {
      if (!isObject(col)) {
        errors.push(`footer.columns[${i}] must be an object`);
        return null;
      }
      const lines = Array.isArray(col.lines) ? col.lines.filter(isText) : [];
      return {
        ...texts(col, ['title'], `footer.columns[${i}]`, errors),
        lines,
        links: col.links === undefined ? [] : links(col.links, `footer.columns[${i}].links`, errors),
        logo: col.logo === true,
      };
    }).filter(Boolean);
    if (footer.columns !== undefined && !Array.isArray(footer.columns)) {
      errors.push('footer.columns must be a list');
    }
    config.footer = { columns, ...texts(footer, ['copyright'], 'footer', errors) };
  }
  return { config, errors };
}

/** Reads and validates the file: { config, errors } (config null: no file). */
export function loadPortal(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { config: null, errors: [] }; // no file: the plugin adds nothing
    }
    throw error;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { config: null, errors: [`not valid JSON: ${error.message}`] };
    }
    throw error;
  }
  return validatePortal(data);
}
