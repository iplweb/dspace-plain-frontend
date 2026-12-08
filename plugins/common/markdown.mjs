// Markdown rendering as dspace-angular 10.1's MarkdownDirective
// (shared/utils/markdown.directive.ts) and ds-markdown-viewer:
//
//   import { markdownEnabled, markdownViewer, renderMarkdown } from '../common/markdown.mjs';
//   html`<div class="cms">${markdownViewer(ctx, value)}</div>`   // CMS texts, end user agreement
//   renderMarkdown(text)                                           // sanitized HTML string
//
// Angular renders with markdown-it ({ html: true, linkify: true },
// linkify.fuzzyLink false) and passes the result through its DomSanitizer;
// plain uses the same markdown-it version (vendored, vendor/markdown-it) with
// the same options and its own allow-list sanitizer (sanitize.mjs), so inline
// HTML in Markdown works and scripts, event handlers and javascript: URLs are
// removed. When `markdown.enabled` is off (Angular's default, config
// MARKDOWN_ENABLED), the directive does not parse Markdown at all: the value
// is sanitized HTML. MathJax (Angular's markdown.mathjax) is not supported.

import { createRequire } from 'node:module';

import { raw } from '../../src/core/html.mjs';
import { sanitizeHtml } from './sanitize.mjs';

const require = createRequire(import.meta.url);
let engine = null;

/** The markdown-it instance, configured as Angular's (loaded on first use). */
function markdownIt() {
  if (!engine) {
    const MarkdownIt = require('./vendor/markdown-it/markdown-it.cjs');
    engine = new MarkdownIt({ html: true, linkify: true });
    engine.linkify.set({ fuzzyLink: false });
  }
  return engine;
}

/** Is Markdown rendering on (dspace-angular's environment.markdown.enabled)? */
export function markdownEnabled(config) {
  return Boolean(config?.markdown?.enabled);
}

/** Markdown (with inline HTML) to sanitized HTML (a string). */
export function renderMarkdown(text) {
  const source = String(text ?? '');
  return source.trim() ? sanitizeHtml(markdownIt().render(source)).trim() : '';
}

/**
 * A value as Angular's ds-markdown-viewer / [dsMarkdown] shows it: Markdown
 * when markdown.enabled, else sanitized HTML. Ready for an html`` template.
 */
export function markdownViewer(ctx, value) {
  if (!value) {
    return '';
  }
  return raw(markdownEnabled(ctx.config) ? renderMarkdown(value) : sanitizeHtml(value));
}
