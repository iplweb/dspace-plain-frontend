// Cookie consent notice and analytics (plugins/cookies). The page carries the
// configuration on #cookie-consent; the choice comes from the server
// (data-consent, logged-in pages) or from the orejime-anonymous cookie
// (data-cookie, anonymous pages, which are cached for everybody).
//   - no choice yet, or a new optional app since: show the notice;
//   - Google Analytics / Matomo: loaded only when accepted (as dspace-angular's
//     GoogleAnalyticsService and MatomoService), their cookies removed when not;
//   - Matomo: downloads carry the visitor id (?trackerId=, as Angular's
//     bitstream download page), so the backend can link them to the visit.
(function () {
  var box = document.getElementById('cookie-consent');
  if (!box) {
    return;
  }
  var data = box.dataset;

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
  var apps = (data.apps || '').split(' ').filter(Boolean);
  var undecided = apps.filter(function (name) { return !consent || typeof consent[name] !== 'boolean'; });
  if (undecided.length) {
    box.hidden = false;
    if (consent && Object.keys(consent).length) {
      box.querySelector('.cookie-consent-update').hidden = false; // Orejime's "changes since your last visit"
    }
  }
  var allowed = function (name) { return Boolean(consent && consent[name] === true); };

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
  if (data.ga && allowed('google-analytics')) {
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
  } else if (data.ga) {
    removeCookies(/^(_ga.*|_gid|_gat.*)$/);
  }

  // MatomoService.init (ngx-matomo-client: setTrackerUrl <url>matomo.php,
  // setSiteId, a page view, link tracking)
  if (data.matomoUrl && allowed('matomo')) {
    var paq = window._paq = window._paq || [];
    paq.push(['setTrackerUrl', data.matomoUrl + 'matomo.php']);
    paq.push(['setSiteId', data.matomoSite]);
    paq.push(['trackPageView']);
    paq.push(['enableLinkTracking']);
    addScript(data.matomoUrl + 'matomo.js');
    document.addEventListener('click', function (event) {
      var link = event.target.closest && event.target.closest('a[href*="/bitstreams/"]');
      if (!link || !/\/bitstreams\/[0-9a-f-]{36}\/download$/i.test(link.pathname) || !window.Matomo) {
        return;
      }
      var id = window.Matomo.getAsyncTracker().getVisitorId();
      if (id) {
        var url = new URL(link.href);
        url.searchParams.set('trackerId', id);
        link.href = url.href;
      }
    });
  } else if (data.matomoUrl) {
    removeCookies(/^(_pk_.*|mtm_.*|MATOMO_.*|dsMatomo)$/);
  }
}());
