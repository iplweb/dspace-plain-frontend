// The appearance designer page, server-rendered: the same steps, controls and
// texts as dspace-iplweb's appearance-designer.component.html, as one form
// that works without JavaScript (every button posts, the preview frame
// reloads). designer.js makes it immediate (posts in the background, swaps
// the panel, restyles the frame without reloading it).

import { html, raw } from '../../../src/core/html.mjs';
import { adminColors } from '../../themes/iplweb/engine/admin.mjs';
import { FONTS, fontStack } from '../../themes/iplweb/engine/fonts.mjs';
import { schemeColors } from '../../themes/iplweb/engine/palette.mjs';
import { PRESETS } from '../../themes/iplweb/engine/presets.mjs';
import {
  FONT_SETS, LAYOUTS, PALETTES, QUICK_PICKS, fontSetById, paletteById, wireframe, withPalette,
} from '../../themes/iplweb/engine/schemes.mjs';
import {
  ADMIN_SIDEBAR_STYLES, BANNER_STYLES, BUTTON_STYLES, COMMUNITY_STYLES, DEFAULT_THEME, DENSITIES, FILTER_POSITIONS,
  FOOTER_VARIANTS, HEADER_VARIANTS, HEADING_CASES, ITEM_LAYOUTS, MODES, RECENT_STYLES, RESULT_LAYOUTS, SCHEME_DEFAULTS,
  SEARCH_STYLES, SHADOWS, WIDTHS,
} from '../../themes/iplweb/engine/theme.model.mjs';
import { checkCustomCss } from '../../themes/iplweb/engine/sanitize.mjs';
import {
  ADMIN_COLOR_KEYS, CHOICE_PATHS, COLOR_KEYS, RANGES, STEPS, alphaPercent, editingAlternate, getPath, hex, matchOf,
  sections, shownColors, shownMode,
} from './edit.mjs';

export const DEVICES = { desktop: '100%', tablet: '820px', mobile: '390px' };
const CHOICES = {
  header: HEADER_VARIANTS, banner: BANNER_STYLES, recent: RECENT_STYLES, communities: COMMUNITY_STYLES, search: SEARCH_STYLES,
  results: RESULT_LAYOUTS, filters: FILTER_POSITIONS, item: ITEM_LAYOUTS, footer: FOOTER_VARIANTS, width: WIDTHS,
  buttons: BUTTON_STYLES, shadow: SHADOWS, density: DENSITIES, headingCase: HEADING_CASES, adminSidebar: ADMIN_SIDEBAR_STYLES,
};
const SWATCH_KEYS = ['background', 'surface', 'headerBg', 'primary', 'accent', 'text'];
const ICONS = { style: '✦', layout: '▥', header: '☰', home: '⌂', results: '▦', item: '▤', footer: '▁', shape: '◆',
  colors: '◐', fonts: 'Aa', admin: '⚙', css: '{ }', imitate: '⌖', history: '↺' };

/** Where the preview frame goes for a page kind. */
export function framePath(kind, itemPath) {
  return { home: '/', search: '/search', browse: '/browse/title', item: itemPath ?? '/search' }[kind] ?? '/';
}

/** Colour of a box of a layout thumbnail (as wireFill in the designer). */
function wireFill(kind, c) {
  switch (kind) {
    case 'bar': return c.headerBg === c.background ? c.navBg : c.headerBg;
    case 'logo': return c.headerBg === c.background && c.navBg !== c.background ? c.navText : c.headerText;
    case 'image': case 'accent': return c.primary;
    case 'box': case 'panel': return c.surface;
    case 'line': return c.muted;
    case 'foot': return c.footerBg;
    default: return c.muted;
  }
}

function wire(boxes, c) {
  return html`<svg class="apd-wire" viewBox="0 0 120 80" aria-hidden="true" focusable="false"><rect x="0" y="0" width="120" height="80" fill="${c.background}"></rect>${boxes.map((b) => html`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${b.kind === 'box' || b.kind === 'logo' ? 1 : 0}" fill="${wireFill(b.kind, c)}" fill-opacity="${b.kind === 'image' ? 0.5 : 1}" stroke="${b.kind === 'box' || b.kind === 'panel' ? c.border : 'none'}" stroke-width="0.5"></rect>`)}</svg>`;
}

