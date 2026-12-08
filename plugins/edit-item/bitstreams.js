// Bitstreams tab: drag a row by its handle onto another row of the same bundle
// to move it there. Posts the same "move" the ↑/↓ buttons post (the server
// sends Angular's PATCH move on the bundle).
(() => {
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    const form = root.querySelector('[data-bitstreams]');
    if (!form) return;
    let dragged = null;
    form.addEventListener('dragstart', (event) => {
      const handle = event.target.closest('.drag');
      if (!handle) return;
      dragged = handle.closest('tr');
      dragged.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', dragged.dataset.id);
    });
    form.addEventListener('dragend', () => {
      if (dragged) dragged.classList.remove('dragging');
      form.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
      dragged = null;
    });
    const target = (event) => {
      const row = event.target.closest('tr.bitstream-row');
      return row && dragged && row !== dragged && row.parentElement === dragged.parentElement ? row : null;
    };
    form.addEventListener('dragover', (event) => {
      const row = target(event);
      if (!row) return;
      event.preventDefault();
      form.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
      row.classList.add('drop-target');
    });
    form.addEventListener('drop', (event) => {
      const row = target(event);
      if (!row) return;
      event.preventDefault();
      const bundle = row.parentElement.dataset.sortable;
      const move = document.createElement('input');
      move.type = 'hidden';
      move.name = 'move';
      move.value = `${bundle}:${dragged.dataset.index}:${row.dataset.index}`;
      form.appendChild(move);
      form.submit();
    });
    form.addEventListener('change', (event) => {
      if (event.target.matches('input[name="remove"]')) {
        event.target.closest('tr').classList.toggle('removed', event.target.checked);
      }
    });
  });
})();
