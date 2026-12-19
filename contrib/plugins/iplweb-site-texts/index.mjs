// Footer and information texts from the Site object, edited by administrators
// (needs dspace.cms.* fields).
//
// dspace-iplweb "Site texts" (dspace-iplweb docs/site.md, "Texts
// administrators edit in the UI"): the texts of the Site object, shown and
// edited the way dspace-iplweb's Angular UI does.
//
// Everyone:
//   - footer: the top text (dspace.cms.footer, reader's language only, as
//     upstream), then the bottom bar: dspace.cms.footer-bottom when set
//     (sanitized; a list is one line of links; {year} → the current year;
//     links to #cookie-settings lead to the cookie settings page of
//     plugins/cookies, or are left out without it), else the standard bar
//     (copyright line and links);
//   - /robots.txt: dspace.cms.robots when set (one text for all languages;
//     {sitemap} → the backend's sitemap index), else the standard rules of
//     the core layout; also when the REST API cannot be reached;
//   - /info/privacy (dspace.cms.privacy-statement) and /info/end-user-agreement
//     (dc.rights) with dspace-iplweb's language order: reader's language, no
//     language, default UI language, English; then the site/texts file
//     (contrib/plugins/iplweb-site, message iplweb.site.<page>), then the built-in text.
// Administrators:
//   - /admin/edit-cms-metadata ("Site texts", the admin menu entry
//     edit-cms-metadata): every text with where it appears, which languages
//     are filled, "View on site"; one tab per UI language with the shared HTML
//     editor (the deposit licence: a plain text box); "Insert the standard
//     bar" for the bottom bar; robots.txt has one text (no language tabs)
//     and shows the standard rules it replaces. Saving replaces the field's values by the
//     non-empty texts, one per UI language (as dspace-iplweb), then
//     invalidates the caches.
//
// Opt-in: PLUGINS=iplweb-site-texts. Fields this DSpace
// lacks (stock DSpace without dspace-iplweb's iplweb-cms-types.xml) are shown
// as not available and cannot be edited.

import { escape, html } from '../../../src/core/html.mjs';
import { isBackendDown } from '../../../src/core/api.mjs';
import { loadChrome, sitemapUrl, standardRobotsTxt } from '../../../src/layout/index.mjs';
import { confirmed } from '../../../src/ui/forms.mjs';
import { dspaceLink, footerCredit } from '../../../plugins/common/footer-credit.mjs';
import { htmlEditor, useHtmlEditor } from '../../../plugins/common/html-editor/index.mjs';
import { useAngularMessages } from '../../../plugins/common/i18n.mjs';
import { safeHtml, sanitizeHtml } from '../../../plugins/common/sanitize.mjs';
import {
  languageLabel, loadSite, missingSiteFields, patchSite, requireSiteAdmin, siteFieldOperations, useSiteAdmin,
} from '../../../plugins/common/site-admin.mjs';
import { objectFeatures } from '../../../src/core/authz.mjs';
import messages from './messages.mjs';

/** The texts this stack knows, in page order (dspace-iplweb KNOWN_FIELDS). */
export const SITE_TEXT_FIELDS = [
  { key: 'dspace.cms.home-header', format: 'html', link: '/' },
  { key: 'dspace.cms.home-news', format: 'html', link: '/' },
  { key: 'dspace.cms.footer', format: 'html', link: '/' },
  { key: 'dspace.cms.footer-bottom', format: 'html', link: '/' },
  { key: 'dspace.cms.privacy-statement', format: 'html', link: '/info/privacy' },
  { key: 'dc.rights', format: 'html', link: '/info/end-user-agreement' },
  { key: 'dspace.cms.deposit-license', format: 'text' },
  // one text for every language (language none); plain text
  { key: 'dspace.cms.robots', format: 'text', link: '/robots.txt', single: true },
];

/** The administrators' robots.txt ('' when not set): the first non-empty value, whatever its language. */
export function robotsText(site) {
  return String(values(site, 'dspace.cms.robots')[0]?.value ?? '').replace(/\r\n?/g, '\n').trim();
}

