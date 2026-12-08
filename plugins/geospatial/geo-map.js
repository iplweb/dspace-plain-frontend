// Draws the maps of the geospatial plugin (plugins/geospatial/map.mjs) with
// Leaflet and Leaflet.markercluster (vendored, loaded before this script),
// as dspace-angular 10.1's GeospatialMapComponent: tiles from the configured
// provider, clustered markers, bounding boxes as rectangles, the view fitted
// to the data with Leaflet's defaults (fitBounds without options: a single
// point at the tiles' maximum zoom, 18), a tooltip on the default centre
// when a browse or search map has nothing to show.
// The server-rendered list of places stays under the map; when the map
// cannot be drawn the error is logged and a notice is shown above the list.
(function () {
  'use strict';

  // dspace-angular: zoom 11 on the default centre, tiles zoom 1-18, no grey
  // band above/below the world, wrap around horizontally
  var MAP_OPTIONS = { zoom: 11, worldCopyJump: true, maxBoundsViscosity: 1.0, maxBounds: [[-85, -Infinity], [85, Infinity]] };
  var BOX_STYLE = { color: '#5574BB', weight: 2, fill: false };

  var maps = []; // drawn on this page, removed when instant navigation replaces it

  function textElement(lines) {
    var el = document.createElement('span');
    lines.forEach(function (line, i) {
      if (i) {
        el.appendChild(document.createElement('br'));
      }
      el.appendChild(document.createTextNode(line));
    });
    return el;
  }

  function markerIcon(icons) {
    // Leaflet's default marker, with URLs from the server (L.Icon.Default
    // guesses its image path from the stylesheet URL, which is wrong here)
    return L.icon({
      iconUrl: icons.icon, iconRetinaUrl: icons.icon2x, shadowUrl: icons.shadow,
      iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34], tooltipAnchor: [16, -28], shadowSize: [41, 41],
    });
  }

  function draw(container, data) {
    var canvas = document.createElement('div');
    canvas.className = 'geo-map-canvas';
    canvas.setAttribute('role', 'region');
    canvas.setAttribute('aria-label', data.label);
    container.insertBefore(canvas, container.firstChild);

    var map = L.map(canvas, Object.assign({ center: data.centre }, MAP_OPTIONS));
    maps.push(map);
    L.tileLayer(data.tiles.url, { maxZoom: 18, minZoom: 1, attribution: data.tiles.attribution }).addTo(map);

    var icon = markerIcon(data.icons);
    var group = L.markerClusterGroup ? L.markerClusterGroup() : L.featureGroup();
    data.points.forEach(function (p) {
      var marker = L.marker([p.lat, p.lng], { icon: icon, title: p.tip ? p.tip.join(' ') : '' });
      if (p.tip) {
        marker.bindTooltip(textElement(p.tip), { permanent: false, direction: 'top' });
      }
      if (p.href) {
        // browse: a search filtered by the point; search: the item page
        marker.on('click', function () {
          window.location.href = p.href;
        });
      }
      group.addLayer(marker);
    });
    map.addLayer(group);
    data.boxes.forEach(function (bounds) {
      map.addLayer(L.rectangle(bounds, BOX_STYLE));
    });

    if (!data.fit.length) {
      // an item field with nothing to fit stays on the default centre at
      // zoom 11 (Angular's fitBounds fails there); browse and search zoom out
      if (data.layout === 'item') {
        return;
      }
      map.setZoom(1);
      if (data.empty) {
        L.marker(data.centre, { icon: icon, opacity: 0, interactive: false, keyboard: false })
          .bindTooltip(textElement([data.empty]), { permanent: true, direction: 'top', className: 'geo-map-empty' })
          .addTo(map);
      }
      return;
    }
    map.invalidateSize(true);
    map.fitBounds(L.latLngBounds(data.fit));
  }

  function showFailure(container, data) {
    var note = document.createElement('p');
    note.className = 'notice geo-map-failed';
    note.textContent = data.failed;
    container.insertBefore(note, container.firstChild);
  }

  function init(container) {
    var data = JSON.parse(container.getAttribute('data-geo-map'));
    if (typeof L === 'undefined') {
      console.error('geospatial map: Leaflet did not load');
      showFailure(container, data);
      return;
    }
    try {
      draw(container, data);
    } catch (error) {
      // the list of places under the map still works; say the map is missing
      console.error('geospatial map: drawing failed', error);
      var canvas = container.querySelector('.geo-map-canvas');
      if (canvas) {
        canvas.remove();
      }
      showFailure(container, data);
    }
  }

  var onPage = (window.plain && window.plain.onPage) || function (fn) { fn(document); };
  onPage(function (root) {
    var before = maps.length;
    root.querySelectorAll('[data-geo-map]').forEach(init);
    var drawn = maps.slice(before);
    return function () {
      drawn.forEach(function (map) {
        map.remove();
        maps.splice(maps.indexOf(map), 1);
      });
    };
  });
}());
