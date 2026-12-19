// The accessibility panel: one button in the header (or in iplweb-portal's
// utility bar) opens a small panel of display settings for the visitor:
//
//   colours        light / dark (when COLOR_SCHEME=auto) and high contrast
//   text size      100, 112.5, 125 or 150 %
//   reading        more space between lines, letters and words (WCAG 1.4.12),
//                  an easy-to-read font (Verdana and its kin, as the British
//                  Dyslexia Association's style guide recommends; nothing to
//                  download), left-aligned text without hyphenation and with
//                  shorter lines, underlined links
//   keyboard       a clear two-tone focus ring, no animations
//
// Every setting is an attribute on <html> (data-contrast, data-text-size,
// data-a11y-*), set before the first paint by an inline head script from
// localStorage, so cached pages stay the same for everybody; nothing goes to
// the server. Until the visitor decides, high contrast and "no animations"
// follow the device (prefers-contrast: more, prefers-reduced-motion). The
// light/dark choice stays where plain keeps it (localStorage "plain-scheme"),
// the text size where iplweb-portal's A+ button kept it ("plain-text-size").
//
// The panel needs JavaScript: without it the button stays hidden (browsers
// and systems have their own zoom, contrast and font settings).
//
// High contrast: themes/plain and themes/dspace get the colours below
// (accessibility.css); the iplweb theme renders its high-contrast palette
// for the theme in use (contrib/themes/iplweb/render.mjs).
//
// The accessibility statement (deklaracja dostępności, statement.mjs): with
// <SITE_DIR>/accessibility-statement.json, the page /info/accessibility-statement
// in the template of the Polish Ministry of Digital Affairs (and its English
// counterpart); else ACCESSIBILITY_STATEMENT_URL, a statement elsewhere. Either
// is linked from the footer and from the bottom of the panel.

import { siteDir } from '../../src/core/catalog.mjs';
import { html, raw } from '../../src/core/html.mjs';
import messages from './messages.mjs';
import { readStatement, statementBody } from './statement.mjs';

/** The page of the built-in statement. */
export const STATEMENT_PATH = '/info/accessibility-statement';

/** Keys in localStorage. */
export const STORAGE_KEY = 'plain-a11y';
export const SIZE_KEY = 'plain-text-size';
/** Text sizes: data-text-size value → per cent. */
export const SIZES = [['', 100], ['1', 112.5], ['2', 125], ['3', 150]];
/** On/off settings: data-a11y-<name>. */
export const FLAGS = ['spacing', 'font', 'left', 'links', 'focus'];

/**
 * Applies the stored settings before the first paint. Storage may be blocked
 * (privacy settings: DOMException) or hold something that is not JSON
 * (SyntaxError): then the page shows the defaults.
 */
export function headScript() {
  return '<script>(function(){var d=document.documentElement,m=function(q){return window.matchMedia&&matchMedia(q).matches};'
    + `try{var a=JSON.parse(localStorage.getItem("${STORAGE_KEY}")||"{}")||{},z=localStorage.getItem("${SIZE_KEY}");`
    + 'if(z)d.setAttribute("data-text-size",z);'
    + 'if(a.contrast?a.contrast==="high":m("(prefers-contrast: more)"))d.setAttribute("data-contrast","high");'
    + 'if(a.motion?a.motion==="reduce":m("(prefers-reduced-motion: reduce)"))d.setAttribute("data-a11y-motion","");'
    + `${JSON.stringify(FLAGS)}.forEach(function(k){if(a[k])d.setAttribute("data-a11y-"+k,"")})`
    + '}catch(e){if(!(e instanceof DOMException||e instanceof SyntaxError))throw e}})()</script>';
}

const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/>'
  + '<circle cx="12" cy="6.6" r="1.7" fill="currentColor"/><path d="M6.5 9.6 12 10.6l5.5-1M12 10.6v3.6m0 0-2.6 4.9m2.6-4.9 2.6 4.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** The statement's address when it is a web or site address (no javascript: and the like), else null. */
export function statementUrl(value) {
  const text = String(value ?? '').trim();
  return /^(https?:\/\/|\/(?!\/))/i.test(text) ? text : null;
}

