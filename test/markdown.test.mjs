// Markdown rendering (plugins/common/markdown.mjs, vendored markdown-it as
// dspace-angular 10.1's MarkdownDirective) and the Markdown editor's page
// script (plugins/common/markdown-editor/editor.js) in node:vm with a small
// fake DOM.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

import { markdownEnabled, markdownViewer, renderMarkdown } from '../plugins/common/markdown.mjs';

const VENDOR = new URL('../plugins/common/vendor/markdown-it/markdown-it.cjs', import.meta.url);

test('the vendored markdown-it is the pinned 14.3.1 build', () => {
  const sha = createHash('sha256').update(readFileSync(VENDOR)).digest('hex');
  assert.equal(sha, 'bd460818b85eae6cef83636a53faa4c68a0f2919a4f63ad02b697f3436584b15');
  assert.match(readFileSync(VENDOR, 'utf8').slice(0, 100), /markdown-it 14\.3\.1/);
});

test('renderMarkdown: GFM tables, lists, links, code, quotes', () => {
  assert.equal(renderMarkdown('| a | b |\n|---|:-:|\n| 1 | **2** |'),
    '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>1</td>\n<td><strong>2</strong></td>\n</tr>\n</tbody>\n</table>');
  assert.equal(renderMarkdown('- one\n- two\n\n1. x\n2. y'), '<ul>\n<li>one</li>\n<li>two</li>\n</ul>\n<ol>\n<li>x</li>\n<li>y</li>\n</ol>');
  // linkify as Angular: full URLs only (fuzzyLink: false)
  assert.equal(renderMarkdown('[l](https://x.org "T") and https://y.org and www.z.org'),
    '<p><a href="https://x.org" title="T">l</a> and <a href="https://y.org">https://y.org</a> and www.z.org</p>');
  assert.equal(renderMarkdown('![i](https://x.org/i.png "t")'), '<p><img src="https://x.org/i.png" alt="i" title="t"></p>');
  assert.equal(renderMarkdown('~~s~~ `c`\n\n```js\nlet a<b;\n```\n\n> q\n\n---'),
    '<p><s>s</s> <code>c</code></p>\n<pre><code class="language-js">let a&lt;b;\n</code></pre>\n<blockquote>\n<p>q</p>\n</blockquote>\n<hr>');
  assert.equal(renderMarkdown('# Title\n\na & b < c'), '<h1>Title</h1>\n<p>a &amp; b &lt; c</p>');
  assert.equal(renderMarkdown('   '), '');
  assert.equal(renderMarkdown(null), '');
});

