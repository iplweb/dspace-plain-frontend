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
