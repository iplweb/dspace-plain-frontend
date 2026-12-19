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

  // Escape closes the header's open menus (<details> dropdowns: browse, language,
  // log in…) and brings the focus back to the menu's button when it was inside
  // (WCAG 1.4.13, 2.1.1). Escape inside a field of a menu (the login form)
  // closes it too. A theme that opens menus on hover listens for "plain:menu-escape".
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) {
      return;
    }
    const open = [...document.querySelectorAll('.site-header details[open]')];
    if (!open.length) {
      return;
    }
    for (const menu of open) {
      const focusInside = menu.contains(document.activeElement);
      menu.open = false;
      if (focusInside) {
        menu.querySelector('summary')?.focus();
      }
      menu.dispatchEvent(new CustomEvent('plain:menu-escape', { bubbles: true }));
    }
    event.preventDefault(); // handled: one Escape closes one layer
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
    // "select all" (data-select-all="<checkbox name>"): every such box of the form
    if (input.matches?.('input[type=checkbox][data-select-all]') && input.form) {
      for (const box of input.form.querySelectorAll('input[type=checkbox]')) {
        if (box.name === input.dataset.selectAll && !box.disabled && box.checked !== input.checked) {
          box.checked = input.checked;
          box.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      return;
    }
    if (input.matches?.('input[type=file][data-max-bytes]')) {
      const max = Number(input.dataset.maxBytes);
      const big = [...input.files].some((f) => f.size > max);
      input.setCustomValidity(big ? input.dataset.tooLarge : '');
      input.reportValidity();
    }
  });
  // Selections that survive paging (keepSelection in index.mjs): a form with
  // data-keep-selection="<key>" remembers its checked boxes (name: the form's
  // data-selection-field) while the visitor pages through the list. POST forms
  // keep them per tab in sessionStorage and post the ones checked on other
  // pages as hidden fields; GET forms (the selection travels in the URL) put
  // the current boxes into the links inside the form (the pager). Without
  // JavaScript a selection covers one page.
  const selectionStore = (form) => `plain:selection:${form.dataset.keepSelection}`;
  const selectionBoxes = (form) => [...form.querySelectorAll('input[type=checkbox]')]
    .filter((box) => box.name === form.dataset.selectionField);
  const isGet = (form) => (form.getAttribute('method') || 'get').toLowerCase() === 'get';
  const readSelection = (form) => {
    try {
      return new Set(JSON.parse(sessionStorage.getItem(selectionStore(form)) || '[]'));
    } catch (error) {
      if (error instanceof SyntaxError) {
        return new Set(); // a broken stored value: start again
      }
      throw error;
    }
  };
  const showSelection = (form, selected) => {
    let note = form.querySelector('[data-selection-note]');
    if (!note) {
      note = document.createElement('p');
      note.className = 'ui-selection-note';
      note.dataset.selectionNote = '';
      note.setAttribute('role', 'status');
      const text = document.createElement('span');
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'button small secondary';
      clear.dataset.selectionClear = '';
      clear.textContent = form.dataset.selectionClearText;
      note.append(text, ' ', clear);
      form.prepend(note);
    }
    note.hidden = selected.size === 0;
    note.firstChild.textContent = form.dataset.selectionText.replace('{count}', String(selected.size));
  };
  const saveSelection = (form, selected) => {
    sessionStorage.setItem(selectionStore(form), JSON.stringify([...selected]));
    showSelection(form, selected);
  };
  const currentSelection = (form) => {
    if (!isGet(form)) {
      return readSelection(form);
    }
    const selected = new Set([...form.querySelectorAll('input[type=hidden]')]
      .filter((input) => input.name === form.dataset.selectionField).map((input) => input.value));
    for (const box of selectionBoxes(form)) {
      if (box.checked) {
        selected.add(box.value);
      }
    }
    return selected;
  };
  const onPage = window.plain?.onPage ?? ((init) => init(document));
  onPage((root) => {
    for (const form of root.querySelectorAll('form[data-keep-selection]')) {
      if (isGet(form)) {
        continue;
      }
      const selected = readSelection(form);
      for (const box of selectionBoxes(form)) {
        if (selected.has(box.value)) {
          box.checked = true;
        } else if (box.checked) {
          selected.add(box.value);
        }
      }
      saveSelection(form, selected);
    }
  });
  document.addEventListener('change', (event) => {
    const form = event.target.form;
    if (!form?.matches('[data-keep-selection]') || isGet(form) || event.target.name !== form.dataset.selectionField) {
      return;
    }
    const selected = readSelection(form);
    if (event.target.checked) {
      selected.add(event.target.value);
    } else {
      selected.delete(event.target.value);
    }
    saveSelection(form, selected);
  });
  document.addEventListener('click', (event) => {
    const clear = event.target.closest('[data-selection-clear]');
    const form = event.target.closest('form[data-keep-selection]');
    if (clear && form) {
      for (const box of selectionBoxes(form)) {
        box.checked = false;
      }
      saveSelection(form, new Set());
      return;
    }
    const link = event.target.closest('a[href]');
    if (link && form && isGet(form)) {
      const url = new URL(link.href, location.href);
      if (url.origin === location.origin && url.pathname === location.pathname) {
        url.searchParams.delete(form.dataset.selectionField);
        for (const value of currentSelection(form)) {
          url.searchParams.append(form.dataset.selectionField, value);
        }
        link.href = url.href;
      }
    }
  });
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!form.matches('[data-keep-selection]') || isGet(form)) {
      return;
    }
    const shown = new Set(selectionBoxes(form).map((box) => box.value));
    for (const value of readSelection(form)) {
      if (!shown.has(value)) {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = form.dataset.selectionField;
        input.value = value;
        form.appendChild(input);
      }
    }
    sessionStorage.removeItem(selectionStore(form));
  });
})();
