// Quick search (iplweb-quick-search, see index.mjs), loaded by qs-loader.js: a
// results dropdown under every input[data-quick-search], set up on its first
// focus (delegated: swapped-in fields work too). Endpoint and texts: form[data-qs].
(() => {
  if (window.plainQuickSearch) return;
  const FIELD = 'input[data-quick-search]';
  const KEY = 'dsIplwebQuickSearchRecent';
  const fields = new Set();
  let count = 0;

  const searchable = (q) => q.length >= 2 && /[^\s+\-&|!(){}[\]^"~*?:\\/]/.test(q);
  const store = () => {
    try { return window.localStorage; } catch (e) {
      if (e instanceof DOMException) return null; // storage blocked: no recent searches
      throw e;
    }
  };
  const recent = () => {
    let list = [];
    try { list = JSON.parse((store() && store().getItem(KEY)) || '[]'); } catch (e) {
      if (!(e instanceof SyntaxError)) throw e; // damaged value: start again
    }
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && searchable(x.trim())).slice(0, 5) : [];
  };
  const save = (list) => {
    const s = store();
    if (!s) return;
    try { if (list.length) s.setItem(KEY, JSON.stringify(list)); else s.removeItem(KEY); } catch (e) {
      if (!(e instanceof DOMException)) throw e; // storage full or blocked
    }
  };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };

  function attach(input) {
    if (input.qs) return input.qs;
    const config = document.querySelector('form[data-qs]');
    const form = input.closest('form');
    if (!config || !form) return null;
    const d = config.dataset;
    // ids unique on the page: the lists of fields other than the header one get a prefix
    const P = form === config ? '' : `qs${count += 1}-`;
    const panel = el('div', 'qs-panel');
    const live = el('div', 'qs-live');
    // dspace-iplweb's dialog: a small Bootstrap spinner at the end of the field while it searches
    const spinner = el('span', 'qs-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    panel.hidden = true;
    live.setAttribute('role', 'status');
    form.append(panel, live, spinner);
    form.classList.add('qs-on');
    for (const [k, v] of Object.entries({
      role: 'combobox', 'aria-autocomplete': 'list', 'aria-haspopup': 'listbox', 'aria-expanded': 'false',
      'aria-controls': `${P}qs-list`, autocomplete: 'off',
    })) input.setAttribute(k, v);

    let timer = 0; let ctrl = null; let shown = ''; let active = -1;
    const options = () => [...panel.querySelectorAll('[role=option]')];
    // the scope of a scoped form: fixed on the field, or the form's scope field (hidden or a selector)
    const scope = () => {
      const s = input.dataset.quickSearchScope || (form.querySelector('[name=scope]') || {}).value || '';
      return /^[\da-f-]{36}$/i.test(s) ? s : '';
    };
    const key = (q) => `${q}|${scope()}`;
    const remember = () => {
      const q = input.value.trim();
      if (searchable(q)) save([q, ...recent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 5));
    };
    const ids = () => {
      if (!P) return;
      for (const e of panel.querySelectorAll('[id]')) e.id = P + e.id;
      for (const e of panel.querySelectorAll('[aria-labelledby]')) e.setAttribute('aria-labelledby', P + e.getAttribute('aria-labelledby'));
    };

    function setActive(i) {
      const list = options();
      active = i;
      list.forEach((o, n) => { o.classList.toggle('active', n === i); o.setAttribute('aria-selected', String(n === i)); });
      if (list[i]) {
        input.setAttribute('aria-activedescendant', list[i].id);
        if (list[i].scrollIntoView) list[i].scrollIntoView({ block: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    }
    // under the field: from its left edge, or ending at its right edge when there
    // is no room on the right (the header field; held by the right edge, which stays
    // put while the dspace magnifier opens); the width of the screen on phones
    function place() {
      const f = form.getBoundingClientRect(); const r = input.getBoundingClientRect(); const s = panel.style;
      const vw = document.documentElement.clientWidth || innerWidth;
      const w = vw <= 800 ? vw - 16 : Math.min(Math.max(r.width, 672), vw - 32);
      let x = r.left;
      if (x + w > vw - 8) x = Math.max(8, r.right - w);
      if (x === r.left) { s.left = `${x - f.left}px`; s.right = 'auto'; } else { s.right = `${f.right - x - w}px`; s.left = 'auto'; }
      s.top = `${r.bottom - f.top + 6}px`; s.width = `${w}px`;
      s.maxHeight = `${Math.max(160, innerHeight - r.bottom - 18)}px`;
    }
    function open() {
      if (!panel.children.length) return;
      panel.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      place();
    }
    function close() {
      panel.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      setActive(-1);
    }
    function showRecent() {
      const list = recent();
      panel.textContent = '';
      if (!list.length) panel.append(el('p', 'qs-msg', d.qsHint));
      else {
        const box = el('div'); const group = el('div', 'qs-group'); const head = el('div', 'qs-group-head');
        const title = el('span', 'qs-group-title', d.qsRecent); const clear = el('button', 'qs-clear', d.qsClear);
        box.id = 'qs-list'; box.setAttribute('role', 'listbox'); box.setAttribute('aria-label', d.qsResults);
        group.setAttribute('role', 'group'); group.setAttribute('aria-labelledby', 'qs-g-recent');
        title.id = 'qs-g-recent'; clear.type = 'button'; clear.tabIndex = -1;
        head.append(title, clear);
        group.append(head, ...list.map((q, i) => {
          const o = el('div', 'qs-opt qs-recent', q);
          o.id = `qs-recent-${i}`; o.dataset.q = q; o.setAttribute('role', 'option'); o.setAttribute('aria-selected', 'false');
          return o;
        }));
        box.append(group);
        panel.append(box);
        ids();
      }
      shown = ''; active = -1;
      if (document.activeElement === input) open();
    }
    async function search(q) {
      if (ctrl) ctrl.abort();
      const mine = new AbortController();
      ctrl = mine;
      const f = form.getBoundingClientRect(); const r = input.getBoundingClientRect();
      spinner.style.right = `${f.right - r.right + 10}px`; spinner.style.top = `${r.top - f.top + r.height / 2}px`;
      form.classList.add('qs-busy');
      live.textContent = d.qsLoading;
      const s = scope();
      try {
        const r = await fetch(`${d.qs}?q=${encodeURIComponent(q)}${s ? `&scope=${s}` : ''}`, { signal: mine.signal, credentials: 'same-origin' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const text = await r.text();
        if (input.value.trim() !== q || scope() !== s) return;
        panel.innerHTML = text;
        ids();
        shown = key(q); active = -1;
        const status = panel.querySelector('[data-qs-status]');
        live.textContent = status ? status.dataset.qsStatus : '';
        input.removeAttribute('aria-activedescendant');
        if (document.activeElement === input) open();
      } catch (e) {
        if (e.name !== 'AbortError') { live.textContent = ''; console.warn('quick search failed', e); }
      } finally {
        if (ctrl === mine) { ctrl = null; form.classList.remove('qs-busy'); }
      }
    }
    function update() {
      const q = input.value.trim();
      clearTimeout(timer);
      if (!searchable(q)) {
        if (ctrl) ctrl.abort();
        showRecent();
      } else if (key(q) === shown) open();
      else timer = setTimeout(search, 200, q);
    }
    // Tab / Shift+Tab: first result of the next / previous group (wrapping around)
    function groupMove(list, back_) {
      const starts = [];
      list.forEach((o, i) => { if (!i || o.closest('[role=group]') !== list[i - 1].closest('[role=group]')) starts.push(i); });
      const cur = active < 0 ? -1 : starts.filter((s) => s <= active).length - 1;
      if (back_) return cur <= 0 ? starts[starts.length - 1] : starts[cur - 1];
      return cur < 0 || cur >= starts.length - 1 ? starts[0] : starts[cur + 1];
    }
    // "Show all results": the form itself is sent (its scope, filters and target stay;
    // its submit event bubbles, so a page script may take it); other results are links
    function choose(o) {
      if (o.dataset.q) {
        input.value = o.dataset.q;
        clearTimeout(timer);
        search(o.dataset.q);
        return;
      }
      close();
      if (o.classList.contains('qs-all')) {
        if (form.requestSubmit) form.requestSubmit(); else { remember(); form.submit(); }
      } else {
        remember();
        location.href = o.href;
      }
    }

    input.addEventListener('input', update);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      const list = panel.hidden ? [] : options();
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!panel.hidden) close();
        else {
          // a second Escape: back where "/" came from, or out of the field
          const back = input.qsBack;
          input.qsBack = null;
          if (back && back.isConnected) back.focus(); else input.blur();
        }
      } else if (e.key === 'Enter') {
        if (list[active]) { e.preventDefault(); choose(list[active]); } // otherwise the form is sent
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!list.length) { if (e.key === 'ArrowDown' && panel.hidden) { e.preventDefault(); update(); open(); } return; }
        e.preventDefault();
        const n = list.length;
        setActive(e.key === 'ArrowDown' ? (active < 0 || active >= n - 1 ? 0 : active + 1) : (active <= 0 ? n - 1 : active - 1));
      } else if (e.key === 'Tab' && shown && list.length) {
        e.preventDefault();
        setActive(groupMove(list, e.shiftKey));
      }
    });
    // keep the focus in the field when the mouse picks a result
    panel.addEventListener('mousedown', (e) => { if (e.button === 0) e.preventDefault(); });
    panel.addEventListener('mousemove', (e) => {
      const o = e.target.closest('[role=option]');
      if (o) { const i = options().indexOf(o); if (i !== active) setActive(i); }
    });
    panel.addEventListener('click', (e) => {
      if (e.target.closest('.qs-clear')) { save([]); showRecent(); input.focus(); return; }
      const o = e.target.closest('[role=option]');
      if (!o) return;
      const plain = !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button);
      if (o.dataset.q || (plain && o.classList.contains('qs-all'))) { e.preventDefault(); choose(o); } else remember();
    });
    form.addEventListener('submit', remember);
    form.addEventListener('focusout', (e) => { if (!form.contains(e.relatedTarget)) close(); });

    const me = {
      input, form, close,
      // a value the page came with (the search page's query) does not open the list by itself
      focus: () => { if (!input.value || input.value !== input.defaultValue) update(); },
    };
    input.qs = me;
    fields.add(me);
    return me;
  }

  const focused = (t) => {
    const me = t && t.matches && t.matches(FIELD) && attach(t);
    if (me) me.focus();
  };
  document.addEventListener('focusin', (e) => focused(e.target));
  document.addEventListener('pointerdown', (e) => {
    for (const me of fields) {
      if (!me.input.isConnected) fields.delete(me); // swapped away
      else if (!me.form.contains(e.target)) me.close();
    }
  });
  window.plainQuickSearch = { attach };
  // the field had the focus (or text) before this script arrived
  focused(document.activeElement);
})();
