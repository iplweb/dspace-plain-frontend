// "Cite" on item pages: APA, MLA, Chicago, Harvard, IEEE, Vancouver, ISO 690,
// BibTeX, RIS, CSL-JSON (needs make deps).
//
// dspace-iplweb citation export, "Cite" (docs/parity-iplweb.md I2;
// dspace-iplweb docs/citation.md): APA 7, MLA 9, Chicago, Harvard, IEEE,
// Vancouver, ISO 690 (author-date and numeric), BibTeX, RIS and CSL-JSON, the
// same output as dspace-iplweb (same mapping, citation-js version and CSL
// files), but formatted on the server:
//
//   item pages (simple and full)  a "Cite" <details> panel in the title row:
//                                 format menu; without JavaScript it opens
//                                 the citation page, with cite.js the preview,
//                                 Copy and Download appear in the panel
//   /items/<uuid>/cite?style=apa  the citation page (works without JS)
//   /items/<uuid>/cite?style=apa&partial=1   its preview block alone (cite.js)
//   /items/<uuid>/cite.<ext>?style=apa       download (.txt .bib .ris .json)
//   /_plugin/iplweb-citation/{styles,locales}/…   the bundled CSL files
//
// Persons, organisations, projects and journals have no button (as in
// dspace-iplweb). Settings: DSPACE_CITATIONEXPORT_ENABLED,
// DSPACE_CITATIONEXPORT_DEFAULTSTYLE, DSPACE_CITATIONEXPORT_STYLES (the names
// of dspace-iplweb's .env), or config.citationExport. citation-js lives in
// this directory's own node_modules (`npm ci` here); without it only
// CSL-JSON works and the other formats say so.

import { meta } from '../../../src/core/api.mjs';
import { html, raw } from '../../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../../src/layout/util.mjs';
import { sanitizeHtml } from '../../../plugins/common/sanitize.mjs';
import messages from './messages.mjs';
import {
  citationFilename, citationSettings, cslLocale, isCitable, itemToCsl, missingFields, settingsFromEnv,
} from './model.mjs';
import { renderCitation } from './render.mjs';

const ICON_QUOTE = html`<svg class="iplweb-cite-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M14 6h6v6c0 3.5-2 6-5 6.5v-2.2c1.6-.5 2.6-1.9 2.6-4.3H14zM4 6h6v6c0 3.5-2 6-5 6.5v-2.2C6.6 15.8 7.6 14.4 7.6 12H4z"/></svg>`;

