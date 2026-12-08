// Settings of iplweb-name-suggest, from the environment (or `nameSuggest` in
// a CONFIG file / plain.config.mjs, which wins). Documented in docs/name-suggest.md.
//
//   NAME_SUGGEST_FIELDS    metadata fields that get suggestions (comma separated;
//                          default dc.contributor.author,dc.contributor.editor,dc.contributor.advisor)
//   NAME_SUGGEST_SOURCES   where the names of a field come from, "field=source|source;field=…"
//                          with sources facet:<facet name>, browse:<browse index> or browse
//                          (the value-list browse index whose metadata covers the field);
//                          "field=" turns a field's suggestions off
//   NAME_SUGGEST_LIMIT     names shown (default 10, 1–50)
//   NAME_SUGGEST_CACHE_MS  how long an answer is kept (default 60000; 0: not kept)
//   NAME_SUGGEST_RATE      requests per minute and session (default 120; 0: no limit)

export const DEFAULT_FIELDS = ['dc.contributor.author', 'dc.contributor.editor', 'dc.contributor.advisor'];

/**
 * Sources of the default fields. The author facet matches the start of any
 * word of a name, case-insensitively ("jan" finds "Nowak, Jan"), but holds
 * only dc.contributor.author and dc.creator in stock DSpace; the author browse
 * index holds every dc.contributor.* but matches only the start of the whole
 * value ("nowak" finds "Nowak, Jan", "jan" does not). Both are asked and the
 * names merged.
 */
export const DEFAULT_SOURCES = {
  'dc.contributor.author': 'facet:author|browse:author',
  'dc.contributor.editor': 'facet:author|browse:author',
  'dc.contributor.advisor': 'facet:author|browse:author',
};

/** Source of a field configured without one: the browse index that covers it, if any. */
export const AUTO_SOURCE = 'browse';

const METADATA = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?$/;
const SOURCE = /^(?:facet:[\w.-]+|browse(?::[\w.-]+)?)$/;

export const MAX_LIMIT = 50;

/** "facet:author|browse" -> [{ type: 'facet', name: 'author' }, { type: 'browse', name: null }]; bad entries reported. */
export function parseSourceList(text, problems = [], where = 'NAME_SUGGEST_SOURCES') {
  const out = [];
  for (const entry of String(text ?? '').split(/[|,]/).map((s) => s.trim()).filter(Boolean)) {
    if (!SOURCE.test(entry)) {
      problems.push(`${where}: "${entry}" is not facet:<name>, browse:<name> or browse`);
      continue;
    }
    const [type, name = null] = entry.split(':');
    out.push({ type, name });
  }
  return out;
}

/** NAME_SUGGEST_SOURCES -> { field: [sources] } (only the fields it names). */
export function parseSources(text, problems = []) {
  const out = {};
  for (const entry of String(text ?? '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean)) {
    const eq = entry.indexOf('=');
    const field = (eq < 0 ? entry : entry.slice(0, eq)).trim();
    if (eq < 0 || !METADATA.test(field)) {
      problems.push(`NAME_SUGGEST_SOURCES: "${entry}" is not <metadata field>=<source>[|<source>…]`);
      continue;
    }
    out[field] = parseSourceList(entry.slice(eq + 1), problems);
  }
  return out;
}

const int = (value, fallback, min, max = Number.MAX_SAFE_INTEGER) => {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) && n >= min ? Math.min(n, max) : fallback;
};

/**
 * @returns {{ fields: string[], sources: Map<string, {type, name}[]>, limit: number,
 *   cacheMs: number, cacheMax: number, ratePerMinute: number, problems: string[] }}
 */
export function nameSuggestSettings(config = {}, env = {}) {
  const own = config.nameSuggest ?? {};
  const problems = [];
  const rawFields = own.fields ?? env.NAME_SUGGEST_FIELDS;
  const listed = (Array.isArray(rawFields) ? rawFields : String(rawFields ?? '').split(','))
    .map((s) => String(s).trim()).filter(Boolean);
  const bad = listed.filter((f) => !METADATA.test(f));
  if (bad.length) {
    problems.push(`NAME_SUGGEST_FIELDS: ${bad.join(', ')} ${bad.length > 1 ? 'are not metadata fields' : 'is not a metadata field'} (schema.element[.qualifier])`);
  }
  const fields = [...new Set(listed.length ? listed.filter((f) => METADATA.test(f)) : DEFAULT_FIELDS)];
  // { field: 'facet:x|browse' or [sources] } in the configuration file, else the text form
  const configured = own.sources && typeof own.sources === 'object'
    ? Object.fromEntries(Object.entries(own.sources)
      .map(([f, list]) => [f, parseSourceList([list].flat().join('|'), problems, 'nameSuggest.sources')]))
    : parseSources(own.sources ?? env.NAME_SUGGEST_SOURCES, problems);
  const sources = new Map();
  for (const field of fields) {
    const list = configured[field] ?? parseSourceList(DEFAULT_SOURCES[field] ?? AUTO_SOURCE, problems);
    if (list.length) {
      sources.set(field, list);
    }
  }
  for (const field of Object.keys(configured).filter((f) => !fields.includes(f))) {
    problems.push(`NAME_SUGGEST_SOURCES: ${field} is not in NAME_SUGGEST_FIELDS (ignored)`);
  }
  return {
    // fields whose sources are all turned off get no suggestions (and no markup)
    fields: fields.filter((f) => sources.has(f)),
    sources,
    limit: int(own.limit ?? env.NAME_SUGGEST_LIMIT, 10, 1, MAX_LIMIT),
    cacheMs: int(own.cacheMs ?? env.NAME_SUGGEST_CACHE_MS, 60000, 0),
    cacheMax: int(own.cacheMax ?? env.NAME_SUGGEST_CACHE_MAX, 1000, 0),
    ratePerMinute: int(own.ratePerMinute ?? env.NAME_SUGGEST_RATE, 120, 0),
    problems,
  };
}
