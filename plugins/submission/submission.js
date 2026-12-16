// Submission form, progressive enhancement (every page works without it):
// type-bind fields follow the type, file drag and drop, suggestions from
// controlled vocabularies, access-condition date fields, and auto-submitting
// choices (Creative Commons questions). The unsaved-changes note and autosave:
// autosave.js.
(() => {
  const forms = document.querySelectorAll('form[data-submission]');
  if (!forms.length) {
    return;
  }

  // type-bind: show the fields bound to the chosen type (dc.type)
  function typeValues(form) {
    const out = [];
    form.querySelectorAll('[data-type-field]').forEach((box) => {
      box.querySelectorAll('input[type=text], select, input:checked').forEach((el) => {
        let v = el.value;
        if (v.includes('\u001f')) {
          v = v.slice(v.indexOf('\u001f') + 1);
        }
        if (v && !el.name.endsWith('.l') && !el.name.endsWith('.a') && !el.name.endsWith('.o') && !el.name.endsWith('.c')) {
          out.push(v);
        }
      });
    });
    return out;
  }
  function applyTypeBind(form) {
    if (!form.querySelector('[data-type-field]')) {
      return;
    }
    const values = typeValues(form);
    form.querySelectorAll('[data-type-bind]').forEach((field) => {
      const bound = field.dataset.typeBind.split('|');
      field.hidden = !values.some((v) => bound.includes(v));
    });
  }

  // access conditions: date inputs only for options that have them
  function applyAccessRow(row) {
    const select = row.querySelector('select');
    const option = select?.selectedOptions[0];
    if (!option) {
      return;
    }
    const start = row.querySelector('[data-access-start]');
    const end = row.querySelector('[data-access-end]');
    if (start) {
      start.hidden = !option.dataset.start;
      const input = start.querySelector('input');
      if (input && option.dataset.start && option.dataset.start !== '1') {
        input.max = option.dataset.start;
      }
    }
    if (end) {
      end.hidden = !option.dataset.end;
      const input = end.querySelector('input');
      if (input && option.dataset.end && option.dataset.end !== '1') {
        input.max = option.dataset.end;
      }
    }
  }

  forms.forEach((form) => {
    applyTypeBind(form);
    form.querySelectorAll('[data-access-row]').forEach(applyAccessRow);
    form.addEventListener('change', (event) => {
      const el = event.target;
      if (el.closest('[data-type-field]')) {
        applyTypeBind(form);
      }
      const row = el.closest('[data-access-row]');
      if (row && el.matches('select')) {
        applyAccessRow(row);
      }
      // primary file: one at most
      if (el.matches('input[type=checkbox][name$=".primary"]') && el.checked) {
        form.querySelectorAll(`input[type=checkbox][name="${CSS.escape(el.name)}"]`).forEach((other) => {
          if (other !== el) {
            other.checked = false;
          }
        });
      }
      // choices that change the page (Creative Commons): submit with the section's button
      if (el.matches('[data-autosubmit]')) {
        const button = el.closest('section')?.querySelector('button[name=_action][value^="cc:"]');
        if (button) {
          button.click();
        } else {
          form.requestSubmit();
        }
      }
    });

    // file drag and drop onto the drop zone: the files go into its input, then upload
    form.querySelectorAll('[data-dropzone]').forEach((zone) => {
      const input = zone.querySelector('input[type=file]');
      const button = zone.querySelector('button[value=upload]');
      ['dragenter', 'dragover'].forEach((type) => zone.addEventListener(type, (event) => {
        event.preventDefault();
        zone.classList.add('dragover');
      }));
      ['dragleave', 'drop'].forEach((type) => zone.addEventListener(type, () => zone.classList.remove('dragover')));
      zone.addEventListener('drop', (event) => {
        event.preventDefault();
        if (!input || !event.dataTransfer?.files.length) {
          return;
        }
        input.files = event.dataTransfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true })); // uploads (below)
      });
      input?.addEventListener('change', () => {
        if (input.files.length && input.checkValidity()) {
          button?.click();
        }
      });
    });
  });

  // Suggestions from the field's vocabulary or authority while typing
  // (Angular's typeahead), e.g. authors from BPP and ORCID. ARIA combobox: the
  // field is the combobox, the list (under the field, in its row) its listbox,
  // the highlighted option its aria-activedescendant; a status region says how
  // many were found. ↓/↑ move (↓ also opens the list again), Enter takes the
  // highlighted option (with none it only closes the list, keeping the text,
  // instead of saving the form), Escape closes, Tab leaves. In an open
  // vocabulary the last option keeps what was typed. A chosen entry fills the
  // row's hidden authority (.a), the value it belongs to (.o) and confidence
  // (.c); the server keeps the key only while the text is still that value
  // (model.mjs), so editing the name afterwards drops it.
  const MIN = 2;
  let panel = null;
  let list = null;
  let live = null;
  let current = null; // the input
  let items = []; // [{ entry, keep, el }]
  let active = -1;
  let shown = ''; // the filter the list shows
  let timer = null;
  let ctrl = null;
  let setting = false; // events of a value set here are not typing
  const rowOf = (input) => input.closest('[data-vocab-cell], [data-repeat-row]') ?? input.parentElement;
  const pairOf = (input) => {
    const row = rowOf(input);
    return /\.p1$/.test(input.name) ? row.querySelector('input[name$=".p2"]') : null;
  };
  /** What is looked up: the field's text; in a name pair, "Last, First". */
  function filterOf(input) {
    const p2 = pairOf(input);
    const last = input.value.trim();
    const first = p2 ? p2.value.trim() : '';
    return last && first ? `${last}, ${first}` : last;
  }

  function ensurePanel() {
    if (panel?.isConnected && live?.isConnected) {
      return;
    }
    panel?.remove();
    live?.remove();
    panel = document.createElement('div');
    panel.className = 'subm-suggest';
    panel.hidden = true;
    list = document.createElement('ul');
    list.id = 'subm-suggest-list';
    list.setAttribute('role', 'listbox');
    panel.append(list);
    // keep the focus in the field when an option is clicked or tapped
    panel.addEventListener('mousedown', (e) => e.preventDefault());
    panel.addEventListener('click', (e) => {
      const li = e.target.closest('[role=option]');
      if (li) {
        choose(Number(li.dataset.index));
      }
    });
    live = document.createElement('div');
    live.className = 'subm-suggest-live';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    document.body.append(live);
  }
  function prepare(input) {
    if (input.getAttribute('role') !== 'combobox') {
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('aria-expanded', 'false');
      input.setAttribute('aria-controls', 'subm-suggest-list');
    }
  }
  const isOpen = () => Boolean(panel && !panel.hidden && items.length);
  function setActive(i) {
    active = i;
    items.forEach((it, n) => {
      it.el.classList.toggle('active', n === i);
      it.el.setAttribute('aria-selected', String(n === i));
    });
    if (current && items[i]) {
      current.setAttribute('aria-activedescendant', items[i].el.id);
      items[i].el.scrollIntoView?.({ block: 'nearest' });
    } else {
      current?.removeAttribute('aria-activedescendant');
    }
  }
  function open() {
    if (!current || !items.length) {
      return;
    }
    const box = rowOf(current);
    if (panel.parentNode !== box) {
      box.append(panel);
    }
    box.classList.add('subm-suggest-anchor');
    const ir = current.getBoundingClientRect();
    const br = box.getBoundingClientRect();
    panel.style.left = `${ir.left - br.left}px`;
    panel.style.top = `${ir.bottom - br.top}px`;
    panel.style.minWidth = `${ir.width}px`;
    panel.hidden = false;
    current.setAttribute('aria-expanded', 'true');
  }
  function closeList() {
    clearTimeout(timer);
    if (panel) {
      panel.hidden = true;
    }
    active = -1;
    if (current) {
      current.setAttribute('aria-expanded', 'false');
      current.removeAttribute('aria-activedescendant');
    }
  }
  function render(input, answer) {
    ensurePanel();
    const entries = Array.isArray(answer?.entries) ? answer.entries : [];
    const text = filterOf(input);
    items = entries.map((entry) => ({ entry, keep: false }));
    if (!input.hasAttribute('data-vocab-closed') && text && !entries.some((e) => e.value === text)) {
      items.push({ keep: true });
    }
    list.textContent = '';
    items.forEach((it, i) => {
      const li = document.createElement('li');
      li.id = `subm-suggest-${i}`;
      li.className = it.keep ? 'subm-suggest-opt subm-suggest-keep' : 'subm-suggest-opt';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      li.dataset.index = String(i);
      if (it.keep) {
        li.textContent = answer?.keep ?? text;
      } else {
        const name = document.createElement('span');
        name.className = 'subm-suggest-name';
        name.textContent = it.entry.detail ? it.entry.value : it.entry.display;
        li.append(name);
        if (it.entry.detail) {
          const detail = document.createElement('span');
          detail.className = 'subm-suggest-detail';
          detail.textContent = it.entry.detail;
          li.append(detail);
        }
      }
      it.el = li;
      list.append(li);
    });
    live.textContent = answer?.status ?? '';
    active = -1;
    input.removeAttribute('aria-activedescendant');
    if (items.length) {
      open();
    } else {
      closeList();
    }
  }
  async function search(input, filter) {
    ctrl?.abort();
    const mine = new AbortController();
    ctrl = mine;
    let answer = null;
    try {
      const url = `/_subm/vocab?name=${encodeURIComponent(input.dataset.vocab)}&filter=${encodeURIComponent(filter)}`;
      const response = await fetch(url, { credentials: 'same-origin', signal: mine.signal, headers: { Accept: 'application/json' } });
      if (response.ok) {
        answer = await response.json();
      } else {
        console.warn('vocabulary suggestions: HTTP', response.status);
      }
    } catch (e) {
      if (e.name === 'AbortError') {
        return; // a newer filter replaced this one
      }
      if (!(e instanceof TypeError || e instanceof SyntaxError)) {
        throw e;
      }
      console.warn('vocabulary suggestions failed', e); // network down, an answer that is not JSON
    } finally {
      if (ctrl === mine) {
        ctrl = null;
      }
    }
    if (current !== input || document.activeElement !== input || filterOf(input) !== filter) {
      return; // typed on, or left the field, meanwhile
    }
    shown = filter;
    render(input, answer);
  }
  /** Fills the field and the row's authority, as if typed: input and change events (autosave, unsaved-changes note). */
  function setEntry(input, entry) {
    const row = rowOf(input);
    const p2 = pairOf(input);
    const changed = [];
    const put = (el, v) => {
      if (el && el.value !== v) {
        el.value = v;
        changed.push(el);
      }
    };
    if (p2) {
      const i = entry.value.indexOf(',');
      put(input, i < 0 ? entry.value.trim() : entry.value.slice(0, i).trim());
      put(p2, i < 0 ? '' : entry.value.slice(i + 1).trim());
    } else {
      put(input, entry.value);
    }
    put(row.querySelector('input[name$=".a"]'), entry.authority ?? '');
    put(row.querySelector('input[name$=".o"]'), entry.authority ? entry.value : '');
    put(row.querySelector('input[name$=".c"]'), entry.authority ? '600' : '-1');
    setting = true;
    try {
      changed.filter((el) => el.type !== 'hidden').forEach((el) => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
      if (!changed.some((el) => el.type !== 'hidden') && changed.length) {
        input.dispatchEvent(new Event('change', { bubbles: true })); // only the key changed: still an edit
      }
    } finally {
      setting = false;
    }
  }
  function choose(i) {
    const it = items[i];
    if (!it || !current) {
      return;
    }
    if (!it.keep) {
      setEntry(current, it.entry);
    }
    shown = filterOf(current);
    closeList();
  }
  function focusOn(el) {
    if (current === el) {
      return current;
    }
    if (!el?.matches?.('input[data-vocab]') || el.readOnly) {
      return null;
    }
    if (current) {
      closeList();
    }
    current = el;
    shown = '';
    items = [];
    prepare(el);
    return el;
  }
  document.addEventListener('focusin', (event) => { focusOn(event.target); });
  document.addEventListener('input', (event) => {
    if (setting) {
      return;
    }
    const input = focusOn(event.target);
    if (!input) {
      return;
    }
    clearTimeout(timer);
    const filter = filterOf(input);
    if (filter.length < MIN) {
      ctrl?.abort();
      shown = '';
      closeList();
      return;
    }
    timer = setTimeout(search, 250, input, filter);
  });
  document.addEventListener('keydown', (event) => {
    if (!current || event.target !== current || event.isComposing) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!isOpen()) {
        const filter = filterOf(current);
        if (event.key !== 'ArrowDown' || filter.length < MIN) {
          return;
        }
        event.preventDefault();
        if (filter === shown && items.length) {
          open();
        } else {
          clearTimeout(timer);
          search(current, filter);
        }
        return;
      }
      event.preventDefault();
      const n = items.length;
      setActive(event.key === 'ArrowDown' ? (active + 1) % n : (active <= 0 ? n - 1 : active - 1));
    } else if (event.key === 'Enter') {
      if (!isOpen()) {
        return; // the form's own Enter (save)
      }
      event.preventDefault();
      if (active >= 0) {
        choose(active);
      } else {
        closeList(); // keeps the typed text
      }
    } else if (event.key === 'Escape') {
      if (isOpen()) {
        event.preventDefault();
        closeList();
      }
    } else if (event.key === 'Tab') {
      closeList();
    }
  });
  document.addEventListener('focusout', (event) => {
    if (current && event.target === current) {
      closeList();
    }
  });
  // the field had the focus before this script ran
  if (document.activeElement) {
    focusOn(document.activeElement);
  }
})();
