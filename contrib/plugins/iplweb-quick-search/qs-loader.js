// Quick search loader (contrib/plugins/iplweb-quick-search): "/" outside text fields
// goes to the header search field; the quick search script itself is loaded
// only when that field is first focused.
(() => {
  const form = document.querySelector('form[data-qs]');
  const input = form && form.querySelector('input[name=query]');
  if (!input) return;
  form.classList.add('qs-js');
  input.addEventListener('focus', () => {
    const s = document.createElement('script');
    s.src = form.dataset.qsScript;
    document.head.append(s);
  }, { once: true });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.isComposing) return;
    if (t.isContentEditable || (t.closest && t.closest('input, textarea, select, [contenteditable], [role=dialog], .cm-editor'))) return;
    e.preventDefault();
    form.qsBack = document.activeElement !== document.body ? document.activeElement : null;
    input.focus();
    input.select();
  });
})();
