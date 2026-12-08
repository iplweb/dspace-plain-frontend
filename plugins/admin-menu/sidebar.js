// Admin sidebar: remember whether it was collapsed (wide screens only).
(() => {
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    const sidebar = root.querySelector('[data-admin-sidebar]');
    if (!sidebar) return;
    const narrow = matchMedia('(max-width: 800px)');
    try {
      if (narrow.matches || localStorage.getItem('plain-sidebar') === 'closed') sidebar.open = false;
    } catch (e) {
      if (e.name !== 'SecurityError') throw e; // storage disabled by the browser
    }
    sidebar.addEventListener('toggle', () => {
      if (narrow.matches) return;
      try {
        localStorage.setItem('plain-sidebar', sidebar.open ? 'open' : 'closed');
      } catch (e) {
        if (e.name !== 'SecurityError') throw e; // storage disabled by the browser
      }
    });
  });
})();
