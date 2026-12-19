// Metadata in the visitor's language.
//
// A repository may hold a field in several languages, each value tagged
// ("Monografie" pl, "Monographs" en). DSpace's REST API, asked without
// Accept-Language, returns only the values in its default locale (when it has
// any), and the `name` of an object is always its first dc.title. plain asks
// for every value instead (projection=allLanguages, see allLanguagesUrl) and
// chooses here what a page shows:
//
// - communities and collections are named by their dc.title in the visitor's
//   language (localizeNames sets `name` in every REST answer, so breadcrumbs,
//   lists, selectors and titles follow);
// - an item keeps its original title (dc.title) in every language;
// - other fields show the values in the visitor's language when there are
//   any, plus the untagged ones and vocabulary terms ("Field::Discipline");
//   otherwise all values (valuesIn).
//
// Pages that edit metadata, and the full record, read item.metadata itself:
// every value, with its language.

/** Primary language subtag of a metadata value ("en_US" -> "en"); "" when untagged ("*" too). */
export function valueLanguage(value) {
  const tag = String(value?.language ?? '').trim().toLowerCase();
  return tag === '*' ? '' : tag.split(/[-_]/)[0];
}

/** The language a UI language code names ("pl", "en-GB" -> "en"). */
function primary(lang) {
  return String(lang ?? '').trim().toLowerCase().split(/[-_]/)[0];
}

/** The value object metaIn shows (with its language), or null. */
export function valueIn(dso, field, lang) {
  const values = dso?.metadata?.[field] ?? [];
  const want = primary(lang);
  return values.find((v) => want && valueLanguage(v) === want)
    ?? values.find((v) => !valueLanguage(v))
    ?? values[0] ?? null;
}

/** One value of a field for a visitor in lang: tagged lang, else untagged, else the first. */
export function metaIn(dso, field, lang) {
  return valueIn(dso, field, lang)?.value ?? '';
}

/**
 * The language a value is in when it is not the page's: its tag ("en"), for a
 * lang attribute, so screen readers pronounce it as written (WCAG 3.1.2);
 * "" for untagged values, values in the page's language and tags that are not
 * language codes. `value`: a metadata value object, or its tag.
 */
export function otherLanguage(value, pageLang) {
  const tag = typeof value === 'string' ? valueLanguage({ language: value }) : valueLanguage(value);
  return /^[a-z]{2,3}$/.test(tag) && tag !== primary(pageLang) ? tag : '';
}

/**
 * The tag of the value of `field` a Solr highlight comes from (its text
 * without the <em> marks occurs in the value), or "".
 */
export function highlightLanguage(dso, field, fragment) {
  const text = String(fragment ?? '').replace(/<\/?em>/g, '').trim();
  if (!text) {
    return '';
  }
  const value = (dso?.metadata?.[field] ?? []).find((v) => String(v.value ?? '').includes(text));
  return value ? valueLanguage(value) : '';
}

/** A vocabulary term ("Dziedzina nauk społecznych::nauki o bezpieczeństwie"): never hidden. */
const isVocabularyTerm = (value) => String(value?.value ?? '').includes('::');

/**
 * The values (metadata value objects) of a field a visitor in lang sees:
 * when some are tagged lang, those, the untagged ones and vocabulary terms
 * (a discipline tagged pl stays on the English page); otherwise all of them.
 */
export function valuesIn(values, lang) {
  const all = values ?? [];
  const want = primary(lang);
  if (!want || !all.some((v) => valueLanguage(v) === want)) {
    return all;
  }
  return all.filter((v) => {
    const tag = valueLanguage(v);
    return !tag || tag === want || isVocabularyTerm(v);
  });
}

/** The values (strings) of a field a visitor in lang sees (see valuesIn). */
export function metaAllIn(dso, field, lang) {
  return valuesIn(dso?.metadata?.[field], lang).map((v) => v.value);
}

const COMCOL = new Set(['community', 'collection']);

/**
 * Display name of an object for a visitor in lang: a community or
 * collection by its dc.title in lang (else untagged, else the first); any
 * other object (an item: its original title) by its name.
 */
export function nameIn(dso, lang) {
  if (COMCOL.has(dso?.type) && dso.metadata?.['dc.title']?.length) {
    return metaIn(dso, 'dc.title', lang) || dso.name || '';
  }
  return dso?.name ?? '';
}