/** Absolute address of this frontend (config.publicUrl, else the request). */
function siteOrigin(ctx) {
  if (ctx.config.publicUrl) {
    return String(ctx.config.publicUrl).replace(/\/+$/, '');
  }
  const headers = ctx.req?.headers ?? {};
  const proto = String(headers['x-forwarded-proto'] ?? '').split(',')[0].trim()
    || (ctx.config.secureCookies ? 'https' : 'http');
  const host = String(headers['x-forwarded-host'] ?? '').split(',')[0].trim() || headers.host || 'localhost';
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

const label = (ctx, style) => (style.label.startsWith('iplweb.') ? ctx.t(style.label) : style.label);

/** RFC 6266 Content-Disposition with an ASCII name (citationFilename is ASCII already). */
function attachment(filename) {
  return `attachment; filename="${filename.replace(/["\\]/g, '_')}"`;
}

export default {
  name: 'iplweb-citation',
  setup(app) {
    app.messages(messages);
    const settings = app.config.citationExport ? citationSettings(app.config) : settingsFromEnv(process.env);
    app.pageScript('iplweb-citation', new URL('./cite.js', import.meta.url));
    app.pageStyle('iplweb-citation', new URL('./cite.css', import.meta.url));
    // the bundled CSL styles and the Polish locale (CC BY-SA 3.0), as dspace-iplweb serves them
    app.asset('/_plugin/iplweb-citation/styles', new URL('./assets/styles/', import.meta.url));
    app.asset('/_plugin/iplweb-citation/locales', new URL('./assets/locales/', import.meta.url));
    if (!settings.enabled) {
      return;
    }

    const styleOf = (key) => settings.styles.find((s) => s.key === key);

    /** The format menu (two groups, as dspace-iplweb's dialog). */
    function formatSelect(ctx, id, current) {
      const group = (name, styles) => (styles.length
        ? html`<optgroup label="${ctx.t(name)}">${styles.map((s) => html`<option value="${s.key}"${s.key === current ? raw(' selected') : ''}>${label(ctx, s)}</option>`)}</optgroup>`
        : '');
      return html`<select id="${id}" name="style" data-cite-format data-test="iplweb-citation-format">
${group('iplweb.citation.group.styles', settings.styles.filter((s) => s.kind === 'csl'))}
${group('iplweb.citation.group.files', settings.styles.filter((s) => s.kind !== 'csl'))}
</select>`;
    }

    function formatForm(ctx, item, current, idPrefix) {
      return html`<form class="iplweb-cite-form" method="get" action="/items/${item.uuid}/cite">
<label for="${idPrefix}-format">${ctx.t('iplweb.citation.format')}</label>
<div class="iplweb-cite-format-row">${formatSelect(ctx, `${idPrefix}-format`, current)}
<button type="submit" class="button secondary" data-cite-show>${ctx.t('iplweb.citation.show')}</button></div>
</form>`;
    }

    // ---- item pages: the "Cite" panel ------------------------------------------

    app.slot('item.actions', (ctx, data) => {
      const { item } = data;
      if (!isCitable(meta(item, 'dspace.entity.type'))) {
        return '';
      }
      const { t } = ctx;
      ctx.useScript('iplweb-citation');
      ctx.useStyle('iplweb-citation');
      return html`<details class="iplweb-cite" data-iplweb-cite="${item.uuid}" data-default-style="${settings.defaultStyle}">
<summary class="iplweb-cite-toggle" title="${t('iplweb.citation.button.title')}" data-test="iplweb-citation">${ICON_QUOTE}<span class="iplweb-cite-text">${t('iplweb.citation.button')}</span></summary>
<div class="iplweb-cite-panel" role="group" aria-labelledby="iplweb-cite-title-${item.uuid}">
<h2 class="iplweb-cite-title" id="iplweb-cite-title-${item.uuid}">${t('iplweb.citation.title')}</h2>
${formatForm(ctx, item, settings.defaultStyle, `iplweb-cite-${item.uuid}`)}
<div class="iplweb-cite-result" data-cite-result data-loading="${t('iplweb.citation.loading')}" data-error="${t('iplweb.citation.error.load')}"></div>
</div>
</details>`;
    }, { order: 10 });

    // ---- the citation page, its preview block and downloads ----------------------

    async function loadItem(ctx, id) {
      if (!isUuid(id)) {
        ctx.fail(404);
      }
      const r = await ctx.api.get(`/api/core/items/${id}`);
      if (r.status === 401 || r.status === 403) {
        ctx.fail(403);
      }
      if (!r.ok) {
        ctx.fail(404);
      }
      if (!isCitable(meta(r.body, 'dspace.entity.type'))) {
        ctx.fail(404);
      }
      return r.body;
    }

    /** CSL-JSON of the item; its address: the item page in this frontend. */
    function cslOf(ctx, item) {
      return itemToCsl(item.metadata ?? {}, item.uuid, `${siteOrigin(ctx)}${dsoUrl(item)}`);
    }

    /** { result, error } — a failed format is logged and reported, the page still works. */
    async function format(ctx, csl, style) {
      try {
        return { result: await renderCitation(csl, style, cslLocale(ctx.lang)) };
      } catch (error) {
        // citation-js missing (npm ci not run in the plugin) or failing on
        // this record: logged with its stack, the visitor gets dspace-iplweb's message
        console.error(`iplweb-citation: cannot format ${csl.id} as ${style.key}:`, error);
        return { error };
      }
    }

    function resultBlock(ctx, item, csl, style, { result, error }) {
      const { t } = ctx;
      const missing = missingFields(csl);
      const id = `iplweb-cite-preview-${item.uuid}`;
      const download = `/items/${item.uuid}/cite.${style.extension}?style=${encodeURIComponent(style.key)}`;
      return html`${missing.length ? html`<div class="iplweb-cite-warning" role="note" data-test="iplweb-citation-missing">
<span>${t('iplweb.citation.missing')} ${missing.map((m, i) => html`<strong>${t(`iplweb.citation.missing.${m}`)}</strong>${i < missing.length - 1 ? ', ' : ''}`)}. ${t('iplweb.citation.missing.hint')}</span></div>` : ''}
<div class="iplweb-cite-label" id="${id}-label">${t('iplweb.citation.preview')}</div>
<div class="iplweb-cite-preview" role="region" aria-labelledby="${id}-label" data-cite-preview data-test="iplweb-citation-preview">
${error ? html`<p>${t('iplweb.citation.error.format')}</p>`
    : result.html ? html`<div class="iplweb-cite-formatted">${raw(sanitizeHtml(result.html))}</div>`
      : html`<pre class="iplweb-cite-code">${result.text}</pre>`}
</div>
${error ? '' : html`<div class="iplweb-cite-manual" data-cite-manual hidden>
<label for="${id}-text">${t('iplweb.citation.copy-manually')}</label>
<textarea id="${id}-text" rows="4" readonly data-cite-text data-test="iplweb-citation-manual">${result.text}</textarea></div>
<div class="iplweb-cite-buttons">
<button type="button" class="button" data-cite-copy hidden data-test="iplweb-citation-copy">${t('iplweb.citation.copy')}</button>
<a class="button secondary" href="${download}" download="${citationFilename(csl.title, style)}" data-cite-download data-test="iplweb-citation-download">${t('iplweb.citation.download')} <span class="iplweb-cite-ext">.${style.extension}</span></a>
</div>`}
<span class="iplweb-cite-sr" aria-live="polite" data-cite-status data-copied="${t('iplweb.citation.copied')}" data-manual="${t('iplweb.citation.copy-manually')}" data-downloaded="${t('iplweb.citation.downloaded')}"></span>`;
    }

    app.route('/items/:id/cite', async (ctx) => {
      const item = await loadItem(ctx, ctx.params.id);
      const style = styleOf((ctx.query.get('style') ?? '').trim().toLowerCase()) ?? styleOf(settings.defaultStyle);
      const csl = cslOf(ctx, item);
      const out = await format(ctx, csl, style);
      const block = resultBlock(ctx, item, csl, style, out);
      if (ctx.query.get('partial') === '1') {
        return {
          iplwebRaw: String(block),
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' },
          cacheable: !out.error,
        };
      }
      const { t } = ctx;
      const title = meta(item, 'dc.title') || item.name;
      ctx.useScript('iplweb-citation');
      ctx.useStyle('iplweb-citation');
      return {
        title: `${t('iplweb.citation.title')}: ${title}`,
        head: html`<meta name="robots" content="noindex, follow">`,
        bodyClass: 'page-iplweb-cite',
        cacheable: !out.error,
        body: html`${ctx.c.breadcrumbs([{ href: dsoUrl(item), label: title }, { label: t('iplweb.citation.title') }])}
<section class="iplweb-cite-page" data-iplweb-cite-page="${item.uuid}" data-default-style="${settings.defaultStyle}" data-style="${ctx.query.get('style') ? style.key : ''}">
<h1>${t('iplweb.citation.title')}</h1>
<p class="iplweb-cite-of"><a href="${dsoUrl(item)}">${title}</a></p>
${formatForm(ctx, item, style.key, 'iplweb-cite-page')}
<div class="iplweb-cite-result" data-cite-result data-loading="${t('iplweb.citation.loading')}" data-error="${t('iplweb.citation.error.load')}">${block}</div>
<p><a href="${dsoUrl(item)}">${t('iplweb.citation.back')}</a></p>
</section>`,
      };
    });

    app.route(/^\/items\/([0-9a-fA-F-]{36})\/cite\.(txt|bib|ris|json)$/, async (ctx) => {
      const item = await loadItem(ctx, ctx.params[0]);
      const wanted = (ctx.query.get('style') ?? '').trim().toLowerCase();
      // without ?style: the default format if it has this extension, else the first one that has
      const style = wanted
        ? styleOf(wanted)
        : settings.styles.find((s) => s.extension === ctx.params[1] && s.key === settings.defaultStyle)
          ?? settings.styles.find((s) => s.extension === ctx.params[1]);
      if (!style || style.extension !== ctx.params[1]) {
        ctx.fail(404);
      }
      const csl = cslOf(ctx, item);
      const { result, error } = await format(ctx, csl, style);
      if (error) {
        ctx.fail(503);
      }
      return {
        iplwebRaw: result.text,
        headers: {
          'Content-Type': style.mime,
          'Content-Disposition': attachment(citationFilename(csl.title, style)),
          'X-Robots-Tag': 'noindex',
        },
      };
    });

    // Pages with iplwebRaw are a file or a fragment, not a document.
    app.component('document', (ctx, page, next) => (page.iplwebRaw !== undefined ? raw(page.iplwebRaw) : next(ctx, page)));
  },
};
