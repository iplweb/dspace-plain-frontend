// dspace-iplweb share button (contrib/plugins/iplweb-share): upgrades the server-made
// <details> menu. A port of share.model.ts / share-button.component.ts:
// - navigator.share available: the system share sheet; closing it does
//   nothing more, a refusal of the browser opens the menu instead;
// - otherwise the menu: "Copy link" (Clipboard API; when refused, the address
//   shown selected in a field, to copy by hand) and "Send by e-mail".
(function () {
  'use strict';

  // errors navigator.share() rejects with when the browser refuses (show the menu)
  var SHARE_REFUSED = ['NotAllowedError', 'InvalidStateError', 'DataError', 'TypeError', 'NotSupportedError'];
  // errors of the Clipboard API meaning "not allowed here"
  var CLIPBOARD_REFUSED = ['NotAllowedError', 'SecurityError', 'AbortError', 'DataError'];

  function canShareNatively(data) {
    var nav = window.navigator;
    if (!nav || typeof nav.share !== 'function') {
      return false;
    }
    return typeof nav.canShare !== 'function' || nav.canShare({ title: data.title, url: data.url });
  }

  function copyText(text) {
    var clipboard = window.navigator && window.navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== 'function') {
      return Promise.resolve(false);
    }
    return clipboard.writeText(text).then(function () { return true; }, function (error) {
      if (error && CLIPBOARD_REFUSED.indexOf(error.name) >= 0) {
        return false;
      }
      throw error;
    });
  }

  /** Opens the menu to the right when the button sits in the left half (title row wrapped). */
  function place(details, panel) {
    var box = details.querySelector('summary').getBoundingClientRect();
    panel.classList.toggle('is-left', box.left + box.width / 2 < window.innerWidth / 2);
  }

  function toast(text) {
    var box = document.createElement('div');
    box.className = 'iplweb-share-toast';
    box.setAttribute('role', 'status');
    box.textContent = text;
    document.body.appendChild(box);
    setTimeout(function () { box.remove(); }, 3000);
  }

  function setup(menu) {
    var summary = menu.querySelector('summary');
    var copy = menu.querySelector('[data-share-copy]');
    var manual = menu.querySelector('[data-share-manual]');
    var field = menu.querySelector('[data-share-url]');
    var status = menu.querySelector('[data-share-status]');
    var data = { title: menu.getAttribute('data-title') || document.title, url: menu.getAttribute('data-url') };
    copy.hidden = false;
    manual.hidden = true;

    summary.addEventListener('click', function (event) {
      if (menu.open || !canShareNatively(data)) {
        return; // the <details> toggles itself
      }
      event.preventDefault();
      window.navigator.share({ title: data.title, url: data.url }).catch(function (error) {
        if (error && error.name === 'AbortError') {
          return; // the visitor closed the sheet
        }
        if (error && SHARE_REFUSED.indexOf(error.name) >= 0) {
          menu.open = true;
          return;
        }
        throw error;
      });
    });

    menu.addEventListener('toggle', function () {
      if (menu.open) {
        place(menu, menu.querySelector('.iplweb-share-menu'));
      } else {
        manual.hidden = true;
        status.textContent = '';
      }
    });

    copy.addEventListener('click', function () {
      copyText(data.url).then(function (copied) {
        if (copied) {
          menu.open = false;
          summary.focus();
          toast(status.getAttribute('data-copied'));
          return;
        }
        manual.hidden = false;
        status.textContent = status.getAttribute('data-manual');
        field.focus();
        field.select();
      });
    });
    field.addEventListener('focus', function () { field.select(); });
  }

  // Escape and a click outside close an open menu (as Angular's dropdown).
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') {
      return;
    }
    var open = document.querySelector('details[data-iplweb-share][open]');
    if (open) {
      open.open = false;
      open.querySelector('summary').focus();
    }
  });
  document.addEventListener('click', function (event) {
    var open = document.querySelectorAll('details[data-iplweb-share][open]');
    for (var i = 0; i < open.length; i += 1) {
      if (!open[i].contains(event.target)) {
        open[i].open = false;
      }
    }
  });

  var onPage = (window.plain && window.plain.onPage) || function (fn) { fn(document); };
  onPage(function (root) {
    var menus = root.querySelectorAll('details[data-iplweb-share]');
    for (var i = 0; i < menus.length; i += 1) {
      setup(menus[i]);
    }
  });
}());
