// Zoom and pan for the statistics maps (map.mjs, data-stat-zoom): the + − ⤢
// buttons, ctrl (⌘) + mouse wheel and a double click zoom at the pointer,
// dragging pans a zoomed map, two fingers pinch and pan on a touch screen (one
// finger still scrolls the page until the map is zoomed). The plain wheel keeps
// scrolling the page and shows a hint instead. It changes each map's viewBox;
// lines, the cities' dots and the place names keep their size on the screen
// (stroke-width, r, font-size), the OpenStreetMap layer of Poland (counties,
// names) shows from zoom 2 (data-zoomed, statistics.css). Delegated from the
// document, set up on first use: works for pages swapped in by instant
// navigation too. Without the script the maps are as drawn, whole.
(() => {
  const MAX = 16;
  const state = new WeakMap();

  const setup = (svg) => {
    let s = state.get(svg);
    if (!s) {
      const [x, y, w, h] = svg.getAttribute('viewBox').split(/[\s,]+/).map(Number);
      s = { base: { x, y, w, h }, box: { x, y, w, h }, stroke: Number(svg.getAttribute('stroke-width')) || 1, pointers: new Map() };
      state.set(svg, s);
    }
    return s;
  };

  // the screen pixels of one map unit, at full view
  const scaleOf = (svg, s) => {
    const r = svg.getBoundingClientRect();
    return Math.min(r.width / s.base.w, r.height / s.base.h) || 1;
  };

  const apply = (svg, s) => {
    const z = s.base.w / s.box.w;
    svg.setAttribute('viewBox', `${s.box.x} ${s.box.y} ${s.box.w} ${s.box.h}`);
    svg.setAttribute('stroke-width', String(s.stroke / z));
    // map units per screen pixel now: place names of 12 px
    const unit = 1 / (scaleOf(svg, s) * z);
    svg.style.setProperty('--stat-unit', String(unit));
    const shrink = Math.sqrt(z);
    for (const c of svg.querySelectorAll('circle[data-r]')) {
      c.setAttribute('r', (Number(c.dataset.r) / shrink).toFixed(2));
    }
    svg.dataset.zoomed = z >= 4 ? '4' : z >= 1.8 ? '2' : '1';
    svg.classList.toggle('stat-zoomable', z > 1.01);
  };

  // zoom by factor k around the map point under (cx, cy) on the screen
  const zoomAt = (svg, k, cx, cy) => {
    const s = setup(svg);
    const z = s.base.w / s.box.w;
    const nz = Math.min(MAX, Math.max(1, z * k));
    const r = svg.getBoundingClientRect();
    const scale = Math.min(r.width / s.box.w, r.height / s.box.h);
    // the drawing is centred in the svg box (preserveAspectRatio meet)
    const ox = r.left + (r.width - s.box.w * scale) / 2;
    const oy = r.top + (r.height - s.box.h * scale) / 2;
    const px = s.box.x + (cx - ox) / scale;
    const py = s.box.y + (cy - oy) / scale;
    const w = s.base.w / nz;
    const h = s.base.h / nz;
    s.box = { x: px - ((px - s.box.x) * w) / s.box.w, y: py - ((py - s.box.y) * h) / s.box.h, w, h };
    clamp(s);
    apply(svg, s);
  };

  const clamp = (s) => {
    s.box.x = Math.min(Math.max(s.box.x, s.base.x), s.base.x + s.base.w - s.box.w);
    s.box.y = Math.min(Math.max(s.box.y, s.base.y), s.base.y + s.base.h - s.box.h);
  };

  const panBy = (svg, dx, dy) => {
    const s = setup(svg);
    const r = svg.getBoundingClientRect();
    const scale = Math.min(r.width / s.box.w, r.height / s.box.h);
    s.box.x -= dx / scale;
    s.box.y -= dy / scale;
    clamp(s);
    apply(svg, s);
  };

  const mapOf = (el) => {
    const fig = el instanceof Element ? el.closest('[data-stat-zoom] .stat-map, .stat-map[data-stat-zoom]') : null;
    return fig ? { fig, svg: fig.querySelector(':scope > svg') } : null;
  };

  const show = (root) => {
    for (const z of root.querySelectorAll('[data-stat-zoom] .stat-zoom, .stat-map[data-stat-zoom] .stat-zoom')) {
      z.hidden = false;
    }
  };
  show(document);
  document.addEventListener('plain:load', (e) => show(e.target instanceof Element ? e.target : document));

  document.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('[data-zoom]') : null;
    const m = b && mapOf(b);
    if (!m?.svg) {
      return;
    }
    const r = m.svg.getBoundingClientRect();
    const kind = b.dataset.zoom;
    if (kind === 'reset') {
      const s = setup(m.svg);
      s.box = { ...s.base };
      apply(m.svg, s);
    } else {
      zoomAt(m.svg, kind === 'in' ? 2 : 0.5, r.left + r.width / 2, r.top + r.height / 2);
    }
  });

  document.addEventListener('dblclick', (e) => {
    const m = mapOf(e.target);
    if (m?.svg && m.svg.contains(e.target)) {
      e.preventDefault();
      zoomAt(m.svg, e.shiftKey ? 0.5 : 2, e.clientX, e.clientY);
    }
  });

  let hintTimer = 0;
  document.addEventListener('wheel', (e) => {
    const m = mapOf(e.target);
    if (!m?.svg || !m.svg.contains(e.target)) {
      return;
    }
    if (!e.ctrlKey && !e.metaKey) {
      const hint = m.fig.querySelector('.stat-zoom-hint');
      if (hint) {
        hint.hidden = false;
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => { hint.hidden = true; }, 1500);
      }
      return;
    }
    e.preventDefault();
    zoomAt(m.svg, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.002)), e.clientX, e.clientY);
  }, { passive: false });

  // dragging (mouse, pen, one finger on a zoomed map) and pinching (two fingers)
  document.addEventListener('pointerdown', (e) => {
    const m = mapOf(e.target);
    if (!m?.svg || !m.svg.contains(e.target) || (e.pointerType === 'mouse' && e.button !== 0)) {
      return;
    }
    const s = setup(m.svg);
    s.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    s.moved = false;
    m.svg.setPointerCapture?.(e.pointerId);
  });
  document.addEventListener('pointermove', (e) => {
    const m = mapOf(e.target);
    const svg = m?.svg;
    const s = svg && state.get(svg);
    const last = s?.pointers.get(e.pointerId);
    if (!last) {
      return;
    }
    if (s.pointers.size === 2) {
      const [a, b] = [...s.pointers.values()];
      const other = a === last ? b : a;
      const before = Math.hypot(last.x - other.x, last.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (before > 0) {
        zoomAt(svg, after / before, (e.clientX + other.x) / 2, (e.clientY + other.y) / 2);
      }
    } else if (s.box.w < s.base.w - 1e-6) {
      panBy(svg, e.clientX - last.x, e.clientY - last.y);
      s.moved = true;
    }
    s.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  const up = (e) => {
    const m = mapOf(e.target);
    const s = m?.svg && state.get(m.svg);
    s?.pointers.delete(e.pointerId);
  };
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
  // the size of the names follows the page width
  window.addEventListener('resize', () => {
    for (const svg of document.querySelectorAll('[data-stat-zoom] .stat-map > svg, .stat-map[data-stat-zoom] > svg')) {
      const s = state.get(svg);
      if (s) {
        apply(svg, s);
      }
    }
  });
})();
