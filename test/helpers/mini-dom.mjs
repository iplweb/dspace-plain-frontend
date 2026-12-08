// A very small DOM for running browser scripts in node:vm: elements with
// attributes, dataset, classList, style, children, events that bubble to the
// document and window, focus, and querySelector/closest/matches for simple
// selectors (tag, #id, .class, [attr], [attr=v], [attr^=v], [attr$=v], comma
// lists, the descendant combinator), replaceWith, insertBefore, <details> open. Enough
// for the scripts tested with it, not a browser.

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** One compound selector -> a test(element). */
function compile(selector) {
  const parts = [];
  const re = /([a-zA-Z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:([\^$*]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/gy;
  let m;
  let at = 0;
  const text = selector.trim();
  while (at < text.length) {
    re.lastIndex = at;
    m = re.exec(text);
    if (!m) {
      throw new Error(`mini-dom: unsupported selector "${selector}"`);
    }
    at = re.lastIndex;
    if (m[1]) {
      const tag = m[1].toUpperCase();
      parts.push((el) => el.tagName === tag);
    } else if (m[2]) {
      parts.push((el) => el.getAttribute('id') === m[2]);
    } else if (m[3]) {
      parts.push((el) => el.classList.contains(m[3]));
    } else {
      const name = m[4];
      const op = m[5];
      const value = m[6] ?? m[7] ?? m[8];
      parts.push((el) => {
        const v = el.getAttribute(name);
        if (v === null) {
          return false;
        }
        if (!op) {
          return true;
        }
        if (op === '=') {
          return v === value;
        }
        if (op === '^=') {
          return v.startsWith(value);
        }
        if (op === '$=') {
          return v.endsWith(value);
        }
        return v.includes(value);
      });
    }
  }
  return (el) => parts.every((p) => p(el));
}

/** A compound selector, or a descendant chain of them ("nav.pagination a"). */
function chain(selector) {
  const parts = selector.trim().match(/(?:[^\s"'[]|\[[^\]]*\]|"[^"]*"|'[^']*')+/g).map(compile);
  const last = parts.pop();
  return (el) => {
    if (!last(el)) {
      return false;
    }
    let i = parts.length - 1;
    for (let up = el.parentNode; up instanceof MiniElement && i >= 0; up = up.parentNode) {
      if (parts[i](up)) {
        i -= 1;
      }
    }
    return i < 0;
  };
}

function matcher(selector) {
  const tests = selector.split(',').map(chain);
  return (el) => tests.some((t) => t(el));
}

export class MiniEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.defaultPrevented = false;
    this.propagationStopped = false;
    Object.assign(this, init);
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.propagationStopped = true;
  }
}

class Target {
  constructor() {
    this.listeners = {};
  }

  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }

  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn);
  }

  fire(event) {
    event.currentTarget = this;
    for (const fn of [...(this.listeners[event.type] ?? [])]) {
      fn.call(this, event);
    }
  }
}

export class MiniElement extends Target {
  constructor(document, tagName) {
    super();
    this.ownerDocument = document;
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.text = '';
    this.value = '';
    const self = this;
    this.dataset = new Proxy({}, {
      get: (_, key) => (typeof key === 'string' ? self.getAttribute(`data-${kebab(key)}`) ?? undefined : undefined),
      set: (_, key, v) => {
        self.setAttribute(`data-${kebab(key)}`, String(v));
        return true;
      },
      has: (_, key) => self.hasAttribute(`data-${kebab(key)}`),
      ownKeys: () => [...self.attributes.keys()].filter((k) => k.startsWith('data-')).map((k) => camel(k.slice(5))),
      getOwnPropertyDescriptor: (_, key) => ({ enumerable: true, configurable: true, value: self.getAttribute(`data-${kebab(key)}`) }),
    });
    this.classList = {
      contains: (c) => (self.getAttribute('class') ?? '').split(/\s+/).includes(c),
      add: (...cs) => {
        const set = new Set((self.getAttribute('class') ?? '').split(/\s+/).filter(Boolean));
        cs.forEach((c) => set.add(c));
        self.setAttribute('class', [...set].join(' '));
      },
      remove: (...cs) => {
        const set = new Set((self.getAttribute('class') ?? '').split(/\s+/).filter(Boolean));
        cs.forEach((c) => set.delete(c));
        self.setAttribute('class', [...set].join(' '));
      },
      toggle: (c, on) => {
        const want = on === undefined ? !self.classList.contains(c) : Boolean(on);
        if (want) {
          self.classList.add(c);
        } else {
          self.classList.remove(c);
        }
        return want;
      },
    };
  }

  get id() { return this.getAttribute('id') ?? ''; }

  set id(v) { this.setAttribute('id', v); }

  get className() { return this.getAttribute('class') ?? ''; }

  set className(v) { this.setAttribute('class', v); }

  get name() { return this.getAttribute('name') ?? ''; }

  set name(v) { this.setAttribute('name', v); }

  get type() { return this.getAttribute('type') ?? (this.tagName === 'INPUT' ? 'text' : ''); }

  set type(v) { this.setAttribute('type', v); }

  get title() { return this.getAttribute('title') ?? ''; }

  set title(v) { this.setAttribute('title', v); }

  get hidden() { return this.hasAttribute('hidden'); }

  set hidden(v) {
    if (v) {
      this.setAttribute('hidden', '');
    } else {
      this.removeAttribute('hidden');
    }
  }

  get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }

  set textContent(v) {
    this.children.forEach((c) => { c.parentNode = null; });
    this.children = [];
    this.text = String(v);
  }

  get isConnected() {
    let el = this;
    while (el.parentNode) {
      el = el.parentNode;
    }
    return el === this.ownerDocument.documentElement;
  }

  get parentElement() { return this.parentNode instanceof MiniElement ? this.parentNode : null; }

  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }

  removeAttribute(name) { this.attributes.delete(name); }

  hasAttribute(name) { return this.attributes.has(name); }

  getAttributeNames() { return [...this.attributes.keys()]; }

  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentNode = this;
      this.children.push(node);
    }
  }

  appendChild(node) {
    this.append(node);
    return node;
  }

  /** Puts node in this element's place. */
  replaceWith(node) {
    const parent = this.parentNode;
    if (!parent) {
      return;
    }
    node.remove();
    const at = parent.children.indexOf(this);
    parent.children.splice(at, 1, node);
    node.parentNode = parent;
    this.parentNode = null;
  }

  insertBefore(node, ref) {
    if (!ref) {
      return this.appendChild(node);
    }
    node.remove();
    this.children.splice(this.children.indexOf(ref), 0, node);
    node.parentNode = this;
    return node;
  }

  /** <details open> */
  get open() { return this.hasAttribute('open'); }

  set open(v) {
    if (v) {
      this.setAttribute('open', '');
    } else {
      this.removeAttribute('open');
    }
  }

  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
  }

  contains(node) {
    for (let el = node; el; el = el.parentNode) {
      if (el === this) {
        return true;
      }
    }
    return false;
  }

  matches(selector) { return matcher(selector)(this); }

  closest(selector) {
    const test = matcher(selector);
    for (let el = this; el instanceof MiniElement; el = el.parentNode) {
      if (test(el)) {
        return el;
      }
    }
    return null;
  }

  * descendants() {
    for (const c of this.children) {
      yield c;
      yield* c.descendants();
    }
  }

  querySelectorAll(selector) {
    const test = matcher(selector);
    return [...this.descendants()].filter(test);
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  getBoundingClientRect() {
    return this.rect ?? {
      left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20,
    };
  }

  dispatchEvent(event) {
    event.target ??= this;
    const path = [];
    for (let el = this; el; el = el.parentNode) {
      path.push(el);
    }
    path.push(this.ownerDocument.defaultView);
    for (const node of event.bubbles ? path : [this]) {
      node.fire(event);
      if (event.propagationStopped) {
        break;
      }
    }
    return !event.defaultPrevented;
  }

  scrollIntoView() {
    this.ownerDocument.scrolledInto = this;
  }

  focus() {
    const doc = this.ownerDocument;
    if (doc.activeElement === this) {
      return;
    }
    const previous = doc.activeElement;
    doc.activeElement = this;
    if (previous && previous !== doc.body) {
      previous.dispatchEvent(new MiniEvent('focusout', { bubbles: true, relatedTarget: this }));
    }
    this.dispatchEvent(new MiniEvent('focusin', { bubbles: true }));
  }

  blur() {
    const doc = this.ownerDocument;
    if (doc.activeElement === this) {
      doc.activeElement = doc.body;
      this.dispatchEvent(new MiniEvent('focusout', { bubbles: true, relatedTarget: null }));
    }
  }
}

