// Forms kit, progressive enhancement (pages work without it).
(() => {
  document.documentElement.classList.add('js');

  document.addEventListener('click', (event) => {
    // destructive buttons: ask here, then tell the server it was confirmed
    const danger = event.target.closest('[data-confirm]');
    if (danger) {
      if (!window.confirm(danger.dataset.confirm)) {
        event.preventDefault();
        return;
      }
      const form = danger.form;
      if (form && !form.querySelector('input[name="_confirm"]')) {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = '_confirm';
        input.value = '1';
        form.appendChild(input);
      }
      return;
    }
    // repeatable rows
    const add = event.target.closest('[data-repeat-add]');
    if (add) {
      const box = add.closest('[data-repeat]');
      const template = box.querySelector('template[data-repeat-template]');
      const n = box.querySelectorAll('[data-repeat-row]').length;
      const row = template.content.firstElementChild.cloneNode(true);
      row.querySelectorAll('[id]').forEach((el) => { el.id = el.id.replace(/-N$/, `-${n}`); });
      template.before(row);
      row.querySelector('input, select, textarea')?.focus();
      return;
    }
    const remove = event.target.closest('[data-repeat-remove]');
    if (remove) {
      const row = remove.closest('[data-repeat-row]');
      const box = row.closest('[data-repeat]');
      if (box.querySelectorAll('[data-repeat-row]').length > 1) {
        row.remove();
      } else {
        row.querySelectorAll('input, textarea').forEach((el) => { el.value = ''; });
      }
    }
  });

  // file inputs: say at once when a file is larger than the limit
  document.addEventListener('change', (event) => {
    const input = event.target;
    if (input.matches?.('input[type=file][data-max-bytes]')) {
      const max = Number(input.dataset.maxBytes);
      const big = [...input.files].some((f) => f.size > max);
      input.setCustomValidity(big ? input.dataset.tooLarge : '');
      input.reportValidity();
    }
  });
})();
