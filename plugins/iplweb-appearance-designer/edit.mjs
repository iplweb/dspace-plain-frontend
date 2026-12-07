// The appearance designer's editing model: the draft theme with undo/redo,
// and every change the designer offers, as in dspace-iplweb's
// appearance-designer.component.ts (applyPreset, applyLayout, applyPalette,
// setMode, derive, colours of the other mode, home sections, imitation…).
// Pure: the state is a plain object kept in the server session; index.mjs
// turns form posts into calls of applyForm().

import { isThemeColor, parseColor, toHex, withAlpha } from '../../themes/iplweb/engine/color.mjs';
import { derivePalette, schemeColors } from '../../themes/iplweb/engine/palette.mjs';
import { PRESETS } from '../../themes/iplweb/engine/presets.mjs';
import { adminColors } from '../../themes/iplweb/engine/admin.mjs';
import {
  FONT_SETS, LAYOUTS, PALETTES, QUICK_PICKS, fontSetById, matchFonts, matchLayout, matchPalette, matchQuickPick,
  paletteById, withFonts, withLayout, withPalette,
} from '../../themes/iplweb/engine/schemes.mjs';
import { DEFAULT_THEME, HOME_SECTIONS, MODES, cloneTheme, hiddenSections } from '../../themes/iplweb/engine/theme.model.mjs';
import { parseThemeJson, validateTheme } from '../../themes/iplweb/engine/validate.mjs';

const UNDO_MAX = 100;
const MERGE_MS = 800;

/** Editor steps, in dspace-iplweb's order; preview: the page the frame shows. */
export const STEPS = [
  { id: 'style', preview: 'home' },
  { id: 'layout', preview: 'home', stage: 'layout' },
  { id: 'header', preview: 'home', stage: 'layout' },
  { id: 'home', preview: 'home', stage: 'layout' },
  { id: 'results', preview: 'search', stage: 'layout' },
  { id: 'item', preview: 'item', stage: 'layout' },
  { id: 'footer', preview: 'home', stage: 'layout' },
  { id: 'shape', preview: 'search', stage: 'layout' },
  { id: 'colors', preview: 'home', stage: 'colors' },
  { id: 'fonts', preview: 'home', stage: 'colors' },
  { id: 'admin', stage: 'colors' },
  { id: 'css', stage: 'more' },
  { id: 'imitate', stage: 'more' },
  { id: 'history', stage: 'more' },
];
export const stepById = (id) => STEPS.find((s) => s.id === id) ?? STEPS[0];

/** Fields edited as numbers (range inputs), with their limits as in the designer. */
export const RANGES = {
  'typography.baseSize': { min: 13, max: 21, step: 1, unit: 'px' },
  'typography.headingWeight': { min: 300, max: 900, step: 100, unit: '' },
  'typography.headingSpacing': { min: -0.05, max: 0.2, step: 0.01, unit: 'em' },
  'typography.lineHeight': { min: 1.2, max: 2, step: 0.05, unit: '' },
  'shape.radius': { min: 0, max: 32, step: 1, unit: 'px' },
  'header.logoHeight': { min: 20, max: 120, step: 2, unit: 'px' },
  'results.columns': { min: 2, max: 5, step: 1, unit: '' },
};
/** Fields edited as on/off switches. */
export const TOGGLES = ['header.sticky', 'header.megaMenu', 'header.accentBar', 'results.thumbnails', 'customCssExternal', 'scheme.toggle'];
/** Fields edited as one choice of a list (radio buttons, selects), with the theme model's values. */
export const CHOICE_PATHS = {
  header: 'header.variant', banner: 'home.banner', recent: 'home.recent', communities: 'home.communities',
  search: 'home.search', results: 'results.layout', filters: 'results.filters', item: 'item.layout', footer: 'footer.variant',
  width: 'layout.width', buttons: 'shape.buttons', shadow: 'shape.shadow', density: 'shape.density',
  headingCase: 'typography.headingCase', adminSidebar: 'admin.sidebar',
};
export const COLOR_KEYS = Object.keys(DEFAULT_THEME.colors);
export const ADMIN_COLOR_KEYS = ['bg', 'text', 'accent'];

