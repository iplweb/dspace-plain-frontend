// Name suggestions (contrib/plugins/iplweb-name-suggest), loaded by ns-loader.js
// on pages with name fields. While typing in such a field, a list under it
// offers the names already in the repository (from this server's
// /_iplweb/name-suggest, never REST directly) and, last, "Add new: «text»",
// which keeps the text. ARIA combobox: the field is the combobox, the list
// its listbox, the highlighted option its aria-activedescendant, and a
// status region tells how many names were found. Keys: ↓/↑ move, Enter
// takes the option, Escape closes. A "name" field (last name, first name)
// gets both parts from "Last, First".
//
// Fields: in the submission form, rows with a [data-ns] hook (slot
// submission.field.row); in the item metadata editor, values of the fields
// listed in data-ns-fields. Everything is delegated from the document, so rows
// added later and content swapped in (plain:load) work without setup. A
// chosen value is set as if typed: input and change events, which the
// submission's autosave listens to.
(() => {
  if (window.plainNameSuggest) {
    window.plainNameSuggest.init();
    return;
  }
  const MIN = 2;
  const DEBOUNCE_MS = 250;
  let panel = null; // the list, moved under the field being edited
  let list = null;
  let live = null; // the status region
  let current = null; // { input, field, kind, part, box }
  let items = []; // [{ value, count, isNew, el }]
  let active = -1;
  let shown = ''; // the query the list shows
  let timer = 0;
  let ctrl = null;
  let setting = false; // events of a value set here are not typing

  const config = () => {
    const el = document.querySelector('[data-ns-config]');
    return el ? el.dataset : null;
  };
  const fill = (template, vars) => String(template || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined ? '' : String(vars[k])));
  const split = (value) => {
    const i = value.indexOf(',');
    return i < 0 ? [value.trim(), ''] : [value.slice(0, i).trim(), value.slice(i + 1).trim()];
  };

  /** What a field is: { input, field (metadata), kind (onebox | name), part (v | p1 | p2), box } or null. */
  function target(el) {
    if (!el || !el.tagName) return null;
    const tag = el.tagName.toUpperCase();
    if (!(tag === 'TEXTAREA' || (tag === 'INPUT' && el.type === 'text'))) return null;
    const name = el.name || '';
    // the submission form: a hook in the row (or the cell of a group row)
    const box = el.closest('[data-vocab-cell], [data-repeat-row]');
    const hook = box && box.querySelector('[data-ns]');
    if (hook) {
      const part = /\.(v|p1|p2)$/.exec(name);
      return part ? {
        input: el, field: hook.dataset.ns, kind: hook.dataset.nsKind === 'name' ? 'name' : 'onebox', part: part[1], box,
      } : null;
    }
    // the item metadata editor: m.<field>.<place>.value, n.<k>.value with its n.<k>.field
    const c = config();
    if (!c || !c.nsFields) return null;
    let field = null;
    let m = /^m\.(.+)\.\d+\.value$/.exec(name);
    if (m) {
      [, field] = m;
    } else {
      m = /^n\.(\d+)\.value$/.exec(name);
      const form = m && el.closest('form');
      const chosen = form && form.querySelector(`[name="n.${m[1]}.field"]`);
      field = chosen ? chosen.value.trim() : null;
    }
    if (!field || !c.nsFields.split(',').includes(field)) return null;
    return {
      input: el, field, kind: 'onebox', part: 'v', box: el.closest('td') || el.parentElement,
    };
  }

  function parts(t) {
    return [t.box.querySelector('input[name$=".p1"]'), t.box.querySelector('input[name$=".p2"]')];
  }
  /** The value as it would be saved ("Last, First" for a name pair). */
  function typed(t) {
    if (t.kind !== 'name') return t.input.value.trim();
    const [p1, p2] = parts(t).map((el) => (el ? el.value.trim() : ''));
    return p1 && p2 ? `${p1}, ${p2}` : p1 || p2;
  }
  /** What is searched: the field's text; in the first-name box the whole name. */
  function queryOf(t) {
    return t.kind === 'name' && t.part !== 'p2' ? t.input.value.trim() : typed(t);
  }

  function prepare(input) {
    if (input.getAttribute('role') === 'combobox') return;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', 'ns-list');
    input.setAttribute('autocomplete', 'off');
  }

  function ensurePanel() {
    if (panel && panel.isConnected && live && live.isConnected) return;
    if (panel) panel.remove();
    if (live) live.remove();
    panel = document.createElement('div');
    panel.className = 'ns-panel';
    panel.hidden = true;
    list = document.createElement('ul');
    list.id = 'ns-list';
    list.className = 'ns-list';
    list.setAttribute('role', 'listbox');
    panel.append(list);
    // keep the focus in the field when an option is clicked or tapped
    panel.addEventListener('mousedown', (e) => e.preventDefault());
    panel.addEventListener('click', (e) => {
      const li = e.target.closest('[role=option]');
      if (li) choose(Number(li.dataset.index));
    });
    live = document.createElement('div');
    live.className = 'ns-live';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    document.body.append(live);
  }

  function setActive(i) {
    active = i;
    items.forEach((it, n) => {
      it.el.classList.toggle('active', n === i);
      it.el.setAttribute('aria-selected', String(n === i));
    });
    if (current && items[i]) {
      current.input.setAttribute('aria-activedescendant', items[i].el.id);
      if (items[i].el.scrollIntoView) items[i].el.scrollIntoView({ block: 'nearest' });
    } else if (current) current.input.removeAttribute('aria-activedescendant');
  }

  function open() {
    if (!current || !items.length) return;
    const { input, box } = current;
    if (panel.parentNode !== box) box.append(panel);
    box.classList.add('ns-anchor');
    const ir = input.getBoundingClientRect();
    const br = box.getBoundingClientRect();
    panel.style.left = `${ir.left - br.left}px`;
    panel.style.top = `${ir.bottom - br.top}px`;
    panel.style.minWidth = `${ir.width}px`;
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function close() {
    clearTimeout(timer);
    if (panel) panel.hidden = true;
    active = -1;
    if (current) {
      current.input.setAttribute('aria-expanded', 'false');
      current.input.removeAttribute('aria-activedescendant');
    }
  }
  const isOpen = () => Boolean(panel && !panel.hidden && items.length);

  function render(t, names, status) {
    const c = config() || {};
    ensurePanel();
    const text = typed(t);
    items = names.map((n) => ({ value: n.value, count: n.count, isNew: false }));
    if (text && !names.some((n) => n.value === text)) items.push({ value: text, isNew: true });
    list.textContent = '';
    list.setAttribute('aria-label', c.nsList || '');
    items.forEach((it, i) => {
      const li = document.createElement('li');
      li.id = `ns-opt-${i}`;
      li.className = it.isNew ? 'ns-opt ns-new' : 'ns-opt';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      li.dataset.index = String(i);
      if (it.isNew) {
        li.textContent = fill(c.nsNew, { text });
      } else {
        const name = document.createElement('span');
        name.className = 'ns-name';
        name.textContent = it.value;
        li.append(name);
        if (typeof it.count === 'number') {
          const count = document.createElement('span');
          count.className = 'ns-count';
          count.textContent = String(it.count);
          count.title = fill(c.nsCount, { count: it.count });
          li.append(count);
        }
      }
      it.el = li;
      list.append(li);
    });
    live.textContent = status || '';
    active = -1;
    t.input.removeAttribute('aria-activedescendant');
    open();
  }

  async function search(t, q) {
    const c = config();
    if (!c) return;
    if (ctrl) ctrl.abort();
    const mine = new AbortController();
    ctrl = mine;
    let answer = null;
    try {
      const r = await fetch(`${c.nsEndpoint}?field=${encodeURIComponent(t.field)}&q=${encodeURIComponent(q)}`, {
        signal: mine.signal, credentials: 'same-origin', headers: { Accept: 'application/json' },
      });
      if (r.ok) answer = await r.json();
      else console.warn('name suggestions: HTTP', r.status);
    } catch (e) {
      if (e.name === 'AbortError') return; // a newer query replaced this one
      if (!(e instanceof TypeError || e instanceof SyntaxError)) throw e;
      console.warn('name suggestions failed', e); // network down, an answer that is not JSON
    } finally {
      if (ctrl === mine) ctrl = null;
    }
    if (current !== t || document.activeElement !== t.input || queryOf(t) !== q) return; // typed on meanwhile
    shown = q;
    render(t, answer && Array.isArray(answer.names) ? answer.names : [], answer ? answer.status : c.nsFailed);
  }

  function schedule(t) {
    clearTimeout(timer);
    const q = queryOf(t);
    if (q.length < MIN) {
      if (ctrl) ctrl.abort();
      shown = '';
      close();
      return;
    }
    timer = setTimeout(search, DEBOUNCE_MS, t, q);
  }

  /** Sets a value as if typed: input and change events (autosave, type-bind, unsaved-changes note). */
  function setValue(t, value) {
    const changed = [];
    const put = (el, v) => {
      if (el && el.value !== v) {
        el.value = v;
        changed.push(el);
      }
    };
    if (t.kind === 'name') {
      const [p1, p2] = parts(t);
      const [last, first] = split(value);
      put(p1, last);
      put(p2, first);
    } else {
      put(t.input, value);
    }
    setting = true;
    try {
      changed.forEach((el) => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    } finally {
      setting = false;
    }
  }

  function choose(i) {
    const it = items[i];
    if (!it || !current) return;
    if (!it.isNew) setValue(current, it.value); // "Add new" keeps what was typed
    shown = queryOf(current);
    close();
  }

  function focusOn(el) {
    if (current && current.input === el) return current;
    const t = target(el);
    if (!t) return null;
    if (current) close();
    current = t;
    shown = '';
    items = [];
    prepare(el);
    return t;
  }

  document.addEventListener('focusin', (e) => { focusOn(e.target); });
  document.addEventListener('input', (e) => {
    if (setting) return;
    const t = focusOn(e.target);
    if (t) schedule(t);
  });
  document.addEventListener('keydown', (e) => {
    if (!current || e.target !== current.input || e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!isOpen()) {
        const q = queryOf(current);
        if (e.key !== 'ArrowDown' || q.length < MIN) return;
        e.preventDefault();
        if (q === shown && items.length) open();
        else {
          clearTimeout(timer);
          search(current, q);
        }
        return;
      }
      e.preventDefault();
      const n = items.length;
      setActive(e.key === 'ArrowDown' ? (active + 1) % n : (active <= 0 ? n - 1 : active - 1));
    } else if (e.key === 'Enter') {
      if (!isOpen()) return; // the form's own Enter (save)
      e.preventDefault();
      if (active >= 0) choose(active);
      else close(); // keeps the typed text
    } else if (e.key === 'Escape') {
      if (isOpen()) {
        e.preventDefault();
        close();
      }
    } else if (e.key === 'Tab') {
      close();
    }
  });
  document.addEventListener('focusout', (e) => {
    if (current && e.target === current.input) close();
  });

  /** After a content swap (plain:load): forget the old page's field and list. */
  function init() {
    close();
    if (ctrl) ctrl.abort();
    current = null;
    items = [];
    shown = '';
    if (panel && !panel.isConnected) panel = null;
  }
  document.addEventListener('plain:load', init);
  window.plainNameSuggest = { init };
  // the field had the focus before this script arrived
  if (document.activeElement) focusOn(document.activeElement);
})();
