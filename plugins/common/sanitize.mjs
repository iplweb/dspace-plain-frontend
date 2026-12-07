// Allow-list HTML sanitizer for HTML that editors type into DSpace metadata
// (dspace.cms.* fields of the Site, news, community/collection descriptions)
// and that the pages insert as markup. Ported from dspace-iplweb's
// sanitizeNewsHtml (iplweb-news/news.model.ts); no dependencies.
//
//   import { sanitizeHtml, safeHtml } from '../common/sanitize.mjs';
//   html`<div class="cms">${safeHtml(text)}</div>`        // raw() of the sanitized text
//   sanitizeHtml(text, { news: true })                    // news profile: h1 -> h2, no class
//
// Kept: paragraphs, headings, lists, quotes, links, images, tables, inline
// formatting (see ALLOWED). Dropped with their content: script, style,
// iframe, object, svg, forms' textarea/select… Dropped (text kept): every
// other element. Attributes: only the listed ones; href/src only http(s),
// mailto/tel (links) or paths of this site; target only _blank (adds
// rel="noopener noreferrer"). The result is well formed (open elements are
// closed at the end), so a stray </div> cannot break the page around it.

import { raw } from '../../src/core/html.mjs';

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: '\u00a0', colon: ':', tab: '\t', newline: '\n',
  ndash: '\u2013', mdash: '\u2014', hellip: '…', laquo: '\u00ab', raquo: '\u00bb', bdquo: '\u201e',
  rdquo: '\u201d', ldquo: '\u201c', lsquo: '\u2018', rsquo: '\u2019', copy: '\u00a9', reg: '\u00ae',
  shy: '\u00ad',
};

/** Decodes character references (&amp; &#58; &#x3a; and the common named ones). */
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, ref) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
    }
    return NAMED_ENTITIES[ref.toLowerCase()] ?? m;
  });
}

