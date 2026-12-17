// dspace-iplweb news ("Aktualności"): the data model, ported from
// dspace-iplweb images/frontend/overlay/src/app/iplweb-news/news.model.ts
// (parsing, checks, ordering, excerpts, slugs). The HTML sanitizer of that
// file lives in plugins/common/sanitize.mjs (sanitizeNewsHtml).
//
// Storage: the repeatable Site metadata fields "dspace.cms.news" (items
// visitors may see) and "dspace.cms.news-hidden" (hidden items; dspace-iplweb
// returns that field to site administrators only, metadata.hide), one value
// per item, each a JSON object {id,title,date,html,lang,pinned,hidden,slug}
// plus the optional "unlisted": true (an item reachable at /news/<slug> but
// left out of the home page block and the /news archive, e.g. an info page
// linked from the menu or the footer; written only when true) and the
// optional "translations": {"<lang>": {"title", "html", "slug"?}} (the same
// item in other UI languages: at the item's address the reader's language
// is shown, else the item's own text; a version with its own "slug" is also
// at /news/<that slug>, always in its language; written only when there is
// one). Slugs are unique across items and versions. Keys this
// model does not know are kept as they are on save (item.extra). Values are
// stored without a metadata language (the item's own "lang" says which UI
// language shows it; '' = every language). The Site object is sent with
// every page, hence the size limits.

import { htmlToText } from '../../../plugins/common/sanitize.mjs';

export const NEWS_FIELD = 'dspace.cms.news';
/** Hidden items: readable only by site administrators (dspace-iplweb docs/news.md#storage). */
export const NEWS_HIDDEN_FIELD = 'dspace.cms.news-hidden';

/** Limits checked by the editor (and on reading, so a hand-made value cannot blow up the pages). */
export const NEWS_LIMITS = {
  title: 200,
  slug: 80,
  /** HTML of one item, characters */
  html: 20000,
  /** number of items */
  items: 100,
  /** all values together (JSON), characters */
  total: 200000,
  /** excerpt on the home page and the archive, characters */
  excerpt: 220,
};

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The keys of a stored item this model reads; any other key is kept in item.extra. */
const KNOWN_KEYS = new Set(['id', 'title', 'date', 'html', 'lang', 'pinned', 'hidden', 'unlisted', 'slug', 'translations']);

/** Whether a string is a real calendar date written yyyy-mm-dd. */
export function isIsoDate(date) {
  const m = DATE_RE.exec(date ?? '');
  if (!m) {
    return false;
  }
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** Lower-case ASCII address part from a title ("Nowa wersja – Łódź 2026" → "nowa-wersja-lodz-2026"). */
export function slugify(text) {
  return String(text ?? '')
    .replace(/[łŁ]/g, 'l')
    .replace(/[ßẞ]/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[øØ]/g, 'o')
    .replace(/[đĐ]/g, 'd')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, NEWS_LIMITS.slug)
    .replace(/-+$/, '');
}

/** A slug not used by another item: "abc", "abc-2", "abc-3", ... */
export function uniqueSlug(wanted, taken) {
  const used = new Set(taken);
  const base = slugify(wanted) || 'news';
  if (!used.has(base)) {
    return base;
  }
  for (let i = 2; ; i += 1) {
    const suffix = `-${i}`;
    const candidate = base.slice(0, NEWS_LIMITS.slug - suffix.length).replace(/-+$/, '') + suffix;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
}

/** A new random id (12 characters a-z0-9, as dspace-iplweb). */
export function newId(random = Math.random) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 12; i += 1) {
    id += chars[Math.floor(random() * chars.length)];
  }
  return id;
}

/** Problems of an item (suffixes of the iplweb.news.error.* texts); empty = fine. */
export function validateNewsItem(item, others = []) {
  const errors = [];
  if (!ID_RE.test(item.id ?? '')) {
    errors.push('id');
  }
  const title = (item.title ?? '').trim();
  if (!title) {
    errors.push('title-required');
  } else if (title.length > NEWS_LIMITS.title) {
    errors.push('title-too-long');
  }
  if (!isIsoDate(item.date)) {
    errors.push('date');
  }
  if ((item.html ?? '').length > NEWS_LIMITS.html) {
    errors.push('html-too-long');
  }
  if (item.lang !== '' && !LANG_RE.test(item.lang ?? '')) {
    errors.push('lang');
  }
  for (const [lang, tr] of Object.entries(item.translations ?? {})) {
    if (!LANG_RE.test(lang) || lang === item.lang) {
      errors.push('translation-lang');
    } else if (!(tr.title ?? '').trim()) {
      errors.push('translation-title');
    } else if (tr.title.trim().length > NEWS_LIMITS.title) {
      errors.push('title-too-long');
    }
    if ((tr.html ?? '').length > NEWS_LIMITS.html) {
      errors.push('html-too-long');
    }
    if (tr.slug && (!SLUG_RE.test(tr.slug) || tr.slug.length > NEWS_LIMITS.slug)) {
      errors.push('translation-slug');
    } else if (tr.slug && (tr.slug === item.slug || others.some((o) => o.id !== item.id && newsSlugs(o).includes(tr.slug))
      || Object.entries(item.translations).some(([l, x]) => l !== lang && x.slug === tr.slug))) {
      errors.push('translation-slug-taken');
    }
  }
  if (!SLUG_RE.test(item.slug ?? '') || item.slug.length > NEWS_LIMITS.slug) {
    errors.push('slug');
  } else if (others.some((o) => o.id !== item.id && newsSlugs(o).includes(item.slug))) {
    errors.push('slug-taken');
  }
  return errors;
}

