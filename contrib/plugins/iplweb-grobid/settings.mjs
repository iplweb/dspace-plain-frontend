// Settings of iplweb-grobid, from the environment (or config.grobid in a
// CONFIG file, which wins). Documented in docs/grobid.md.
//
//   GROBID_URL          base URL of your GROBID service (http://grobid:8070); empty: the plugin does nothing
//   GROBID_TIMEOUT_MS   how long to wait for GROBID (default 60000)
//   GROBID_CONSOLIDATE  consolidateHeader sent to GROBID: 0 (default, nothing leaves GROBID),
//                       1, 2 or 3 (GROBID asks CrossRef / biblio-glutton with the extracted header)
//   GROBID_MAX_BYTES    largest PDF accepted (default 50 MB, never above UPLOAD_LIMIT_BYTES)
//   GROBID_FIELDS       changes of the field mapping, "key=metadata|metadata;key=" (see FIELD_KEYS)

/**
 * What the TEI header gives (extractTei) -> the metadata fields that may take
 * it, in order of preference: the first one the collection's submission form
 * has wins. The defaults fit DSpace 10's stock forms (traditional,
 * publication, OpenAIRE).
 */
export const DEFAULT_FIELDS = {
  title: ['dc.title'],
  authors: ['dc.contributor.author'],
  date: ['dc.date.issued'],
  // the stock forms have no dc.identifier.doi; dc.identifier.uri gets https://doi.org/<doi>
  doi: ['dc.identifier.doi', 'dc.identifier.uri'],
  issn: ['dc.identifier.issn'],
  isbn: ['dc.identifier.isbn'],
  journal: ['oaire.citation.title', 'dc.relation.ispartof', 'dc.relation.ispartofseries'],
  publisher: ['dc.publisher'],
  volume: ['oaire.citation.volume'],
  issue: ['oaire.citation.issue'],
  startPage: ['oaire.citation.startPage'],
  endPage: ['oaire.citation.endPage'],
  abstract: ['dc.description.abstract'],
  keywords: ['dc.subject'],
  language: ['dc.language.iso'],
  // affiliations go into a group field of the authors (e.g. oairecerif.author.affiliation) by
  // themselves; a field of its own only when configured (e.g. affiliations=dc.contributor.affiliation)
  affiliations: [],
};

export const FIELD_KEYS = Object.keys(DEFAULT_FIELDS);

const METADATA = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?$/;

/**
 * The field mapping with GROBID_FIELDS applied: "doi=dc.identifier.doi|dc.identifier.other;journal=dc.source;abstract="
 * (an empty list turns a key off). Unknown keys and names that are not metadata fields are reported.
 * @returns {{ fields: object, problems: string[] }}
 */
export function parseFields(text, base = DEFAULT_FIELDS) {
  const fields = Object.fromEntries(Object.entries(base).map(([k, v]) => [k, [...v]]));
  const problems = [];
  for (const entry of String(text ?? '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean)) {
    const eq = entry.indexOf('=');
    const key = (eq < 0 ? entry : entry.slice(0, eq)).trim();
    if (eq < 0 || !FIELD_KEYS.includes(key)) {
      problems.push(`GROBID_FIELDS: "${entry}" is not <key>=<metadata>[|<metadata>…] with a key of ${FIELD_KEYS.join(', ')}`);
      continue;
    }
    const list = entry.slice(eq + 1).split(/[|,]/).map((s) => s.trim()).filter(Boolean);
    const bad = list.filter((m) => !METADATA.test(m));
    if (bad.length) {
      problems.push(`GROBID_FIELDS: ${bad.join(', ')} ${bad.length > 1 ? 'are not metadata fields' : 'is not a metadata field'} (schema.element[.qualifier])`);
    }
    fields[key] = list.filter((m) => METADATA.test(m));
  }
  return { fields, problems };
}

const int = (value, fallback, min = 0) => {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
};

export function grobidSettings(env = process.env) {
  const problems = [];
  let url = String(env.GROBID_URL ?? '').trim().replace(/\/+$/, '');
  if (url && !(URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol))) {
    problems.push(`GROBID_URL is not an http(s) URL ("${url}"): reading PDFs stays off`);
    url = '';
  }
  let consolidate = String(env.GROBID_CONSOLIDATE ?? '0').trim() || '0';
  if (!/^[0-3]$/.test(consolidate)) {
    problems.push(`GROBID_CONSOLIDATE must be 0, 1, 2 or 3 (not "${consolidate}"): using 0`);
    consolidate = '0';
  }
  const { fields, problems: fieldProblems } = parseFields(env.GROBID_FIELDS);
  return {
    url,
    timeoutMs: int(env.GROBID_TIMEOUT_MS, 60000, 1000),
    consolidate,
    maxBytes: int(env.GROBID_MAX_BYTES, 50 * 1024 * 1024, 1024),
    fields,
    // ask GROBID once at start and log when it does not answer (tests turn it off)
    startupCheck: true,
    problems: [...problems, ...fieldProblems],
  };
}
