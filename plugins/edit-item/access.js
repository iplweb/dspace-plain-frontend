// Access control form: show the start/end date of a condition only when its
// type has one (as Angular does), and grey out a side that is switched off.
(() => {
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    const form = root.querySelector('form.access-control-form');
    if (!form) return;
    const update = () => {
      form.querySelectorAll('.access-condition').forEach((row) => {
        const option = row.querySelector('select').selectedOptions[0];
        const start = option && option.dataset.start;
        const end = option && option.dataset.end;
        row.querySelector('[data-when="start"]').hidden = !start;
        row.querySelector('[data-when="end"]').hidden = !end;
        if (start && start !== 'yes') row.querySelector('[data-when="start"] input').max = start;
        if (end && end !== 'yes') row.querySelector('[data-when="end"] input').max = end;
      });
      form.querySelectorAll('.access-side').forEach((side) => {
        const on = side.querySelector('legend input[type="checkbox"]').checked;
        side.classList.toggle('off', !on);
      });
    };
    form.addEventListener('change', update);
    update();
  });
})();
