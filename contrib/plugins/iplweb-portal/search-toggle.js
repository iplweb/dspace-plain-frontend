// iplweb-portal nav.search false: the magnifier before the login menu
// (a[data-quick-search-open], a link to /search without JavaScript) opens the
// header's search box in a panel under the header, with the focus in it; "/"
// does the same, and below 768 px it presses the phone header's search button.
// The box closes when the focus leaves it; Escape (twice, with results open)
// brings the focus back to the magnifier. The open box says what to do, and on
// a computer (a mouse or a touchpad) that "/" opens it from any page.
(() => {
  const OPEN = 'data-portal-search-open';
  const DESKTOP = matchMedia('(hover: hover) and (pointer: fine)');
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((doc) => {
    for (const toggle of doc.querySelectorAll('[data-quick-search-open]')) {
      toggle.setAttribute('role', 'button');
      toggle.setAttribute('aria-expanded', 'false');
    }
  });
  const shown = (el) => el && el.isConnected && !el.disabled && el.offsetParent !== null;
  const parts = (el) => {
    const header = el.closest('.site-header');
    const form = header?.querySelector('form.quick-search');
    return { header, form, input: form?.querySelector('input[type="search"]'), toggle: header?.querySelector('[data-quick-search-open]') };
  };
  const setOpen = ({ header, input, toggle }, open) => {
    header.toggleAttribute(OPEN, open);
    toggle?.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!input || !toggle) {
      return;
    }
    if (open) {
      input.dataset.portalPlaceholder ??= input.placeholder;
      input.placeholder = (DESKTOP.matches && toggle.dataset.placeholderKeys) || toggle.dataset.placeholder || input.placeholder;
    } else if (input.dataset.portalPlaceholder !== undefined) {
      input.placeholder = input.dataset.portalPlaceholder;
    }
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
    if (event.button === 0 && event.target.closest(`.site-header[${OPEN}] [data-quick-search-open]`)) {
      event.preventDefault();
    }
  });
  document.addEventListener('focusout', (event) => {
    const form = event.target.closest?.(`.site-header[${OPEN}] form.quick-search`);
    if (!form || form.contains(event.relatedTarget)) {
      return;
    }
    setOpen(parts(form), false);
  });
  // "/" with no search field shown (the quick-search loader focuses a shown one):
  // the magnifier, or the phone header's search button
  document.addEventListener('keydown', (event) => {
    const t = event.target;
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || event.isComposing) {
      return;
    }
    if (t.isContentEditable || t.closest?.('input, textarea, select, [contenteditable], [role=dialog], .cm-editor')) {
      return;
    }
    if (shown(document.querySelector('input[data-quick-search=page]')) || shown(document.querySelector('.site-header .quick-search input[type="search"]'))) {
      return;
    }
    const opener = [...document.querySelectorAll('[data-quick-search-open], [data-portal-phone-search]')].find(shown);
    if (opener) {
      event.preventDefault();
      opener.click();
    }
  });
})();