test('renderMarkdown: inline HTML passes, sanitized; scripts, handlers and javascript: URLs go', () => {
  assert.equal(renderMarkdown('Hi <b onclick="x()">b</b><script>alert(1)</script> <img src=x onerror=alert(1)>'),
    '<p>Hi <b>b</b> <img src="x"></p>');
  assert.equal(renderMarkdown('<div class="x" style="color:red">*kept as HTML*</div>\n\nafter **md**'),
    '<div class="x">*kept as HTML*</div>\n<p>after <strong>md</strong></p>');
  const links = renderMarkdown('[bad](javascript:alert(1)) <a href="javascript:alert(1)">a</a> <a href="jav&#x61;script:x">e</a> [ok](mailto:a@b.c)');
  assert.equal(links, '<p>[bad](javascript:alert(1)) <a>a</a> <a>e</a> <a href="mailto:a@b.c">ok</a></p>'); // text, not links
  assert.match(links, /<a href="mailto:a@b.c">ok<\/a>/);
  assert.equal(renderMarkdown('<iframe src="https://e"></iframe>text'), 'text');
  assert.doesNotMatch(renderMarkdown('[x](data:text/html;base64,PHNjcmlwdD4=) <a href="data:text/html,x">d</a>'), /href="data:/);
});

test('markdownViewer: Markdown only with markdown.enabled, else sanitized HTML (Angular\'s default)', () => {
  const on = { config: { markdown: { enabled: true } } };
  const off = { config: {} };
  assert.equal(markdownEnabled(on.config), true);
  assert.equal(markdownEnabled(off.config), false);
  assert.equal(String(markdownViewer(on, '**b** <i>i</i>')), '<p><strong>b</strong> <i>i</i></p>');
  assert.equal(String(markdownViewer(off, '**b** <i onclick="x">i</i><script>x</script>')), '**b** <i>i</i>');
  assert.equal(String(markdownViewer(on, '')), '');
});

// ---- the page script ----------------------------------------------------------

class FakeElement {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.hidden = false;
    this.className = '';
    this.innerHTML = '';
    this.textContent = '';
    this.value = '';
    this.selectionStart = 0;
    this.selectionEnd = 0;
    const el = this;
    this.classList = {
      add(c) { el.className = `${el.className} ${c}`.trim(); },
      toggle(c, on) { const s = new Set(el.className.split(/\s+/).filter(Boolean)); if (on) { s.add(c); } else { s.delete(c); } el.className = [...s].join(' '); },
      contains(c) { return el.className.split(/\s+/).includes(c); },
    };
  }

  get id() { return this.attributes.get('id') ?? ''; }

  set id(v) { this.attributes.set('id', v); }

  getAttribute(n) { return this.attributes.has(n) ? this.attributes.get(n) : null; }

  setAttribute(n, v) { this.attributes.set(n, String(v)); }

  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }

  insertBefore(c, ref) {
    c.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) { this.children.push(c); } else { this.children.splice(i, 0, c); }
    return c;
  }

  get nextSibling() { const s = this.parentNode.children; return s[s.indexOf(this) + 1] ?? null; }

  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }

  dispatchEvent(event) { for (const fn of this.listeners[event.type] ?? []) { fn(event); } return true; }

  focus() { this.ownerDocument.activeElement = this; }

  click() { this.dispatchEvent({ type: 'click', preventDefault() {} }); }

  all() { return this.children.flatMap((c) => [c, ...c.all()]); }

  querySelector(sel) {
    return this.all().find((e) => (sel === 'textarea' ? e.tagName === 'TEXTAREA' : sel.startsWith('.') ? e.classList.contains(sel.slice(1)) : false)) ?? null;
  }

  querySelectorAll(sel) {
    const m = /^\[([\w-]+)\]$/.exec(sel);
    return this.all().filter((e) => m && e.attributes.has(m[1]));
  }

  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }

  setRangeText(text, a, b) {
    this.value = this.value.slice(0, a) + text + this.value.slice(b);
    this.selectionStart = a + text.length;
    this.selectionEnd = this.selectionStart;
  }
}

/** Runs editor.js in a fresh context; returns the context and its document. */
function loadEditor({ fields = [], prompts = [], fetchImpl } = {}) {
  const docListeners = {};
  const document = {
    readyState: 'complete',
    body: null,
    createElement: (tag) => new FakeElement(tag, document),
    addEventListener: (type, fn) => { (docListeners[type] ??= []).push(fn); },
    dispatch: (type) => { for (const fn of docListeners[type] ?? []) { fn({ type }); } },
    querySelectorAll: (sel) => document.body.querySelectorAll(sel),
  };
  document.body = new FakeElement('body', document);
  for (const f of fields) {
    const root = new FakeElement('div', document);
    root.setAttribute('data-markdown-editor', '');
    root.setAttribute('data-labels', JSON.stringify({ bold: 'Bold', write: 'Write', preview: 'Preview', empty: 'Nothing', 'link-text': 'link text' }));
    root.setAttribute('data-preview-url', '/_plain/markdown-preview');
    root.setAttribute('data-token', 'TOK');
    const textarea = new FakeElement('textarea', document);
    textarea.id = f.id;
    textarea.value = f.value ?? '';
    root.appendChild(textarea);
    const button = new FakeElement('button', document);
    button.classList.add('markdown-editor-preview-button');
    root.appendChild(button);
    document.body.appendChild(root);
  }
  const calls = [];
  const context = vm.createContext({
    document,
    console,
    URLSearchParams,
    Promise,
    JSON,
    Event: class { constructor(type) { this.type = type; } },
    fetch: fetchImpl ?? (async (url, init) => {
      calls.push({ url, body: String(init.body) });
      return { ok: true, status: 200, text: async () => '<p><strong>rendered</strong></p>' };
    }),
  });
  context.window = context;
  context.window.prompt = () => prompts.shift() ?? null;
  vm.runInContext(readFileSync(new URL('../plugins/common/markdown-editor/editor.js', import.meta.url), 'utf8'), context);
  return { context, document, calls };
}