/** robots.txt from an administrator's text: {sitemap} replaced, one newline at the end. */
export function robotsTxtFrom(text, sitemap) {
  return `${text.replace(/\{sitemap\}/g, sitemap)}\n`;
}

/** Non-empty values of a field. */
function values(site, key) {
  return (site?.metadata?.[key] ?? []).filter((v) => String(v.value ?? '').trim());
}

/** The value in exactly this language ('' when there is none), as upstream's firstMetadataValue(key, { language }). */
export function exactLanguageText(site, key, lang) {
  return values(site, key).find((v) => (v.language || null) === (lang || null))?.value ?? '';
}

/**
 * dspace-iplweb's siteTextFor: the value in the reader's language, else one
 * without a language, else the one in the default UI language, else English.
 */
export function siteTextFor(site, key, lang, fallbackLang) {
  const all = values(site, key);
  const inLanguage = (code) => all.find((v) => v.language === code);
  const chosen = inLanguage(lang) || all.find((v) => !v.language) || inLanguage(fallbackLang) || inLanguage('en');
  return chosen?.value ?? '';
}

/**
 * The bottom bar text ready to show: {year} replaced, sanitized, links to
 * #cookie-settings pointed at `cookieHref` (the cookie settings page), or,
 * without one, removed (with list items holding only such a link).
 */
export function footerBottomHtml(text, year = new Date().getFullYear(), cookieHref = '') {
  const clean = sanitizeHtml(String(text ?? '').replace(/\{year\}/g, String(year)));
  if (cookieHref) {
    return clean.replace(/<a href="#cookie-settings"/g, `<a href="${escape(cookieHref)}"`);
  }
  return clean
    .replace(/<li>\s*<a href="#cookie-settings"[^>]*>[\s\S]*?<\/a>\s*<\/li>/g, '')
    .replace(/<a href="#cookie-settings"[^>]*>[\s\S]*?<\/a>/g, '');
}

/** The standard bar's links as dspace-iplweb's "Insert the standard bar" builds them (no cookie settings here). */
function standardLinks({ feedback }) {
  return [
    ['/info/accessibility', 'footer.link.accessibility'],
    ['/info/privacy', 'footer.link.privacy-policy'],
    ['/info/end-user-agreement', 'footer.link.end-user-agreement'],
    ...(feedback ? [['/info/feedback', 'footer.link.feedback']] : []),
  ];
}

/** The standard bar as HTML in a language, the starting point for the editor (with the footer credit for config). */
export function standardFooterBottom(t, { feedback = false, config } = {}) {
  const e = (key) => String(html`${t(`ng:${key}`)}`);
  const copyright = String(html`${t('ng:footer.copyright', { year: '\u0000' })}`).replace('\u0000', '{year}');
  return `<p>${dspaceLink(t, config)} ${copyright} `
    + `<a href="https://www.lyrasis.org/">${e('footer.link.lyrasis')}</a> ${footerCredit(t, config)}</p>`
    + `<ul>${standardLinks({ feedback }).map(([href, key]) => `<li><a href="${href}">${e(key)}</a></li>`).join('')}</ul>`;
}

/** The page of a field in the admin. */
function editHref(key, lang) {
  return `/admin/edit-cms-metadata?field=${encodeURIComponent(key)}&lang=${encodeURIComponent(lang)}`;
}

function fieldLabel(ctx, key) {
  return SITE_TEXT_FIELDS.some((f) => f.key === key) ? ctx.t(`ng:iplweb.cms.field.${key}.label`) : key;
}

function fieldHint(ctx, key) {
  return ctx.t(SITE_TEXT_FIELDS.some((f) => f.key === key) ? `ng:iplweb.cms.field.${key}.hint` : 'ng:iplweb.cms.field.unknown.hint');
}