const fontLabel = (id) => FONTS.find((f) => f.id === id)?.label ?? id;
function fontSetLabel(set) {
  return set.typography.body === set.typography.headings ? fontLabel(set.typography.body)
    : `${fontLabel(set.typography.headings)} + ${fontLabel(set.typography.body)}`;
}

function partName(t, match, kind) {
  const id = match[kind];
  if (!id) {
    return t(`appearance.custom.${kind}`);
  }
  return kind === 'fonts' ? fontSetLabel(fontSetById(id)) : t(`appearance.${kind}.${id}.name`);
}

function presetName(t, preset) {
  const key = `appearance.preset.${preset.id}.name`;
  const text = t(key);
  return text === key ? preset.theme.name : text;
}

function presetParts(t, preset) {
  const pick = QUICK_PICKS.find((q) => q.id === preset.id);
  return pick ? t('appearance.preset.parts', {
    layout: t(`appearance.layout.${pick.layout}.name`), palette: t(`appearance.palette.${pick.palette}.name`),
  }) : '';
}

// ---- controls ------------------------------------------------------------------

function choice(t, draft, group, large = false) {
  const path = CHOICE_PATHS[group];
  const value = getPath(draft, path);
  return html`<fieldset class="apd-field">
<legend>${t(`appearance.${group}`)}</legend>
<div class="apd-choices${large ? ' apd-choices--large' : ''}">
${CHOICES[group].map((v) => html`<label class="apd-choice"><input type="radio" name="${path}" value="${v}"${v === value ? raw(' checked') : ''}>
<span class="apd-choice-title">${t(`appearance.${group}.${v}`)}</span>${large ? html`<span class="apd-choice-desc">${t(`appearance.${group}.${v}.desc`)}</span>` : ''}</label>`)}
</div></fieldset>`;
}

function range(t, draft, path) {
  const { min, max, step, unit } = RANGES[path];
  const id = `apd-r-${path.replace('.', '-')}`;
  return html`<div class="apd-field apd-range">
<label for="${id}">${t(`appearance.field.${path}`)}</label>
<input type="range" id="${id}" name="${path}" min="${min}" max="${max}" step="${step}" value="${getPath(draft, path)}">
<output for="${id}">${getPath(draft, path)}${unit}</output>
</div>`;
}

function toggle(t, draft, path, disabled = false, label = `appearance.field.${path}`) {
  const id = `apd-t-${path.replace('.', '-')}`;
  return html`<div class="apd-field apd-switch">
<input type="checkbox" role="switch" id="${id}" name="${path}"${getPath(draft, path) ? raw(' checked') : ''}${disabled ? raw(' disabled') : ''}>
<label for="${id}">${t(label)}</label>
</div>`;
}

const doButton = (action, label, { cls = 'button secondary', disabled = false, title = null } = {}) => html`<button type="submit" name="do" value="${action}" class="${cls}"${disabled ? raw(' disabled') : ''}${title ? html` title="${title}"` : ''}>${label}</button>`;

function warningList(list, icon = '⚠') {
  return list.length ? html`<ul class="apd-warnings">${list.map((w) => html`<li><span aria-hidden="true">${icon}</span> ${w}</li>`)}</ul>` : '';
}

// ---- steps -----------------------------------------------------------------------

function stepStyle(t, state, match) {
  return [html`<div class="apd-presets">
${PRESETS.map((p) => html`<button type="submit" name="do" value="preset:${p.id}" class="apd-preset${match.preset === p.id ? ' active' : ''}" aria-pressed="${match.preset === p.id}">
${wire(wireframe(p.theme), p.theme.colors)}
<span class="apd-preset-name" style="font-family: ${fontStack(p.theme.typography.headings)}">${presetName(t, p)}</span>
<span class="apd-preset-parts">${presetParts(t, p)}</span>
<span class="apd-preset-desc">${t(`appearance.preset.${p.id}.description`)}</span>
</button>`)}
</div>
<label class="apd-label" for="apd-name">${t('appearance.name')}</label>
<input id="apd-name" type="text" name="name" maxlength="120" value="${state.draft.name}">`, ['name']];
}

