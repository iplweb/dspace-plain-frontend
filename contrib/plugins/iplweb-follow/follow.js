// dspace-iplweb follow menu (contrib/plugins/iplweb-follow): progressive enhancement
// of the server-made <details> menu. "Copy RSS feed address" copies with the
// Clipboard API; when that is not possible, the address is shown selected in a
// field (without JavaScript the field is always there). Escape and a click
// outside close the menu. A port of follow-button.component.ts / copyToClipboard.
(function () {
  'use strict';

  // errors writeText() rejects with when copying is not allowed
  var COPY_REFUSED = ['NotAllowedError', 'SecurityError', 'InvalidStateError'];

  function copyText(text) {
    var clipboard = window.navigator && window.navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== 'function') {
      return Promise.resolve(false);
    }
    return clipboard.writeText(text).then(function () { return true; }, function (error) {
      if (error && COPY_REFUSED.indexOf(error.name) >= 0) {
        return false;
      }
      // an unexpected failure: logged, and the address is still offered to copy by hand
      console.error('iplweb-follow: copying the feed address failed', error);
      return false;
    });
  }

  /** Opens the menu to the right when the button sits in the left half (title row wrapped). */
  function place(details, panel) {
    var box = details.querySelector('summary').getBoundingClientRect();
    panel.classList.toggle('is-left', box.left + box.width / 2 < window.innerWidth / 2);
  }

  function toast(text) {
    var box = document.createElement('div');
    box.className = 'iplweb-follow-toast';
    box.setAttribute('role', 'status');
    box.textContent = text;
    document.body.appendChild(box);
    setTimeout(function () { box.remove(); }, 3000);
  }

  function setup(menu) {
    menu.addEventListener('toggle', function () {
      if (menu.open) {
        place(menu, menu.querySelector('.iplweb-follow-menu'));
      }
    });
    var copy = menu.querySelector('[data-follow-copy]');
    if (!copy) {
      return; // no feed (the OpenSearch service is off)
    }
    var manual = menu.querySelector('[data-follow-manual]');
    var field = menu.querySelector('[data-follow-url]');
    var status = menu.querySelector('[data-follow-status]');
    copy.hidden = false;
    manual.hidden = true;
    menu.addEventListener('toggle', function () {
      if (!menu.open) {
        manual.hidden = true;
        status.textContent = '';
      }
    });
    copy.addEventListener('click', function () {
      copyText(field.value).then(function (copied) {
        if (copied) {
          menu.open = false;
          menu.querySelector('summary').focus();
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

  document.addEventListener('keydown', function (event) {
    var open = document.querySelector('details[data-iplweb-follow][open]');
    if (event.key === 'Escape' && open) {
      open.open = false;
      open.querySelector('summary').focus();
    }
  });
  document.addEventListener('click', function (event) {
    var open = document.querySelectorAll('details[data-iplweb-follow][open]');
    for (var i = 0; i < open.length; i += 1) {
      if (!open[i].contains(event.target)) {
        open[i].open = false;
      }
    }
  });

  var onPage = (window.plain && window.plain.onPage) || function (fn) { fn(document); };
  onPage(function (root) {
    var menus = root.querySelectorAll('details[data-iplweb-follow]');
    for (var i = 0; i < menus.length; i += 1) {
      setup(menus[i]);
    }
  });
}());
