// The draft of the home page editor: a portal.json object, changed by the
// editor's forms. No I/O here (index.mjs reads and publishes).
//
// Form names (one form per section; every button posts the whole form):
//   on                     "1": the section is shown (else its settings are kept in "_off")
//   v:<path>               a value (a text: v:<path>|<lang>)
//   b:<path>               marks a checkbox that is on the form (unchecked = false)
//   w:<path>               words, one per line
//   m:<path> / mo:<path>   ordered subset: the checked values / every value in order
//   icon:<key>, co         the cards' icons, the cards' order (keys)
//   cm:<id>                the counters' minimums (v:stats.labels.<id>|<lang> their labels)
// Paths are dotted from the draft's root, list items by index: footer.columns.0.links.1.href
// Buttons: do=apply | add:<path> | del:<path>.<i> | up:<path>.<i> | down:<path>.<i>
//          | mup:<path>:<value> | mdown:<path>:<value> | cup:<key> | cdown:<key>

import { SECTIONS, sectionById } from './schema.mjs';

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const OFF = '_off';

export function newState(data) {
  return { draft: isObject(data) ? clone(data) : {}, base: JSON.stringify(isObject(data) ? data : {}), messages: [] };
}

export const isDirty = (state) => JSON.stringify(state.draft) !== state.base;

/** The value at a dotted path, or undefined. */
export function getPath(obj, path) {
  let v = obj;
  for (const p of path.split('.')) {
    if (v === null || typeof v !== 'object') {
      return undefined;
    }
    v = v[p];
  }
  return v;
}

/** Sets (undefined: removes) the value at a dotted path, making objects and lists on the way. */
export function setPath(obj, path, value) {
  const parts = path.split('.');
  let v = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const p = parts[i];
    if (v[p] === null || typeof v[p] !== 'object') {
      if (value === undefined) {
        return;
      }
      v[p] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    }
    v = v[p];
  }
  const last = parts.at(-1);
  if (value === undefined) {
    if (Array.isArray(v)) {
      v[last] = '';
    } else {
      delete v[last];
    }
  } else {
    v[last] = value;
  }
}

/** Is the section shown (its key is an object or true)? */
export const isOn = (draft, id) => draft[id] !== undefined && draft[id] !== false && draft[id] !== null;

/** Turns a section on (its kept settings come back) or off (kept in "_off"). */
export function setOn(draft, id, on) {
  if (on && !isOn(draft, id)) {
    draft[id] = draft[OFF]?.[id] ?? {};
    if (draft[OFF]) {
      delete draft[OFF][id];
      if (!Object.keys(draft[OFF]).length) {
        delete draft[OFF];
      }
    }
  } else if (!on && isOn(draft, id)) {
    draft[OFF] = { ...draft[OFF], [id]: draft[id] === true ? {} : draft[id] };
    delete draft[id];
  }
  if (draft[id] === true) {
    draft[id] = {};
  }
}

/** A text of the form's language fields: one string when the languages agree (or only the first is filled). */
export function textValue(values, languages) {
  const filled = languages.filter((l) => (values[l] ?? '').trim() !== '');
  if (!filled.length) {
    return undefined;
  }
  const first = (values[languages[0]] ?? '').trim();
  if (filled.length === 1 && filled[0] === languages[0]) {
    return first;
  }
  if (filled.every((l) => values[l].trim() === first)) {
    return first;
  }
  return Object.fromEntries(filled.map((l) => [l, values[l].trim().replace(/\r\n?/g, '\n')]));
}

/** The text of one language of a value (string: every language). */
export function textOf(value, lang) {
  if (typeof value === 'string') {
    return value;
  }
  return isObject(value) ? String(value[lang] ?? '') : '';
}

/**
 * Applies a posted form to the draft (the section's fields only); returns
 * nothing. `languages`: the UI languages.
 */
export function applyForm(state, form, sectionId, languages) {
  const { draft } = state;
  const section = sectionById(sectionId);
  setOn(draft, section.id, form.get('on') === '1');
  if (!isOn(draft, section.id)) {
    return;
  }
  const texts = new Map(); // path -> { lang: text }
  for (const [name, value] of form.entries()) {
    if (name.startsWith('v:')) {
      const [path, lang] = name.slice(2).split('|');
      if (!path.startsWith(`${section.id}.`)) {
        continue;
      }
      if (lang) {
        texts.set(path, { ...texts.get(path), [lang]: String(value) });
      } else {
        const kind = form.get(`t:${path}`);
        const v = String(value).trim();
        if (kind === 'number') {
          setPath(draft, path, v === '' || !Number.isFinite(Number(v)) ? undefined : Math.round(Number(v)));
        } else if (kind === 'bool') {
          // a checkbox: handled with its b: marker below
        } else {
          setPath(draft, path, v === '' ? undefined : v);
        }
      }
    }
  }
  for (const [path, values] of texts) {
    setPath(draft, path, textValue(values, languages));
  }
  for (const name of form.keys()) {
    if (name.startsWith('b:')) {
      const path = name.slice(2);
      if (!path.startsWith(`${section.id}.`)) {
        continue;
      }
      const on = form.get(`v:${path}`) === '1';
      const old = getPath(draft, path);
      // a value other than true/false (popular.advanced: a link) is kept while checked
      setPath(draft, path, on ? (old && typeof old !== 'boolean' ? old : true) : false);
    } else if (name.startsWith('w:')) {
      const path = name.slice(2);
      if (path.startsWith(`${section.id}.`)) {
        const words = String(form.get(name)).split(/\r?\n/).map((w) => w.trim()).filter(Boolean);
        setPath(draft, path, words.length ? words : undefined);
      }
    } else if (name.startsWith('mo:')) {
      const path = name.slice(3);
      if (path.startsWith(`${section.id}.`)) {
        const checked = new Set(form.getAll(`m:${path}`).map(String));
        const values = form.getAll(name).map(String).filter((v) => checked.has(v));
        setPath(draft, path, form.get(`t:${path}`) === 'numbers' ? values.map(Number) : values);
      }
    }
  }
  if (section.id === 'stats') {
    const minimum = {};
    for (const [name, value] of form.entries()) {
      if (name.startsWith('cm:') && String(value).trim() !== '' && Number.isFinite(Number(value))) {
        minimum[name.slice(3)] = Math.max(0, Math.round(Number(value)));
      }
    }
    setPath(draft, 'stats.minimum', Object.keys(minimum).length ? minimum : undefined);
  }
  if (section.id === 'communities') {
    const icons = { ...(isObject(draft.communities.icons) ? draft.communities.icons : {}) };
    for (const [name, value] of form.entries()) {
      if (name.startsWith('icon:')) {
        const key = name.slice(5);
        if (value === '') {
          delete icons[key];
        } else {
          icons[key] = String(value);
        }
      }
    }
    draft.communities.icons = icons;
    const order = form.getAll('co').map(String);
    if (form.has('co')) {
      draft.communities.order = order;
    }
  }
  tidy(draft[section.id]);
}

