// A shared HTML editor for admin forms (news, site texts…), without
// dependencies:
//
//   import { useHtmlEditor, htmlEditor } from '../common/html-editor/index.mjs';
//   setup(app) { useHtmlEditor(app); … }
//   // in a page handler:
//   html`<form method="post">${htmlEditor(ctx, { name: 'text', value, label: 'Text' })}…</form>`
//   // when saving, either as dspace-iplweb (news, site texts):
//   //   sanitizeHtml(form.get('text')) from ../sanitize.mjs
//   // or as stock DSpace/Angular (community/collection texts, CMS texts):
//   //   save the posted text unchanged and sanitize where it is rendered (safeHtml)
//
// Without JavaScript it is a <textarea> with the HTML source and a preview of
// the current (sanitized) value. With JavaScript (a page script loaded only
// on pages that show an editor) it becomes a visual editor: a contenteditable
// area with a toolbar (paragraph style, bold, italic, underline, strike,
// lists, link, image, line, clear formatting, undo/redo) and an "HTML" switch
// back to the source. Text with markup the visual editor does not support
// (classes, styles, <div>, tables…) opens as source. The textarea is the form
// field in both modes, so the posted value is always the HTML. The textarea
// is rewritten only after an edit in the visual editor, so saving an unedited
// page keeps the stored text byte for byte. Pages always sanitize what they
// render; sanitizing on save is the page's choice (see above).

import { html } from '../../../src/core/html.mjs';
import { useAngularMessages } from '../i18n.mjs';
import { safeHtml } from '../sanitize.mjs';

const registered = new WeakSet();

const LABELS = ['toolbar', 'block-type', 'paragraph', 'heading-2', 'heading-3', 'heading-4', 'blockquote', 'bold',
  'italic', 'underline', 'strike', 'bullet-list', 'ordered-list', 'link', 'link-prompt', 'unlink', 'image',
  'image-prompt', 'image-alt-prompt', 'rule', 'clear', 'undo', 'redo', 'source', 'source-only', 'confirm-lossy'];

/** Registers the editor's page script, style and texts (once per app). */
export function useHtmlEditor(app) {
  if (registered.has(app)) {
    return;
  }
  registered.add(app);
  useAngularMessages(app); // ng:iplweb.editor.* (dspace-iplweb's texts)
  app.messages({
    en: { 'htmlEditor.preview': 'Preview', 'htmlEditor.visual': 'Visual editor' },
    pl: { 'htmlEditor.preview': 'Podgląd', 'htmlEditor.visual': 'Edytor wizualny' },
  });
  app.pageScript('html-editor', new URL('./editor.js', import.meta.url));
  app.pageStyle('html-editor', new URL('./editor.css', import.meta.url));
}

/**
 * The editor field.
 * @param {object} ctx
 * @param {object} options
 * @param {string} options.name   form field name
 * @param {string} [options.value] current HTML
 * @param {string} [options.id]   element id (default: html-editor-<name>)
 * @param {*} [options.label]     label text (or html``); omitted: no label
 * @param {*} [options.hint]      help text under the label
 * @param {number} [options.rows]
 * @param {boolean} [options.preview] show the preview of the current value (default true)
 * @param {boolean} [options.required]
 */
export function htmlEditor(ctx, {
  name, value = '', id = `html-editor-${name}`, label = '', hint = '', rows = 12, preview = true, required = false,
}) {
  ctx.useScript('html-editor');
  ctx.useStyle('html-editor');
  const labels = { visual: ctx.t('htmlEditor.visual') };
  for (const key of LABELS) {
    labels[key] = ctx.t(`ng:iplweb.editor.${key}`);
  }
  return html`<div class="html-editor" data-html-editor data-instant="reload" data-labels="${JSON.stringify(labels)}">
${label ? html`<label for="${id}">${label}</label>` : ''}
${hint ? html`<p class="hint" id="${id}-hint">${hint}</p>` : ''}
<textarea id="${id}" name="${name}" rows="${rows}" class="html-editor-source" spellcheck="false"${hint ? html` aria-describedby="${id}-hint"` : ''}${required ? html` required` : ''}>${value}</textarea>
${preview && value ? html`<details class="html-editor-preview"><summary>${ctx.t('htmlEditor.preview')}</summary><div class="cms">${safeHtml(value)}</div></details>` : ''}
</div>`;
}
