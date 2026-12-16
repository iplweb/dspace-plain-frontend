// Quick search loader (iplweb-quick-search, see index.mjs): "/" focuses the
// search page's field, else the header one (hidden: clicks its opener,
// [data-quick-search-open]); qs.js loads on the first focus of a field.
(() => {
  const FIELD = 'input[data-quick-search]';
  let loaded = false;
  const config = () => document.querySelector('form[data-qs]');
  const load = () => {
    const c = config();
    if (loaded || !c) return;
    loaded = true;
    const s = document.createElement('script');
    s.src = c.dataset.qsScript;
    document.head.append(s);
  };
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage(() => { const c = config(); if (c) c.classList.add('qs-js'); });
  document.addEventListener('focusin', (e) => { if (e.target.matches && e.target.matches(FIELD)) load(); });
  if (document.activeElement && document.activeElement.matches && document.activeElement.matches(FIELD)) load();
  const shown = (i) => i && i.isConnected && !i.disabled && i.offsetParent !== null;
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.isComposing) return;
    if (t.isContentEditable || (t.closest && t.closest('input, textarea, select, [contenteditable], [role=dialog], .cm-editor'))) return;
    const page = document.querySelector('input[data-quick-search=page]');
    const c = config();
    const input = shown(page) ? page : c && c.querySelector('input[name=query]');
    const open = document.querySelector('[data-quick-search-open]');
    if (!shown(input)) { if (shown(open)) { e.preventDefault(); open.click(); } return; }
    e.preventDefault();
    input.qsBack = document.activeElement !== document.body ? document.activeElement : null;
    input.focus();
    input.select();
  });
})();