function escapeText(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(text) {
  return escapeText(text).replace(/"/g, '&quot;');
}

/** Elements kept, with their allowed attributes ("class" is added unless disabled). */
const ALLOWED = {
  p: [], br: [], hr: [], h1: [], h2: [], h3: [], h4: [], h5: [], h6: [],
  strong: [], b: [], em: [], i: [], u: [], s: [], strike: [], del: [], ins: [], mark: [], small: [],
  sub: [], sup: [], code: [], pre: [], blockquote: [], span: [], div: [], section: [], article: [],
  ul: [], ol: ['start', 'reversed'], li: [], dl: [], dt: [], dd: [],
  a: ['href', 'title', 'target'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  figure: [], figcaption: [],
  table: [], caption: [], thead: [], tbody: [], tfoot: [], tr: [], th: ['colspan', 'rowspan', 'scope'], td: ['colspan', 'rowspan'],
};
/** Elements dropped together with their content. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template',
  'textarea', 'select', 'svg', 'math', 'frameset', 'frame', 'noembed', 'noframes', 'xmp', 'plaintext', 'title', 'head']);
const VOID = new Set(['br', 'hr', 'img']);

/** May a URL go into href (kind 'link') or src (kind 'image')? */
export function isSafeUrl(url, kind) {
  // what a browser would see: references decoded, control characters and whitespace removed
  // eslint-disable-next-line no-control-regex
  const clean = decodeEntities(url).replace(/[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\ufeff]/g, '');
  if (!clean) {
    return false;
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(clean);
  if (scheme) {
    const s = scheme[1].toLowerCase();
    return kind === 'link' ? ['http', 'https', 'mailto', 'tel'].includes(s) : ['http', 'https'].includes(s);
  }
  // no scheme: a relative path, query or fragment; not "//host" or "/\host" (another site)
  return !/^[/\\]{2}/.test(clean);
}

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;
const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** Allowed attributes of an element, cleaned; null when the element must be dropped. */
function cleanAttributes(tag, rawAttrs, allowClass) {
  const allowed = allowClass ? [...(ALLOWED[tag] ?? []), 'class'] : ALLOWED[tag] ?? [];
  const out = [];
  const seen = new Set();
  let blank = false;
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(rawAttrs))) {
    const name = m[1].toLowerCase();
    const value = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
    if (!allowed.includes(name) || seen.has(name)) {
      continue;
    }
    seen.add(name);
    if (name === 'href' && !isSafeUrl(value, 'link')) {
      continue;
    }
    if (name === 'src' && !isSafeUrl(value, 'image')) {
      continue;
    }
    if (['width', 'height', 'colspan', 'rowspan', 'start'].includes(name) && !/^\d{1,4}$/.test(value.trim())) {
      continue;
    }
    if (name === 'target') {
      blank = value.trim().toLowerCase() === '_blank';
      if (!blank) {
        continue;
      }
    }
    if (name === 'scope' && !['row', 'col', 'rowgroup', 'colgroup'].includes(value.trim().toLowerCase())) {
      continue;
    }
    if (name === 'class' && !/^[\w\s-]*$/.test(value)) {
      continue;
    }
    out.push(name === 'reversed' ? 'reversed' : `${name}="${escapeAttr(value.trim())}"`);
  }
  if (tag === 'a' && blank) {
    out.push('rel="noopener noreferrer"');
  }
  if (tag === 'img' && !out.some((a) => a.startsWith('src='))) {
    return null;
  }
  return out.length ? ` ${out.join(' ')}` : '';
}

/**
 * Sanitizes HTML (string; null/undefined -> '').
 * @param {string} input
 * @param {object} [options]
 * @param {boolean} [options.news]       dspace-iplweb's news profile: h1 -> h2 (the page has
 *   its own h1) and no class attributes; same as sanitizeNewsHtml
 * @param {boolean} [options.allowClass] keep class attributes (default: true, false with news)
 * @param {boolean} [options.headingsFrom2] rename h1 to h2 (default: false, true with news)
 * @returns {string}
 */
export function sanitizeHtml(input, { news = false, allowClass = !news, headingsFrom2 = news } = {}) {
  const src = String(input ?? '');
  const out = [];
  const open = [];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      out.push(escapeText(decodeEntities(src.slice(i))));
      break;
    }
    out.push(escapeText(decodeEntities(src.slice(i, lt))));
    i = lt;
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      i = end < 0 ? src.length : end + 3;
      continue;
    }
    if (/^<[!?]/.test(src.slice(i, i + 2))) {
      const end = src.indexOf('>', i);
      i = end < 0 ? src.length : end + 1;
      continue;
    }
    TAG_RE.lastIndex = i;
    const tagMatch = TAG_RE.exec(src);
    if (!tagMatch) {
      out.push('&lt;');
      i += 1;
      continue;
    }
    i += tagMatch[0].length;
    const closing = tagMatch[1] === '/';
    let tag = tagMatch[2].toLowerCase();
    const attrs = tagMatch[3];
    if (DROP_WITH_CONTENT.has(tag)) {
      if (!closing && !/\/\s*$/.test(attrs)) {
        const endRe = new RegExp(`</${tag}\\s*>`, 'gi');
        endRe.lastIndex = i;
        const end = endRe.exec(src);
        i = end ? end.index + end[0].length : src.length;
      }
      continue;
    }
    if (headingsFrom2 && tag === 'h1') {
      tag = 'h2';
    }
    if (!(tag in ALLOWED)) {
      continue;
    }
    if (closing) {
      const at = open.lastIndexOf(tag);
      if (at >= 0) {
        while (open.length > at) {
          out.push(`</${open.pop()}>`);
        }
      }
      continue;
    }
    const cleaned = cleanAttributes(tag, attrs, allowClass);
    if (cleaned === null) {
      continue;
    }
    out.push(`<${tag}${cleaned}>`);
    if (!VOID.has(tag)) {
      open.push(tag);
    }
  }
  while (open.length) {
    out.push(`</${open.pop()}>`);
  }
  return out.join('');
}

/** dspace-iplweb's news profile (h1 -> h2, no classes). */
export function sanitizeNewsHtml(input) {
  return sanitizeHtml(input, { news: true });
}

/** Sanitized HTML ready for an html`` template (raw() of sanitizeHtml). */
export function safeHtml(input, options) {
  return raw(sanitizeHtml(input, options));
}

/** Plain text of HTML (tags removed, references decoded, whitespace collapsed). */
export function htmlToText(input) {
  const withoutDropped = String(input ?? '')
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/<(script|style|template|noscript|svg|math)\b[\s\S]*?(<\/\1\s*>|$)/gi, ' ');
  return decodeEntities(withoutDropped
    .replace(/<\/?(p|div|br|li|h[1-6]|tr|td|th|blockquote|ul|ol|pre|hr|figure|figcaption)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}