/** Where the statement is: the built-in page, else ACCESSIBILITY_STATEMENT_URL, else null. */
export function statementHref(ctx) {
  return ctx.app.accessibilityStatement ? STATEMENT_PATH : statementUrl(ctx.config.accessibility?.statementUrl);
}

/**
 * The button and its panel. `variant`: "header" (plain's header),
 * "topbar" (iplweb-portal's utility bar, styled as its round chips) or
 * "page" (the settings open on /info/accessibility, without the button).
 * No ids: iplweb-portal copies the utility bar's tools into its phone menu,
 * and each copy is its own <form> (its own radio groups).
 */
export function panelHtml(ctx, variant) {
  const { t } = ctx;
  const scheme = ctx.config.colorScheme === 'auto';
  const statement = statementHref(ctx);
  const chip = variant === 'topbar' ? 'portal-chip portal-round ' : '';
  const page = variant === 'page'; // the settings page (/info/accessibility): open, no button
  const check = (name) => html`<label><input type="checkbox" name="${name}"> <span>${t(`a11y.${name}`)}</span></label>`;
  return html`<div class="a11y a11y-${variant}" data-a11y hidden>
${page ? '' : html`<button type="button" class="${chip}scheme a11y-toggle" aria-expanded="false" title="${t('a11y.title')}" aria-label="${t('a11y.title')}">${raw(ICON)}</button>`}
<form class="a11y-panel"${page ? '' : raw(' hidden')} aria-label="${t('a11y.title')}">
${page ? '' : html`<p class="a11y-heading">${t('a11y.title')}</p>`}
<fieldset><legend>${t('a11y.colors')}</legend>
${scheme ? html`<div class="a11y-choices a11y-modes" data-a11y-modes>${['light', 'dark'].map((m) => html`<label><input type="radio" name="scheme" value="${m}"> <span>${t(`a11y.${m}`)}</span></label>`)}</div>` : ''}
${check('contrast')}
</fieldset>
<fieldset><legend>${t('a11y.size')}</legend>
<div class="a11y-choices a11y-sizes">${SIZES.map(([value, percent]) => html`<label><input type="radio" name="size" value="${value}"> <span class="a11y-a" aria-hidden="true">A</span><span>${percent.toLocaleString(ctx.lang)} %</span></label>`)}</div>
</fieldset>
<fieldset><legend>${t('a11y.reading')}</legend>
${check('spacing')}${check('font')}${check('left')}${check('links')}
</fieldset>
<fieldset><legend>${t('a11y.navigation')}</legend>
${check('focus')}${check('motion')}
</fieldset>
<div class="a11y-actions"><button type="button" class="button secondary small" data-a11y-reset>${t('a11y.reset')}</button>${statement ? html`<a href="${statement}">${t('a11y.statement')}</a>` : ''}</div>
<p class="a11y-note">${t('a11y.note')}</p>
</form>
</div>`;
}

export default {
  name: 'accessibility',
  setup(app) {
    app.messages(messages);
    app.style(new URL('./accessibility.css', import.meta.url));
    app.script(new URL('./accessibility.js', import.meta.url));
    app.slot('head', () => raw(headScript()));
    app.component('accessibility', (ctx, variant) => panelHtml(ctx, variant));
    // iplweb-portal puts the panel in its utility bar instead of its A+ and light/dark buttons
    app.accessibilityPanel = true;

    const facts = app.config.accessibility?.statement !== undefined
      ? app.config.accessibility.statement
      : readStatement(siteDir(app.config));
    app.accessibilityStatement = facts;
    if (facts) {
      app.route(STATEMENT_PATH, (ctx) => ({
        title: ctx.t('a11y.statement'),
        body: html`${ctx.c.breadcrumbs([{ label: ctx.t('a11y.statement') }])}<div class="a11y-statement">
${statementBody(facts, { lang: ctx.lang, url: `${String(ctx.config.publicUrl ?? '').replace(/\/$/, '')}/` })}
</div>`,
      }));
    }
    app.slot('footer.links', (ctx) => {
      const href = statementHref(ctx);
      return href ? html`<a href="${href}">${ctx.t('a11y.statement')}</a>` : '';
    });
  },
};