async function listPage(ctx, site) {
  const { t } = ctx;
  const languages = ctx.config.languages;
  const missing = new Set(await missingSiteFields(ctx, SITE_TEXT_FIELDS.map((f) => f.key)));
  const title = t('ng:menu.section.cms.edit.metadata.head');
  return {
    title,
    cacheable: false,
    body: html`${ctx.c.breadcrumbs([{ label: t('ng:admin.edit-cms-metadata.breadcrumbs') }])}
<h1>${title}</h1>
<p class="muted">${t('ng:iplweb.cms.intro')}</p>
<ul class="site-texts" data-test="site-texts">
${SITE_TEXT_FIELDS.map((field) => html`<li class="site-text">
<div class="site-text-about">
<div class="site-text-name">${fieldLabel(ctx, field.key)}</div>
<div class="muted">${fieldHint(ctx, field.key)}</div>
<div class="site-text-langs">${missing.has(field.key)
    ? html`<span class="site-text-lang missing">${t('siteTexts.missing')}</span>`
    : (field.single ? [null] : languages).map((lang) => {
      const filled = Boolean((field.single ? robotsText(site) : exactLanguageText(site, field.key, lang)).trim());
      const shown = lang ?? t('siteTexts.all-languages');
      return html`<span class="site-text-lang${filled ? ' filled' : ''}" title="${t(filled ? 'ng:iplweb.cms.filled' : 'ng:iplweb.cms.empty')}">${shown}: ${t(filled ? 'ng:iplweb.cms.filled' : 'ng:iplweb.cms.empty')}</span>`;
    })} <code>${field.key}</code></div>
</div>
<div class="site-text-buttons">
${field.link ? html`<a class="button secondary small" href="${field.link}" target="_blank">${t('ng:iplweb.cms.view-on-site')}<span aria-hidden="true"> ↗</span><span class="visually-hidden"> ${t('new-tab')}</span></a>` : ''}
${missing.has(field.key) ? '' : html`<a class="button small" id="edit-${field.key}" href="${editHref(field.key, languages[0])}">${t('ng:admin.edit-cms-metadata.edit-button')}</a>`}
</div>
</li>`)}
</ul>`,
  };
}

function editorPage(ctx, { field, lang, text, error = '', status, feedback = false }) {
  const { t } = ctx;
  const languages = ctx.config.languages;
  const site = ctx.iplwebSite;
  const label = fieldLabel(ctx, field.key);
  const title = `${t('ng:admin.edit-cms-metadata.title')}: ${label}`;
  const action = editHref(field.key, lang);
  const isFooterBottom = field.key === 'dspace.cms.footer-bottom';
  const isRobots = field.key === 'dspace.cms.robots';
  const editor = field.format === 'text'
    ? ctx.c.uiTextarea({
      name: 'text', label: field.single ? label : languageLabel(lang), value: text, rows: 20,
      attrs: { class: 'site-text-plain', spellcheck: 'false' },
    })
    : htmlEditor(ctx, { name: 'text', value: text, label: languageLabel(lang), rows: 16 });
  return {
    title,
    status,
    cacheable: false,
    body: html`${ctx.c.breadcrumbs([{ href: '/admin/edit-cms-metadata', label: t('ng:admin.edit-cms-metadata.breadcrumbs') }, { label }])}
<h1>${title}</h1>
<p class="muted">${fieldHint(ctx, field.key)}${field.link ? html` <a href="${field.link}" target="_blank">${t('ng:iplweb.cms.view-on-site')}<span aria-hidden="true"> ↗</span><span class="visually-hidden"> ${t('new-tab')}</span></a>` : ''}</p>
${isRobots ? html`<p class="muted small">${t('siteTexts.robots.format')}</p>
<details class="site-text-standard"><summary>${t('siteTexts.robots.standard')}</summary><pre>${standardRobotsTxt('{sitemap}')}</pre></details>` : html`<p class="muted small">${t(field.format === 'text' ? 'ng:iplweb.cms.format.text' : 'ng:iplweb.cms.format.html')} ${t('ng:iplweb.cms.languages-hint')}</p>
${ctx.c.uiTabs(languages.map((code) => ({
    href: editHref(field.key, code),
    label: html`${languageLabel(code)}${exactLanguageText(site, field.key, code).trim() ? '' : html` <span class="site-text-lang">${t('ng:iplweb.cms.empty')}</span>`}`,
    current: code === lang,
  })), { label: t('siteTexts.languages') })}`}
${ctx.c.uiForm({
    action,
    class: 'wide site-text-form',
    error,
    body: html`<input type="hidden" name="field" value="${field.key}"><input type="hidden" name="lang" value="${lang}">
${isFooterBottom ? html`<div class="site-text-insert"><p class="muted small">${t('ng:iplweb.cms.footer-bottom.help')}</p>
<button type="submit" class="button secondary small" name="action" value="insert-default" id="insert-default-footer-bottom" formnovalidate${text.trim() ? html` data-confirm="${t('ng:iplweb.cms.footer-bottom.confirm-replace')}"` : ''}>${t('ng:iplweb.cms.footer-bottom.insert-default')}</button>
<input type="hidden" name="feedback" value="${feedback ? '1' : ''}"></div>` : ''}
${editor}`,
    actions: html`<div class="ui-actions site-text-actions">
<a class="button secondary" id="back-metadata-btn" href="/admin/edit-cms-metadata">‹ ${t('ng:admin.edit-cms-metadata.back-button')}</a>
<button type="submit" class="button" id="save-metadata-btn" name="action" value="save">${t('ng:admin.edit-cms-metadata.save-button')}</button>
</div>`,
  })}`,
  };
}

