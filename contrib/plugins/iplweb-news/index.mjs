// News on the home page and /news, edited by administrators (needs
// dspace-iplweb's dspace.cms.* fields).
//
// dspace-iplweb news ("Aktualności", dspace-iplweb docs/news.md), on the same
// data as dspace-iplweb's Angular UI (Site fields dspace.cms.news and, for
// hidden items, dspace.cms.news-hidden, which only site administrators can
// read; one JSON value per item, see model.mjs):
//
//   home page    block of the latest items for the UI language, pinned first
//                (slot home.top, data-ap-section="news"); absent when empty.
//                HOME_NEWS (or dspace-iplweb's DSPACE_HOMEPAGE_NEWS_PAGESIZE):
//                how many, default 5, 0 hides the block
//   /news        every item visitors see, pinned first, then newest, 10 per page
//   /news/<slug> one item, in the reader's UI language when the item is
//                translated into it (else its own text, marked with lang=);
//                a version with its own address (/news/about for the English
//                version of /news/o-repozytorium) shows that version there,
//                with hreflang alternates between the addresses:
//                own <title>, meta description, OpenGraph tags;
//                404 for unknown or hidden ones (administrators see hidden
//                items, with a notice). Slot news.actions in the title row
//                (Share…), drawn by the titleRow component. An "unlisted"
//                item (an info page linked from the menu or the footer) is
//                shown here like any other, without the date and the links
//                to the archive, but never in the home block or in /news
//   /admin/news  administrators: list (also hidden and unlisted), pin/unpin,
//                hide/show, unlist/list, delete (confirmed), add and edit
//                (/admin/news/new, /admin/news/<id>)
//                with the shared HTML editor and a translation (title and
//                text) for each other UI language. Every save reloads the Site,
//                changes only that item and writes both fields back (remove +
//                add; hidden items to the hidden field, so hiding or showing
//                moves an item, and an item still marked hidden in the public
//                field moves there at the next save), invalid stored values
//                untouched in their field; then the caches are invalidated
//                (app.invalidate({ site: true })).
//
// Opt-in: PLUGINS=iplweb-news. On a DSpace without the
// dspace.cms.news field nothing is shown; saving reports the missing field
// (hiding an item needs dspace.cms.news-hidden too, dspace-iplweb 0.5.4).
// A hidden item is never written to the public field.

import { html } from '../../../src/core/html.mjs';
import { siteOrigin } from '../../../src/layout/util.mjs';
import { loadChrome } from '../../../src/layout/index.mjs';
import { confirmed } from '../../../src/ui/forms.mjs';
import { htmlEditor, useHtmlEditor } from '../../../plugins/common/html-editor/index.mjs';
import { useAngularMessages } from '../../../plugins/common/i18n.mjs';
import { sanitizeNewsHtml, safeHtml } from '../../../plugins/common/sanitize.mjs';
import {
  isSiteAdmin, languageLabel, loadSite, patchSite, requireSiteAdmin, siteFieldOperations, useSiteAdmin,
} from '../../../plugins/common/site-admin.mjs';
import messages from './messages.mjs';
import {
  NEWS_FIELD, NEWS_HIDDEN_FIELD, NEWS_LIMITS, excerpt, firstImage, formatNewsDate, localizeNews, newId, newsFieldValues,
  newsLanguages, newsSlugs, paginate, siteNews, slugLanguage, slugify, sortNews, storedSize, today, uniqueSlug, validateNewsItem,
  visibleNews,
} from './model.mjs';

/** Items per page of /news (dspace-iplweb NEWS_PAGE_SIZE). */
export const NEWS_PAGE_SIZE = 10;
/** Default number of items on the home page (homePage.news.pageSize). */
export const DEFAULT_HOME_NEWS = 5;

/** The home page setting: a whole number from 0 (block hidden) up to 50; anything else → the default. */
export function homeNewsCount(value) {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_HOME_NEWS;
  }
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, 50) : DEFAULT_HOME_NEWS;
}

/** <link rel="alternate" hreflang> of an item whose language versions have their own addresses ('' when none has). */
function alternateLinks(ctx, item) {
  const versions = Object.entries(item.translations ?? {}).filter(([, tr]) => tr.slug);
  if (!versions.length || !item.lang) {
    return '';
  }
  const origin = siteOrigin(ctx);
  return [[item.lang, item.slug], ...versions.map(([lang, tr]) => [lang, tr.slug])]
    .map(([lang, slug]) => html`<link rel="alternate" hreflang="${lang}" href="${origin}/news/${slug}">\n`);
}