function stepLayout(t, state, match, link) {
  const c = shownColors(state);
  return [html`<p class="apd-current">${t('appearance.current', { name: partName(t, match, 'layout') })}</p>
<div class="apd-presets">
${LAYOUTS.map((l) => html`<button type="submit" name="do" value="layout:${l.id}" class="apd-preset${match.layout === l.id ? ' active' : ''}" aria-pressed="${match.layout === l.id}">
${wire(wireframe(l.parts), c)}
<span class="apd-preset-name">${t(`appearance.layout.${l.id}.name`)}</span>
<span class="apd-preset-desc">${t(`appearance.layout.${l.id}.description`)}</span>
</button>`)}
</div>
<p class="apd-details">${t('appearance.layout.details')}
${STEPS.filter((s) => s.stage === 'layout' && s.id !== 'layout').map((s, i, all) => html`<a href="${link({ step: s.id })}">${t(`appearance.step.${s.id}`)}</a>${i < all.length - 1 ? raw('<span aria-hidden="true"> · </span>') : ''}`)}</p>`, []];
}

function stepColors(t, state, match, rendered) {
  const d = state.draft;
  const shown = shownMode(state);
  const alternate = editingAlternate(state);
  const colors = shownColors(state);
  const cards = PALETTES.map((palette) => {
    const theme = withPalette(DEFAULT_THEME, palette);
    return { palette, modes: MODES.map((mode) => ({ mode, colors: schemeColors(theme, mode) })) };
  });
  return [html`<p class="apd-current">${t('appearance.current', { name: partName(t, match, 'palette') })}</p>
<div class="apd-palettes">
${cards.map((pc) => html`<button type="submit" name="do" value="palette:${pc.palette.id}" class="apd-palette${match.palette === pc.palette.id ? ' active' : ''}" aria-pressed="${match.palette === pc.palette.id}">
<span class="apd-palette-name">${t(`appearance.palette.${pc.palette.id}.name`)}</span>
${pc.modes.map((m) => html`<span class="apd-swatches" title="${t(`appearance.mode.${m.mode}`)}"><span aria-hidden="true">${m.mode === 'light' ? '☀' : '☾'}</span>${SWATCH_KEYS.map((k) => html`<span class="apd-swatch" style="background: ${m.colors[k]}"></span>`)}</span>`)}
</button>`)}
</div>
<h3 class="apd-subhead">${t('appearance.palette.edit')}</h3>
<div class="apd-row">
<span class="apd-group" role="group">
${MODES.map((m) => doButton(`mode:${m}`, html`<span aria-hidden="true">${m === 'light' ? '☀' : '☾'}</span> ${t(`appearance.mode.${m}`)}`, { cls: `button secondary${d.mode === m ? ' active' : ''}` }))}
</span>
${doButton('derive', html`<span aria-hidden="true">✦</span> ${t('appearance.colors.derive')}`)}
</div>
<fieldset class="apd-scheme">
<legend>${t('appearance.scheme')}</legend>
<label class="apd-label" for="apd-scheme-default">${t('appearance.scheme.default')}</label>
<select id="apd-scheme-default" name="scheme.default">
${SCHEME_DEFAULTS.map((v) => html`<option value="${v}"${d.scheme.default === v ? raw(' selected') : ''}>${t(`appearance.scheme.default.${v}`, { mode: t(`appearance.mode.${d.mode}`) })}</option>`)}
</select>
${toggle(t, d, 'scheme.toggle', false, 'appearance.scheme.toggle')}
<div class="apd-row"><span>${t('appearance.scheme.edit')}</span>
<span class="apd-group" role="group" aria-label="${t('appearance.scheme.edit')}">
${MODES.map((m) => doButton(`preview-mode:${m}`, html`<span aria-hidden="true">${m === 'light' ? '☀' : '☾'}</span> ${t(`appearance.mode.${m}`)}`, { cls: `button secondary${shown === m ? ' active' : ''}` }))}
</span></div>
${alternate ? html`<p class="apd-small">${t('appearance.scheme.alternate')}
${Object.keys(d.scheme.alternate).length ? doButton('reset-alternate', t('appearance.scheme.alternate.reset-all'), { cls: 'link' }) : ''}</p>` : ''}
</fieldset>
${warningList(rendered.warnings)}
<div class="apd-colors">
${COLOR_KEYS.map((key) => html`<div class="apd-color">
<input type="color" id="apd-c-${key}" name="c.${key}" value="${hex(colors[key])}">
<label for="apd-c-${key}"><span class="apd-color-name">${t(`appearance.color.${key}`)}</span><span class="apd-color-desc">${t(`appearance.color.${key}.desc`)}</span></label>
<input type="text" class="apd-mono" name="ct.${key}" value="${colors[key]}" aria-label="${t(`appearance.color.${key}`)}" spellcheck="false">
${alternate && key in d.scheme.alternate ? doButton(`reset-color:${key}`, raw('<span aria-hidden="true">↺</span>'), { cls: 'link', title: t('appearance.scheme.alternate.reset') }) : ''}
${key === 'bannerOverlay' ? html`<input type="range" class="apd-alpha" name="a.${key}" min="0" max="100" value="${alphaPercent(colors[key])}" aria-label="${t('appearance.color.opacity')}">` : ''}
</div>`)}
</div>`, ['scheme.default', 'scheme.toggle', 'colors']];
}

