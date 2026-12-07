// The appearance designer, made immediate (the page works without this):
// changes are posted in the background as they happen, the panel is replaced
// with the server's answer and the preview frame is restyled in place (new
// stylesheet and <html> attributes), without reloading the page shown in it.
(() => {
  const root = document.getElementById('apd');
  if (!root) {
    return;
  }
  const form = () => document.getElementById('apd-form');
  const frame = () => root.querySelector('.apd-frame');
  let busy = false;
  let queued = null;

  /** Restyle the page in the frame: the draft's stylesheet, attributes and mode. */
  function restyle() {
    const el = frame();
    const doc = el?.contentDocument;
    if (!doc?.documentElement) {
      return;
    }
    const data = JSON.parse(el.dataset.apFrame || '{}');
    const html = doc.documentElement;
    for (const attr of [...html.attributes]) {
      if (attr.name.startsWith('data-ap') && attr.name !== 'data-ap-page' && attr.name !== 'data-ap-frame') {
        html.removeAttribute(attr.name);
      }
    }
    for (const [name, value] of Object.entries(data.attrs || {})) {
      html.setAttribute(name, value);
    }
    html.setAttribute('data-ap-frame', '');
    html.toggleAttribute('data-ap-frame-admin', Boolean(data.admin));
    if (data.mode) {
      html.setAttribute('data-scheme', data.mode);
    } else {
      html.removeAttribute('data-scheme');
    }
    let link = doc.getElementById('ap-theme');
    if (!link) {
      link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.id = 'ap-theme';
      doc.head.appendChild(link);
    }
    if (link.getAttribute('href') !== data.css) {
      // swap when the new sheet is loaded, so the page does not flash unstyled
      const next = link.cloneNode();
      next.href = data.css;
      next.addEventListener('load', () => link.remove(), { once: true });
      link.removeAttribute('id');
      next.id = 'ap-theme';
      link.after(next);
    }
  }

  /** Replace the parts of the designer that come from the server; keep the frame and the focus. */
  function swap(text) {
    const next = new DOMParser().parseFromString(text, 'text/html').getElementById('apd');
    if (!next) {
      return false;
    }
    const active = document.activeElement;
    const focusKey = active && root.contains(active)
      ? (active.id ? `#${CSS.escape(active.id)}` : active.name ? `[name="${CSS.escape(active.name)}"]${active.value && active.type === 'submit' ? `[value="${CSS.escape(active.value)}"]` : ''}` : null)
      : null;
    const scroll = root.querySelector('.apd-panel-body')?.scrollTop ?? 0;
    for (const selector of ['.apd-top', '.apd-rail', '.apd-panel', 'input[name="_fields"]', 'input[name="_token"]']) {
      const mine = form().querySelector(selector);
      const theirs = next.querySelector(`#apd-form ${selector}`);
      if (mine && theirs) {
        mine.replaceWith(theirs);
      }
    }
    frame().dataset.apFrame = next.querySelector('.apd-frame').dataset.apFrame;
    root.dataset.step = next.dataset.step;
    const body = root.querySelector('.apd-panel-body');
    if (body) {
      body.scrollTop = scroll;
    }
    if (focusKey) {
      root.querySelector(focusKey)?.focus({ preventScroll: true });
    }
    restyle();
    return true;
  }

  async function post(data) {
    if (busy) {
      queued = data;
      return;
    }
    busy = true;
    root.setAttribute('aria-busy', 'true');
    try {
      const res = await fetch(form().action, {
        method: 'POST',
        body: data,
        headers: { 'X-Requested-With': 'dspace-appearance' },
        credentials: 'same-origin',
      });
      const text = await res.text();
      if (!res.ok || !swap(text)) {
        // anything unexpected (session ended, error page): show it as a normal page would
        document.open();
        document.write(text);
        document.close();
        return;
      }
    } finally {
      busy = false;
      root.removeAttribute('aria-busy');
    }
    if (queued) {
      const again = queued;
      queued = null;
      post(again);
    }
  }

  const formData = (submitter) => new URLSearchParams(new FormData(form(), submitter));

  root.addEventListener('submit', (event) => {
    if (event.target.id !== 'apd-form') {
      return; // the import form posts normally
    }
    const submitter = event.submitter;
    if (submitter?.hasAttribute('data-confirm')) {
      return; // removing the theme: confirmed by the forms kit, posted normally
    }
    event.preventDefault();
    post(formData(submitter));
  });

  // a changed control applies at once (as in dspace-iplweb); text fields when they are left
  root.addEventListener('change', (event) => {
    const el = event.target;
    if (!el.form || el.form.id !== 'apd-form' || ['imitateUrl', 'publishNote'].includes(el.name)) {
      if (el.matches?.('[data-apd-import]') && el.files?.length) {
        document.getElementById('apd-import').requestSubmit();
      }
      return;
    }
    post(formData());
  });

  // sliders show their value while moving; custom CSS is previewed as it is typed
  let typing = null;
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.type === 'range') {
      const out = el.parentElement.querySelector('output');
      if (out) {
        out.textContent = el.value + out.textContent.replace(/^[-\d.]+/, '');
      }
    } else if (el.name === 'customCss') {
      clearTimeout(typing);
      typing = setTimeout(() => post(formData()), 600);
    }
  });

  // Ctrl+Z / Ctrl+Y outside text fields
  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.target.closest?.('textarea, input[type=text], input[type=url]')) {
      return;
    }
    const redo = event.key === 'y' || event.key === 'Z' || (event.key === 'z' && event.shiftKey);
    const undo = event.key === 'z' && !event.shiftKey;
    if (undo || redo) {
      const button = form().querySelector(`button[name="do"][value="${undo ? 'undo' : 'redo'}"]`);
      if (button && !button.disabled) {
        event.preventDefault();
        button.click();
      }
    }
  });

  // pages opened in the frame are shown with the draft by the server; restyle covers the edits since
  frame()?.addEventListener('load', restyle);
})();
