// plugins/common/html-editor: turns [data-html-editor] fields into a visual
// editor (contenteditable + toolbar). The textarea stays the form field and
// is kept in sync, so the form posts HTML in both modes. The textarea is only
// rewritten after an edit in the visual editor, so opening a page and saving
// it does not change the stored text (the browser's serialisation would, e.g.
// "&" -> "&amp;"). This script only edits; pages sanitize what they render.
// Set up on DOMContentLoaded and again on the "plain:load" document event;
// fields already set up are skipped.
(function () {
  'use strict';

  // markup the visual editor can produce and keep; anything else opens as source
  var SUPPORTED = /^(p|br|h2|h3|h4|blockquote|ul|ol|li|a|img|hr|b|strong|i|em|u|s|strike|del|sub|sup)$/;

  function unsupported(source) {
    var tag = /<\/?([a-zA-Z][\w-]*)([^>]*)>/g;
    var m;
    while ((m = tag.exec(source))) {
      if (!SUPPORTED.test(m[1].toLowerCase())) {
        return true;
      }
      if (/\s(class|style|id)\s*=/i.test(m[2])) {
        return true;
      }
    }
    return false;
  }

  function button(label, text, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = text;
    b.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep the selection
    b.addEventListener('click', onClick);
    return b;
  }

  function separator() {
    var s = document.createElement('span');
    s.className = 'sep';
    s.setAttribute('aria-hidden', 'true');
    return s;
  }

  function setup(root) {
    if (root.getAttribute('data-html-editor') === 'ready') {
      return;
    }
    root.setAttribute('data-html-editor', 'ready');
    var source = root.querySelector('textarea');
    var labels = JSON.parse(root.getAttribute('data-labels') || '{}');
    var area = document.createElement('div');
    area.className = 'html-editor-area cms';
    area.contentEditable = 'true';
    area.setAttribute('role', 'textbox');
    area.setAttribute('aria-multiline', 'true');
    if (source.id) {
      var label = root.querySelector('label[for="' + source.id + '"]');
      if (label) {
        label.id = label.id || source.id + '-label';
        area.setAttribute('aria-labelledby', label.id);
      }
    }
    var toolbar = document.createElement('div');
    toolbar.className = 'html-editor-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', labels.toolbar || 'Formatting');
    var notice = document.createElement('p');
    notice.className = 'html-editor-notice';
    notice.setAttribute('role', 'status');
    var visual = false;
    var dirty = false; // edited in the visual editor since it was opened
    var visualOnly = [];

    function sync() {
      if (visual && dirty) {
        source.value = area.innerHTML;
      }
    }

    function exec(command, value) {
      area.focus();
      document.execCommand(command, false, value);
      dirty = true;
      sync();
    }

    var block = document.createElement('select');
    block.title = labels['block-type'] || '';
    block.setAttribute('aria-label', labels['block-type'] || '');
    [['p', 'paragraph'], ['h2', 'heading-2'], ['h3', 'heading-3'], ['h4', 'heading-4'], ['blockquote', 'blockquote']]
      .forEach(function (o) {
        var option = document.createElement('option');
        option.value = o[0];
        option.textContent = labels[o[1]] || o[0];
        block.appendChild(option);
      });
    block.addEventListener('change', function () { exec('formatBlock', '<' + block.value + '>'); });

    visualOnly.push(block,
      separator(),
      button(labels.bold, '<b>B</b>', function () { exec('bold'); }),
      button(labels.italic, '<i>I</i>', function () { exec('italic'); }),
      button(labels.underline, '<u>U</u>', function () { exec('underline'); }),
      button(labels.strike, '<s>S</s>', function () { exec('strikeThrough'); }),
      separator(),
      button(labels['bullet-list'], '&#8226;&#8801;', function () { exec('insertUnorderedList'); }),
      button(labels['ordered-list'], '1.&#8801;', function () { exec('insertOrderedList'); }),
      separator(),
      button(labels.link, '&#128279;', function () {
        var url = window.prompt(labels['link-prompt'] || 'URL', '');
        if (url === null) {
          return;
        }
        exec(url.trim() ? 'createLink' : 'unlink', url.trim() || undefined);
      }),
      button(labels.unlink, '&#10799;&#128279;', function () { exec('unlink'); }),
      button(labels.image, '&#128444;', function () {
        var url = window.prompt(labels['image-prompt'] || 'URL', 'https://');
        if (!url || !url.trim() || url.trim() === 'https://') {
          return;
        }
        var alt = window.prompt(labels['image-alt-prompt'] || 'alt', '') || '';
        var img = document.createElement('img');
        img.src = url.trim();
        img.alt = alt;
        exec('insertHTML', img.outerHTML);
      }),
      button(labels.rule, '&#8213;', function () { exec('insertHorizontalRule'); }),
      button(labels.clear, 'T&#824;', function () { exec('removeFormat'); }),
      separator(),
      button(labels.undo, '&#8630;', function () { exec('undo'); }),
      button(labels.redo, '&#8631;', function () { exec('redo'); }));
    visualOnly.forEach(function (el) { toolbar.appendChild(el); });

    var mode = button(labels.source || 'HTML', labels.source || 'HTML', function () {
      if (visual) {
        showSource();
        source.focus();
      } else {
        if (unsupported(source.value) && !window.confirm(labels['confirm-lossy'] || '')) {
          return;
        }
        showVisual();
        area.focus();
      }
    });
    mode.className = 'mode';
    toolbar.appendChild(mode);

    function setMode(text) {
      mode.textContent = text;
      mode.title = text;
      mode.setAttribute('aria-label', text);
    }

    function showVisual() {
      area.innerHTML = source.value;
      visual = true;
      dirty = false;
      area.hidden = false;
      source.hidden = true;
      notice.hidden = true;
      notice.textContent = '';
      setMode(labels.source || 'HTML');
      visualOnly.forEach(function (el) { el.hidden = false; });
    }

    function showSource() {
      sync();
      visual = false;
      area.hidden = true;
      source.hidden = false;
      setMode(labels.visual || 'Visual');
      visualOnly.forEach(function (el) { el.hidden = true; });
    }

    area.addEventListener('input', function () { dirty = true; sync(); });
    area.addEventListener('blur', sync);
    root.classList.add('js');
    source.parentNode.insertBefore(toolbar, source);
    source.parentNode.insertBefore(area, source);
    source.parentNode.insertBefore(notice, toolbar);
    if (source.form) {
      source.form.addEventListener('submit', sync);
    }
    document.execCommand('defaultParagraphSeparator', false, 'p');
    if (unsupported(source.value)) {
      showSource();
      notice.hidden = false;
      notice.textContent = labels['source-only'] || '';
    } else {
      showVisual();
    }
  }

  function init() {
    var roots = document.querySelectorAll('[data-html-editor]');
    for (var i = 0; i < roots.length; i += 1) {
      setup(roots[i]);
    }
  }

  document.addEventListener('plain:load', init);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}());
