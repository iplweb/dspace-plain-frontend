// Admin sidebar: remember whether it was collapsed (wide screens only); when it is
// collapsed to a rail of icons, the labels become tooltips and a group expands it.
(() => {
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    const sidebar = root.querySelector('[data-admin-sidebar]');
    if (!sidebar) return;
    const narrow = matchMedia('(max-width: 800px)');
    const entries = sidebar.querySelectorAll('nav a, nav .group summary');
    const tooltips = () => {
      const rail = !sidebar.open && !narrow.matches;
      for (const entry of entries) {
        if (rail) entry.title = entry.querySelector('.label')?.textContent ?? '';
        else entry.removeAttribute('title');
      }
    };
    try {
      if (narrow.matches || localStorage.getItem('plain-sidebar') === 'closed') sidebar.open = false;
    } catch (e) {
      if (e.name !== 'SecurityError') throw e; // storage disabled by the browser
    }
    tooltips();
    narrow.addEventListener('change', tooltips);
    sidebar.addEventListener('toggle', () => {
      tooltips();
      if (narrow.matches) return;
      try {
        localStorage.setItem('plain-sidebar', sidebar.open ? 'open' : 'closed');
      } catch (e) {
        if (e.name !== 'SecurityError') throw e; // storage disabled by the browser
      }
    });
    // a group in the rail: expand the sidebar with the group open
    sidebar.querySelector('nav')?.addEventListener('click', (event) => {
      const summary = event.target.closest('.group summary');
      if (!summary || sidebar.open || narrow.matches) return;
      event.preventDefault();
      summary.parentElement.open = true;
      sidebar.open = true;
    });
  });
})();