export default {
  name: 'iplweb-site-texts',
  setup(app) {
    useAngularMessages(app);
    useHtmlEditor(app);
    useSiteAdmin(app);
    app.messages(messages);
    app.style(new URL('./site-texts.css', import.meta.url));
    app.style(new URL('./admin.css', import.meta.url), { scope: 'user' });

    // ---- footer ---------------------------------------------------------------
    app.component('footer', (ctx, chrome) => {
      const { t } = ctx;
      const site = chrome?.site;
      const top = exactLanguageText(site, 'dspace.cms.footer', ctx.lang);
      const bottom = siteTextFor(site, 'dspace.cms.footer-bottom', ctx.lang, ctx.config.languages[0]);
      const year = new Date().getFullYear();
      return html`<footer class="site-footer">
<div class="container">
  ${top ? html`<div class="custom">${safeHtml(top)}</div>` : ''}
  ${ctx.slot('footer')}
  ${bottom ? html`<div class="footer-bottom cms">${safeHtml(footerBottomHtml(bottom, year, ctx.app.cookieSettingsUrl?.(ctx)))}</div>` : html`<p class="copyright">${dspaceLink(t, ctx.config, ' rel="noopener"')}
  ${t('ng:footer.copyright', { year })}
  <a href="https://www.lyrasis.org/" rel="noopener">${t('ng:footer.link.lyrasis')}</a>
  <span class="credit">${footerCredit(t, ctx.config)}</span></p>
  <nav class="footer-links">
    ${ctx.slot('footer.links')}
    ${standardLinks({ feedback: ctx.plainChrome?.feedback }).map(([href, key]) => html`<a href="${href}">${t(`ng:${key}`)}</a>`)}
  </nav>`}
</div>
</footer>`;
    });

    // ---- robots.txt -------------------------------------------------------------
    // The administrators' text when set; the standard rules otherwise, and when
    // the REST API cannot be reached (robots then still get a valid file).
    app.component('robotsTxt', async (ctx, next) => {
      const chrome = await loadChrome(ctx).catch((error) => {
        if (isBackendDown(error)) {
          return null;
        }
        throw error;
      });
      const text = robotsText(chrome?.site);
      return text ? robotsTxtFrom(text, sitemapUrl(ctx.config)) : next(ctx);
    });

    // ---- information pages ------------------------------------------------------
    const PAGES = {
      privacy: { title: 'ng:info.privacy.head', field: 'dspace.cms.privacy-statement', file: 'iplweb.site.privacy', text: 'info.privacy.text' },
      'end-user-agreement': { title: 'ng:info.end-user-agreement.head', field: 'dc.rights', file: 'iplweb.site.end-user-agreement', text: 'info.eua.text' },
    };
    for (const [slug, page] of Object.entries(PAGES)) {
      app.route(`/info/${slug}`, async (ctx) => {
        const { site } = await loadChrome(ctx);
        const fromFile = ctx.t(page.file);
        const text = siteTextFor(site, page.field, ctx.lang, ctx.config.languages[0])
          || (fromFile !== page.file ? fromFile : '') || ctx.t(page.text);
        return {
          title: ctx.t(page.title),
          body: html`${ctx.c.breadcrumbs([{ label: ctx.t(page.title) }])}<h1>${ctx.t(page.title)}</h1><div class="cms info">${safeHtml(text)}</div>
${ctx.slot(`info.${slug}`)}`,
        };
      }, { priority: 1 });
    }

    // ---- administration ---------------------------------------------------------
    app.menu('admin', { id: 'edit-cms-metadata', href: '/admin/edit-cms-metadata' });
    app.route('/admin/site-texts', () => ({ redirect: '/admin/edit-cms-metadata', status: 301, cacheable: false }));

    app.route('/admin/edit-cms-metadata', async (ctx) => {
      await requireSiteAdmin(ctx);
      const { t } = ctx;
      const site = await loadSite(ctx);
      ctx.iplwebSite = site;
      const key = ctx.query.get('field') ?? (ctx.req.method === 'POST' ? null : '');
      if (!key && ctx.req.method !== 'POST') {
        return listPage(ctx, site);
      }
      const form = ctx.req.method === 'POST' ? await ctx.readForm() : null;
      const fieldKey = form?.get('field') ?? key;
      const field = SITE_TEXT_FIELDS.find((f) => f.key === fieldKey);
      if (!field) {
        ctx.fail(404);
      }
      const languages = ctx.config.languages;
      const wanted = form?.get('lang') ?? ctx.query.get('lang') ?? languages[0];
      const lang = languages.includes(wanted) ? wanted : languages[0];
      const feedbackFeature = async () => (await objectFeatures(ctx.api, 'core.sites', site.uuid, ['canSendFeedback']))
        .has('canSendFeedback');
      if (!form) {
        return editorPage(ctx, {
          field, lang, text: field.single ? robotsText(site) : exactLanguageText(site, field.key, lang),
          feedback: field.key === 'dspace.cms.footer-bottom' && await feedbackFeature(),
        });
      }
      const posted = String(form.get('text') ?? '').replace(/\r\n?/g, '\n');
      if (form.get('action') === 'insert-default') {
        if (field.key !== 'dspace.cms.footer-bottom') {
          ctx.fail(400);
        }
        if (posted.trim() && !confirmed(form)) {
          return ctx.c.uiConfirm({
            title: t('ng:iplweb.cms.footer-bottom.insert-default'),
            message: t('ng:iplweb.cms.footer-bottom.confirm-replace'),
            action: editHref(field.key, lang),
            fields: form,
            confirm: t('ng:iplweb.cms.footer-bottom.insert-default'),
            cancel: editHref(field.key, lang),
            danger: false,
          });
        }
        const feedback = await feedbackFeature();
        return editorPage(ctx, { field, lang, text: standardFooterBottom(app.translator(lang), { feedback, config: ctx.config }), feedback });
      }
      // the texts of every UI language, the posted one replaced; empty ones dropped (as dspace-iplweb)
      const text = field.format === 'text' ? posted : sanitizeHtml(posted).trim();
      const next = field.single
        ? [{ language: null, value: text.trim() }].filter((v) => v.value)
        : languages
          .map((code) => ({ language: code, value: code === lang ? text : exactLanguageText(site, field.key, code) }))
          .filter((v) => v.value.trim());
      const r = await patchSite(ctx, siteFieldOperations(site, field.key, next), { site });
      if (!r.ok) {
        return editorPage(ctx, {
          field, lang, text: posted, status: r.status >= 500 ? 502 : 422,
          error: `${t('ng:admin.edit-cms-metadata.error')}: ${r.message}`,
        });
      }
      ctx.flash(t('ng:admin.edit-cms-metadata.success'), 'success');
      ctx.redirect(editHref(field.key, lang));
      return null;
    }, { methods: ['POST'], cache: false, priority: 1 });
  },
};
