// Tagged template for HTML: interpolated values are escaped unless wrapped in
// raw() or produced by another html`` template. Arrays are joined.
//
//   html`<a href="${url}">${title}</a>`

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const NEEDS_ESCAPE = /[&<>"']/;

export class Html {
  constructor(text) {
    this.text = text;
  }

  toString() {
    return this.text;
  }
}

/** Escapes text for HTML content and attribute values. */
export function escape(value) {
  const text = String(value);
  return NEEDS_ESCAPE.test(text) ? text.replace(/[&<>"']/g, (c) => ESCAPES[c]) : text;
}

const SOLR_ENTITY = /&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#x([0-9a-f]{1,6}));/gi;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const MARK_OPEN = '\u0001';
const MARK_CLOSE = '\u0002';

/**
 * A Solr hit highlight (hitHighlights of a search result) as HTML: the hits
 * in <mark>, everything else escaped once. Solr sends the text already
 * escaped ("patient&#x27;s") with its <em> tags around the hits; escaping
 * it again showed "&#x27;" on the page (and NVDA read "hash x 27"). The
 * <em> tags are set aside first, so an escaped "&lt;em&gt;" in the data
 * stays text.
 */
export function solrHighlight(text) {
  const marked = String(text ?? '').replace(/[\u0001\u0002]/g, '')
    .replace(/<em>/g, MARK_OPEN).replace(/<\/em>/g, MARK_CLOSE);
  const decoded = marked.replace(SOLR_ENTITY, (entity, name, dec, hex) => {
    if (name) {
      return NAMED[name.toLowerCase()];
    }
    const code = dec ? Number(dec) : parseInt(hex, 16);
    // control characters (our markers among them) and what is no character stay as they were
    return code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : entity;
  });
  return raw(escape(decoded).replaceAll(MARK_OPEN, '<mark>').replaceAll(MARK_CLOSE, '</mark>'));
}

/** Marks a trusted string as HTML (no escaping). */
export function raw(text) {
  return new Html(String(text ?? ''));
}

function part(value) {
  if (value == null || value === false || value === true) {
    return '';
  }
  if (value instanceof Html) {
    return value.text;
  }
  if (Array.isArray(value)) {
    let out = '';
    for (const v of value) {
      out += part(v);
    }
    return out;
  }
  return escape(value);
}

export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) {
    out += part(values[i]) + strings[i + 1];
  }
  return new Html(out);
}

/** Builds a query string from an object, skipping empty values; arrays repeat the key. */
export function qs(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of Array.isArray(value) ? value : [value]) {
      if (v !== undefined && v !== null && v !== '') {
        search.append(key, v);
      }
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}
