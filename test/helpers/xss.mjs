// "Poisoned data" for XSS tests: payloads that carry a number (which piece of
// data they were put into), and a detector that reads a page as a browser's
// HTML tokenizer would and reports every place where a payload became markup
// or script instead of text.
//
// One payload tries every context at once: text, double- and single-quoted
// attributes, unquoted attributes, comments, raw-text elements (script, style,
// textarea, title, noscript, iframe, xmp), HTML that a sanitizer should clean
// (event handlers, javascript: links, a tab inside "javascript:"), and
// Markdown links. A value that looks like an address is replaced with a
// javascript: address instead, which only matters where the value becomes a
// link.
//
// The detector does not run scripts. It reports:
//   element  an element named xss-<n> (markup from the data became a tag)
//   handler  an on* attribute whose value calls xss(<n>)
//   url      href/src/action/formaction/... (or meta refresh) that is a
//            javascript:, vbscript: or data:text/html address with xss(<n>)
//   srcdoc   an iframe srcdoc with the payload's markup
//   script   the payload inside an executable <script> (review: it may be a
//            correctly escaped JS string, or not)
//   css      the payload inside <style> or a style attribute (review)
// The first four are XSS; script and css need a look.

const TAG = 'xss-';

/** The composite payload for one piece of text. */
export function payload(n, original = '') {
  const head = original ? `${original} ` : '';
  return `${head}X${n} onmouseover=xss(${n}) "'><${TAG}${n}></${TAG}${n}>`
    + `<img src=x onerror=xss(${n})><svg onload=xss(${n})>`
    + `<a href="jav&#x09;ascript:xss(${n})">a${n}</a>`
    + ` [m${n}](javascript:xss(${n})) `
    + `--></script></style></textarea></title></noscript></iframe></xmp><${TAG}${n} id=b${n}></${TAG}${n}>`;
}

/** The payload for a value that is an address (it may become a link). */
export function urlPayload(n) {
  return `javascript:xss(${n})//`;
}

const URLISH = /^(https?:\/\/|www\.|doi:|10\.\d{4,}\/|mailto:|tel:|ftp:|urn:|data:|javascript:|\/[^/\s])/i;
export const looksLikeUrl = (text) => URLISH.test(text.trim());

/**
 * Hands out payload numbers and remembers where each went: the same place and
 * original text always get the same number, so a report can group by them.
 * mode 'text': the composite payload, or a javascript: address for a value
 * that looks like an address; mode 'url': a javascript: address for every
 * value (finds every field that becomes a link, whatever its usual content).
 */
export class Registry {
  constructor({ mode = 'text' } = {}) {
    this.byKey = new Map();
    this.entries = [];
    this.mode = mode;
    this.skipped = new Map(); // what was left as it is on purpose: "endpoint key" -> times
  }

  /** Notes data left unpoisoned on purpose (for the report: what the test does not cover). */
  skip(what) {
    this.skipped.set(what, (this.skipped.get(what) ?? 0) + 1);
  }

  /** where: a description of the data (endpoint + JSON path); returns the payload text. */
  poison(where, original) {
    const key = `${this.mode}\u0000${where}\u0000${original}`;
    let n = this.byKey.get(key);
    if (n === undefined) {
      n = this.entries.length + 1;
      this.byKey.set(key, n);
      this.entries.push({ n, where, original, url: this.mode === 'url' || looksLikeUrl(original) });
    }
    return this.entries[n - 1].url ? urlPayload(n) : payload(n, original);
  }

  get(n) {
    return this.entries[n - 1];
  }
}

// --- the HTML tokenizer (enough of HTML5's for this purpose) ---

const RAWTEXT = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'iframe', 'xmp', 'noembed', 'noframes']);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", tab: '\t', newline: '\n', colon: ':', lpar: '(', rpar: ')', sol: '/' };

/** Decodes character references as a browser does in attribute values (enough for these checks). */
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (all, ref) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
    }
    return NAMED[ref.toLowerCase()] ?? all;
  });
}

/**
 * Yields { type: 'tag', name, attrs: [{ name, value }], at } for start tags,
 * { type: 'end', name, at } for end tags and { type: 'raw', name, text, attrs, at }
 * for the contents of raw-text elements.
 */