/**
 * One stored value as a news item, or null when it is not one. Fields are
 * normalised (trimmed title, booleans); an item breaking a limit is rejected.
 */
export function parseNewsValue(value) {
  if (typeof value !== 'string' || value.length > NEWS_LIMITS.total) {
    return null;
  }
  let raw;
  try {
    raw = JSON.parse(value);
  } catch (e) {
    if (e instanceof SyntaxError) {
      return null; // not JSON: kept as an invalid value
    }
    throw e;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const str = (v) => (typeof v === 'string' ? v : '');
  const item = {
    id: str(raw.id),
    title: str(raw.title).trim(),
    date: str(raw.date),
    html: str(raw.html),
    lang: str(raw.lang),
    pinned: raw.pinned === true,
    hidden: raw.hidden === true,
    unlisted: raw.unlisted === true,
    slug: str(raw.slug),
  };
  if (raw.translations && typeof raw.translations === 'object' && !Array.isArray(raw.translations)) {
    const translations = {};
    for (const [lang, tr] of Object.entries(raw.translations)) {
      translations[lang] = tr && typeof tr === 'object' ? { title: str(tr.title).trim(), html: str(tr.html) } : { title: '', html: '' };
      if (tr && typeof tr === 'object' && str(tr.slug)) {
        translations[lang].slug = str(tr.slug);
      }
    }
    if (Object.keys(translations).length) {
      item.translations = translations;
    }
  }
  const extra = Object.fromEntries(Object.entries(raw).filter(([key]) => !KNOWN_KEYS.has(key)));
  if (Object.keys(extra).length) {
    item.extra = extra; // written back unchanged by serializeNewsItem
  }
  if (!item.slug && item.title) {
    item.slug = slugify(item.title) || item.id.toLowerCase();
  }
  return validateNewsItem(item).length ? null : item;
}

/** All stored values: { items } valid (unique ids and slugs, first one wins) and { invalid } the rest. */
export function parseNews(values) {
  const items = [];
  const invalid = [];
  const ids = new Set();
  const slugs = new Set();
  for (const value of values ?? []) {
    const item = parseNewsValue(value);
    if (!item || ids.has(item.id) || newsSlugs(item).some((s) => slugs.has(s))) {
      invalid.push(value);
      continue;
    }
    ids.add(item.id);
    newsSlugs(item).forEach((s) => slugs.add(s));
    items.push(item);
  }
  return { items, invalid };
}

/**
 * The items of both fields: the public one first (an item there marked
 * "hidden" is hidden too: stored before the hidden field), then the hidden
 * one, all of whose items are hidden. Ids and slugs are unique over both;
 * invalid values are kept apart per field ({ invalid, invalidHidden }).
 */
export function parseSiteNews(publicValues, hiddenValues = []) {
  const items = [];
  const invalid = [];
  const invalidHidden = [];
  const ids = new Set();
  const slugs = new Set();
  const tagged = [
    ...(publicValues ?? []).map((value) => ({ value, hidden: false })),
    ...(hiddenValues ?? []).map((value) => ({ value, hidden: true })),
  ];
  for (const { value, hidden } of tagged) {
    const item = parseNewsValue(value);
    if (!item || ids.has(item.id) || newsSlugs(item).some((s) => slugs.has(s))) {
      (hidden ? invalidHidden : invalid).push(value);
      continue;
    }
    ids.add(item.id);
    newsSlugs(item).forEach((s) => slugs.add(s));
    items.push(hidden ? { ...item, hidden: true } : item);
  }
  return { items, invalid, invalidHidden };
}

/**
 * The news of a Site object (values of every language; the fields have none).
 * The hidden field is there only when the Site was read by an administrator.
 */
export function siteNews(site) {
  const values = (field) => (site?.metadata?.[field] ?? []).map((v) => v.value);
  return parseSiteNews(values(NEWS_FIELD), values(NEWS_HIDDEN_FIELD));
}

/**
 * What to store in each field: items visitors may see (and that field's
 * invalid values) in the public one, hidden items (and the hidden field's
 * invalid values) in the hidden one.
 */
export function newsFieldValues(items, news) {
  return {
    visible: [...items.filter((i) => !i.hidden).map(serializeNewsItem), ...(news.invalid ?? [])],
    hidden: [...items.filter((i) => i.hidden).map(serializeNewsItem), ...(news.invalidHidden ?? [])],
  };
}

/**
 * The stored form of an item (fixed key order, so unchanged items stay
 * byte-identical): "unlisted" only when true, then the unknown keys of the
 * stored value (item.extra), unchanged.
 */
export function serializeNewsItem(item) {
  const extra = Object.fromEntries(Object.entries(item.extra ?? {}).filter(([key]) => !KNOWN_KEYS.has(key)));
  return JSON.stringify({
    id: item.id,
    title: item.title.trim(),
    date: item.date,
    html: item.html,
    lang: item.lang,
    pinned: !!item.pinned,
    hidden: !!item.hidden,
    slug: item.slug,
    ...(item.unlisted ? { unlisted: true } : {}),
    ...(hasTranslations(item) ? { translations: sortedTranslations(item.translations) } : {}),
    ...extra,
  });
}

function hasTranslations(item) {
  return Object.keys(item.translations ?? {}).length > 0;
}

function sortedTranslations(translations) {
  return Object.fromEntries(Object.keys(translations).sort()
    .map((lang) => [lang, {
      title: translations[lang].title.trim(),
      html: translations[lang].html,
      ...(translations[lang].slug ? { slug: translations[lang].slug } : {}),
    }]));
}

/** Every address of an item: its own slug and those of its language versions. */
export function newsSlugs(item) {
  return [item.slug, ...Object.values(item.translations ?? {}).map((tr) => tr.slug).filter(Boolean)];
}

/** The language version with this address: { lang } of a version, null for the item's own address, undefined for neither. */
export function slugLanguage(item, slug) {
  if (item.slug === slug) {
    return null;
  }
  const found = Object.entries(item.translations ?? {}).find(([, tr]) => tr.slug === slug);
  return found ? found[0] : undefined;
}

/** The UI languages an item has its own text in: its language ('' = all) and its translations. */
export function newsLanguages(item) {
  return [item.lang, ...Object.keys(item.translations ?? {})];
}

/**
 * The item as a reader of a UI language sees it: title, text and address
 * (its own slug, else the item's) of the translation into that language when
 * there is one (marked with textLang), else the item's own (textLang = its
 * language, '' = unknown).
 */
export function localizeNews(item, lang) {
  const tr = item.translations?.[lang];
  return tr
    ? { ...item, title: tr.title, html: tr.html, slug: tr.slug || item.slug, textLang: lang }
    : { ...item, textLang: item.lang };
}

/** Characters all items take in the Site object (checked against NEWS_LIMITS.total). */
export function storedSize(items, invalid = [], invalidHidden = []) {
  return items.reduce((n, item) => n + serializeNewsItem(item).length, 0)
    + [...invalid, ...invalidHidden].reduce((n, v) => n + v.length, 0);
}

/** Pinned first, then newest first, then by title. Does not change the input. */
export function sortNews(items) {
  return [...items].sort((a, b) => Number(b.pinned) - Number(a.pinned)
    || b.date.localeCompare(a.date)
    || a.title.localeCompare(b.title));
}

/**
 * What visitors see listed (home page block, /news) in a UI language: not
 * hidden, not unlisted, for that language, for all or translated into it;
 * in that language (localizeNews), sorted.
 */
export function visibleNews(items, lang) {
  return sortNews(items
    .filter((item) => !item.hidden && !item.unlisted && (item.lang === '' || item.lang === lang || item.translations?.[lang]))
    .map((item) => localizeNews(item, lang)));
}

/** One page of a list (page numbers start at 1; out of range → the nearest page). */
export function paginate(items, page, size) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)), pages);
  return { items: items.slice((p - 1) * size, p * size), page: p, pages, total: items.length };
}

/** Start of the text, cut at a word boundary, with "…" when cut. */
export function excerpt(html, max = NEWS_LIMITS.excerpt) {
  const text = htmlToText(html);
  if (text.length <= max) {
    return text;
  }
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : text.slice(0, max)).replace(/[\s,.;:–—-]+$/, '')}…`;
}

/** A date for people, in a UI language ("5 grudnia 2026", "December 5, 2026"); the ISO date if Intl cannot. */
export function formatNewsDate(date, lang) {
  if (!isIsoDate(date)) {
    return date ?? '';
  }
  const [y, m, d] = date.split('-').map(Number);
  try {
    return new Intl.DateTimeFormat(lang || 'en', { dateStyle: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, d)));
  } catch (e) {
    if (e instanceof RangeError) {
      return date; // unknown language tag
    }
    throw e;
  }
}

/** Today in the server's time zone, yyyy-mm-dd (the date of a new item). */
export function today(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** The first image of sanitised HTML with an absolute http(s) address (og:image). */
export function firstImage(html) {
  const src = /<img\b[^>]*\bsrc="([^"]+)"/i.exec(html)?.[1]?.replace(/&amp;/g, '&');
  return src && /^https?:\/\//i.test(src) ? src : undefined;
}