/** <meta> description and OpenGraph tags of a news page (dspace-iplweb news-head.service.ts). */
function headTags(ctx, { title, description, type, published, image }) {
  const url = siteOrigin(ctx) + ctx.url.pathname + ctx.url.search;
  return html`<meta name="description" content="${description}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="${type}">
<meta property="og:url" content="${url}">
<meta property="og:site_name" content="${ctx.config.siteName}">
${image ? html`<meta property="og:image" content="${image}">\n` : ''}${published ? html`<meta property="article:published_time" content="${published}">` : ''}`;
}

const pinIcon = html`<svg class="news-icon" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M10.5 1.5 14.5 5.5 12.6 6.1 10.4 8.3 10.9 11.8 9.6 13.1 6.9 10.4 3.2 14.1 1.9 14.1 1.9 12.8 5.6 9.1 2.9 6.4 4.2 5.1 7.7 5.6 9.9 3.4z"/></svg>`;

/** lang="…" for content in another language than the page ('' when the same or unknown). */
function langAttr(ctx, item) {
  return item.textLang && item.textLang !== ctx.lang ? html` lang="${item.textLang}"` : '';
}

/** One item in a list (home block, /news), already in the reader's language: date, title, excerpt, Read more. */
function newsEntry(ctx, item, level) {
  const { t } = ctx;
  const href = `/news/${item.slug}`;
  const title = html`<a href="${href}">${item.title}</a>`;
  const text = excerpt(item.html);
  return html`<article class="news-entry${item.pinned ? ' news-pinned' : ''}"${langAttr(ctx, item)}>
<div class="news-meta"><time datetime="${item.date}">${formatNewsDate(item.date, ctx.lang)}</time>${item.pinned ? html` <span class="news-badge">${pinIcon}${t('iplweb.news.pinned')}</span>` : ''}</div>
${level === 2 ? html`<h2 class="news-title">${title}</h2>` : html`<h3 class="news-title">${title}</h3>`}
${text ? html`<p class="news-excerpt">${text}</p>` : ''}
<a class="news-more" href="${href}" tabindex="-1" aria-hidden="true">${t('iplweb.news.more')} ›</a>
</article>`;
}

/**
 * The news of the Site as the visitor gets it (already loaded for the page;
 * shared between anonymous visitors only): hidden items only for administrators.
 */
async function allNews(ctx) {
  const { site } = await loadChrome(ctx);
  return siteNews(site).items;
}

// ---- admin ------------------------------------------------------------------

/** The UI languages an item can be translated into: all but its own. */
function translationLanguages(ctx, item) {
  return ctx.config.languages.filter((code) => code !== item.lang);
}

/** Translations posted by the editor (tr-<lang>-title, tr-<lang>-html); one left empty is none. */
function translationsFromForm(form, languages) {
  const translations = {};
  for (const code of languages) {
    const title = (form.get(`tr-${code}-title`) ?? '').trim();
    const text = sanitizeNewsHtml(form.get(`tr-${code}-html`) ?? '').trim();
    const slug = (form.get(`tr-${code}-slug`) ?? '').trim();
    if (title || text || slug) {
      translations[code] = { title, html: text, ...(slug ? { slug } : {}) };
    }
  }
  return translations;
}

/** Values of the editor form as an item (trimmed); a new item gets the posted id. */
function itemFromForm(ctx, form, id) {
  const lang = (form.get('lang') ?? '').trim();
  const translations = translationsFromForm(form, ctx.config.languages.filter((code) => code !== lang));
  return {
    id,
    title: (form.get('title') ?? '').trim(),
    date: (form.get('date') ?? '').trim(),
    html: sanitizeNewsHtml(form.get('html') ?? '').trim(),
    lang: (form.get('lang') ?? '').trim(),
    pinned: form.get('pinned') === 'on',
    hidden: form.get('hidden') === 'on',
    unlisted: form.get('unlisted') === 'on',
    slug: (form.get('slug') ?? '').trim(),
    ...(Object.keys(translations).length ? { translations } : {}),
  };
}

class NewsSaveError extends Error {
  constructor(key, detail) {
    super(key);
    this.key = key;
    this.detail = detail;
  }
}

/**
 * Reloads the Site, applies change(news) → new item list, checks the limits
 * and writes both fields in one PATCH (remove + add, invalid values kept at
 * the end of their field; hidden items to the hidden field), as
 * dspace-iplweb's NewsService.update. Returns the saved { items, invalid, invalidHidden }.
 */