export function getPath(obj, path) {
  return path.split('.').reduce((o, k) => o?.[k], obj);
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    o = o[k];
  }
  o[keys[keys.length - 1]] = value;
}

/** A new editing state, starting from the published theme (JSON text, '' or null for none). */
export function newState(publishedJson, seedJson = null) {
  const start = parseThemeJson(publishedJson || seedJson || '').theme ?? cloneTheme(DEFAULT_THEME);
  return { draft: start, undo: [], redo: [], previewMode: null, lastEdit: { path: '', at: 0 }, imitate: null, messages: [] };
}

/** Remember the draft for undo; quick edits of one field (sliders, typing) merge into one step. */
function snapshot(state, path, now = Date.now()) {
  if (path !== state.lastEdit.path || now - state.lastEdit.at > MERGE_MS) {
    state.undo.push(JSON.stringify(state.draft));
    if (state.undo.length > UNDO_MAX) {
      state.undo.shift();
    }
    state.redo = [];
  }
  state.lastEdit = { path, at: now };
}

export function set(state, path, value) {
  if (JSON.stringify(getPath(state.draft, path)) === JSON.stringify(value)) {
    return;
  }
  snapshot(state, path);
  setPath(state.draft, path, value);
}

export function replaceDraft(state, theme) {
  snapshot(state, `replace-${state.undo.length}-${Date.now()}`, 0);
  state.draft = cloneTheme(theme);
}

export function undo(state) {
  const prev = state.undo.pop();
  if (prev) {
    state.redo.push(JSON.stringify(state.draft));
    state.draft = JSON.parse(prev);
    state.lastEdit = { path: '', at: 0 };
  }
}

export function redo(state) {
  const next = state.redo.pop();
  if (next) {
    state.undo.push(JSON.stringify(state.draft));
    state.draft = JSON.parse(next);
    state.lastEdit = { path: '', at: 0 };
  }
}

function normalized(theme) {
  if (!theme) {
    return null;
  }
  const copy = cloneTheme(theme);
  copy.meta = {};
  return JSON.stringify(copy);
}

/** Whether the draft differs from what is published (the note "unpublished changes"). */
export function isDirty(state, publishedJson) {
  return normalized(state.draft) !== normalized(parseThemeJson(publishedJson || '').theme);
}

/** What the draft is made of: ids of the layout, palette, font set and ready-made set (null: custom). */
export function matchOf(theme) {
  return { layout: matchLayout(theme), palette: matchPalette(theme), fonts: matchFonts(theme), preset: matchQuickPick(theme) };
}

/** The ready-made set id when the theme is exactly one, else '' ("custom"). */
function withPresetId(theme) {
  theme.preset = QUICK_PICKS.find((q) => q.layout === matchLayout(theme) && q.palette === matchPalette(theme)
    && q.fonts === matchFonts(theme))?.id ?? '';
  return theme;
}

export function applyPreset(state, id) {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) {
    return;
  }
  const theme = cloneTheme(preset.theme);
  // the administrator's custom CSS and the admin sidebar's colours are not part of the sets
  theme.customCss = state.draft.customCss;
  theme.customCssExternal = state.draft.customCssExternal;
  theme.admin = cloneTheme(state.draft.admin);
  replaceDraft(state, theme);
}

export function applyLayout(state, id) {
  const layout = LAYOUTS.find((l) => l.id === id);
  if (layout) {
    replaceDraft(state, withPresetId(withLayout(state.draft, layout)));
  }
}

/** Another palette; its suggested fonts come with it unless the fonts were chosen by hand. */
export function applyPalette(state, id) {
  const palette = PALETTES.find((p) => p.id === id);
  if (!palette) {
    return;
  }
  const match = matchOf(state.draft);
  const before = match.palette ? paletteById(match.palette) : null;
  let theme = withPalette(state.draft, palette);
  const suggested = fontSetById(palette.fonts);
  if (suggested && (!match.fonts || match.fonts === before?.fonts)) {
    theme = withFonts(theme, suggested);
  }
  state.previewMode = null;
  replaceDraft(state, withPresetId(theme));
}

