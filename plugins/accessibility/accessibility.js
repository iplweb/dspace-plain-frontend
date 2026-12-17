// plugins/accessibility: the panel of display settings (index.mjs). The
// settings are attributes on <html>, kept in localStorage: "plain-a11y" (JSON:
// contrast "high"/"normal", motion "reduce"/"normal", and the on/off
// settings), "plain-text-size" and plain's "plain-scheme". The head script of
// index.mjs applies them before the first paint; this script shows the button,
// opens and closes the panel and saves changes.
(() => {
  const KEY = 'plain-a11y';
  const SIZE_KEY = 'plain-text-size';
  const SCHEME_KEY = 'plain-scheme';
  const FLAGS = ['spacing', 'font', 'left', 'links', 'focus'];
  const root = document.documentElement;
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  const media = (query) => Boolean(window.matchMedia && matchMedia(query).matches);

  // storage may be blocked (privacy settings): the settings then apply to this page only
  function load() {
    try {
      const value = JSON.parse(localStorage.getItem(KEY) || '{}');
      return value && typeof value === 'object' ? value : {};
    } catch (error) {
      if (error instanceof DOMException || error instanceof SyntaxError) {
        return {};
      }
      throw error;
    }
  }
  function store(key, value) {
    try {
      if (value === null || value === '') {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, value);
      }
    } catch (error) {
      if (!(error instanceof DOMException)) {
        throw error;
      }
    }
  }
  function setAttr(name, on, value = '') {
    if (on) {
      root.setAttribute(name, value);
    } else {
      root.removeAttribute(name);
    }
  }

  // light / dark: the default is the theme's (the iplweb theme: data-ap-scheme) or the device's
  function defaultScheme() {
    const system = media('(prefers-color-scheme: dark)') ? 'dark' : 'light';
    const def = root.hasAttribute('data-ap') ? root.getAttribute('data-ap-scheme') : 'system';
    return !def || def === 'system' ? system : def;
  }
  const currentScheme = () => root.dataset.scheme || defaultScheme();
  // the iplweb theme may switch the light/dark choice off (no data-ap-toggle)
  const schemeOffered = () => !root.hasAttribute('data-ap') || root.hasAttribute('data-ap-toggle');
  function setScheme(mode) {
    if (mode === defaultScheme()) {
      delete root.dataset.scheme;
      store(SCHEME_KEY, null);
    } else {
      root.dataset.scheme = mode;
      store(SCHEME_KEY, mode);
    }
  }

  // contrast and motion: "on" is the device's setting until the visitor decides
  const DEVICE = { contrast: '(prefers-contrast: more)', motion: '(prefers-reduced-motion: reduce)' };
  const ON = { contrast: 'high', motion: 'reduce' };
  function setDeviceDefault(prefs, name, on) {
    if (on === media(DEVICE[name])) {
      delete prefs[name];
    } else {
      prefs[name] = on ? ON[name] : 'normal';
    }
  }

  function apply(prefs) {
    setAttr('data-contrast', prefs.contrast ? prefs.contrast === 'high' : media(DEVICE.contrast), 'high');
    setAttr('data-a11y-motion', prefs.motion ? prefs.motion === 'reduce' : media(DEVICE.motion));
    for (const flag of FLAGS) {
      setAttr(`data-a11y-${flag}`, Boolean(prefs[flag]));
    }
  }

  // the panels' controls show what the page shows
  function sync(scope = document) {
    const changed = FLAGS.some((f) => root.hasAttribute(`data-a11y-${f}`)) || root.hasAttribute('data-text-size')
      || Object.keys(load()).length > 0 || Boolean(root.dataset.scheme);
    for (const box of scope.querySelectorAll('[data-a11y]')) {
      box.toggleAttribute('data-a11y-changed', changed);
      const form = box.querySelector('form');
      const modes = form.querySelector('[data-a11y-modes]');
      if (modes) {
        modes.hidden = !schemeOffered();
        for (const input of form.elements.scheme ? [...form.elements.scheme] : []) {
          input.checked = input.value === currentScheme();
        }
      }
      for (const input of [...form.elements.size]) {
        input.checked = input.value === (root.getAttribute('data-text-size') ?? '');
      }
      form.elements.contrast.checked = root.getAttribute('data-contrast') === 'high';
      form.elements.motion.checked = root.hasAttribute('data-a11y-motion');
      for (const flag of FLAGS) {
        form.elements[flag].checked = root.hasAttribute(`data-a11y-${flag}`);
      }
    }
  }

  function open(box, show) {
    const button = box.querySelector('.a11y-toggle');
    if (!button) {
      return; // the settings page: always open
    }
    const panel = box.querySelector('.a11y-panel');
    if (show) {
      for (const other of document.querySelectorAll('[data-a11y] .a11y-toggle[aria-expanded="true"]')) {
        open(other.closest('[data-a11y]'), false);
      }
      sync(box.parentElement ?? document);
    }
    // opens towards the wider side of the window (the utility bar's tools are on the left)
    const rect = button.getBoundingClientRect();
    panel.classList.toggle('a11y-start', rect.left + rect.width / 2 < document.documentElement.clientWidth / 2);
    panel.hidden = !show;
    button.setAttribute('aria-expanded', show ? 'true' : 'false');
  }

  onPage((doc) => {
    for (const box of doc.querySelectorAll('[data-a11y]')) {
      box.hidden = false;
    }
    sync(doc);
  });

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-a11y] .a11y-toggle');
    if (button) {
      const box = button.closest('[data-a11y]');
      open(box, button.getAttribute('aria-expanded') !== 'true');
      return;
    }
    const reset = event.target.closest('[data-a11y-reset]');
    if (reset) {
      store(KEY, null);
      store(SIZE_KEY, null);
      root.removeAttribute('data-text-size');
      if (schemeOffered()) {
        setScheme(defaultScheme());
      }
      apply({});
      sync();
      return;
    }
    // a click elsewhere closes an open panel
    for (const box of document.querySelectorAll('[data-a11y]')) {
      if (!box.contains(event.target) && box.querySelector('.a11y-toggle[aria-expanded="true"]')) {
        open(box, false);
      }
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') {
      return;
    }
    const box = event.target.closest?.('[data-a11y]');
    if (box && box.querySelector('.a11y-toggle[aria-expanded="true"]')) {
      open(box, false);
      box.querySelector('.a11y-toggle').focus();
    }
  });

  // leaving the panel with the keyboard (Tab past its last control) closes it
  document.addEventListener('focusout', (event) => {
    const box = event.target.closest?.('[data-a11y]');
    if (box && event.relatedTarget && !box.contains(event.relatedTarget)) {
      open(box, false);
    }
  });

  document.addEventListener('submit', (event) => {
    if (event.target.matches('.a11y-panel')) {
      event.preventDefault(); // Enter in the panel: nothing to send
    }
  });

  document.addEventListener('change', (event) => {
    const input = event.target;
    if (!input.closest?.('.a11y-panel')) {
      return;
    }
    const prefs = load();
    if (input.name === 'scheme') {
      setScheme(input.value);
    } else if (input.name === 'size') {
      setAttr('data-text-size', Boolean(input.value), input.value);
      store(SIZE_KEY, input.value);
    } else if (input.name === 'contrast' || input.name === 'motion') {
      setDeviceDefault(prefs, input.name, input.checked);
    } else if (FLAGS.includes(input.name)) {
      if (input.checked) {
        prefs[input.name] = true;
      } else {
        delete prefs[input.name];
      }
    }
    store(KEY, Object.keys(prefs).length ? JSON.stringify(prefs) : null);
    apply(prefs);
    sync();
  });
})();