async function updateNews(ctx, change) {
  const site = await loadSite(ctx);
  const news = siteNews(site);
  const items = change(news);
  if (storedSize(items, news.invalid, news.invalidHidden) > NEWS_LIMITS.total) {
    throw new NewsSaveError('total-too-big');
  }
  const { visible, hidden } = newsFieldValues(items, news);
  const asValues = (list) => list.map((value) => ({ value, language: null }));
  const operations = [
    ...siteFieldOperations(site, NEWS_FIELD, asValues(visible)),
    ...siteFieldOperations(site, NEWS_HIDDEN_FIELD, asValues(hidden)),
  ];
  const r = await patchSite(ctx, operations, { site });
  if (!r.ok) {
    throw new NewsSaveError('save', r.message);
  }
  return { items, invalid: news.invalid, invalidHidden: news.invalidHidden };
}

function saveErrorText(ctx, error) {
  const text = ctx.t(`iplweb.news.error.${error.key}`);
  return error.detail ? `${text} ${error.detail}` : text;
}

function languageOptions(ctx) {
  return [['', ctx.t('iplweb.news.admin.all-languages')], ...ctx.config.languages.map((code) => [code, languageLabel(code)])];
}

/** The editor page (new or existing item). */
function editorPage(ctx, { item, isNew, taken, errors = [], error = '', status }) {
  const { t } = ctx;
  const errorText = (key) => (errors.includes(key) ? t(`iplweb.news.error.${key}`) : '');
  const fieldErrors = {};
  for (const key of errors) {
    const field = { 'title-required': 'title', 'title-too-long': 'title', date: 'date', lang: 'lang', slug: 'slug',
      'slug-taken': 'slug', 'html-too-long': 'html', 'translation-title': 'translations', 'translation-lang': 'translations',
      'translation-slug': 'translations', 'translation-slug-taken': 'translations' }[key];
    if (field) {
      fieldErrors[field] = t(`iplweb.news.error.${key}`);
    }
  }
  const generalErrors = errors.filter((k) => k === 'id' || k === 'too-many' || k === 'total-too-big');
  const title = t(isNew ? 'iplweb.news.admin.new' : 'iplweb.news.admin.edit');
  const action = isNew ? '/admin/news/new' : `/admin/news/${item.id}`;
  return {
    title,
    status,
    cacheable: false,
    scripts: ['iplweb-news-admin'],
    body: html`${ctx.c.breadcrumbs([{ href: '/admin/news', label: t('iplweb.news.admin.title') }, { label: title }])}
<h1>${title}</h1>
${ctx.c.uiForm({
    action,
    class: 'wide news-editor',
    error: [error, ...generalErrors.map((k) => t(`iplweb.news.error.${k}`))].filter(Boolean).join(' '),
    errors: fieldErrors,
    attrs: { 'data-news-editor': true, 'data-instant': 'reload', 'data-taken': JSON.stringify(taken), 'data-new': isNew ? '1' : null },
    body: html`<input type="hidden" name="id" value="${item.id}">
${ctx.c.uiText({ name: 'title', label: t('iplweb.news.admin.field.title'), value: item.title, required: true, error: errorText('title-required') || errorText('title-too-long'), attrs: { maxlength: NEWS_LIMITS.title, 'data-news-title': true } })}
<div class="news-editor-row">
${ctx.c.uiDate({ name: 'date', label: t('iplweb.news.admin.field.date'), value: item.date, required: true, error: errorText('date') })}
${ctx.c.uiSelect({ name: 'lang', label: t('iplweb.news.admin.field.language'), value: item.lang, options: languageOptions(ctx), error: errorText('lang') })}
</div>
<div class="ui-field news-slug${fieldErrors.slug ? ' has-error' : ''}">
<label for="f-slug">${t('iplweb.news.admin.field.slug')} <span class="ui-req" aria-hidden="true">*</span></label>
<div class="news-slug-input"><span class="news-slug-prefix" aria-hidden="true">/news/</span><input type="text" id="f-slug" name="slug" value="${item.slug}" maxlength="${NEWS_LIMITS.slug}" pattern="[a-z0-9]+(-[a-z0-9]+)*" spellcheck="false" aria-describedby="f-slug-note" data-news-slug${fieldErrors.slug ? html` aria-invalid="true"` : ''}${isNew ? '' : html` required`}>
<button type="submit" class="button secondary" name="action" value="slug" formnovalidate data-news-slug-button title="${t('iplweb.news.admin.slug-from-title')}">${t('iplweb.news.admin.slug-from-title')}</button></div>
<div class="ui-note" id="f-slug-note">${fieldErrors.slug ? html`<span class="ui-error">${fieldErrors.slug}</span>` : ''}<span class="ui-hint">${t('iplweb.news.admin.slug-help')}</span></div>
</div>
<div class="news-editor-flags">
${ctx.c.uiCheckbox({ name: 'pinned', label: t('iplweb.news.admin.field.pinned'), checked: item.pinned })}
${ctx.c.uiCheckbox({ name: 'hidden', label: t('iplweb.news.admin.field.hidden'), checked: item.hidden })}
${ctx.c.uiCheckbox({ name: 'unlisted', label: t('iplweb.news.admin.field.unlisted'), checked: item.unlisted, attrs: { 'data-test': 'iplweb-news-unlisted' } })}
</div>
<div class="ui-field${fieldErrors.html ? ' has-error' : ''}">
${htmlEditor(ctx, { name: 'html', value: item.html, label: t('iplweb.news.admin.field.body'), hint: t('iplweb.news.admin.body-help'), rows: 14 })}
<div class="ui-note news-size"><span class="ui-hint" data-news-size data-max="${NEWS_LIMITS.html}" data-template="${t('iplweb.news.admin.size', { used: '{used}', max: '{max}' })}">${t('iplweb.news.admin.size', { used: item.html.length, max: NEWS_LIMITS.html })}</span>${fieldErrors.html ? html`<span class="ui-error">${fieldErrors.html}</span>` : ''}</div>
</div>
${translationFields(ctx, item, fieldErrors.translations)}`,
    actions: html`<div class="ui-actions news-editor-actions">
${isNew ? '' : html`<a class="news-view" href="/news/${item.slug}" target="_blank">${t('iplweb.news.admin.view')}<span aria-hidden="true"> ↗</span><span class="visually-hidden"> ${t('new-tab')}</span></a>`}
<a class="button secondary" href="/admin/news">‹ ${t('iplweb.news.admin.cancel')}</a>
<button type="submit" class="button" name="action" value="save" data-test="iplweb-news-save">${t('iplweb.news.admin.save')}</button>
</div>`,
  })}`,
  };
}

