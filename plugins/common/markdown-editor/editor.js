// plugins/common/markdown-editor: adds a toolbar and Write / Preview tabs to
// [data-markdown-editor] fields. The textarea stays the form field, so the
// form posts the Markdown as typed. The preview is rendered by the server
// (data-preview-url), the same renderer as the public pages. Set up on
// DOMContentLoaded and again on the "plain:load" document event (pages
// swapped in without a full load); fields already set up are skipped.
(function () {
  'use strict';

  // ---- text edits: pure functions of (value, start, end) -> one replacement ----
  // Each returns { from, to, text, start, end }: value.slice(from, to) is
  // replaced by text, then start..end is selected.

  function wrap(value, start, end, mark, placeholder) {
    var before = value.slice(Math.max(0, start - mark.length), start);
    var after = value.slice(end, end + mark.length);
    if (before === mark && after === mark) { // already marked: unwrap
      return { from: start - mark.length, to: end + mark.length, text: value.slice(start, end),
        start: start - mark.length, end: end - mark.length };
    }
    var selected = value.slice(start, end);
    var inner = selected || placeholder;
    return { from: start, to: end, text: mark + inner + mark,
      start: start + mark.length, end: start + mark.length + inner.length };
  }

  function lineRange(value, start, end) {
    var from = value.lastIndexOf('\n', start - 1) + 1;
    var last = end > start && value.charAt(end - 1) === '\n' ? end - 1 : end;
    var to = value.indexOf('\n', last);
    return { from: from, to: to < 0 ? value.length : to };
  }

  // prefix every line of the selection (toggle: remove when all lines have it)
  function prefixLines(value, start, end, prefixOf, pattern, placeholder) {
    var range = lineRange(value, start, end);
    var block = value.slice(range.from, range.to);
    var lines = block.split('\n');
    var all = lines.every(function (l) { return pattern.test(l); });
    var text;
    if (all) {
      text = lines.map(function (l) { return l.replace(pattern, ''); }).join('\n');
    } else if (!block) {
      text = prefixOf(0) + placeholder;
      return { from: range.from, to: range.to, text: text, start: range.from + prefixOf(0).length, end: range.from + text.length };
    } else {
      text = lines.map(function (l, i) { return prefixOf(i) + l.replace(pattern, ''); }).join('\n');
    }
    return { from: range.from, to: range.to, text: text, start: range.from, end: range.from + text.length };
  }

  // a block element on lines of its own (blank lines around)
  function block(value, start, end, text) {
    var before = value.slice(0, start);
    var lead = !before ? '' : /\n\n$/.test(before) ? '' : /\n$/.test(before) ? '\n' : '\n\n';
    var after = value.slice(end);
    var trail = /^\n\n/.test(after) ? '' : /^\n/.test(after) ? '\n' : '\n\n';
    var inserted = lead + text + trail;
    return { from: start, to: end, text: inserted, start: start + inserted.length, end: start + inserted.length };
  }

  var ACTIONS = {
    bold: function (v, s, e, o) { return wrap(v, s, e, '**', o.labels['bold-text'] || 'bold'); },
    italic: function (v, s, e, o) { return wrap(v, s, e, '_', o.labels['italic-text'] || 'italic'); },
    code: function (v, s, e, o) {
      var selected = v.slice(s, e);
      if (selected.indexOf('\n') >= 0) {
        return block(v, s, e, '```\n' + selected.replace(/\n$/, '') + '\n```');
      }
      return wrap(v, s, e, '`', o.labels['code-text'] || 'code');
    },
    heading: function (v, s, e, o) {
      return prefixLines(v, s, e, function () { return '## '; }, /^#{1,6} /, o.labels['heading-text'] || 'Heading');
    },
    quote: function (v, s, e, o) {
      return prefixLines(v, s, e, function () { return '> '; }, /^> ?/, o.labels['quote-text'] || 'quote');
    },
    'bullet-list': function (v, s, e, o) {
      return prefixLines(v, s, e, function () { return '- '; }, /^[-*+] /, o.labels['list-item'] || 'item');
    },
    'ordered-list': function (v, s, e, o) {
      return prefixLines(v, s, e, function (i) { return (i + 1) + '. '; }, /^\d+[.)] /, o.labels['list-item'] || 'item');
    },
    link: function (v, s, e, o) {
      var url = o.url;
      if (url === null || url === undefined) {
        return null;
      }
      var text = v.slice(s, e) || o.labels['link-text'] || 'link';
      var md = '[' + text + '](' + (url.trim() || 'https://') + ')';
      // select the text when it was a placeholder, else the URL
      return v.slice(s, e)
        ? { from: s, to: e, text: md, start: s + text.length + 3, end: s + md.length - 1 }
        : { from: s, to: e, text: md, start: s + 1, end: s + 1 + text.length };
    },
    image: function (v, s, e, o) {
      if (!o.url || !o.url.trim()) {
        return null;
      }
      var alt = (o.alt === null || o.alt === undefined ? '' : o.alt) || v.slice(s, e) || o.labels['image-alt'] || 'image';
      var md = '![' + alt.replace(/[[\]]/g, '') + '](' + o.url.trim() + ')';
      return { from: s, to: e, text: md, start: s + md.length, end: s + md.length };
    },
    rule: function (v, s, e) { return block(v, s, e, '---'); },
  };

  /** The replacement for an action on (value, start, end); null: nothing to do. */
  function format(action, value, start, end, options) {
    var fn = ACTIONS[action];
    return fn ? fn(value, start, end, options || { labels: {} }) : null;
  }

  // ---- the widget ----

  var ICONS = {
    heading: 'H', bold: '<b>B</b>', italic: '<i>I</i>', link: '&#128279;', image: '&#128444;',
    'bullet-list': '&#8226;&#8801;', 'ordered-list': '1.&#8801;', quote: '&#8220;', code: '&lt;/&gt;', rule: '&#8213;',
  };
  var GROUPS = [['heading', 'bold', 'italic'], ['link', 'image'], ['bullet-list', 'ordered-list', 'quote', 'code', 'rule']];
  var KEYS = { b: 'bold', i: 'italic', k: 'link' };
  var counter = 0;

  function apply(textarea, change) {
    textarea.focus();
    textarea.setSelectionRange(change.from, change.to);
    // execCommand keeps the browser's undo history; setRangeText where it is gone
    var done = typeof document.execCommand === 'function' && change.text !== ''
      && document.execCommand('insertText', false, change.text) && textarea.value.slice(change.from, change.from + change.text.length) === change.text;
    if (!done) {
      textarea.setRangeText(change.text, change.from, change.to, 'end');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
    textarea.setSelectionRange(change.start, change.end);
  }

  function setup(root) {
    if (root.getAttribute('data-markdown-editor') === 'ready') {
      return;
    }
    root.setAttribute('data-markdown-editor', 'ready');
    var textarea = root.querySelector('textarea');
    var labels = JSON.parse(root.getAttribute('data-labels') || '{}');
    var ctrl = labels.shortcut || 'Ctrl';
    counter += 1;
    var uid = (textarea.id || 'markdown-editor') + '-' + counter;

    function run(action) {
      var options = { labels: labels };
      if (action === 'link') {
        options.url = window.prompt(labels['link-prompt'] || 'URL', 'https://');
      } else if (action === 'image') {
        options.url = window.prompt(labels['image-prompt'] || 'URL', 'https://');
        if (options.url && options.url.trim() && options.url.trim() !== 'https://') {
          options.alt = window.prompt(labels['image-alt-prompt'] || 'alt', '');
        } else {
          options.url = null;
        }
      }
      var change = format(action, textarea.value, textarea.selectionStart, textarea.selectionEnd, options);
      if (change) {
        apply(textarea, change);
      }
    }

    var bar = document.createElement('div');
    bar.className = 'markdown-editor-bar';
    var tabs = document.createElement('div');
    tabs.className = 'markdown-editor-tabs';
    tabs.setAttribute('role', 'tablist');
    var toolbar = document.createElement('div');
    toolbar.className = 'markdown-editor-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', labels.toolbar || 'Formatting');
    toolbar.setAttribute('aria-controls', textarea.id);
    GROUPS.forEach(function (group, g) {
      if (g) {
        var sep = document.createElement('span');
        sep.className = 'sep';
        sep.setAttribute('aria-hidden', 'true');
        toolbar.appendChild(sep);
      }
      group.forEach(function (action) {
        var b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('data-action', action);
        var key = Object.keys(KEYS).filter(function (k) { return KEYS[k] === action; })[0];
        var label = labels[action] || action;
        b.title = key ? label + ' (' + ctrl + '+' + key.toUpperCase() + ')' : label;
        b.setAttribute('aria-label', label);
        if (key) {
          b.setAttribute('aria-keyshortcuts', 'Control+' + key.toUpperCase());
        }
        b.innerHTML = ICONS[action];
        b.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep the selection
        b.addEventListener('click', function () { run(action); });
        toolbar.appendChild(b);
      });
    });

    var preview = document.createElement('div');
    preview.className = 'markdown-editor-preview cms';
    preview.id = uid + '-preview';
    preview.setAttribute('role', 'tabpanel');
    preview.setAttribute('aria-live', 'polite');
    preview.hidden = true;

    function tab(name, text, panel) {
      var b = document.createElement('button');
      b.type = 'button';
      b.id = uid + '-' + name;
      b.className = 'markdown-editor-tab';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-controls', panel);
      b.textContent = text;
      tabs.appendChild(b);
      return b;
    }
    var writeTab = tab('write', labels.write || 'Write', textarea.id);
    var previewTab = tab('preview', labels.preview || 'Preview', preview.id);
    var request = 0;

    function select(previewing) {
      writeTab.setAttribute('aria-selected', previewing ? 'false' : 'true');
      previewTab.setAttribute('aria-selected', previewing ? 'true' : 'false');
      writeTab.tabIndex = previewing ? -1 : 0;
      previewTab.tabIndex = previewing ? 0 : -1;
      textarea.hidden = previewing;
      preview.hidden = !previewing;
      toolbar.hidden = previewing;
      root.classList.toggle('previewing', previewing);
    }

    function showPreview() {
      select(true);
      request += 1;
      var mine = request;
      if (!textarea.value.trim()) {
        preview.innerHTML = '';
        var empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = labels.empty || '';
        preview.appendChild(empty);
        return Promise.resolve();
      }
      preview.textContent = labels.loading || '…';
      var body = new URLSearchParams();
      body.set('_token', root.getAttribute('data-token') || '');
      body.set('text', textarea.value);
      return fetch(root.getAttribute('data-preview-url'), {
        method: 'POST', body: body, credentials: 'same-origin', headers: { Accept: 'text/html' },
      }).then(function (response) {
        if (!response.ok) {
          throw new Error('HTTP ' + response.status);
        }
        return response.text();
      }).then(function (rendered) {
        if (mine === request) {
          preview.innerHTML = rendered; // sanitized by the server
        }
      }, function (error) {
        if (mine === request) {
          console.error('Markdown preview failed:', error);
          preview.textContent = labels.error || 'Error';
        }
      });
    }

    writeTab.addEventListener('click', function () { select(false); textarea.focus(); });
    previewTab.addEventListener('click', showPreview);
    tabs.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        var next = e.target === writeTab ? previewTab : writeTab;
        next.focus();
        next.click();
        e.preventDefault();
      }
    });
    textarea.addEventListener('keydown', function (e) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) {
        return;
      }
      var action = KEYS[String(e.key).toLowerCase()];
      if (action) {
        e.preventDefault();
        run(action);
      }
    });

    bar.appendChild(tabs);
    bar.appendChild(toolbar);
    textarea.parentNode.insertBefore(bar, textarea);
    textarea.parentNode.insertBefore(preview, textarea.nextSibling);
    var noJsButton = root.querySelector('.markdown-editor-preview-button');
    if (noJsButton) {
      noJsButton.hidden = true; // the Preview tab does it
    }
    root.classList.add('js');
    select(false);
  }

  function init() {
    var roots = document.querySelectorAll('[data-markdown-editor]');
    for (var i = 0; i < roots.length; i += 1) {
      setup(roots[i]);
    }
  }

  window.plainMarkdownEditor = { format: format, init: init };
  document.addEventListener('plain:load', init);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}());
