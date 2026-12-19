// A shared Markdown editor for admin forms (CMS texts and the end user
// agreement when markdown.enabled is on, item abstracts…), without
// dependencies:
//
//   import { useMarkdownEditor, markdownEditor, markdownPreviewOf } from '../common/markdown-editor/index.mjs';
//   setup(app) { useMarkdownEditor(app); … }
//   // in a page handler:
//   html`<form method="post">${markdownEditor(ctx, { name: 'text', value, label: 'Text' })}…</form>`
//   // a POST with the "Preview" button (no JavaScript): show the form again
//   // with the posted values and the preview, do not save:
//   const field = markdownPreviewOf(form);   // the field name, or null
//
// The <textarea> is the form field in every mode, so what is posted is the
// Markdown exactly as typed (nothing is converted or sanitized on save; the
// pages sanitize what they render, as Angular does). With JavaScript (a page
// script loaded only on pages that show an editor) a toolbar inserts Markdown
// syntax (heading, bold, italic, link, image, lists, quote, code, rule;
// Ctrl+B / Ctrl+I / Ctrl+K), and Write / Preview tabs show the text rendered
// by the server (POST /_plain/markdown-preview, the same renderer as the
// public pages: plugins/common/markdown.mjs). Without JavaScript a "Preview"
// submit button posts the form; the page shows the preview under the field
// (pages that cannot do that pass previewButton: false).

import { html, raw } from '../../../src/core/html.mjs';
import { useAngularMessages } from '../i18n.mjs';
import { renderMarkdown } from '../markdown.mjs';

export const PREVIEW_PATH = '/_plain/markdown-preview';
/** Name of the no-JS preview button; its value is the previewed field. */
export const PREVIEW_BUTTON = '_markdown_preview';

const registered = new WeakSet();

/** Toolbar labels taken from the HTML editor's texts (dspace-iplweb's iplweb.editor.*). */
const SHARED_LABELS = ['toolbar', 'bold', 'italic', 'bullet-list', 'ordered-list', 'link', 'image', 'image-prompt',
  'image-alt-prompt', 'rule', 'blockquote'];
const OWN_LABELS = ['heading', 'code', 'write', 'preview', 'loading', 'empty', 'error', 'link-prompt', 'link-text',
  'bold-text', 'italic-text', 'heading-text', 'code-text', 'list-item', 'quote-text', 'image-alt', 'shortcut'];

const MESSAGES = {
  en: {
    'markdownEditor.heading': 'Heading',
    'markdownEditor.code': 'Code',
    'markdownEditor.write': 'Write',
    'markdownEditor.preview': 'Preview',
    'markdownEditor.preview-button': 'Preview',
    'markdownEditor.loading': 'Loading the preview…',
    'markdownEditor.empty': 'Nothing to preview.',
    'markdownEditor.error': 'The preview could not be loaded.',
    'markdownEditor.link-prompt': 'Link address:',
    'markdownEditor.link-text': 'link text',
    'markdownEditor.bold-text': 'bold text',
    'markdownEditor.italic-text': 'italic text',
    'markdownEditor.heading-text': 'Heading',
    'markdownEditor.code-text': 'code',
    'markdownEditor.list-item': 'item',
    'markdownEditor.quote-text': 'quote',
    'markdownEditor.image-alt': 'image',
    'markdownEditor.shortcut': 'Ctrl',
    'markdownEditor.help': 'Markdown syntax',
    'markdownEditor.preview-of': 'Preview',
  },
  pl: {
    'markdownEditor.heading': 'Nagłówek',
    'markdownEditor.code': 'Kod',
    'markdownEditor.write': 'Edycja',
    'markdownEditor.preview': 'Podgląd',
    'markdownEditor.preview-button': 'Podgląd',
    'markdownEditor.loading': 'Wczytywanie podglądu…',
    'markdownEditor.empty': 'Brak treści do podglądu.',
    'markdownEditor.error': 'Nie udało się wczytać podglądu.',
    'markdownEditor.link-prompt': 'Adres odnośnika:',
    'markdownEditor.link-text': 'tekst odnośnika',
    'markdownEditor.bold-text': 'pogrubiony tekst',
    'markdownEditor.italic-text': 'tekst kursywą',
    'markdownEditor.heading-text': 'Nagłówek',
    'markdownEditor.code-text': 'kod',
    'markdownEditor.list-item': 'element',
    'markdownEditor.quote-text': 'cytat',
    'markdownEditor.image-alt': 'obraz',
    'markdownEditor.shortcut': 'Ctrl',
    'markdownEditor.help': 'Składnia Markdown',
    'markdownEditor.preview-of': 'Podgląd',
  },
};

