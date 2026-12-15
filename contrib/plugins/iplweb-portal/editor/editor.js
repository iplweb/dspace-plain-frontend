// The home page editor: a checkbox marked data-pe-submit (a part on or off),
// an icon, a counter or a select posts the form at once, so the form and the
// preview follow. Without JavaScript the "Apply" button does the same.
(() => {
  document.addEventListener('change', (event) => {
    const el = event.target;
    const form = el.closest?.('.pe-form');
    if (!form || !(el.matches('[data-pe-submit], select, input[type=radio], input[type=checkbox]'))) {
      return;
    }
    const apply = form.querySelector('button[name="do"][value="apply"]');
    form.requestSubmit(apply ?? undefined);
  });
})();