const fmt = (context, action, value, start, end, options = {}) => {
  const c = context.window.plainMarkdownEditor.format(action, value, start, end, { labels: {}, ...options });
  return c && { value: value.slice(0, c.from) + c.text + value.slice(c.to), sel: [c.start, c.end] };
};

test('editor.js formats: wrap and unwrap, line prefixes, blocks, links and images', () => {
  const { context } = loadEditor();
  assert.deepEqual(fmt(context, 'bold', 'a word b', 2, 6), { value: 'a **word** b', sel: [4, 8] });
  assert.deepEqual(fmt(context, 'bold', 'a **word** b', 4, 8), { value: 'a word b', sel: [2, 6] });
  assert.deepEqual(fmt(context, 'bold', 'ab', 1, 1, { labels: { 'bold-text': 'bold text' } }), { value: 'a**bold text**b', sel: [3, 12] });
  assert.deepEqual(fmt(context, 'italic', 'x', 0, 1), { value: '_x_', sel: [1, 2] });
  assert.deepEqual(fmt(context, 'code', 'run x now', 4, 5), { value: 'run `x` now', sel: [5, 6] });
  assert.equal(fmt(context, 'code', 'a\nb', 0, 3).value, '```\na\nb\n```\n\n');
  assert.equal(fmt(context, 'heading', 'one\ntwo', 5, 5).value, 'one\n## two');
  assert.equal(fmt(context, 'heading', 'one\n### two', 5, 5).value, 'one\ntwo');
  assert.equal(fmt(context, 'bullet-list', 'a\nb\nc', 0, 3).value, '- a\n- b\nc');
  assert.equal(fmt(context, 'bullet-list', '- a\n- b', 0, 7).value, 'a\nb');
  assert.equal(fmt(context, 'ordered-list', 'a\nb', 0, 3).value, '1. a\n2. b');
  assert.equal(fmt(context, 'quote', 'q', 0, 0).value, '> q');
  assert.equal(fmt(context, 'quote', '', 0, 0, { labels: { 'quote-text': 'quote' } }).value, '> quote');
  assert.equal(fmt(context, 'rule', 'above', 5, 5).value, 'above\n\n---\n\n');
  assert.equal(fmt(context, 'rule', '', 0, 0).value, '---\n\n');
  assert.deepEqual(fmt(context, 'link', 'see docs', 4, 8, { url: 'https://x.org' }), { value: 'see [docs](https://x.org)', sel: [11, 24] });
  assert.deepEqual(fmt(context, 'link', 'x', 1, 1, { url: 'https://x.org', labels: { 'link-text': 'text' } }), { value: 'x[text](https://x.org)', sel: [2, 6] });
  assert.equal(fmt(context, 'link', 'x', 0, 1, { url: null }), null);
  assert.equal(fmt(context, 'image', '', 0, 0, { url: 'https://x.org/a.png', alt: 'Logo' }).value, '![Logo](https://x.org/a.png)');
  assert.equal(fmt(context, 'image', '', 0, 0, { url: '' }), null);
});

