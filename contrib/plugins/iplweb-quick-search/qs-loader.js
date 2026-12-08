// Quick search loader (contrib/plugins/iplweb-quick-search): "/" outside text fields
// goes to the header search field; the quick search script itself is loaded
// only when that field is first focused (once: it sets up the headers of
// pages instant navigation swaps in by itself).
(() => {
  let form = null;
  let loaded = false;
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    const found = root.querySelector('form[data-qs]');
    const input = found && found.querySelector('input[name=query]');
    if (!input) return;
    form = found;
    form.classList.add('qs-js');
    if (loaded) return;
    input.addEventListener('focus', () => {
      if (loaded) return;
      loaded = true;
      const s = document.createElement('script');
      s.src = found.dataset.qsScript;
      document.head.append(s);
    }, { once: true });
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    const input = form && form.isConnected && form.querySelector('input[name=query]');
    if (!input || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.isComposing) return;
    if (t.isContentEditable || (t.closest && t.closest('input, textarea, select, [contenteditable], [role=dialog], .cm-editor'))) return;
    e.preventDefault();
    form.qsBack = document.activeElement !== document.body ? document.activeElement : null;
    input.focus();
    input.select();
  });
})();