/** The editor's translation of an item into each other UI language (title and text; both empty = none). */
function translationFields(ctx, item, error) {
  const { t } = ctx;
  const languages = translationLanguages(ctx, item);
  if (!languages.length) {
    return '';
  }
  return html`<fieldset class="news-translations${error ? ' has-error' : ''}" data-test="iplweb-news-translations">
<legend>${t('iplweb.news.admin.translations')}</legend>
<p class="ui-hint">${t('iplweb.news.admin.translations-help')}</p>
${error ? html`<p class="ui-error">${error}</p>` : ''}
${languages.map((code) => {
    const tr = item.translations?.[code] ?? { title: '', html: '' };
    return html`<details class="news-translation"${tr.title || tr.html ? ' open' : ''} data-lang="${code}">
<summary>${languageLabel(code)}${tr.title || tr.html ? '' : html` <span class="muted">(${t('iplweb.news.admin.translation-none')})</span>`}</summary>
${ctx.c.uiText({ name: `tr-${code}-title`, label: t('iplweb.news.admin.field.title'), value: tr.title, attrs: { maxlength: NEWS_LIMITS.title, lang: code } })}
<div class="ui-field news-slug">
<label for="f-tr-${code}-slug">${t('iplweb.news.admin.translation-slug')}</label>
<div class="news-slug-input"><span class="news-slug-prefix" aria-hidden="true">/news/</span><input type="text" id="f-tr-${code}-slug" name="tr-${code}-slug" value="${tr.slug ?? ''}" maxlength="${NEWS_LIMITS.slug}" pattern="[a-z0-9]+(-[a-z0-9]+)*" spellcheck="false" aria-describedby="f-tr-${code}-slug-note"></div>
<div class="ui-note" id="f-tr-${code}-slug-note"><span class="ui-hint">${t('iplweb.news.admin.translation-slug-help', { slug: item.slug || '…' })}</span></div>
</div>
${htmlEditor(ctx, { name: `tr-${code}-html`, value: tr.html, label: t('iplweb.news.admin.field.body'), rows: 10 })}
</details>`;
  })}
</fieldset>`;
}

