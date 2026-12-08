// The TEI header GROBID returns (/api/processHeaderDocument), read without an
// XML library.
//
// parseXml() is a small, forgiving XML reader for one trusted shape of data
// that still comes from outside (GROBID read it from an uploaded PDF):
//   - only the five predefined entities and numeric character references are
//     decoded; DOCTYPEs (with any entity declarations) are skipped and other
//     entity references stay as literal text, so nothing can expand,
//   - CDATA sections are text, comments and processing instructions are skipped,
//   - namespace prefixes are dropped from element names (TEI uses a default
//     namespace; GROBID writes no prefixes but a proxy might),
//   - size, depth and element count are limited; broken markup closes what is
//     open instead of failing.
// extractTei() turns the header into plain values (see the typedef below).

const PREDEFINED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export const LIMITS = { bytes: 4 * 1024 * 1024, elements: 50000, depth: 200 };

/** A malformed or oversized document. */
export class TeiError extends Error {}

function validCodePoint(cp) {
  return cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff)
    || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
}

/** Decodes &lt; &gt; &amp; &quot; &apos; and &#…; / &#x…; — nothing else. */
export function decodeEntities(text) {
  if (!text.includes('&')) {
    return text;
  }
  return text.replace(/&(#[xX][0-9a-fA-F]{1,8}|#[0-9]{1,10}|[A-Za-z][A-Za-z0-9]{0,31});/g, (whole, ref) => {
    if (ref[0] === '#') {
      const cp = ref[1] === 'x' || ref[1] === 'X' ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10);
      return validCodePoint(cp) ? String.fromCodePoint(cp) : '�';
    }
    return Object.prototype.hasOwnProperty.call(PREDEFINED, ref) ? PREDEFINED[ref] : whole;
  });
}

const localName = (qname) => qname.slice(qname.indexOf(':') + 1);

function parseAttributes(source) {
  const attrs = {};
  for (const m of source.matchAll(/([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (!Object.prototype.hasOwnProperty.call(attrs, m[1])) {
      attrs[m[1]] = decodeEntities(m[2] ?? m[3]);
    }
  }
  return attrs;
}

/** Index of the '>' that ends a tag starting at i, skipping quoted attribute values; -1 if none. */
function tagEnd(text, i) {
  let quote = null;
  for (let j = i; j < text.length; j += 1) {
    const c = text[j];
    if (quote) {
      if (c === quote) {
        quote = null;
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return j;
    }
  }
  return -1;
}

/** End of a <!DOCTYPE …> (with an internal subset in brackets) or another <!…> declaration. */
function declarationEnd(text, i) {
  let depth = 0;
  for (let j = i; j < text.length; j += 1) {
    const c = text[j];
    if (c === '[') {
      depth += 1;
    } else if (c === ']') {
      depth = Math.max(0, depth - 1);
    } else if (c === '>' && depth === 0) {
      return j;
    }
  }
  return -1;
}

/**
 * Parses XML into { name, attrs, children } elements (children: elements and strings).
 * @returns {{ name: string, attrs: object, children: Array }} a synthetic root holding the document
 */
export function parseXml(input, limits = LIMITS) {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input ?? '');
  if (text.length > limits.bytes) {
    throw new TeiError('document too large');
  }
  const root = { name: '#document', attrs: {}, children: [] };
  const stack = [root];
  let count = 0;
  let i = 0;
  const top = () => stack[stack.length - 1];
  const addText = (s) => {
    if (s) {
      top().children.push(s);
    }
  };
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      addText(decodeEntities(text.slice(i)));
      break;
    }
    addText(decodeEntities(text.slice(i, lt)));
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      i = end < 0 ? text.length : end + 3;
    } else if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9);
      addText(text.slice(lt + 9, end < 0 ? text.length : end));
      i = end < 0 ? text.length : end + 3;
    } else if (text.startsWith('<!', lt)) {
      // DOCTYPE and other declarations: skipped with their internal subset (no entity is defined)
      const end = declarationEnd(text, lt + 2);
      i = end < 0 ? text.length : end + 1;
    } else if (text.startsWith('<?', lt)) {
      const end = text.indexOf('?>', lt + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (text[lt + 1] === '/') {
      const end = text.indexOf('>', lt + 2);
      const name = localName(text.slice(lt + 2, end < 0 ? text.length : end).trim());
      // close up to the matching open element; a stray end tag is ignored
      const at = stack.findLastIndex((el, k) => k > 0 && el.name === name);
      if (at > 0) {
        stack.length = at;
      }
      i = end < 0 ? text.length : end + 1;
    } else {
      const end = tagEnd(text, lt + 1);
      if (end < 0) {
        addText(decodeEntities(text.slice(lt)));
        break;
      }
      const body = text.slice(lt + 1, end);
      const m = /^([^\s/>]+)/.exec(body);
      if (!m) {
        addText('<'); // a lone '<' in text
        i = lt + 1;
        continue;
      }
      count += 1;
      if (count > limits.elements) {
        throw new TeiError('too many elements');
      }
      const selfClosing = body.endsWith('/');
      const el = { name: localName(m[1]), attrs: parseAttributes(body.slice(m[1].length, selfClosing ? -1 : undefined)), children: [] };
      top().children.push(el);
      if (!selfClosing) {
        if (stack.length > limits.depth) {
          throw new TeiError('too deep');
        }
        stack.push(el);
      }
      i = end + 1;
    }
  }
  return root;
}