function stepFonts(t, state, match) {
  const d = state.draft;
  const suggested = match.palette ? paletteById(match.palette)?.fonts ?? null : null;
  const fontsIn = (cat) => FONTS.filter((f) => (cat === 'sans' ? ['sans', 'system'].includes(f.category) : f.category === cat));
  return [html`<p class="apd-current">${t('appearance.current', { name: partName(t, match, 'fonts') })}</p>
<div class="apd-fontsets">
${FONT_SETS.map((f) => html`<button type="submit" name="do" value="fonts:${f.id}" class="apd-fontset${match.fonts === f.id ? ' active' : ''}" aria-pressed="${match.fonts === f.id}">
<span class="apd-fontset-sample" style="font-family: ${fontStack(f.typography.headings)}; font-weight: ${f.typography.headingWeight}">Aa</span>
<span class="apd-fontset-name">${fontSetLabel(f)}</span>
${suggested === f.id ? html`<span class="apd-fontset-tag">${t('appearance.fonts.suggested')}</span>` : ''}
</button>`)}
</div>
<h3 class="apd-subhead">${t('appearance.fonts.own')}</h3>
${['body', 'headings'].map((which) => html`<label class="apd-label" for="apd-font-${which}">${t(`appearance.fonts.${which}`)}</label>
<select id="apd-font-${which}" name="typography.${which}">
${['sans', 'serif', 'slab', 'display', 'mono'].map((cat) => html`<optgroup label="${t(`appearance.fonts.category.${cat}`)}">${fontsIn(cat).map((f) => html`<option value="${f.id}"${d.typography[which] === f.id ? raw(' selected') : ''}>${f.label}</option>`)}</optgroup>`)}
</select>
<p class="apd-font-sample${which === 'headings' ? ' apd-font-sample--heading' : ''}" style="font-family: ${fontStack(d.typography[which])}; font-weight: ${which === 'headings' ? d.typography.headingWeight : 400}">${t('appearance.fonts.sample')}</p>`)}
${range(t, d, 'typography.baseSize')}
${range(t, d, 'typography.headingWeight')}
${range(t, d, 'typography.headingSpacing')}
${range(t, d, 'typography.lineHeight')}
${choice(t, d, 'headingCase')}`, ['typography.body', 'typography.headings', 'typography.baseSize', 'typography.headingWeight',
    'typography.headingSpacing', 'typography.lineHeight', 'typography.headingCase']];
}