export function applyFonts(state, id) {
  const fonts = FONT_SETS.find((f) => f.id === id);
  if (fonts) {
    replaceDraft(state, withPresetId(withFonts(state.draft, fonts)));
  }
}

/** The mode shown in the preview and edited in the colours step. */
export const shownMode = (state) => state.previewMode ?? state.draft.mode;
/** Whether the colours step edits the other mode (scheme.alternate) instead of `colors`. */
export const editingAlternate = (state) => shownMode(state) !== state.draft.mode;
export const shownColors = (state) => schemeColors(state.draft, shownMode(state));

export function previewIn(state, mode) {
  if (MODES.includes(mode)) {
    state.previewMode = mode === state.draft.mode ? null : mode;
  }
}

function colorPath(state, key) {
  return editingAlternate(state) ? `scheme.alternate.${key}` : `colors.${key}`;
}

export function hex(color) {
  const c = parseColor(color);
  return c ? toHex({ ...c, a: 1 }) : '#000000';
}

export const alphaPercent = (color) => Math.round((parseColor(color)?.a ?? 1) * 100);

/** A colour typed or picked; translucent colours keep their opacity when only the hue is picked. */
export function setColor(state, key, { text, picked, alpha }) {
  const current = shownColors(state)[key];
  const path = colorPath(state, key);
  const typed = (text ?? '').trim();
  if (typed && typed !== current && isThemeColor(typed)) {
    set(state, path, typed);
    return;
  }
  const a = parseColor(current)?.a ?? 1;
  if (picked && /^#[0-9a-f]{6}$/i.test(picked) && picked.toLowerCase() !== hex(current).toLowerCase()) {
    set(state, path, a < 1 ? withAlpha(picked, a) : picked);
    return;
  }
  const percent = Number(alpha);
  if (alpha !== undefined && alpha !== null && alpha !== '' && Number.isFinite(percent) && percent !== alphaPercent(current)) {
    set(state, path, withAlpha(hex(current), Math.min(100, Math.max(0, percent)) / 100));
  }
}

export function resetColor(state, key) {
  if (key in state.draft.scheme.alternate) {
    snapshot(state, `reset-${key}-${Date.now()}`, 0);
    delete state.draft.scheme.alternate[key];
  }
}

export function resetAlternate(state) {
  snapshot(state, `reset-alternate-${Date.now()}`, 0);
  state.draft.scheme.alternate = {};
}

/** A whole palette from the primary colour (and the other mode derived again). */
export function derive(state) {
  snapshot(state, `derive-${Date.now()}`, 0);
  state.draft.colors = derivePalette(state.draft.colors.primary, state.draft.mode);
  state.draft.scheme.alternate = {};
  state.previewMode = null;
}

export function setMode(state, mode) {
  if (!MODES.includes(mode) || mode === state.draft.mode) {
    return;
  }
  snapshot(state, `mode-${Date.now()}`, 0);
  state.draft.mode = mode;
  state.draft.colors = derivePalette(state.draft.colors.primary, mode);
  state.draft.scheme.alternate = {};
  state.previewMode = null;
}

/** Sections of the home page in the editor: the shown ones in order, then the hidden ones. */
export function sections(theme) {
  return [
    ...theme.home.order.map((id) => ({ id, visible: true })),
    ...HOME_SECTIONS.filter((id) => !theme.home.order.includes(id)).map((id) => ({ id, visible: false })),
  ];
}

function setSections(state, list) {
  const order = list.filter((s) => s.visible).map((s) => s.id);
  set(state, 'home', { ...state.draft.home, order, hidden: hiddenSections(order) });
}

export function moveSection(state, index, delta) {
  const list = sections(state.draft);
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) {
    return;
  }
  [list[index], list[target]] = [list[target], list[index]];
  setSections(state, list);
}

/** Visibility of every section at once (checkboxes of a form). */
export function showSections(state, visibleIds) {
  const list = sections(state.draft).map((s) => ({ ...s, visible: visibleIds.includes(s.id) }));
  setSections(state, list);
}

