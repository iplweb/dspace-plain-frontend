// Hierarchical browse: the "Search" button of the tree view looks disabled
// while the search field is empty and does nothing then, as in dspace-angular.
// Without JavaScript the button always submits (an empty search shows the tree).
(() => {
  const setUp = () => {
    for (const form of document.querySelectorAll('form.taxonomy:not([data-ready])')) {
      form.dataset.ready = '';
      const input = form.querySelector('input[name="q"]');
      const button = form.querySelector('button[value="search"]');
      if (!input || !button) {
        continue;
      }
      const sync = () => {
        const off = !input.value.trim();
        button.classList.toggle('disabled', off);
        button.setAttribute('aria-disabled', String(off));
      };
      input.addEventListener('input', sync);
      form.addEventListener('submit', (event) => {
        if (event.submitter === button && !input.value.trim()) {
          event.preventDefault();
        }
      });
      sync();
    }
  };
  setUp();
  // pages swapped in without a reload
  document.addEventListener('plain:load', setUp);
})();