function stepAdmin(t, state, rendered) {
  const d = state.draft;
  const samples = MODES.map((mode) => ({ mode, a: adminColors(d, schemeColors(d, mode), mode) }));
  const custom = d.admin.sidebar === 'custom';
  return [html`<p class="apd-small apd-muted">${t('appearance.admin.intro')}</p>
${choice(t, d, 'adminSidebar', true)}
${custom ? html`<div class="apd-colors">${ADMIN_COLOR_KEYS.map((key) => html`<div class="apd-color">
<input type="color" id="apd-adm-${key}" name="admin.${key}" value="${hex(d.admin[key])}">
<label for="apd-adm-${key}"><span class="apd-color-name">${t(`appearance.admin.color.${key}`)}</span><span class="apd-color-desc">${t(`appearance.admin.color.${key}.desc`)}</span></label>
</div>`)}</div>` : doButton('customize-admin', html`<span aria-hidden="true">⚙</span> ${t('appearance.admin.customize')}`)}
${warningList(rendered.warnings.filter((w) => w.includes('admin sidebar')))}
<h3 class="apd-subhead">${t('appearance.admin.sample')}</h3>
<div class="apd-admin-samples">
${samples.map(({ mode, a }) => html`<div class="apd-admin-sample" style="background: ${a.bg}; color: ${a.text}; border-color: ${a.border}" aria-hidden="true">
<div class="apd-adm-head" style="background: ${a.headerBg}; color: ${a.headerText}">${mode === 'light' ? '☀' : '☾'} ${t('ng:menu.header.admin')}</div>
<div class="apd-adm-item"><span style="color: ${a.icon}">+</span> ${t('appearance.admin.sample.item')}</div>
<div class="apd-adm-item" style="background: ${a.hoverBg}; color: ${a.hoverText}">✎ ${t('appearance.admin.sample.hover')}</div>
<div style="background: ${a.openBg}"><div class="apd-adm-item"><span style="color: ${a.icon}">⚿</span> ${t('appearance.admin.sample.open')} <span class="apd-push">▾</span></div>
<div class="apd-adm-sub">${t('appearance.admin.sample.sub')}</div>
<div class="apd-adm-sub" style="background: ${a.activeBg}; color: ${a.activeText}; box-shadow: inset 3px 0 0 ${a.marker}">${t('appearance.admin.sample.current')}</div></div>
<div class="apd-adm-item" style="outline: 2px solid ${a.focus}; outline-offset: -2px"><span style="color: ${a.icon}">◐</span> ${t('appearance.admin.sample.focus')}</div>
</div>`)}
</div>
<p class="apd-small apd-muted">${t('appearance.admin.frame')}</p>`, ['admin.sidebar', ...(custom ? ['admin.colors'] : [])]];
}

function stepShape(t, state) {
  const d = state.draft;
  return [html`${range(t, d, 'shape.radius')}${choice(t, d, 'buttons')}${choice(t, d, 'shadow')}${choice(t, d, 'density')}${choice(t, d, 'width')}`,
    ['shape.radius', 'shape.buttons', 'shape.shadow', 'shape.density', 'layout.width']];
}

function stepHeader(t, state) {
  const d = state.draft;
  const fixed = d.header.variant === 'side' || d.header.variant === 'bottom';
  return [html`${choice(t, d, 'header', true)}${range(t, d, 'header.logoHeight')}${toggle(t, d, 'header.sticky', fixed)}${toggle(t, d, 'header.megaMenu', fixed)}${toggle(t, d, 'header.accentBar')}`,
    ['header.variant', 'header.logoHeight', ...(fixed ? [] : ['header.sticky', 'header.megaMenu']), 'header.accentBar']];
}

function stepHome(t, state) {
  const d = state.draft;
  const list = sections(d);
  return [html`${choice(t, d, 'banner', true)}
<h3 class="apd-subhead">${t('appearance.home.sections')}</h3>
<ol class="apd-sections">
${list.map((s, i) => html`<li${s.visible ? '' : raw(' class="apd-hidden-section"')}>
<input type="checkbox" id="apd-sec-${s.id}" name="section" value="${s.id}"${s.visible ? raw(' checked') : ''}>
<label for="apd-sec-${s.id}">${t(`appearance.home.section.${s.id}`)}</label>
${doButton(`section-up:${i}`, raw('<span aria-hidden="true">↑</span>'), { disabled: i === 0, title: t('appearance.up') })}
${doButton(`section-down:${i}`, raw('<span aria-hidden="true">↓</span>'), { disabled: i === list.length - 1, title: t('appearance.down') })}
</li>`)}
</ol>
${choice(t, d, 'recent')}${choice(t, d, 'communities')}${choice(t, d, 'search')}`,
  ['home.banner', 'sections', 'home.recent', 'home.communities', 'home.search']];
}