/** Removes empty texts from lists, empty objects stay (a part with defaults). */
function tidy(v) {
  if (Array.isArray(v)) {
    for (let i = v.length - 1; i >= 0; i -= 1) {
      if (v[i] === '' || v[i] === undefined) {
        v.splice(i, 1);
      } else {
        tidy(v[i]);
      }
    }
  } else if (isObject(v)) {
    for (const k of Object.keys(v)) {
      tidy(v[k]);
    }
  }
}

const move = (list, i, d) => {
  const j = i + d;
  if (Array.isArray(list) && i >= 0 && j >= 0 && i < list.length && j < list.length) {
    [list[i], list[j]] = [list[j], list[i]];
  }
};

/** An empty item of a list field (schema item fields). */
function emptyItem(field) {
  if (field.itemText) {
    return '';
  }
  if (field.item.length === 1 && field.item[0].type === 'link') {
    return { label: '', href: '' };
  }
  return Object.fromEntries(field.item.filter((f) => f.type === 'list').map((f) => [f.key, []]));
}

/** The schema field of a list path (footer.columns.0.links → the links field of a column). */
export function listField(path) {
  const parts = path.split('.');
  let fields = sectionById(parts[0]).fields;
  let field = null;
  for (const p of parts.slice(1)) {
    if (/^\d+$/.test(p)) {
      fields = field?.item ?? [];
      continue;
    }
    field = fields.find((f) => f.key === p) ?? null;
    if (!field) {
      return null;
    }
  }
  return field?.type === 'list' ? field : null;
}

/** Runs the button of a form; false for an unknown one. `cards`: the keys of the cards shown, in order. */
export function runAction(state, action, cards = []) {
  const { draft } = state;
  const [name, ...rest] = action.split(':');
  const arg = rest.join(':');
  if (name === 'apply' || name === '') {
    return true;
  }
  if (name === 'add') {
    const field = listField(arg);
    if (!field) {
      return false;
    }
    const list = getPath(draft, arg);
    setPath(draft, arg, [...(Array.isArray(list) ? list : []), emptyItem(field)]);
    // an empty text item would be dropped by tidy(): keep it until the user types
    state.focus = `${arg}.${(Array.isArray(list) ? list.length : 0)}`;
    return true;
  }
  if (['del', 'up', 'down'].includes(name)) {
    const i = Number(arg.slice(arg.lastIndexOf('.') + 1));
    const path = arg.slice(0, arg.lastIndexOf('.'));
    const list = getPath(draft, path);
    if (!Array.isArray(list) || !listField(path)) {
      return false;
    }
    if (name === 'del') {
      list.splice(i, 1);
    } else {
      move(list, i, name === 'up' ? -1 : 1);
    }
    return true;
  }
  if (name === 'mup' || name === 'mdown') {
    const at = arg.lastIndexOf(':');
    const path = arg.slice(0, at);
    const value = arg.slice(at + 1);
    const list = getPath(draft, path);
    if (Array.isArray(list)) {
      move(list, list.indexOf(value), name === 'mup' ? -1 : 1);
    }
    return true;
  }
  if (name === 'cup' || name === 'cdown') {
    const order = [...cards];
    move(order, order.indexOf(arg), name === 'cup' ? -1 : 1);
    if (isObject(draft.communities)) {
      draft.communities.order = order;
    }
    return true;
  }
  return false;
}

/** Normalizes a configuration loaded into the editor (stats.minimum as one number → per counter). */
export function normalize(data) {
  const draft = isObject(data) ? clone(data) : {};
  for (const s of SECTIONS) {
    if (draft[s.id] === true) {
      draft[s.id] = {};
    }
  }
  if (isObject(draft.stats) && typeof draft.stats.minimum === 'number') {
    const min = draft.stats.minimum;
    draft.stats.minimum = Object.fromEntries((draft.stats.counters ?? ['items', 'authors', 'fulltext']).map((c) => [c, min]));
  }
  return draft;
}
