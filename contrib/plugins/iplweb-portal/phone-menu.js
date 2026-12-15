// iplweb-portal nav.phone "menu": the phone header's menu button is a
// <details> (it opens and closes without JavaScript, portal.css shows the
// panel with :has). This adds: the search button opens the menu at its search
// box instead of going to /search; Escape and a click outside close the menu;
// the menu closes when the window grows past the phone layout.
(() => {
  const PHONE = matchMedia('(max-width: 767.98px)');
  const menus = () => document.querySelectorAll('.site-header[data-portal-phone="menu"] .portal-phone-menu');
  const close = (except) => {
    for (const menu of menus()) {
      if (menu !== except && menu.open) {
        menu.open = false;
      }
    }
  };
  document.addEventListener('click', (event) => {
    const search = event.target.closest('[data-portal-phone-search]');
    if (search && PHONE.matches) {
      const header = search.closest('.site-header');
      const menu = header?.querySelector('.portal-phone-menu');
      const input = header?.querySelector('.quick-search input[type="search"]');
      if (menu && input) {
        event.preventDefault();
        menu.open = true;
        input.focus();
      }
      return;
    }
    const header = event.target.closest('.site-header[data-portal-phone="menu"]');
    if (!header) {
      close(null);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') {
      return;
    }
    const open = [...menus()].find((m) => m.open);
    if (open) {
      open.open = false;
      open.querySelector('summary')?.focus();
    }
  });
  PHONE.addEventListener('change', (event) => {
    if (!event.matches) {
      close(null);
    }
  });
})();
