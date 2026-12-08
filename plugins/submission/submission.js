// Submission form, progressive enhancement (every page works without it):
// type-bind fields follow the type, file drag and drop, suggestions from
// controlled vocabularies, access-condition date fields, the unsaved-changes
// note, and auto-submitting choices (Creative Commons questions).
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
    const state = form.querySelector('[data-state]');
    let dirty = false;
    let submitting = false;
    const markDirty = () => {
      if (!dirty && state) {
        dirty = true;
        state.classList.add('pending');
        const text = state.querySelector('[data-state-text]');
        if (text) {
          text.textContent = `● ${state.dataset.pending}`;
        }
      }
    };
    form.addEventListener('input', markDirty);
    form.addEventListener('change', (event) => {
      markDirty();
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
    form.addEventListener('submit', () => { submitting = true; });
    window.addEventListener('beforeunload', (event) => {
      if (dirty && !submitting) {
        event.preventDefault();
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

  // suggestions from a controlled vocabulary while typing (Angular's typeahead)
  let list = null;
  let timer = null;
  function closeList() {
    list?.remove();
    list = null;
  }
  function choose(input, entry) {
    input.value = entry.value;
    const row = input.closest('[data-vocab-cell], [data-repeat-row]') ?? input.parentElement;
    const authority = row.querySelector('input[name$=".a"]');
    const original = row.querySelector('input[name$=".o"]');
    const confidence = row.querySelector('input[name$=".c"]');
    if (authority) {
      authority.value = entry.authority ?? '';
    }
    if (original) {
      original.value = entry.value;
    }
    if (confidence) {
      confidence.value = entry.authority ? '600' : '-1';
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
    closeList();
  }
  document.addEventListener('input', (event) => {
    const input = event.target;
    if (!input.matches?.('input[data-vocab]')) {
      return;
    }
    clearTimeout(timer);
    const filter = input.value.trim();
    if (filter.length < 2) {
      closeList();
      return;
    }
    timer = setTimeout(async () => {
      const url = `/_subm/vocab?name=${encodeURIComponent(input.dataset.vocab)}&filter=${encodeURIComponent(filter)}`;
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) {
        return;
      }
      const { entries } = await response.json();
      closeList();
      if (!entries.length || document.activeElement !== input) {
        return;
      }
      list = document.createElement('ul');
      list.className = 'subm-suggest';
      list.setAttribute('role', 'listbox');
      entries.forEach((entry) => {
        const li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.textContent = entry.display;
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          choose(input, entry);
        });
        list.appendChild(li);
      });
      const box = input.getBoundingClientRect();
      list.style.left = `${box.left + window.scrollX}px`;
      list.style.top = `${box.bottom + window.scrollY}px`;
      list.style.width = `${box.width}px`;
      document.body.appendChild(list);
    }, 250);
  });
  document.addEventListener('keydown', (event) => {
    if (!list || !event.target.matches?.('input[data-vocab]')) {
      return;
    }
    const items = [...list.children];
    const current = items.findIndex((li) => li.getAttribute('aria-selected') === 'true');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items.forEach((li, i) => li.setAttribute('aria-selected', String(i === next)));
    } else if (event.key === 'Enter' && current >= 0) {
      event.preventDefault();
      items[current].dispatchEvent(new MouseEvent('mousedown'));
    } else if (event.key === 'Escape') {
      closeList();
    }
  });
  document.addEventListener('focusout', (event) => {
    if (event.target.matches?.('input[data-vocab]')) {
      setTimeout(closeList, 150);
    }
  });
})();
