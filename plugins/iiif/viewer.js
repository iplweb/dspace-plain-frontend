// The IIIF viewer on item pages (plugins/iiif): adds to the iframe address
// what only the browser knows, then shows the viewer, as dspace-angular
// 10.1's MiradorViewerComponent does in the browser:
// - notMobile=true when the window is at least "md" wide (768 px; Angular
//   hides the thumbnail navigation on XS/SM screens, not responsive to resizing),
// - query=<terms> for searchable items when the visitor came from a search
//   page of this site (getDSpaceQuery: the previous URL contains "/search").
// Without JavaScript the iframe stays hidden and the links in <noscript> show.
(function () {
  'use strict';

  function previousQuery() {
    if (!document.referrer) {
      return null;
    }
    var previous;
    try {
      previous = new URL(document.referrer);
    } catch (error) {
      if (error instanceof TypeError) {
        return null; // not a URL
      }
      throw error;
    }
    if (previous.origin !== location.origin || previous.pathname.indexOf('/search') === -1) {
      return null;
    }
    return previous.searchParams.get('query');
  }

  var viewers = document.querySelectorAll('[data-iiif-viewer]');
  for (var i = 0; i < viewers.length; i++) {
    var box = viewers[i];
    var frame = box.querySelector('iframe[data-src]');
    var url = new URL(frame.getAttribute('data-src'), location.href);
    if (box.hasAttribute('data-searchable')) {
      var query = previousQuery();
      if (query) {
        url.searchParams.set('query', query);
      }
    }
    if (window.matchMedia('(min-width: 768px)').matches) {
      url.searchParams.set('notMobile', 'true');
    }
    frame.src = url.pathname + url.search;
    box.hidden = false;
  }
}());
