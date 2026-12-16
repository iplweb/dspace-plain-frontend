// iplweb-portal nav.search false: the magnifier before the login menu
// (a[data-quick-search-open], a link to /search without JavaScript) opens the
// header's search box under the header and puts the focus in it; "/" does the
// same (qs-loader.js clicks the magnifier). The box closes when the focus
// leaves it; Escape (twice, with results open) brings the focus back to the
// magnifier.
(() => {
  const OPEN = 'data-portal-search-open';
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((doc) => {
    for (const toggle of doc.querySelectorAll('[data-quick-search-open]')) {
      toggle.setAttribute('role', 'button');
      toggle.setAttribute('aria-expanded', 'false');
    }
  });
  const parts = (el) => {
    const header = el.closest('.site-header');
    const form = header?.querySelector('form.quick-search');
    return { header, form, input: form?.querySelector('input[type="search"]'), toggle: header?.querySelector('[data-quick-search-open]') };
  };
  const setOpen = ({ header, toggle }, open) => {
    header.toggleAttribute(OPEN, open);
    toggle?.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-quick-search-open]');
    if (!toggle || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) {
      return;
    }
    const p = parts(toggle);
    if (!p.input) {
      return; // no header search box: the link goes to /search
    }
    event.preventDefault();
    if (p.header.hasAttribute(OPEN)) {
      setOpen(p, false);
      toggle.focus();
      return;
    }
    setOpen(p, true);
    p.input.qsBack = toggle;
    p.input.focus();
    p.input.select();
  });
  // the focus stays in the box while the mouse presses the magnifier: its click closes it
  document.addEventListener('mousedown', (event) => {
    if (event.button === 0 && event.target.closest('.site-header[' + OPEN + '] [data-quick-search-open]')) {
      event.preventDefault();
    }
  });
  document.addEventListener('focusout', (event) => {
    const form = event.target.closest?.('.site-header[' + OPEN + '] form.quick-search');
    if (!form || form.contains(event.relatedTarget)) {
      return;
    }
    setOpen(parts(form), false);
  });
})();