export function* tokenize(source) {
  let i = 0;
  const n = source.length;
  while (i < n) {
    const lt = source.indexOf('<', i);
    if (lt < 0) {
      return;
    }
    i = lt + 1;
    if (source.startsWith('!--', i)) {
      const end = source.indexOf('-->', i + 3);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (source[i] === '!' || source[i] === '?') {
      const end = source.indexOf('>', i);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (source[i] === '/') {
      const end = source.indexOf('>', i);
      const endName = /^\/([a-zA-Z][^\s/>]*)/.exec(source.slice(i, i + 200));
      if (endName) {
        yield { type: 'end', name: endName[1].toLowerCase(), at: lt };
      }
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (!/[a-zA-Z]/.test(source[i] ?? '')) {
      continue;
    }
    const nameMatch = /^[^\s/>]+/.exec(source.slice(i, i + 200));
    const name = nameMatch[0].toLowerCase();
    i += nameMatch[0].length;
    const attrs = [];
    for (;;) {
      while (i < n && /[\s/]/.test(source[i])) {
        i += 1;
      }
      if (i >= n || source[i] === '>') {
        i += 1;
        break;
      }
      const attrStart = i;
      i += 1; // the first character may be '=' (then it is part of the name)
      while (i < n && !/[\s/>=]/.test(source[i])) {
        i += 1;
      }
      const attrName = source.slice(attrStart, i).toLowerCase();
      while (i < n && /\s/.test(source[i])) {
        i += 1;
      }
      let value = '';
      if (source[i] === '=') {
        i += 1;
        while (i < n && /\s/.test(source[i])) {
          i += 1;
        }
        const quote = source[i];
        if (quote === '"' || quote === "'") {
          const end = source.indexOf(quote, i + 1);
          value = source.slice(i + 1, end < 0 ? n : end);
          i = end < 0 ? n : end + 1;
        } else {
          const start = i;
          while (i < n && !/[\s>]/.test(source[i])) {
            i += 1;
          }
          value = source.slice(start, i);
        }
      }
      if (!attrs.some((a) => a.name === attrName)) { // a repeated attribute is ignored, as in browsers
        attrs.push({ name: attrName, value: decodeEntities(value) });
      }
    }
    yield { type: 'tag', name, attrs, at: lt };
    if (RAWTEXT.has(name)) {
      const close = new RegExp(`</${name}[\\s/>]`, 'ig');
      close.lastIndex = i;
      const m = close.exec(source);
      const end = m ? m.index : n;
      yield { type: 'raw', name, attrs, text: source.slice(i, end), at: i };
      i = end;
    }
  }
}

// --- the detector ---

const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'poster', 'data', 'background', 'cite', 'ping', 'lowsrc', 'dynsrc', 'codebase']);
const ID = /xss\((\d+)\)/;
const ELEMENT = new RegExp(`^${TAG}(\\d+)$`);
const DANGEROUS_URL = /^(javascript|vbscript):|^data:text\/html/;
const JSON_SCRIPT = /^(application\/(ld\+)?json|application\/json|importmap|speculationrules)$/i;

/** A browser strips ASCII whitespace and control characters (and tabs/newlines inside) before reading a scheme. */
const normalizeUrl = (value) => value.replace(/[\u0000- ]/g, '').toLowerCase();

const isRefresh = (token) => token.name === 'meta'
  && /^\s*refresh\s*$/i.test(token.attrs.find((a) => a.name === 'http-equiv')?.value ?? '');

function snippet(source, at) {
  return source.slice(Math.max(0, at - 60), at + 140).replace(/\s+/g, ' ');
}

/**
 * Finds payloads that became markup or script. Returns
 * [{ kind, n, severity: 'xss' | 'review', detail, snippet }].
 */
export function findXss(source) {
  const found = [];
  const add = (kind, n, severity, detail, at) => found.push({ kind, n: Number(n), severity, detail, snippet: snippet(source, at) });
  for (const token of tokenize(source)) {
    if (token.type === 'end') {
      continue;
    }
    if (token.type === 'tag') {
      const element = ELEMENT.exec(token.name);
      if (element) {
        add('element', element[1], 'xss', `<${token.name}> element`, token.at);
      }
      for (const { name, value } of token.attrs) {
        const id = ID.exec(value);
        if (name.startsWith('on') && id) {
          add('handler', id[1], 'xss', `<${token.name} ${name}="${value.slice(0, 60)}">`, token.at);
        } else if ((URL_ATTRS.has(name) || (name === 'content' && isRefresh(token))) && id) {
          const url = normalizeUrl(name === 'content' ? value.replace(/^.*?url=/i, '') : value);
          if (DANGEROUS_URL.test(url)) {
            add('url', id[1], 'xss', `<${token.name} ${name}="${value.slice(0, 60)}">`, token.at);
          }
        } else if (name === 'srcdoc' && new RegExp(`<${TAG}\\d+|on\\w+=xss\\(`).test(value)) {
          add('srcdoc', (/\d+/.exec(value.slice(value.indexOf(TAG))) ?? [0])[0], 'xss', `<${token.name} srcdoc>`, token.at);
        } else if (name === 'style' && id) {
          add('css', id[1], 'review', `style="${value.slice(0, 60)}"`, token.at);
        }
      }
    } else if (token.name === 'script') {
      const type = token.attrs.find((a) => a.name === 'type')?.value ?? '';
      const id = ID.exec(token.text);
      if (id && !JSON_SCRIPT.test(type.trim())) {
        add('script', id[1], 'review', 'payload inside an executable <script>', token.at + id.index);
      }
    } else if (token.name === 'style') {
      const id = ID.exec(token.text);
      if (id) {
        add('css', id[1], 'review', 'payload inside <style>', token.at + id.index);
      }
    }
  }
  return found;
}