/**
 * A document with <html><head/><body/></html> and a window. Events bubble
 * from an element up to <html>, then to the document, then to the window.
 */
export function createDocument() {
  const window = new Target();
  const listeners = new Target();
  const document = {
    defaultView: window,
    addEventListener: (type, fn) => listeners.addEventListener(type, fn),
    removeEventListener: (type, fn) => listeners.removeEventListener(type, fn),
    dispatchEvent(event) {
      event.target ??= document;
      listeners.fire(event);
      if (event.bubbles && !event.propagationStopped) {
        window.fire(event);
      }
      return !event.defaultPrevented;
    },
  };
  const make = (tag, attrs = {}, ...children) => {
    const el = new MiniElement(document, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'value') {
        el.value = v;
      } else {
        el.setAttribute(k, v);
      }
    }
    el.append(...children);
    return el;
  };
  document.createElement = (tag) => make(tag);
  document.documentElement = make('html');
  document.head = make('head');
  document.body = make('body');
  document.documentElement.append(document.head, document.body);
  document.activeElement = document.body;
  document.querySelectorAll = (selector) => document.documentElement.querySelectorAll(selector);
  document.querySelector = (selector) => document.documentElement.querySelector(selector);
  const htmlFire = document.documentElement.fire.bind(document.documentElement);
  document.documentElement.fire = (event) => {
    htmlFire(event);
    if (!event.propagationStopped) {
      listeners.fire(event);
    }
  };
  return { document, window, make };
}