function stepResults(t, state) {
  const d = state.draft;
  const grid = d.results.layout === 'cards' || d.results.layout === 'gallery';
  return [html`${choice(t, d, 'results', true)}${grid ? range(t, d, 'results.columns') : ''}${choice(t, d, 'filters', true)}${toggle(t, d, 'results.thumbnails', d.results.layout === 'gallery')}`,
    ['results.layout', ...(grid ? ['results.columns'] : []), 'results.filters', ...(d.results.layout === 'gallery' ? [] : ['results.thumbnails'])]];
}

function stepItem(t, state, itemPath) {
  return [html`${choice(t, state.draft, 'item', true)}${itemPath ? '' : html`<p class="apd-small apd-muted">${t('appearance.item.no-item')}</p>`}`, ['item.layout']];
}

function stepFooter(t, state) {
  return [html`${choice(t, state.draft, 'footer', true)}
<p class="apd-small apd-muted">${t('appearance.footer.texts')} <a href="/admin/edit-cms-metadata">${t('ng:menu.section.edit-cms-metadata')}</a></p>`, ['footer.variant']];
}

function stepCss(t, state) {
  const d = state.draft;
  const errors = d.customCss ? checkCustomCss(d.customCss, d.customCssExternal).errors : [];
  return [html`<label class="apd-label" for="apd-css">${t('appearance.step.css')}</label>
<textarea id="apd-css" name="customCss" class="apd-mono apd-css" rows="16" spellcheck="false">${d.customCss}</textarea>
${warningList(errors, '⊘')}
${toggle(t, d, 'customCssExternal')}
<details class="apd-hints"><summary>${t('appearance.css.hints')}</summary>
<pre>/* ${t('appearance.css.hint.vars')} */
html[data-ap]:root { --primary; --link; --bg; --surface; --header-bg; --ap-accent; --ap-nav-bg; }

/* ${t('appearance.css.hint.variant')} */
html[data-ap-header="side"] .site-header { … }
html[data-ap-results="gallery"] .results { … }</pre></details>`, ['customCss', 'customCssExternal']];
}

function stepImitate(t, state) {
  const r = state.imitate;
  return [html`<div class="apd-row">
<input type="text" name="imitateUrl" value="${state.imitateUrl ?? ''}" placeholder="https://www.example.org" aria-label="${t('appearance.imitate.url')}" inputmode="url">
${doButton('imitate', t('appearance.imitate.run'), { cls: 'button' })}
</div>
<p class="apd-small apd-muted">${t('appearance.imitate.privacy')}</p>
${r ? (r.ok ? html`<div class="apd-imitate-result">
<p><strong>${r.found?.title || r.url}</strong></p>
<div class="apd-swatches">${(r.found?.colors ?? []).map((c) => html`<span class="apd-swatch" style="background: ${c.color}" title="${c.color} ×${c.count}"></span>`)}</div>
${r.found?.fonts?.length ? html`<p class="apd-small">${t('appearance.imitate.fonts')}: ${r.found.fonts.join(', ')}</p>` : ''}
${(r.notes ?? []).map((n) => html`<p class="apd-small apd-muted">${n}</p>`)}
<div class="apd-row">
${doButton('imitate-apply:all', t('appearance.imitate.apply.all'), { cls: 'button' })}
${doButton('imitate-apply:colors', t('appearance.imitate.apply.colors'))}
${doButton('imitate-apply:fonts', t('appearance.imitate.apply.fonts'))}
</div></div>` : html`<div class="apd-alert">${r.error}</div>`) : ''}`, []];
}

