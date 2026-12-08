// Edit metadata form: move values up/down within a field, add rows for new values.
(() => {
  document.documentElement.classList.add('js');
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    const form = root.querySelector('[data-edit-metadata]');
    if (!form) return;
    form.addEventListener('click', (event) => {
      const move = event.target.closest('[data-move]');
      if (move) {
        const row = move.closest('tr');
        const group = row.parentElement;
        const rows = [...group.rows];
        const i = rows.indexOf(row);
        const j = i + Number(move.dataset.move);
        if (j < 0 || j >= rows.length) return;
        // the field name cell (rowspan) stays on the first row
        const head = rows[0].querySelector('th');
        if (j > i) group.insertBefore(rows[j], row); else group.insertBefore(row, rows[j]);
        const now = [...group.rows];
        if (head && now[0] !== head.parentElement) now[0].insertBefore(head, now[0].firstChild);
        now.forEach((r, k) => { r.querySelector('input[name$=".order"]').value = k; });
        move.focus();
        return;
      }
      if (event.target.closest('[data-add-row]')) {
        const body = form.querySelector('[data-new-rows]');
        const last = body.rows[body.rows.length - 1];
        const copy = last.cloneNode(true);
        const n = body.rows.length;
        copy.querySelectorAll('input, textarea').forEach((el) => {
          el.name = el.name.replace(/^n\.\d+\./, `n.${n}.`);
          el.value = '';
        });
        body.appendChild(copy);
        copy.querySelector('input').focus();
      }
    });
    form.addEventListener('change', (event) => {
      if (event.target.matches('input[name$=".remove"]')) {
        event.target.closest('tr').classList.toggle('removed', event.target.checked);
      }
    });
  });
})();
