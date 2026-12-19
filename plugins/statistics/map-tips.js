// The statistics maps (map.mjs, data-stat-tips): the name and views of the
// place under the pointer (a voivodeship, a country, a city) in a label next
// to it, and the place outlined (statistics.css). The label is the shape's own
// <title>, moved into data-tip on first use so the browser's slow tooltip does
// not show as well. Delegated from the document: works for pages swapped in by
// instant navigation too. Without the script the <title> tooltips remain.
(() => {
  const PLACE = '[data-stat-tips] svg g, [data-stat-tips] .stat-city';
  let tip = null;
  let current = null;
  const label = (el) => {
    if (!el.dataset.tip) {
      const title = el.querySelector(':scope > title');
      if (!title) {
        return '';
      }
      el.dataset.tip = title.textContent;
      title.remove();
    }
    return el.dataset.tip;
  };
  const place = (x, y) => {
    const gap = 14;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const left = x + gap + w > window.innerWidth ? x - gap - w : x + gap;
    const top = y + gap + h > window.innerHeight ? y - gap - h : y + gap;
    tip.style.transform = `translate(${Math.max(0, left)}px, ${Math.max(0, top)}px)`;
  };
  const hide = () => {
    if (current) {
      current.classList.remove('stat-hover');
    }
    current = null;
    if (tip) {
      tip.hidden = true;
    }
  };
  document.addEventListener('pointerover', (e) => {
    const el = e.target instanceof Element ? e.target.closest(PLACE) : null;
    if (!el) {
      hide();
      return;
    }
    if (el === current) {
      return;
    }
    hide();
    const text = label(el);
    if (!text) {
      return;
    }
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'stat-tip';
      tip.setAttribute('aria-hidden', 'true'); // the tables are the accessible version
      document.body.append(tip);
    }
    current = el;
    el.classList.add('stat-hover');
    tip.textContent = text;
    tip.hidden = false;
    place(e.clientX, e.clientY);
  });
  document.addEventListener('pointermove', (e) => {
    if (current && tip) {
      place(e.clientX, e.clientY);
    }
  });
  document.addEventListener('scroll', hide, { passive: true });
  document.addEventListener('pointerleave', hide);
})();
