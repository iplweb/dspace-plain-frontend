// Cookie consent notice, settings dialog and analytics (plugins/cookies), as
// dspace-angular's Orejime. The page carries the configuration on
// #cookie-consent; the choice comes from the server (data-consent, logged-in
// pages) or from the orejime-anonymous cookie (data-cookie, anonymous pages,
// which are cached for everybody).
//   - notice: until every app has a stored choice (Orejime's "confirmed"),
//     with "changes since your last visit" when an app is new since;
//   - "That's ok" / "Decline" and the settings save in place: the same form
//     posted with fetch, the server answers JSON and sets the cookie; when
//     that fails the form is posted as without JavaScript;
//   - "Customize" and the footer link open the settings (/info/cookies) in a
//     dialog over the page (Orejime's modal);
//   - Google Analytics / Matomo: started only when accepted, once per page
//     (as dspace-angular's GoogleAnalyticsService and MatomoService); their
//     cookies removed when not;
//   - Matomo: downloads carry the visitor id (?trackerId=, as Angular's
//     bitstream download page), so the backend can link them to the visit.
(function () {
  var box = document.getElementById('cookie-consent');
  if (!box) {
    return;
  }
  var data = box.dataset;
  var apps = (data.apps || '').split(' ').filter(Boolean);
  var started = {};

  function readCookie(name) {
    var parts = document.cookie ? document.cookie.split('; ') : [];
    for (var i = 0; i < parts.length; i += 1) {
      var eq = parts[i].indexOf('=');
      if (parts[i].slice(0, eq) === name) {
        return parts[i].slice(eq + 1);
      }
    }
    return null;
  }

  // Orejime's parseCookie: URI-decoded JSON (the server's data-consent is plain JSON)
  function parse(text, encoded) {
    if (!text) {
      return null;
    }
    var value;
    try {
      value = JSON.parse(encoded ? decodeURIComponent(text) : text);
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof URIError) {
        return null; // unreadable: as if no choice had been made
      }
      throw error;
    }
    return value && typeof value === 'object' ? value : null;
  }

  var consent = data.cookie ? parse(readCookie(data.cookie), true) : parse(data.consent, false);
  var allowed = function (name) { return Boolean(consent && consent[name] === true); };

  // Orejime's isNoticeVisible: not confirmed (no cookie) or changed (an app without a choice)
  function showNotice() {
    var undecided = apps.filter(function (name) { return !consent || typeof consent[name] !== 'boolean'; });
    box.hidden = undecided.length === 0;
    box.querySelector('.cookie-consent-update').hidden = !(undecided.length && consent && Object.keys(consent).length);
  }

  // Orejime deletes the cookies of apps that are off, on this host and its parent domains
  function removeCookies(pattern) {
    var host = location.hostname.split('.');
    var domains = [''];
    for (var i = 0; i < host.length - 1; i += 1) {
      domains.push('; Domain=.' + host.slice(i).join('.'));
    }
    (document.cookie ? document.cookie.split('; ') : []).forEach(function (part) {
      var name = part.slice(0, part.indexOf('='));
      if (pattern.test(name)) {
        domains.forEach(function (domain) {
          document.cookie = name + '=; Max-Age=0; Path=/' + domain;
        });
      }
    });
  }

  function addScript(src) {
    var script = document.createElement('script');
    script.async = true;
    script.src = src;
    document.body.appendChild(script);
  }

  // GoogleAnalyticsService.addTrackingIdToPage
  function startGoogle() {
    if (data.ga.indexOf('G-') === 0) {
      addScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(data.ga));
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', data.ga);
    } else {
      window.GoogleAnalyticsObject = 'ga';
      window.ga = window.ga || function () { (window.ga.q = window.ga.q || []).push(arguments); };
      window.ga.l = Date.now();
      addScript('https://www.google-analytics.com/analytics.js');
      window.ga('create', data.ga, 'auto');
      window.ga('send', 'pageview');
    }
  }

  // MatomoService.init (ngx-matomo-client: setTrackerUrl <url>matomo.php,
  // setSiteId, a page view, link tracking); consent as its changeMatomoConsent
  function startMatomo() {
    var paq = window._paq = window._paq || [];
    paq.push(['setTrackerUrl', data.matomoUrl + 'matomo.php']);
    paq.push(['setSiteId', data.matomoSite]);
    paq.push(['requireConsent']);
    paq.push(['setConsentGiven']);
    paq.push(['trackPageView']);
    paq.push(['enableLinkTracking']);
    addScript(data.matomoUrl + 'matomo.js');
    document.addEventListener('click', function (event) {
      var link = event.target.closest && event.target.closest('a[href*="/bitstreams/"]');
      if (!link || !allowed('matomo') || !/\/bitstreams\/[0-9a-f-]{36}\/download$/i.test(link.pathname) || !window.Matomo) {
        return;
      }
      var id = window.Matomo.getAsyncTracker().getVisitorId();
      if (id) {
        var url = new URL(link.href);
        url.searchParams.set('trackerId', id);
        link.href = url.href;
      }
    });
  }

  // Orejime's applyConsents: an app starts once when allowed; when not, its
  // cookies go (and a tracker already running in this page is told to stop)
  function apply() {
    var gaOff = 'ga-disable-' + data.ga;
    if (data.ga && allowed('google-analytics')) {
      if (started.ga) {
        window[gaOff] = false;
      } else {
        started.ga = true;
        startGoogle();
      }
    } else if (data.ga) {
      if (started.ga) {
        window[gaOff] = true; // Google's opt-out switch
      }
      removeCookies(/^(_ga.*|_gid|_gat.*)$/);
    }
    if (data.matomoUrl && allowed('matomo')) {
      if (started.matomo) {
        window._paq.push(['setConsentGiven']);
      } else {
        started.matomo = true;
        startMatomo();
      }
    } else if (data.matomoUrl) {
      if (started.matomo) {
        window._paq.push(['forgetConsentGiven']);
      }
      removeCookies(/^(_pk_.*|mtm_.*|MATOMO_.*|dsMatomo)$/);
    }
  }

  // Posts a consent form with fetch; the server sets the cookie and answers { consent }
  function save(form, submitter) {
    var url = form.getAttribute('action'); // form.action is the button named "action"
    var body = new URLSearchParams(new FormData(form));
    body.set('action', submitter && submitter.value ? submitter.value : 'save');
    return fetch(url, {
      method: 'POST', body: body, credentials: 'same-origin', headers: { Accept: 'application/json' },
    }).then(function (response) {
      if (!response.ok) {
        throw new Error('POST ' + url + ': HTTP ' + response.status);
      }
      return response.json();
    }).then(function (answer) {
      consent = answer.consent;
      showNotice();
      apply();
    });
  }

  // Saves a form in place; when that fails, posts it as the browser would
  function saveInPlace(form, done) {
    form.addEventListener('submit', function (event) {
      if (form.dataset.native) {
        return;
      }
      event.preventDefault();
      var submitter = event.submitter;
      save(form, submitter).then(done, function (error) {
        console.error('cookie consent: could not save in place, posting the form', error);
        form.dataset.native = 'true';
        form.requestSubmit(submitter);
      });
    });
  }

  // Orejime's consent modal: the settings page's #cookie-settings in a dialog
  function openSettings(url) {
    fetch(url, { credentials: 'same-origin' }).then(function (response) {
      if (!response.ok) {
        throw new Error('GET ' + url + ': HTTP ' + response.status);
      }
      return response.text();
    }).then(function (text) {
      var content = new DOMParser().parseFromString(text, 'text/html').getElementById('cookie-settings');
      if (!content) {
        throw new Error('GET ' + url + ': no #cookie-settings');
      }
      var dialog = document.createElement('dialog');
      dialog.className = 'cookie-dialog';
      dialog.setAttribute('aria-labelledby', 'cookie-settings-title');
      var close = document.createElement('button');
      close.type = 'button';
      close.className = 'cookie-dialog-close';
      close.title = data.close;
      close.setAttribute('aria-label', data.close);
      close.textContent = '×';
      close.addEventListener('click', function () { dialog.close(); });
      dialog.appendChild(close);
      dialog.appendChild(document.importNode(content, true));
      dialog.addEventListener('close', function () { dialog.remove(); });
      document.body.appendChild(dialog);
      var form = dialog.querySelector('form');
      // Orejime's "Accept all" / "Decline all" switch the optional apps; Save stores them
      dialog.querySelectorAll('[data-toggle]').forEach(function (button) {
        button.addEventListener('click', function (event) {
          event.preventDefault();
          form.querySelectorAll('input[name="app"]:not([disabled])').forEach(function (input) {
            input.checked = button.dataset.toggle === 'true';
          });
        });
      });
      saveInPlace(form, function () { dialog.close(); });
      dialog.showModal();
    }).catch(function (error) {
      console.error('cookie consent: could not open the settings, going to the page', error);
      location.href = url;
    });
  }

  // "Customize" in the notice and the footer's "Cookie settings" (plain clicks only)
  document.addEventListener('click', function (event) {
    var link = event.target.closest && event.target.closest('a[href]');
    if (!link || link.pathname !== data.settings || event.defaultPrevented || event.button !== 0
      || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    openSettings(link.href);
  });

  saveInPlace(box.querySelector('form'), function () {});
  showNotice();
  apply();
}());