/** The list page. */
async function listPage(ctx) {
  const { t } = ctx;
  const site = await loadSite(ctx);
  const news = siteNews(site);
  const items = sortNews(news.items);
  const used = Math.min(100, Math.round(storedSize(news.items, news.invalid, news.invalidHidden) * 100 / NEWS_LIMITS.total));
  const invalidCount = news.invalid.length + news.invalidHidden.length;
  const token = html`<input type="hidden" name="_token" value="${ctx.session.formToken}">`;
  const actionButton = (item, action, label, extra = {}) => html`<form method="post" action="/admin/news">${token}<input type="hidden" name="id" value="${item.id}">${extra.confirm
    ? ctx.c.uiDangerButton({ label, name: 'action', value: action, confirm: extra.confirm })
    : html`<button type="submit" class="button secondary small" name="action" value="${action}"${extra.pressed !== undefined ? html` aria-pressed="${String(extra.pressed)}"` : ''}>${label}</button>`}</form>`;
  const full = news.items.length >= NEWS_LIMITS.items;
  return {
    title: t('iplweb.news.admin.title'),
    cacheable: false,
    body: html`${ctx.c.breadcrumbs([{ label: t('iplweb.news.admin.title') }])}
<div class="news-admin-head"><h1>${t('iplweb.news.admin.title')}</h1>
${full ? html`<span class="button disabled" aria-disabled="true">${t('iplweb.news.admin.add')}</span>` : html`<a class="button" href="/admin/news/new" data-test="iplweb-news-add">+ ${t('iplweb.news.admin.add')}</a>`}</div>
<p>${t('iplweb.news.admin.intro')} ${t('iplweb.news.admin.intro-unlisted')} <a href="/news" target="_blank">${t('iplweb.news.admin.view-archive')}<span aria-hidden="true"> ↗</span><span class="visually-hidden"> ${t('new-tab')}</span></a></p>
${items.length ? html`${ctx.c.uiTable({
    columns: [
      {
        key: 'title',
        label: t('iplweb.news.admin.field.title'),
        render: (item) => html`<a class="news-admin-title" href="/admin/news/${item.id}">${item.title}</a>${item.pinned ? html` <span class="news-badge">${pinIcon}${t('iplweb.news.pinned')}</span>` : ''}${item.hidden ? html` <span class="news-badge muted">${t('iplweb.news.admin.is-hidden')}</span>` : ''}${item.unlisted ? html` <span class="news-badge muted" data-test="iplweb-news-unlisted-badge">${t('iplweb.news.admin.is-unlisted')}</span>` : ''}
<div class="news-admin-slug">/news/${item.slug}</div>`,
      },
      { key: 'date', label: t('iplweb.news.admin.field.date'), render: (item) => html`<time datetime="${item.date}">${formatNewsDate(item.date, ctx.lang)}</time>` },
      {
        key: 'lang',
        label: t('iplweb.news.admin.field.language'),
        render: (item) => newsLanguages(item).map((code) => (code ? languageLabel(code) : t('iplweb.news.admin.all-languages'))).join(' + '),
      },
      {
        key: 'actions',
        label: t('iplweb.news.admin.actions'),
        class: 'actions',
        render: (item) => html`<div class="news-admin-actions">
<a class="button secondary small" href="/admin/news/${item.id}">${t('iplweb.news.admin.edit')}<span class="visually-hidden">: ${item.title}</span></a>
${actionButton(item, item.pinned ? 'unpin' : 'pin', t(item.pinned ? 'iplweb.news.admin.unpin' : 'iplweb.news.admin.pin'), { pressed: item.pinned })}
${actionButton(item, item.hidden ? 'show' : 'hide', t(item.hidden ? 'iplweb.news.admin.show' : 'iplweb.news.admin.hide'), { pressed: item.hidden })}
${actionButton(item, item.unlisted ? 'list' : 'unlist', t(item.unlisted ? 'iplweb.news.admin.list' : 'iplweb.news.admin.unlist'), { pressed: item.unlisted })}
${actionButton(item, 'delete', t('iplweb.news.admin.delete'), { confirm: t('iplweb.news.admin.confirm-delete', { title: item.title }) })}
</div>`,
      },
    ],
    rows: items,
  })}
<p class="muted">${t('iplweb.news.admin.usage', { count: news.items.length, max: NEWS_LIMITS.items, percent: used })}</p>`
    : html`<p class="muted">${t('iplweb.news.admin.none')}</p>`}
${invalidCount ? html`<p class="flash flash-warning" role="status">${t('iplweb.news.admin.invalid', { count: invalidCount })}</p>` : ''}`,
  };
}