function when(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) {
    return '';
  }
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function stepHistory(t, state, { history, historyError, published, ctx }) {
  return [html`<div class="apd-row">
<a class="button secondary" href="/admin/appearance/export" download><span aria-hidden="true">⇩</span> ${t('appearance.history.export')}</a>
<label class="button secondary apd-file"><span aria-hidden="true">⇧</span> ${t('appearance.history.import')}
<input type="file" name="file" accept="application/json,.json" form="apd-import" data-apd-import></label>
<button type="submit" form="apd-import" class="button secondary" data-apd-import-submit>${t('appearance.history.import')} ✓</button>
</div>
${warningList(state.importErrors ?? [], '•')}
<h3 class="apd-subhead">${t('appearance.history.title')}</h3>
${historyError ? html`<p class="apd-small apd-error">${t('appearance.history.error')} ${historyError}</p>` : ''}
${!history.length && !historyError ? html`<p class="apd-small apd-muted">${t('appearance.history.empty')}</p>` : ''}
<ul class="apd-history">
${history.map((h, i) => html`<li><div><strong>${h.name || '—'}</strong>
<span class="apd-small apd-muted apd-block">${when(h.savedAt)} ${h.savedBy || ''}</span>
${h.note ? html`<span class="apd-small apd-block">${h.note}</span>` : ''}</div>
${doButton(`restore:${i}`, t('appearance.history.restore'))}</li>`)}
</ul>
<hr>
${ctx.c.uiDangerButton({ label: t('appearance.history.remove'), confirm: t('appearance.history.remove.confirm'), name: 'do', value: 'remove', disabled: !published })}
<p class="apd-small apd-muted">${t('appearance.history.safe')}</p>`, []];
}

/**
 * The whole designer. data: { state, step, device, frame (page kind),
 * itemPath, published, dirty, rendered ({ url, attrs, warnings }), history,
 * historyError, token, link(params) }.
 */
