// The Mirador configuration of the viewer page (/iiif/mirador/index.html),
// a port of dspace-angular 10.1 src/mirador-viewer/config.default.js: the same
// query parameters (manifest, searchable, query, multi, notMobile), views,
// panels and colours. Not included: Angular's share and download plugins
// (mirador-share-plugin, mirador-dl-plugin), which need a webpack build; the
// item page has its own download links.
//
// Differences: only manifests of this repository's REST API are opened
// (data-manifest-prefix on #mirador, from the server), so the page cannot
// be used to show other sites' manifests under this origin; and Mirador is
// not called as a function afterwards (Angular's "(Mirador.viewer(…))(manifest)"
// throws a TypeError once the viewer is up).
(function () {
  'use strict';

  var root = document.getElementById('mirador');
  var params = new URLSearchParams(location.search);
  var manifest = params.get('manifest');
  var searchOption = params.get('searchable');
  var query = params.get('query');
  var multi = params.get('multi');
  var notMobile = params.get('notMobile');
  var prefix = root.getAttribute('data-manifest-prefix') || '';

  if (!manifest || manifest.indexOf(prefix) !== 0) {
    root.textContent = root.getAttribute('data-no-manifest') || 'No IIIF manifest.';
    return;
  }

  var windowSettings = { manifestId: manifest };
  var sidebarPanel = 'info';
  var defaultView = 'single';
  var thumbNavigation = 'off';

  if (searchOption) {
    defaultView = 'book';
    sidebarPanel = 'search';
    if (notMobile) {
      thumbNavigation = 'far-right';
    }
    if (query !== 'null') {
      windowSettings.defaultSearchQuery = query;
    }
  } else if (multi && notMobile) {
    thumbNavigation = 'far-right';
  }

  window.Mirador.viewer({
    id: 'mirador',
    mainMenuSettings: { show: true },
    thumbnailNavigation: {
      defaultPosition: thumbNavigation,
      displaySettings: true,
      height: 120,
      width: 100,
    },
    themes: {
      light: {
        palette: {
          type: 'light',
          primary: { main: '#266883' },
          secondary: { main: '#b03727' },
          shades: { dark: '#eeeeee', main: '#ffffff', light: '#ffffff' },
          highlights: { primary: '#ffff00', secondary: '#00BFFF' },
          search: {
            default: { fillStyle: '#00BFFF', globalAlpha: 0.3 },
            hovered: { fillStyle: '#00FFFF', globalAlpha: 0.3 },
            selected: { fillStyle: '#ff0900', globalAlpha: 0.3 },
          },
        },
      },
      dark: {
        palette: {
          type: 'dark',
          primary: { main: '#2790b0' },
          secondary: { main: '#eeeeee' },
          highlights: { primary: '#ffff00', secondary: '#00BFFF' },
        },
      },
    },
    selectedTheme: 'light',
    data: [manifest],
    windows: [windowSettings],
    window: {
      allowClose: false,
      allowFullscreen: true,
      allowMaximize: false,
      defaultView: defaultView,
      sideBarOpen: notMobile,
      allowTopMenuButton: true,
      defaultSidebarPanelWidth: 230,
      switchCanvasOnSearch: true,
      views: [
        { key: 'single', behaviors: ['individuals'] },
        { key: 'book', behaviors: ['paged'] },
        { key: 'scroll', behaviors: ['continuous'] },
        { key: 'gallery' },
      ],
      panels: {
        info: true,
        attribution: false,
        canvas: true,
        search: searchOption,
        layers: false,
      },
      sideBarPanel: sidebarPanel,
    },
    workspace: {
      allowNewWindows: false,
      showZoomControls: true,
      type: 'mosaic',
    },
    workspaceControlPanel: { enabled: false },
  });
}());
