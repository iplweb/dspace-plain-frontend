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

  // tabs within a page (uiTabPanels): show one panel, keep the others in the form
  const selectTab = (tab) => {
    const box = tab.closest('[data-tabpanels]');
    box.querySelectorAll(':scope > [role=tablist] > [role=tab]').forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls'))?.classList.toggle('active', on);
    });
  };
  document.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-tabpanels] > [role=tablist] > [role=tab]');
    if (tab) {
      selectTab(tab);
    }
  });
  document.addEventListener('keydown', (event) => {
    const tab = event.target.closest?.('[data-tabpanels] > [role=tablist] > [role=tab]');
    const moves = { ArrowLeft: -1, ArrowRight: 1, Home: 'first', End: 'last' };
    if (!tab || !(event.key in moves)) {
      return;
    }
    const tabs = [...tab.parentElement.querySelectorAll(':scope > [role=tab]')];
    const move = moves[event.key];
    const next = move === 'first' ? tabs[0] : move === 'last' ? tabs.at(-1)
      : tabs[(tabs.indexOf(tab) + move + tabs.length) % tabs.length];
    event.preventDefault();
    selectTab(next);
    next.focus();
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