/** Custom colours of the admin sidebar, starting from what the current style shows. */
export function customizeAdmin(state) {
  const mode = shownMode(state);
  const a = adminColors(state.draft, schemeColors(state.draft, mode), mode);
  snapshot(state, `admin-custom-${Date.now()}`, 0);
  state.draft.admin = { sidebar: 'custom', bg: a.bg, text: a.text, accent: a.marker };
}

/** Take the whole proposal of "imitate a site", or only its colours or fonts. */
export function applyImitation(state, part) {
  const proposal = state.imitate?.proposal;
  if (!proposal || !['all', 'colors', 'fonts'].includes(part)) {
    return;
  }
  const subset = part === 'all' ? proposal
    : part === 'colors' ? { mode: proposal.mode, colors: proposal.colors }
      : { typography: proposal.typography };
  const { theme } = validateTheme(subset, state.draft);
  if (part === 'all' && typeof proposal.name === 'string') {
    theme.name = proposal.name;
  }
  theme.preset = part === 'all' ? 'imitated' : theme.preset;
  replaceDraft(state, theme);
}

/** A theme from a JSON text (history entry, imported file); returns the problems found. */
export function loadJson(state, text) {
  const { theme, errors } = parseThemeJson(text);
  if (theme) {
    replaceDraft(state, theme);
  }
  return errors;
}

/**
 * Applies the fields of a designer form to the draft: every field the step
 * showed (_fields lists them, so an unticked switch means "off").
 */
export function applyFields(state, form) {
  const fields = (form.get('_fields') ?? '').split(',').filter(Boolean);
  for (const field of fields) {
    if (field === 'name') {
      const name = (form.get('name') ?? '').trim().slice(0, 120);
      if (name) {
        set(state, 'name', name);
      }
    } else if (field === 'customCss') {
      set(state, 'customCss', (form.get('customCss') ?? '').replace(/\r\n/g, '\n'));
    } else if (field in RANGES) {
      const n = Number.parseFloat(form.get(field) ?? '');
      const { min, max } = RANGES[field];
      if (Number.isFinite(n)) {
        set(state, field, Math.min(max, Math.max(min, n)));
      }
    } else if (TOGGLES.includes(field)) {
      set(state, field, form.get(field) === 'on' || form.get(field) === 'true');
    } else if (Object.values(CHOICE_PATHS).includes(field) || field === 'scheme.default'
      || field === 'typography.body' || field === 'typography.headings') {
      const value = form.get(field);
      if (value !== null) {
        set(state, field, value);
      }
    } else if (field === 'colors') {
      for (const key of COLOR_KEYS) {
        setColor(state, key, { text: form.get(`ct.${key}`), picked: form.get(`c.${key}`), alpha: form.get(`a.${key}`) });
      }
    } else if (field === 'admin.colors') {
      for (const key of ADMIN_COLOR_KEYS) {
        const value = form.get(`admin.${key}`);
        if (value && isThemeColor(value)) {
          set(state, `admin.${key}`, value);
        }
      }
    } else if (field === 'sections') {
      showSections(state, form.getAll('section'));
    }
  }
  // what the theme model does not allow goes back to a valid value (as on publishing)
  state.draft = validateTheme(state.draft).theme;
}

/** Runs a button's action ("do" field: name or name:argument). Returns false for an unknown one. */
export function runAction(state, action) {
  const [name, arg = ''] = String(action ?? '').split(':');
  switch (name) {
    case '': case 'apply': return true;
    case 'undo': undo(state); return true;
    case 'redo': redo(state); return true;
    case 'preset': applyPreset(state, arg); return true;
    case 'layout': applyLayout(state, arg); return true;
    case 'palette': applyPalette(state, arg); return true;
    case 'fonts': applyFonts(state, arg); return true;
    case 'mode': setMode(state, arg); return true;
    case 'preview-mode': previewIn(state, arg); return true;
    case 'derive': derive(state); return true;
    case 'reset-color': resetColor(state, arg); return true;
    case 'reset-alternate': resetAlternate(state); return true;
    case 'section-up': moveSection(state, Number(arg), -1); return true;
    case 'section-down': moveSection(state, Number(arg), 1); return true;
    case 'customize-admin': customizeAdmin(state); return true;
    case 'imitate-apply': applyImitation(state, arg); return true;
    default: return false;
  }
}
