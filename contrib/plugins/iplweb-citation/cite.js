// dspace-iplweb citation export (contrib/plugins/iplweb-citation): progressive
// enhancement of the "Cite" panel of item pages and of the citation page.
// The server formats; this script only
// - loads the preview of the chosen format into the panel (fetching
//   /items/<uuid>/cite?style=…&partial=1) instead of opening the citation page,
// - remembers the last format (localStorage dsIplwebCitationStyle, as
//   dspace-iplweb) and starts with it,
// - copies (formatted HTML + plain text where the browser allows, else plain
//   text, else the text shown selected to copy by hand), as copyCitation in
//   dspace-iplweb's citation.model.ts.
(function () {
  'use strict';

  var STORAGE_KEY = 'dsIplwebCitationStyle';
  // errors the Clipboard API rejects with when copying is not allowed
  var CLIPBOARD_REFUSED = ['NotAllowedError', 'SecurityError', 'DataError', 'NotSupportedError'];

  function storage() {
    try {
      return window.localStorage;
    } catch (error) {
      if (error instanceof DOMException) {
        return null; // storage blocked by the browser's privacy settings
      }
      throw error;
    }
  }

  function saved() {
    var s = storage();
    return s ? s.getItem(STORAGE_KEY) : null;
  }

  function save(key) {
    var s = storage();
    if (!s) {
      return;
    }
    try {
      s.setItem(STORAGE_KEY, key);
    } catch (error) {
      if (!(error instanceof DOMException)) {
        throw error;
      }
      // quota exceeded or storage blocked: the choice is not remembered
    }
  }

  function refused(error) {
    return Boolean(error && CLIPBOARD_REFUSED.indexOf(error.name) >= 0);
  }

  /** Resolves true when copied, false when the browser refused (copy by hand). */
  function copyCitation(text, html) {
    var clipboard = window.navigator && window.navigator.clipboard;
    function plain() {
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        return Promise.resolve(false);
      }
      return clipboard.writeText(text).then(function () { return true; }, function (error) {
        if (refused(error)) {
          return false;
        }
        throw error;
      });
    }
    if (html && clipboard && typeof clipboard.write === 'function' && typeof window.ClipboardItem === 'function') {
      return clipboard.write([new window.ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      })]).then(function () { return true; }, function (error) {
        if (!refused(error)) {
          throw error;
        }
        return plain(); // some browsers refuse text/html: plain text then
      });
    }
    return plain();
  }

  /** Opens the menu to the right when the button sits in the left half (title row wrapped). */
  function place(details, panel) {
    var box = details.querySelector('summary').getBoundingClientRect();
    panel.classList.toggle('is-left', box.left + box.width / 2 < window.innerWidth / 2);
  }

  function toast(text) {
    var box = document.createElement('div');
    box.className = 'iplweb-cite-toast';
    box.setAttribute('role', 'status');
    box.textContent = text;
    document.body.appendChild(box);
    setTimeout(function () { box.remove(); }, 3000);
  }

  /** Copy and download buttons of a result block (server-rendered or fetched). */
  function wireResult(block) {
    var copy = block.querySelector('[data-cite-copy]');
    var status = block.querySelector('[data-cite-status]');
    if (copy) {
      copy.hidden = false;
      copy.addEventListener('click', function () {
        var text = block.querySelector('[data-cite-text]').value;
        var formatted = block.querySelector('.iplweb-cite-formatted');
        var manual = block.querySelector('[data-cite-manual]');
        copyCitation(text, formatted ? formatted.innerHTML : null).then(function (copied) {
          if (copied) {
            manual.hidden = true;
            status.textContent = status.getAttribute('data-copied');
            toast(status.getAttribute('data-copied'));
            return;
          }
          manual.hidden = false;
          status.textContent = status.getAttribute('data-manual');
          var field = manual.querySelector('textarea');
          field.focus();
          field.select();
        });
      });
    }
    var download = block.querySelector('[data-cite-download]');
    if (download) {
      download.addEventListener('click', function () {
        status.textContent = status.getAttribute('data-downloaded');
      });
    }
  }

  /** Loads the preview of a format into a result block; the newest request wins. */
  function loader(uuid, result) {
    var generation = 0;
    return function load(key) {
      var mine = ++generation;
      result.setAttribute('aria-busy', 'true');
      if (!result.firstElementChild) {
        result.innerHTML = '<p class="iplweb-cite-loading"></p>';
        result.firstElementChild.textContent = result.getAttribute('data-loading') || '';
      }
      return fetch('/items/' + uuid + '/cite?style=' + encodeURIComponent(key) + '&partial=1', { credentials: 'same-origin' })
        .then(function (response) {
          if (!response.ok) {
            throw new Error('HTTP ' + response.status);
          }
          return response.text();
        })
        .then(function (text) {
          if (mine !== generation) {
            return;
          }
          result.innerHTML = text;
          result.removeAttribute('aria-busy');
          wireResult(result);
        }, function (error) {
          if (mine !== generation) {
            return;
          }
          result.removeAttribute('aria-busy');
          console.error('iplweb-citation: cannot load the citation', error);
          result.textContent = result.getAttribute('data-error') || '';
        });
    };
  }

  function offered(select, key) {
    return Boolean(key) && Boolean(select.querySelector('option[value="' + key.replace(/"/g, '') + '"]'));
  }

  var onPage = (window.plain && window.plain.onPage) || function (fn) { fn(document); };
  onPage(function (root) {
    // item pages: the panel
    var panels = root.querySelectorAll('details[data-iplweb-cite]');
    Array.prototype.forEach.call(panels, function (panel) {
      var uuid = panel.getAttribute('data-iplweb-cite');
      var select = panel.querySelector('[data-cite-format]');
      var result = panel.querySelector('[data-cite-result]');
      var load = loader(uuid, result);
      var loaded = false;
      panel.querySelector('[data-cite-show]').hidden = true;
      if (offered(select, saved())) {
        select.value = saved();
      }
      select.addEventListener('change', function () {
        save(select.value);
        load(select.value);
      });
      panel.querySelector('form').addEventListener('submit', function (event) {
        event.preventDefault();
        load(select.value);
      });
      panel.addEventListener('toggle', function () {
        if (panel.open) {
          place(panel, panel.querySelector('.iplweb-cite-panel'));
        }
        if (panel.open && !loaded) {
          loaded = true;
          load(select.value);
        }
      });
    });

    // the citation page
    var page = root.querySelector('[data-iplweb-cite-page]');
    if (page) {
      var select = page.querySelector('[data-cite-format]');
      var result = page.querySelector('[data-cite-result]');
      var load = loader(page.getAttribute('data-iplweb-cite-page'), result);
      page.querySelector('[data-cite-show]').hidden = true;
      wireResult(result);
      select.addEventListener('change', function () {
        save(select.value);
        load(select.value);
        var url = new URL(window.location.href);
        url.searchParams.set('style', select.value);
        window.history.replaceState(window.history.state, '', url); // keeps instant navigation's state
      });
      // no format in the address: the visitor's last one
      if (!page.getAttribute('data-style') && offered(select, saved()) && saved() !== select.value) {
        select.value = saved();
        load(select.value);
      }
    }
  });

  // Escape and a click outside close an open panel.
  document.addEventListener('keydown', function (event) {
    var open = document.querySelector('details[data-iplweb-cite][open]');
    if (event.key === 'Escape' && open) {
      open.open = false;
      open.querySelector('summary').focus();
    }
  });
  document.addEventListener('click', function (event) {
    var open = document.querySelectorAll('details[data-iplweb-cite][open]');
    for (var i = 0; i < open.length; i += 1) {
      if (!open[i].contains(event.target)) {
        open[i].open = false;
      }
    }
  });
}());