/** Registers the editor's page script, style, texts and preview endpoint (once per app). */
export function useMarkdownEditor(app) {
  if (registered.has(app)) {
    return;
  }
  registered.add(app);
  useAngularMessages(app); // ng:iplweb.editor.* (shared toolbar labels)
  app.messages(MESSAGES);
  app.pageScript('markdown-editor', new URL('./editor.js', import.meta.url));
  app.pageStyle('markdown-editor', new URL('./editor.css', import.meta.url));
  // the Preview tab: logged-in users only, same-origin form post with the session's _token
  app.endpoint('POST', PREVIEW_PATH, async (req, res, ctx) => {
    if (!ctx.session) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('Forbidden');
      return;
    }
    const form = await ctx.readForm();
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(renderMarkdown(form.get('text') ?? ''));
  });
}

/** The field a no-JS "Preview" button asked to preview, or null. */
export function markdownPreviewOf(form) {
  const field = form?.get(PREVIEW_BUTTON);
  return field ? String(field) : null;
}

/**
 * The editor field.
 * @param {object} ctx
 * @param {object} options
 * @param {string} options.name   form field name
 * @param {string} [options.value] current Markdown
 * @param {string} [options.id]   element id (default: markdown-editor-<name>)
 * @param {*} [options.label]     label text (or html``); omitted: aria-label from ariaLabel
 * @param {string} [options.ariaLabel] accessible name when there is no label
 * @param {*} [options.hint]      help text under the label
 * @param {number} [options.rows]
 * @param {boolean} [options.preview] show the server-rendered preview under the field (a no-JS preview post)
 * @param {boolean} [options.previewButton] the no-JS "Preview" submit button (default true)
 * @param {boolean} [options.required]
 * @param {string} [options.class] more classes of the wrapper
 */
export function markdownEditor(ctx, {
  name, value = '', id = `markdown-editor-${name.replace(/[^\w-]/g, '-')}`, label = '', ariaLabel = '', hint = '', rows = 12,
  preview = false, previewButton = true, required = false, class: extraClass = '',
}) {
  ctx.useScript('markdown-editor');
  ctx.useStyle('markdown-editor');
  const labels = {};
  for (const key of SHARED_LABELS) {
    labels[key] = ctx.t(`ng:iplweb.editor.${key}`);
  }
  for (const key of OWN_LABELS) {
    labels[key] = ctx.t(`markdownEditor.${key}`);
  }
  const rendered = preview ? renderMarkdown(value) : '';
  return html`<div class="markdown-editor${extraClass ? ` ${extraClass}` : ''}" data-markdown-editor data-labels="${JSON.stringify(labels)}" data-preview-url="${PREVIEW_PATH}" data-token="${ctx.session?.formToken ?? ''}">
${label ? html`<label for="${id}">${label}</label>` : ''}
${hint ? html`<p class="hint" id="${id}-hint">${hint}</p>` : ''}
<textarea id="${id}" name="${name}" rows="${rows}" class="markdown-editor-source" spellcheck="true"${!label && ariaLabel ? html` aria-label="${ariaLabel}"` : ''}${hint ? html` aria-describedby="${id}-hint"` : ''}${required ? html` required` : ''}>${value}</textarea>
<div class="markdown-editor-foot">
${previewButton ? html`<button type="submit" class="button secondary small markdown-editor-preview-button" name="${PREVIEW_BUTTON}" value="${name}" formnovalidate>${ctx.t('markdownEditor.preview-button')}</button>` : ''}
<a class="markdown-editor-help" href="https://www.markdownguide.org/basic-syntax/" target="_blank" rel="noopener noreferrer">${ctx.t('markdownEditor.help')}<span aria-hidden="true"> ↗</span><span class="visually-hidden"> ${ctx.t('new-tab')}</span></a>
</div>
${preview ? html`<section class="markdown-editor-rendered" aria-label="${ctx.t('markdownEditor.preview-of')}"><h3 class="markdown-editor-rendered-title">${ctx.t('markdownEditor.preview-of')}</h3>
<div class="cms">${rendered ? raw(rendered) : html`<p class="muted">${ctx.t('markdownEditor.empty')}</p>`}</div></section>` : ''}
</div>`;
}