// ---- navigation ----------------------------------------------------------------

const elements = (el) => (el?.children ?? []).filter((c) => typeof c !== 'string');

/** Child elements by name ('*' for all). */
export function kids(el, name) {
  return elements(el).filter((c) => name === '*' || c.name === name);
}

/** The first element at a path of child names ("fileDesc/titleStmt/title"), or null. */
export function find(el, path) {
  let here = el;
  for (const step of path.split('/')) {
    here = kids(here, step)[0];
    if (!here) {
      return null;
    }
  }
  return here;
}

/** Every descendant element with this name, in document order. */
export function descendants(el, name) {
  const out = [];
  const walk = (node) => {
    for (const c of elements(node)) {
      if (c.name === name) {
        out.push(c);
      }
      walk(c);
    }
  };
  walk(el);
  return out;
}

/** The text of an element (all descendants), whitespace collapsed. */
export function textOf(el) {
  if (!el) {
    return '';
  }
  const parts = [];
  const walk = (node) => {
    for (const c of node.children) {
      if (typeof c === 'string') {
        parts.push(c);
      } else {
        walk(c);
      }
    }
  };
  walk(el);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

const attr = (el, name) => (el?.attrs?.[name] ?? '').trim();
const lower = (s) => String(s ?? '').toLowerCase();

// ---- the header ------------------------------------------------------------------

/**
 * @typedef {object} TeiPerson
 * @property {string} surname
 * @property {string} forenames  all forenames, space separated
 * @property {string} orcid      0000-0000-0000-000X or ''
 * @property {string} email
 * @property {string[]} affiliations  organisation names of each affiliation, joined with ", "
 *
 * @typedef {object} TeiHeader
 * @property {string} title
 * @property {TeiPerson[]} authors
 * @property {string} doi        bare DOI (10.…), lower-case prefix kept as given
 * @property {string} issn
 * @property {string} eissn
 * @property {string} isbn
 * @property {string} date       YYYY, YYYY-MM or YYYY-MM-DD
 * @property {string} journal    title of the journal (or the book / proceedings holding the text)
 * @property {string} journalAbbrev
 * @property {string} publisher
 * @property {string} volume
 * @property {string} issue
 * @property {string} firstPage
 * @property {string} lastPage
 * @property {string} abstract   paragraphs separated by an empty line
 * @property {string[]} keywords
 * @property {string} language   ISO 639-1 code as GROBID detected it
 * @property {string} grobidVersion
 */

/** ORCID iD from "0000-0002-1825-0097", an orcid.org URL, or without hyphens. */
export function normalizeOrcid(text) {
  const m = /(\d{4})-?(\d{4})-?(\d{4})-?(\d{3}[\dXx])/.exec(String(text ?? ''));
  return m ? `${m[1]}-${m[2]}-${m[3]}-${m[4].toUpperCase()}` : '';
}

/** A bare DOI from "10.…", "doi:10.…" or a doi.org URL; '' when it is not one. */
export function normalizeDoi(text) {
  let s = String(text ?? '').trim();
  s = s.replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  return /^10\.\d{4,9}\/\S+$/.test(s) ? s : '';
}

/** YYYY[-MM[-DD]] from a TEI @when (or a text starting with a year), '' when none. */
export function normalizeDate(when, fallbackText = '') {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(String(when ?? '').trim());
  if (m) {
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (m[2] && (month < 1 || month > 12)) {
      return m[1];
    }
    if (m[3] && (day < 1 || day > 31)) {
      return `${m[1]}-${m[2]}`;
    }
    return m[0];
  }
  const y = /\b(1[5-9]\d{2}|2\d{3})\b/.exec(String(fallbackText ?? ''));
  return y ? y[1] : '';
}

function person(author) {
  const pers = kids(author, 'persName')[0];
  if (!pers) {
    return null;
  }
  const surname = kids(pers, 'surname').map(textOf).filter(Boolean).join(' ');
  if (!surname) {
    return null;
  }
  const forenames = kids(pers, 'forename').map(textOf).filter(Boolean).join(' ');
  let orcid = '';
  for (const idno of kids(author, 'idno')) {
    if (lower(attr(idno, 'type')) === 'orcid' && !orcid) {
      orcid = normalizeOrcid(textOf(idno));
    }
  }
  const affiliations = [];
  for (const aff of kids(author, 'affiliation')) {
    const name = kids(aff, 'orgName').map(textOf).filter(Boolean).join(', ');
    if (name && !affiliations.includes(name)) {
      affiliations.push(name);
    }
  }
  return {
    surname, forenames, orcid, email: kids(author, 'email').map(textOf).find(Boolean) ?? '', affiliations,
  };
}

function scope(imprint, unit) {
  return kids(imprint, 'biblScope').find((s) => lower(attr(s, 'unit')) === unit) ?? null;
}

function dateOf(container) {
  const dates = kids(container, 'date');
  const date = dates.find((d) => lower(attr(d, 'type')) === 'published') ?? dates[0];
  return date ? normalizeDate(attr(date, 'when'), textOf(date)) : '';
}

/**
 * The values of a GROBID TEI header.
 * @param {string|Buffer} xml
 * @returns {TeiHeader}
 */
export function extractTei(xml) {
  const doc = parseXml(xml);
  const tei = kids(doc, 'TEI')[0] ?? doc;
  const header = kids(tei, 'teiHeader')[0];
  const out = {
    title: '', authors: [], doi: '', issn: '', eissn: '', isbn: '', date: '', journal: '', journalAbbrev: '',
    publisher: '', volume: '', issue: '', firstPage: '', lastPage: '', abstract: '', keywords: [], language: '', grobidVersion: '',
  };
  if (!header) {
    return out;
  }
  const fileDesc = kids(header, 'fileDesc')[0];
  const titles = kids(find(fileDesc, 'titleStmt'), 'title');
  out.title = textOf(titles.find((t) => attr(t, 'type') === 'main') ?? titles[0]);

  const bibl = find(fileDesc, 'sourceDesc/biblStruct');
  const analytic = kids(bibl, 'analytic')[0];
  for (const author of kids(analytic, 'author')) {
    const p = person(author);
    if (p) {
      out.authors.push(p);
    }
  }
  if (!out.title) {
    const at = kids(analytic, 'title');
    out.title = textOf(at.find((t) => attr(t, 'type') === 'main') ?? at[0]);
  }
  // identifiers: on biblStruct (DOI, MD5), in monogr (ISSN, ISBN); the first of each type wins
  for (const idno of bibl ? descendants(bibl, 'idno') : []) {
    const type = lower(attr(idno, 'type'));
    const value = textOf(idno);
    if (type === 'doi' && !out.doi) {
      out.doi = normalizeDoi(value);
    } else if (type === 'issn' && !out.issn) {
      out.issn = value;
    } else if (type === 'eissn' && !out.eissn) {
      out.eissn = value;
    } else if (type === 'isbn' && !out.isbn) {
      out.isbn = value;
    }
  }
  const monogr = kids(bibl, 'monogr')[0];
  for (const t of kids(monogr, 'title')) {
    if (attr(t, 'type') === 'abbrev') {
      out.journalAbbrev ||= textOf(t);
    } else {
      out.journal ||= textOf(t);
    }
  }
  const imprint = kids(monogr, 'imprint')[0];
  if (imprint) {
    out.publisher = textOf(kids(imprint, 'publisher')[0]);
    out.volume = textOf(scope(imprint, 'volume'));
    out.issue = textOf(scope(imprint, 'issue'));
    const pages = scope(imprint, 'page');
    if (pages) {
      out.firstPage = attr(pages, 'from');
      out.lastPage = attr(pages, 'to');
      if (!out.firstPage) {
        const [first, last] = textOf(pages).split(/\s*[-–—]\s*/);
        out.firstPage = first ?? '';
        out.lastPage ||= last ?? '';
      }
    }
  }
  const publicationStmt = kids(fileDesc, 'publicationStmt')[0];
  out.date = dateOf(publicationStmt) || (imprint ? dateOf(imprint) : '');
  out.publisher ||= textOf(kids(publicationStmt, 'publisher')[0]);

  const profile = kids(header, 'profileDesc')[0];
  const abstract = kids(profile, 'abstract')[0];
  if (abstract) {
    const paragraphs = descendants(abstract, 'p').map(textOf).filter(Boolean);
    out.abstract = paragraphs.length ? paragraphs.join('\n\n') : textOf(abstract);
  }
  for (const keywords of profile ? descendants(profile, 'keywords') : []) {
    const terms = kids(keywords, 'term').map(textOf).filter(Boolean);
    // without <term>: one text, separated by semicolons or commas
    const list = terms.length ? terms : textOf(keywords).split(/\s*[;,]\s*/).filter(Boolean);
    for (const k of list) {
      if (!out.keywords.includes(k)) {
        out.keywords.push(k);
      }
    }
  }
  // the language of the text (as DSpace's own GROBID mapping), else of the header
  out.language = lower(attr(kids(tei, 'text')[0], 'xml:lang') || attr(header, 'xml:lang') || attr(profile ? kids(profile, 'langUsage')[0] : null, 'ident'));
  out.grobidVersion = attr(descendants(header, 'application').find((a) => attr(a, 'ident') === 'GROBID'), 'version');
  return out;
}

/** Nothing useful in it (GROBID found no header)? */
export function isEmptyHeader(h) {
  return !(h.title || h.authors.length || h.doi || h.abstract);
}
