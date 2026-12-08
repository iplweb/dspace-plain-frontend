// Quick search (contrib/plugins/iplweb-quick-search), loaded by qs-loader.js when the
// header search field is first focused: results grouped by kind under the
// field while typing. Without it the field is a plain form to /search. The
// results come as HTML from this server (GET /_iplweb/quick-search?q=…). Set up
// again for the header of every page instant navigation swaps in (plain.onPage).
(() => {
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    const form = root.querySelector('form[data-qs]');
    const input = form && form.querySelector('input[name=query]');
    if (!input || form.qsReady) return;
    form.qsReady = true;
    const d = form.dataset;
    const KEY = 'dsIplwebQuickSearchRecent';
    const panel = document.createElement('div');
    const live = document.createElement('div');
    panel.className = 'qs-panel';
    panel.hidden = true;
    live.className = 'qs-live';
    live.setAttribute('role', 'status');
    form.append(panel, live);
    form.classList.add('qs-on');
    for (const [k, v] of Object.entries({
      role: 'combobox', 'aria-autocomplete': 'list', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': 'qs-list',
    })) input.setAttribute(k, v);

    let timer = 0; let ctrl = null; let shown = ''; let active = -1;
    const options = () => [...panel.querySelectorAll('[role=option]')];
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
    const remember = () => {
      const q = input.value.trim();
      if (searchable(q)) save([q, ...recent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 5));
    };

    function setActive(i) {
      const list = options();
      active = i;
      list.forEach((o, n) => { o.classList.toggle('active', n === i); o.setAttribute('aria-selected', String(n === i)); });
      if (list[i]) {
        input.setAttribute('aria-activedescendant', list[i].id);
        list[i].scrollIntoView({ block: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    }
    function open() {
      if (!panel.childNodes.length) return;
      panel.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      // Panel domyślnie wyrównany do prawej krawędzi pola; gdy pole stoi przy lewej
      // krawędzi ekranu (np. nagłówek „centered”), wyrównaj go do lewej.
      panel.style.left = panel.style.right = '';
      if (panel.getBoundingClientRect().left < 8) { panel.style.left = '0'; panel.style.right = 'auto'; }
      panel.style.maxHeight = `${Math.max(160, innerHeight - panel.getBoundingClientRect().top - 12)}px`;
    }
    function close() {
      panel.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      setActive(-1);
    }
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text) e.textContent = text;
      return e;
    };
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
      }
      shown = ''; active = -1;
      if (document.activeElement === input) open();
    }
    async function search(q) {
      if (ctrl) ctrl.abort();
      const mine = new AbortController();
      ctrl = mine;
      form.classList.add('qs-busy');
      live.textContent = d.qsLoading;
      try {
        const r = await fetch(`${d.qs}?q=${encodeURIComponent(q)}`, { signal: mine.signal, credentials: 'same-origin' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const text = await r.text();
        if (input.value.trim() !== q) return;
        panel.innerHTML = text;
        shown = q; active = -1;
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
      } else if (q === shown) open();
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
    function choose(o) {
      if (o.dataset.q) {
        input.value = o.dataset.q;
        clearTimeout(timer);
        search(o.dataset.q);
        return;
      }
      remember();
      close();
      location.href = o.href;
    }

    input.addEventListener('input', update);
    input.addEventListener('focus', update);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      const list = panel.hidden ? [] : options();
      if (e.key === 'Escape') {
        if (!panel.hidden) { e.preventDefault(); close(); } else if (form.qsBack) { e.preventDefault(); form.qsBack.focus(); form.qsBack = null; }
      } else if (e.key === 'Enter') {
        if (list[active]) { e.preventDefault(); choose(list[active]); } else remember(); // the form goes to /search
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
      if (o.dataset.q) { e.preventDefault(); choose(o); } else remember();
    });
    form.addEventListener('submit', remember);
    form.addEventListener('focusout', (e) => { if (!form.contains(e.relatedTarget)) close(); });
    const outside = (e) => { if (!form.contains(e.target)) close(); };
    document.addEventListener('pointerdown', outside);
    // the field had the focus (or text) before this script arrived
    if (document.activeElement === input) update();
    return () => document.removeEventListener('pointerdown', outside);
  });
})();