export function designerPage(ctx, data) {
  const { t } = ctx;
  const { state, step, device, rendered, itemPath, link } = data;
  const match = matchOf(state.draft);
  const steps = {
    style: () => stepStyle(t, state, match),
    layout: () => stepLayout(t, state, match, link),
    header: () => stepHeader(t, state),
    home: () => stepHome(t, state),
    results: () => stepResults(t, state),
    item: () => stepItem(t, state, itemPath),
    footer: () => stepFooter(t, state),
    shape: () => stepShape(t, state),
    colors: () => stepColors(t, state, match, rendered),
    fonts: () => stepFonts(t, state, match),
    admin: () => stepAdmin(t, state, rendered),
    css: () => stepCss(t, state),
    imitate: () => stepImitate(t, state),
    history: () => stepHistory(t, state, { ...data, ctx }),
  };
  const [body, fields] = steps[step.id]();
  const index = STEPS.indexOf(step);
  const frameSrc = framePath(data.frame, itemPath);
  const shown = shownMode(state);
  const frameData = JSON.stringify({ css: rendered.url, attrs: rendered.attrs, mode: state.previewMode ? shown : null, admin: step.id === 'admin' });
  return html`<div class="apd" id="apd" data-instant="reload" data-step="${step.id}">
<form id="apd-form" class="apd-form" method="post" action="${link({})}">
<input type="hidden" name="_token" value="${data.token}">
<input type="hidden" name="_fields" value="${fields.join(',')}">
<button type="submit" name="do" value="apply" class="apd-default" tabindex="-1" aria-hidden="true">${t('appearance.apply')}</button>
<header class="apd-top">
<a class="apd-back" href="/"><span aria-hidden="true">←</span> ${t('appearance.back')}</a>
<h1 class="apd-title"><span aria-hidden="true">◐</span> ${t('appearance.title')}
<span class="apd-theme-name">${state.draft.name}</span>
${data.dirty ? html`<span class="apd-badge apd-badge-draft">${t('appearance.draft')}</span>` : html`<span class="apd-badge apd-badge-live">${t('appearance.published')}</span>`}</h1>
<span class="apd-group" role="group" aria-label="${t('appearance.device')}">
${Object.keys(DEVICES).map((d) => html`<a class="button secondary${device === d ? ' active' : ''}" href="${link({ device: d })}" title="${t(`appearance.device.${d}`)}"${device === d ? raw(' aria-current="true"') : ''}><span aria-hidden="true">${{ desktop: '▭', tablet: '▯', mobile: '▮' }[d]}</span><span class="apd-sr">${t(`appearance.device.${d}`)}</span></a>`)}
</span>
<span class="apd-group" role="group" aria-label="${t('appearance.preview-mode')}">
${MODES.map((m) => doButton(`preview-mode:${m}`, html`<span aria-hidden="true">${m === 'light' ? '☀' : '☾'}</span><span class="apd-sr">${t(`appearance.preview-mode.${m}`)}</span>`, { cls: `button secondary${shown === m ? ' active' : ''}`, title: t(`appearance.preview-mode.${m}`) }))}
</span>
<span class="apd-actions">
${doButton('undo', raw(`<span aria-hidden="true">↶</span><span class="apd-sr">${t('appearance.undo')}</span>`), { disabled: !state.undo.length, title: t('appearance.undo') })}
${doButton('redo', raw(`<span aria-hidden="true">↷</span><span class="apd-sr">${t('appearance.redo')}</span>`), { disabled: !state.redo.length, title: t('appearance.redo') })}
${doButton('discard', t('appearance.discard'), { disabled: !data.dirty })}
<details class="apd-publish"><summary class="button">${t('appearance.publish')}</summary>
<div class="apd-publish-bar"><span>${t('appearance.publish.question')}</span>
<input type="text" name="publishNote" maxlength="200" placeholder="${t('appearance.publish.note')}" aria-label="${t('appearance.publish.note')}">
${doButton('publish', t('appearance.publish.confirm'), { cls: 'button apd-btn-publish' })}</div></details>
</span>
</header>
<div class="apd-body">
<nav class="apd-rail" aria-label="${t('appearance.steps')}">
${STEPS.map((s, i) => html`${s.stage && s.stage !== STEPS[i - 1]?.stage ? html`<span class="apd-rail-stage">${t(`appearance.stage.${s.stage}`)}</span>` : ''}<a class="apd-rail-item${s === step ? ' active' : ''}" href="${link({ step: s.id, frame: null })}"${s === step ? raw(' aria-current="step"') : ''}><span class="apd-icon" aria-hidden="true">${ICONS[s.id]}</span> ${t(`appearance.step.${s.id}`)}</a>`)}
</nav>
<section class="apd-panel">
<div class="apd-panel-head"><span class="apd-step-no">${index + 1}/${STEPS.length}</span>
<h2>${t(`appearance.step.${step.id}`)}</h2>
<p class="apd-help">${t(`appearance.step.${step.id}.help`)}</p></div>
<div class="apd-panel-body">
${(state.messages ?? []).map((m) => html`<div class="apd-alert apd-alert--${m.kind}" role="status">${m.text}</div>`)}
${body}
<noscript><p class="apd-apply">${doButton('apply', t('appearance.apply'), { cls: 'button' })}</p></noscript>
</div>
<div class="apd-panel-foot">
${index > 0 ? html`<a class="button secondary" href="${link({ step: STEPS[index - 1].id, frame: null })}">‹ ${t('appearance.prev')}</a>` : html`<span></span>`}
${index < STEPS.length - 1 ? html`<a class="button" href="${link({ step: STEPS[index + 1].id, frame: null })}">${t('appearance.next')} ›</a>` : ''}
</div>
</section>
<section class="apd-stage">
<div class="apd-urlbar">
<span class="apd-group">
${['home', 'search', 'browse', 'item'].map((k) => html`<a class="button secondary" href="${framePath(k, itemPath)}" target="apd-frame" data-frame="${k}">${t(`appearance.goto.${k}`)}</a>`)}
</span></div>
<div class="apd-frame-wrap${device !== 'desktop' ? ' apd-frame-wrap--device' : ''}">
<iframe name="apd-frame" class="apd-frame" src="${frameSrc}" style="width: ${DEVICES[device]}" title="${t('appearance.preview')}" data-ap-frame="${frameData}"></iframe>
</div>
</section>
</div>
</form>
<form id="apd-import" method="post" enctype="multipart/form-data" action="${link({ action: 'import' })}"><input type="hidden" name="_token" value="${data.token}"></form>
</div>`;
}