test('editor.js sets up a toolbar and tabs once (also on plain:load), shortcuts edit the textarea', async () => {
  const { context, document, calls } = loadEditor({ fields: [{ id: 'f-value-en', value: 'make me bold' }], prompts: ['https://dspace.org'] });
  const root = document.body.children[0];
  const textarea = root.querySelector('textarea');
  assert.equal(root.getAttribute('data-markdown-editor'), 'ready');
  assert.ok(root.classList.contains('js'));
  const toolbar = root.all().find((e) => e.getAttribute('role') === 'toolbar');
  const actions = toolbar.children.filter((e) => e.tagName === 'BUTTON').map((b) => b.getAttribute('data-action'));
  assert.deepEqual(actions, ['heading', 'bold', 'italic', 'link', 'image', 'bullet-list', 'ordered-list', 'quote', 'code', 'rule']);
  assert.equal(toolbar.children.find((b) => b.getAttribute('data-action') === 'bold').title, 'Bold (Ctrl+B)');
  assert.equal(root.querySelector('.markdown-editor-preview-button').hidden, true);
  // set up only once
  document.dispatch('plain:load');
  context.window.plainMarkdownEditor.init();
  assert.equal(root.all().filter((e) => e.getAttribute('role') === 'toolbar').length, 1);
  // Ctrl+B on a selection, Ctrl+K asks for the URL
  const inputs = [];
  textarea.addEventListener('input', () => inputs.push(textarea.value));
  textarea.setSelectionRange(8, 12);
  let prevented = false;
  textarea.dispatchEvent({ type: 'keydown', key: 'b', ctrlKey: true, preventDefault() { prevented = true; } });
  assert.ok(prevented);
  assert.equal(textarea.value, 'make me **bold**');
  assert.deepEqual([textarea.selectionStart, textarea.selectionEnd], [10, 14]);
  assert.deepEqual(inputs, ['make me **bold**']); // autosave and others hear the change
  textarea.setSelectionRange(0, 4);
  textarea.dispatchEvent({ type: 'keydown', key: 'K', metaKey: true, preventDefault() {} });
  assert.equal(textarea.value, '[make](https://dspace.org) me **bold**');
  // other keys are left alone
  textarea.dispatchEvent({ type: 'keydown', key: 'b', ctrlKey: true, shiftKey: true, preventDefault() { throw new Error('no'); } });
  // the toolbar button does the same as the shortcut
  textarea.setSelectionRange(0, 0);
  toolbar.children.find((b) => b.getAttribute('data-action') === 'heading').click();
  assert.match(textarea.value, /^## \[make\]/);
  // Preview: posts the text with the session token, shows the server's HTML
  const tabs = root.all().filter((e) => e.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map((t) => t.textContent), ['Write', 'Preview']);
  assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
  tabs[1].click();
  await new Promise((r) => setImmediate(r));
  const preview = root.all().find((e) => e.getAttribute('role') === 'tabpanel');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/_plain/markdown-preview');
  const body = new URLSearchParams(calls[0].body);
  assert.equal(body.get('_token'), 'TOK');
  assert.equal(body.get('text'), textarea.value);
  assert.equal(preview.innerHTML, '<p><strong>rendered</strong></p>');
  assert.equal(preview.hidden, false);
  assert.equal(textarea.hidden, true);
  assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
  tabs[0].click();
  assert.equal(textarea.hidden, false);
  assert.equal(preview.hidden, true);
  // an empty text is not sent
  textarea.value = '  ';
  tabs[1].click();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
});

test('editor.js shows an error when the preview fails', async () => {
  const errors = [];
  const { document } = loadEditor({
    fields: [{ id: 'x', value: 'text' }],
    fetchImpl: async () => ({ ok: false, status: 403, text: async () => '' }),
  });
  const root = document.body.children[0];
  const original = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try {
    root.all().filter((e) => e.getAttribute('role') === 'tab')[1].click();
    await new Promise((r) => setImmediate(r));
  } finally {
    console.error = original;
  }
  const preview = root.all().find((e) => e.getAttribute('role') === 'tabpanel');
  assert.equal(preview.textContent, 'Error'); // labels.error (not in this test's labels)
  assert.match(errors.join(), /HTTP 403/);
});