/**
 * A REST answer with the communities and collections in it (at any depth:
 * embeds, search results) named in lang. Copy on write: answers are shared
 * between visitors of every language (the shared cache), so nothing is
 * changed in place; an answer without such objects comes back as it is.
 */
export function localizeNames(body, lang) {
  if (Array.isArray(body)) {
    let out = null;
    body.forEach((x, i) => {
      const y = localizeNames(x, lang);
      if (y !== x) {
        out ??= body.slice();
        out[i] = y;
      }
    });
    return out ?? body;
  }
  if (!body || typeof body !== 'object') {
    return body;
  }
  let out = null;
  for (const [key, value] of Object.entries(body)) {
    if (key === 'metadata' || key === '_links' || !value || typeof value !== 'object') {
      continue;
    }
    const next = localizeNames(value, lang);
    if (next !== value) {
      out ??= { ...body };
      out[key] = next;
    }
  }
  if (COMCOL.has(body.type)) {
    const name = nameIn(body, lang);
    if (name && name !== body.name) {
      out ??= { ...body };
      out.name = name;
    }
  }
  return out ?? body;
}

// REST resources that return DSpace objects with metadata (and their sub-resources)
const WITH_METADATA = /^\/api\/(?:core\/(?:items|communities|collections|relationships)(?:[/?]|$)|discover\/search\/objects(?:[?]|$)|discover\/browses\/[^/?]+\/items(?:[?]|$))/;

/**
 * The URL with projection=allLanguages when it asks for DSpace objects
 * below rest (items, communities, collections, relationships, search
 * results, browse lists) and names no projection itself.
 */
export function allLanguagesUrl(url, rest) {
  if (!url.startsWith(rest)) {
    return url;
  }
  const path = url.slice(rest.length);
  if (!WITH_METADATA.test(path) || /[?&]projection=/.test(path)) {
    return url;
  }
  return `${url}${url.includes('?') ? '&' : '?'}projection=allLanguages`;
}

/**
 * The language of the resource (dc.language.iso, "en_US" -> "en") when the
 * item names exactly one, else "". Used for values without a tag that are in
 * the resource's language: the original title, a single abstract.
 */
export function resourceLanguage(dso) {
  const tags = new Set((dso?.metadata?.['dc.language.iso'] ?? []).map((v) => valueLanguage({ language: v.value })).filter(Boolean));
  return tags.size === 1 ? [...tags][0] : '';
}

/**
 * The language of a value of `field` of an item: its tag, else, for the
 * title or the field's only value, the resource's language (resourceLanguage).
 */
export function itemValueLanguage(item, field, value) {
  const tag = valueLanguage(value);
  if (tag) {
    return tag;
  }
  const values = item?.metadata?.[field] ?? [];
  return field === 'dc.title' || values.length === 1 ? resourceLanguage(item) : '';
}

/** The fields an item's list title comes from, in itemTitle's order (src/layout/util.mjs). */
const TITLE_FIELDS = ['dc.title', 'organization.legalName', 'person.familyName'];

/**
 * The languages of a result card's title and abstract when they differ from
 * the page's (otherLanguage): { titleLang, abstractLang }, "" when the same or
 * unknown. A Solr highlight is matched to the value it comes from.
 */
export function cardLanguages(item, pageLang) {
  const hl = item?.hitHighlights ?? {};
  const titleField = TITLE_FIELDS.find((f) => item?.metadata?.[f]?.some((v) => v.value));
  const titleTag = (hl['dc.title']?.[0] && highlightLanguage(item, 'dc.title', hl['dc.title'][0]))
    || (titleField === 'dc.title' ? itemValueLanguage(item, 'dc.title', item.metadata['dc.title'][0])
      : valueLanguage(item?.metadata?.[titleField]?.[0]));
  const abstractTag = (hl['dc.description.abstract']?.[0]
    && highlightLanguage(item, 'dc.description.abstract', hl['dc.description.abstract'][0]))
    || itemValueLanguage(item, 'dc.description.abstract', valueIn(item, 'dc.description.abstract', pageLang));
  return { titleLang: otherLanguage(titleTag, pageLang), abstractLang: otherLanguage(abstractTag, pageLang) };
}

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