const FLAG_ACTIONS = {
  pin: [{ pinned: true }, 'iplweb.news.admin.pinned'],
  unpin: [{ pinned: false }, 'iplweb.news.admin.unpinned'],
  hide: [{ hidden: true }, 'iplweb.news.admin.hidden'],
  show: [{ hidden: false }, 'iplweb.news.admin.shown'],
  unlist: [{ unlisted: true }, 'iplweb.news.admin.unlisted'],
  list: [{ unlisted: false }, 'iplweb.news.admin.listed'],
};

export default {
  name: 'iplweb-news',
  setup(app) {
    useAngularMessages(app);
    useHtmlEditor(app);
    useSiteAdmin(app);
    app.messages(messages);
    // plain's own texts (not in dspace-iplweb's catalogue)
    app.messages({
      en: {
        'iplweb.news.admin.confirm-title': 'Delete the news item',
        'iplweb.news.admin.translations': 'Other language versions',
        'iplweb.news.admin.translations-help': 'The same item in another language of the site, at the same address: a reader who chose that language sees this version, others the text above. Leave both fields empty for no version.',
        'iplweb.news.admin.translation-none': 'none',
        'iplweb.news.error.translation-title': 'A language version needs a title.',
        'iplweb.news.error.translation-lang': 'A language version must be in another language than the item.',
        'iplweb.news.admin.translation-slug': 'Own address (optional)',
        'iplweb.news.admin.translation-slug-help': 'E.g. "about": this version is then also at /news/about, always in this language. Without it, it is shown at /news/{slug} to readers who chose this language.',
        'iplweb.news.error.translation-slug': 'The address may contain only lower-case letters, digits and hyphens.',
        'iplweb.news.error.translation-slug-taken': 'Another news item or language version already uses this address.',
      },
      pl: {
        'iplweb.news.admin.confirm-title': 'Usuń aktualność',
        'iplweb.news.admin.translations': 'Wersje w innych językach',
        'iplweb.news.admin.translations-help': 'Ta sama aktualność w innym języku strony, pod tym samym adresem: czytelnik, który wybrał ten język, widzi tę wersję, pozostali tekst powyżej. Zostaw oba pola puste, jeśli wersji nie ma.',
        'iplweb.news.admin.translation-none': 'brak',
        'iplweb.news.error.translation-title': 'Wersja językowa musi mieć tytuł.',
        'iplweb.news.error.translation-lang': 'Wersja językowa musi być w innym języku niż aktualność.',
        'iplweb.news.admin.translation-slug': 'Własny adres (opcjonalnie)',
        'iplweb.news.admin.translation-slug-help': 'Np. „about”: ta wersja będzie wtedy także pod /news/about, zawsze w tym języku. Bez tego pokazuje się pod /news/{slug} czytelnikom, którzy wybrali ten język.',
        'iplweb.news.error.translation-slug': 'Adres może zawierać tylko małe litery, cyfry i łączniki.',
        'iplweb.news.error.translation-slug-taken': 'Ten adres ma już inna aktualność albo wersja językowa.',
      },
    });
    app.style(new URL('./news.css', import.meta.url));
    app.style(new URL('./admin.css', import.meta.url), { scope: 'user' });
    app.pageScript('iplweb-news-admin', new URL('./admin.js', import.meta.url));

    const env = process.env;
    const homeCount = homeNewsCount(app.config.homeNews ?? env.HOME_NEWS ?? env.DSPACE_HOMEPAGE_NEWS_PAGESIZE);

    // ---- home page block (slots render synchronously: load the news first) ----
    if (homeCount > 0) {
      app.guard(async (ctx, route) => {
        if (route.pattern === '/') {
          ctx.iplwebNews = visibleNews(await allNews(ctx), ctx.lang).slice(0, homeCount);
        }
      });
      app.slot('home.top', (ctx) => {
        const items = ctx.iplwebNews ?? [];
        if (!items.length) {
          return '';
        }
        const { t } = ctx;
        return html`<section class="news-home" aria-labelledby="news-home-heading" data-ap-section="news" data-test="iplweb-news-home">
<div class="news-home-head"><h2 id="news-home-heading">${t('iplweb.news.title')}</h2><a class="news-home-all" href="/news">${t('iplweb.news.all')} ›</a></div>
<ul class="news-home-list">${items.map((item) => html`<li>${newsEntry(ctx, item, 3)}</li>`)}</ul>
</section>`;
      });
    }

    // ---- /news ------------------------------------------------------------------
    app.route('/news', async (ctx) => {
      const { t } = ctx;
      const items = visibleNews(await allNews(ctx), ctx.lang);
      const page = paginate(items, Number.parseInt(ctx.query.get('page') ?? '1', 10), NEWS_PAGE_SIZE);
      const title = page.page > 1 ? `${t('iplweb.news.title')} (${t('iplweb.news.page', { page: page.page })})` : t('iplweb.news.title');
      return {
        title,
        head: headTags(ctx, { title, description: t('iplweb.news.description'), type: 'website' }),
        body: html`${ctx.c.breadcrumbs([{ label: t('iplweb.news.breadcrumbs') }])}
<div class="news-page" data-test="iplweb-news-list">
<h1>${t('iplweb.news.title')}</h1>
${page.total === 0 ? html`<p class="empty">${t('iplweb.news.empty')}</p>` : html`<ul class="news-archive">${page.items.map((item) => html`<li>${newsEntry(ctx, item, 2)}</li>`)}</ul>
${ctx.c.pagination({ page: page.page - 1, totalPages: page.pages })}`}
</div>`,
      };
    });

    app.route('/news/:slug', async (ctx) => {
      const { t } = ctx;
      const found = (await allNews(ctx)).find((i) => newsSlugs(i).includes(ctx.params.slug));
      // the address of a language version shows that version, whatever the UI language
      const item = found && localizeNews(found, slugLanguage(found, ctx.params.slug) ?? ctx.lang);
      const visible = item && (!item.hidden || await isSiteAdmin(ctx));
      if (!visible) {
        const title = t('iplweb.news.not-found');
        return {
          status: 404,
          title,
          head: headTags(ctx, { title, description: title, type: 'website' }),
          body: html`<div class="news-page" data-test="iplweb-news-item">
<h1>${title}</h1><p>${t('iplweb.news.not-found.hint')}</p>
<p><a class="news-back" href="/news">‹ ${t('iplweb.news.all')}</a></p></div>`,
        };
      }
      const body = sanitizeNewsHtml(item.html);
      const heading = html`<h1>${item.title}</h1>`;
      // an unlisted item is an info page: no date, no links to the archive it is not in
      const listed = !item.unlisted;
      return {
        title: item.title,
        cacheable: !item.hidden,
        head: html`${headTags(ctx, {
          title: item.title,
          description: excerpt(item.html, 200) || item.title,
          type: listed ? 'article' : 'website',
          published: listed ? item.date : undefined,
          image: firstImage(body),
        })}${alternateLinks(ctx, found)}`,
        body: html`${ctx.c.breadcrumbs(listed ? [{ href: '/news', label: t('iplweb.news.breadcrumbs') }, { label: item.title }] : [{ label: item.title }])}
<article class="news-page news-article${listed ? '' : ' news-unlisted'}" data-test="iplweb-news-item"${langAttr(ctx, item)}>
${ctx.c.titleRow(heading, 'news.actions', { item, url: siteOrigin(ctx) + ctx.url.pathname })}
${listed ? html`<div class="news-meta"><time datetime="${item.date}">${formatNewsDate(item.date, ctx.lang)}</time>${item.pinned ? html` <span class="news-badge">${pinIcon}${t('iplweb.news.pinned')}</span>` : ''}</div>` : ''}
${item.hidden ? html`<p class="news-hidden-notice" role="status">${t('iplweb.news.hidden-notice')}</p>` : ''}
<div class="news-body cms">${safeHtml(body, { news: true })}</div>
</article>
${listed ? html`<p><a class="news-back" href="/news">‹ ${t('iplweb.news.all')}</a></p>` : ''}`,
      };
    });

    // ---- administration -----------------------------------------------------------
    // next to "Site texts" (edit-cms-metadata) in the admin sidebar, as in dspace-iplweb
    const cms = app.menuEntries('admin').find((e) => e.id === 'edit-cms-metadata');
    app.menu('admin', {
      id: 'iplweb_news', label: 'menu.section.iplweb-news', icon: '✦', href: '/admin/news', feature: 'administratorOf',
      order: (cms?.order ?? 430) + 1,
    });

    app.route('/admin/news', async (ctx) => {
      await requireSiteAdmin(ctx);
      if (ctx.req.method !== 'POST') {
        return listPage(ctx);
      }
      const { t } = ctx;
      const form = await ctx.readForm();
      const id = form.get('id') ?? '';
      const action = form.get('action') ?? '';
      if (action === 'delete' && !confirmed(form)) {
        const item = siteNews(await loadSite(ctx)).items.find((i) => i.id === id);
        if (!item) {
          ctx.redirect('/admin/news');
        }
        return ctx.c.uiConfirm({
          title: t('iplweb.news.admin.confirm-title'),
          message: t('iplweb.news.admin.confirm-delete', { title: item.title }),
          action: '/admin/news',
          fields: form,
          confirm: t('iplweb.news.admin.delete'),
          cancel: '/admin/news',
        });
      }
      if (action !== 'delete' && !FLAG_ACTIONS[action]) {
        ctx.fail(400);
      }
      try {
        await updateNews(ctx, (news) => {
          if (!news.items.some((i) => i.id === id)) {
            throw new NewsSaveError('save');
          }
          return action === 'delete'
            ? news.items.filter((i) => i.id !== id)
            : news.items.map((i) => (i.id === id ? { ...i, ...FLAG_ACTIONS[action][0] } : i));
        });
        ctx.flash(t(action === 'delete' ? 'iplweb.news.admin.deleted' : FLAG_ACTIONS[action][1]), 'success');
      } catch (error) {
        if (!(error instanceof NewsSaveError)) {
          throw error;
        }
        ctx.flash(saveErrorText(ctx, error), 'error');
      }
      ctx.redirect('/admin/news');
      return null;
    }, { methods: ['POST'], cache: false });

    async function editor(ctx, isNew) {
      await requireSiteAdmin(ctx);
      const { t } = ctx;
      const site = await loadSite(ctx);
      const news = siteNews(site);
      const existing = isNew ? null : news.items.find((i) => i.id === ctx.params.id);
      if (!isNew && !existing) {
        ctx.fail(404);
      }
      const taken = (id) => news.items.filter((i) => i.id !== id).flatMap(newsSlugs);
      if (ctx.req.method !== 'POST') {
        if (isNew && news.items.length >= NEWS_LIMITS.items) {
          ctx.flash(t('iplweb.news.error.too-many'), 'error');
          ctx.redirect('/admin/news');
        }
        const item = existing ?? {
          id: newId(), title: '', date: today(), html: '', lang: '', pinned: false, hidden: false, unlisted: false, slug: '',
        };
        return editorPage(ctx, { item, isNew, taken: taken(item.id) });
      }
      const form = await ctx.readForm();
      const id = isNew ? form.get('id') ?? '' : existing.id;
      const item = itemFromForm(ctx, form, id);
      if (form.get('action') === 'slug') {
        // "Make the address from the title" without JavaScript: the same form, new address
        item.slug = slugify(item.title) ? uniqueSlug(item.title, taken(id)) : '';
        return editorPage(ctx, { item, isNew, taken: taken(id) });
      }
      if (!item.slug && isNew && slugify(item.title)) {
        item.slug = uniqueSlug(item.title, taken(id)); // the address follows the title until it is typed
      }
      const errors = validateNewsItem(item, news.items.filter((i) => i.id !== id));
      if (errors.length) {
        return editorPage(ctx, { item, isNew, taken: taken(id), errors, status: 422 });
      }
      try {
        await updateNews(ctx, (current) => {
          const others = current.items.filter((i) => i.id !== item.id);
          const problems = validateNewsItem(item, others);
          if (problems.length) {
            throw new NewsSaveError(problems[0]);
          }
          const exists = current.items.some((i) => i.id === item.id);
          if (!exists && current.items.length >= NEWS_LIMITS.items) {
            throw new NewsSaveError('too-many');
          }
          // the keys the editor does not know (item.extra) stay as stored
          return exists ? current.items.map((i) => (i.id === item.id ? { ...item, extra: i.extra } : i)) : [...current.items, item];
        });
      } catch (error) {
        if (!(error instanceof NewsSaveError)) {
          throw error;
        }
        const fieldKeys = ['title-required', 'title-too-long', 'date', 'html-too-long', 'lang', 'slug', 'slug-taken',
          'translation-title', 'translation-lang', 'translation-slug', 'translation-slug-taken', 'id', 'too-many', 'total-too-big'];
        return editorPage(ctx, {
          item,
          isNew,
          taken: taken(id),
          errors: fieldKeys.includes(error.key) ? [error.key] : [],
          error: fieldKeys.includes(error.key) ? '' : saveErrorText(ctx, error),
          status: error.key === 'save' ? 502 : 422,
        });
      }
      ctx.flash(t('iplweb.news.admin.saved'), 'success');
      ctx.redirect('/admin/news');
      return null;
    }

    // registered before "new", which therefore wins for /admin/news/new
    app.route('/admin/news/:id', (ctx) => editor(ctx, false), { methods: ['POST'], cache: false });
    app.route('/admin/news/new', (ctx) => editor(ctx, true), { methods: ['POST'], cache: false });
  },
};
