// dspace-angular 10.1's ds-loading (src/app/shared/loading/loading.component.html):
// the message in a label, then ten dots that slide across ("loader", search.css).
// Used only where the page waits for something in the browser (the live search's
// results and filters); a page rendered on the server has nothing to wait for.

import { html, raw } from '../../src/core/html.mjs';

const DOTS = Array.from({ length: 10 }, (_, i) => `<span class="l-${i + 1}"></span>`).join('');

/** The dots alone, as in Angular's template (aria-hidden). */
export const LOADER = `<div class="loader" aria-hidden="true">${DOTS}</div>`;

/**
 * Angular's <ds-loading message="…" [showMessage]="…">. message: the text
 * already translated (Angular's default is t('ng:loading.default')); hidden:
 * rendered hidden, for a script to show while it waits.
 */
export function dsLoading(message, { showMessage = true, className = '', hidden = false } = {}) {
  return html`<div class="ds-loading${className ? ` ${className}` : ''}"${hidden ? raw(' hidden') : ''}>${showMessage && message ? html`<label class="form-label" aria-live="polite">${message}</label>` : ''}${raw(LOADER)}</div>`;
}
