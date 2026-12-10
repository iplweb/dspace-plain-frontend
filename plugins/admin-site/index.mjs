// Site-wide administration pages, as in dspace-angular 10.1:
//
//   /health                        health-page: status (actuator/health) and info (actuator/info) tabs
//   /admin/system-wide-alert       system-wide-alert/alert-form: message, active, countdown; PUT or POST
//   /admin/edit-cms-metadata       admin-edit-cms-metadata: home header, home news, footer per language
//   /admin/edit-user-agreement     admin-edit-user-agreement: dc.rights of the Site per language,
//                                  optionally forcing everybody to accept it again
//
// Angular shows the editors as modals and toggles; here they are forms
// (POST-redirect-GET). The CMS texts and the agreement are what Angular's
// ds-markdown-viewer renders: Markdown when markdown.enabled (MARKDOWN_ENABLED),
// else HTML, so they get the Markdown editor or the HTML editor; the alert
// message is HTML (Angular's banner uses innerHTML): the HTML editor. Texts
// are saved as posted (Angular does not change them either); pages sanitize
// what they render. Saving the alert or the site texts empties the shared
// REST cache and the page cache, so visitors see the change at once.

import { clearSharedCache } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { useAdminCommon } from '../admin-common/index.mjs';
import { htmlEditor, useHtmlEditor } from '../common/html-editor/index.mjs';
import { markdownEditor, markdownPreviewOf, useMarkdownEditor } from '../common/markdown-editor/index.mjs';
import { markdownEnabled } from '../common/markdown.mjs';
import { fieldId } from '../../src/ui/index.mjs';
import {
  ADMIN, adminHeader, embeddedList, startScript, tokenField,
} from '../admin-common/lib.mjs';
import { safeHtml } from '../common/sanitize.mjs';
import messages from './messages.mjs';

// CMS fields Angular offers (environment cms.metadataList). Angular hides the
// footer unless homePage.showTopFooter is on; this frontend always shows
// dspace.cms.footer in its footer, so it can be edited here too.
export const CMS_FIELDS = ['dspace.cms.home-header', 'dspace.cms.home-news', 'dspace.cms.footer'];
const USER_AGREEMENT_TEXT = 'dc.rights';
const USER_AGREEMENT = 'dspace.agreements.end-user';

/** Native names of languages, as the labels of Angular's environment.languages. */
const LANGUAGE_NAMES = {
  en: 'English', pl: 'Polski', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano', cs: 'Čeština',
  uk: 'Українська', pt: 'Português', nl: 'Nederlands', sv: 'Svenska', fi: 'Suomi', hu: 'Magyar', el: 'Ελληνικά',
  tr: 'Türkçe', lv: 'Latviešu', kk: 'Қазақ', ca: 'Català', bn: 'বাংলা', hi: 'हिंदी', mr: 'मराठी', ar: 'العربية',
  sr: 'Srpski', vi: 'Tiếng Việt', ru: 'Русский', ja: '日本語', zh: '中文',
};
const languageName = (code) => LANGUAGE_NAMES[code] ?? code;

/** Angular's titlecase pipe: every word capitalised, the rest lower case. */
export function titlecase(text) {
  return String(text).replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

/** Translation, or the fallback when there is none. */
function tOr(ctx, key, fallback) {
  const text = ctx.t(key);
  return text === key ? fallback : text;
}

/** Empties caches holding site data and the alert banner (shared REST answers, rendered pages). */
function forgetSiteData(ctx) {
  clearSharedCache();
  ctx.app.pageCache?.clear();
}

/** The Site with all language variants of its metadata (as Angular reloads it). */
async function loadSite(ctx) {
  const r = await ctx.api.get('/api/core/sites');
  const site = embeddedList(r.body)[0];
  if (!site) {
    ctx.fail(404);
  }
  const full = await ctx.api.get(`/api/core/sites/${site.uuid}?projection=allLanguages`);
  return full.ok ? full.body : site;
}

/** First value of `field` in `language` (Angular's firstMetadataValue with a language filter). */
function valueIn(site, field, language) {
  return (site?.metadata?.[field] ?? []).find((m) => m.language === language)?.value ?? '';
}

// ---- health ---------------------------------------------------------------

const STATUS = {
  UP: { icon: '✓', cls: 'ok', key: 'ng:health-page.status.ok.info' },
  UP_WITH_ISSUES: { icon: '⚠', cls: 'warn', key: 'ng:health-page.status.warning.info' },
  DOWN: { icon: '✗', cls: 'bad', key: 'ng:health-page.status.error.info' },
};

function statusIcon(ctx, status) {
  const s = STATUS[status] ?? STATUS.DOWN;
  const text = ctx.t(s.key);
  return html`<span class="health-status health-${s.cls}" title="${text}"><span aria-hidden="true">${s.icon}</span><span class="visually-hidden">${text}</span></span>`;
}

function propertyValue(value) {
  if (Array.isArray(value)) {
    return value.join(', ');
  }
  if (value && typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value ?? '');
}

/** A health component: nested components as sections, details as "label : value", else "no issues". */
function healthComponent(ctx, component) {
  const parts = [];
  if (component?.components) {
    for (const [key, sub] of Object.entries(component.components)) {
      parts.push(html`<details class="health-sub"><summary>${titlecase(key)} ${sub?.status ? statusIcon(ctx, sub.status) : ''}</summary>
${healthComponent(ctx, sub)}</details>`);
    }
  }
  if (component?.details) {
    parts.push(html`<ul class="health-props">${Object.entries(component.details).map(([key, value]) => html`<li><strong>${tOr(ctx, `ng:health-page.property.${key}`, key)}</strong> : ${propertyValue(value)}</li>`)}</ul>`);
  }
  if (!parts.length) {
    parts.push(html`<div class="admin-alert info">${ctx.t('ng:health-page.section.no-issues')}</div>`);
  }
  return parts;
}

/** An info entry: objects become sections, other values "label : value". */
function infoEntries(ctx, data) {
  const entries = Object.entries(data ?? {}).filter(([key]) => key !== 'status');
  const plain = entries.filter(([, v]) => !(v && typeof v === 'object' && !Array.isArray(v)));
  const nested = entries.filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v));
  return html`${plain.length ? html`<ul class="health-props">${plain.map(([key, value]) => html`<li><strong>${tOr(ctx, `ng:health-page.property.${key}`, key)}</strong> : ${propertyValue(value)}</li>`)}</ul>` : ''}
${nested.map(([key, value]) => html`<details class="health-sub"><summary>${titlecase(key)}</summary>${infoEntries(ctx, value)}</details>`)}`;
}

function healthPage(ctx, health, info, tab) {
  const { t } = ctx;
  if (!health || !info) {
    return html`<div class="admin-alert danger" role="alert">${t('ng:health-page.error.msg')}</div>`;
  }
  const tabs = ctx.c.uiTabs([
    { href: '/health', label: t('ng:health-page.status-tab'), current: tab === 'status' },
    { href: '/health?tab=info', label: t('ng:health-page.info-tab'), current: tab === 'info' },
  ], { label: t('ng:health-page.heading') });
  if (tab === 'info') {
    return html`${tabs}
<div class="health-panels">${Object.entries(info).map(([key, value], i) => html`<details class="admin-section health-panel"${i === 0 ? html` open` : ''}>
<summary>${tOr(ctx, `ng:health-page.section-info.${key}.title`, key)} ${value?.status ? statusIcon(ctx, value.status) : ''}</summary>
${value && typeof value === 'object' ? infoEntries(ctx, value) : html`<p>${propertyValue(value)}</p>`}</details>`)}</div>`;
  }
  return html`${tabs}
<p class="health-overall"><strong>${t('ng:health-page.status')}</strong>: ${statusIcon(ctx, health.status)} ${health.status}</p>
<div class="health-panels">${Object.entries(health.components ?? {}).map(([key, value], i) => html`<details class="admin-section health-panel"${i === 0 ? html` open` : ''}>
<summary>${titlecase(tOr(ctx, `ng:health-page.section.${key}.title`, key))} ${statusIcon(ctx, value?.status)}</summary>
${healthComponent(ctx, value)}</details>`)}</div>`;
}

// ---- system-wide alert ------------------------------------------------------

/** Local date ("YYYY-MM-DD") and time ("HH:MM") of an instant at a UTC offset (minutes, as getTimezoneOffset). */
export function localParts(iso, tzOffset) {
  const d = new Date(new Date(iso).getTime() - tzOffset * 60000);
  const pad = (n) => String(n).padStart(2, '0');
  return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}

/** The instant of a local date and time at a UTC offset (minutes, as getTimezoneOffset), as ISO; null when invalid. */
export function toIso(date, time, tzOffset) {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
  const tm = /^(\d{2}):(\d{2})/.exec(time ?? '');
  if (!dm || !tm) {
    return null;
  }
  const ms = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2])) + tzOffset * 60000;
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** The banner text of a countdown, as the alert banner shows it. */
function countdownText(ctx, to) {
  const ms = new Date(to).getTime() - Date.now();
  if (!(ms > 0)) {
    return '';
  }
  const { t } = ctx;
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  return [
    t('ng:system-wide-alert-banner.countdown.prefix'),
    days > 0 ? t('ng:system-wide-alert-banner.countdown.days', { days }) : '',
    days > 0 || hours > 0 ? t('ng:system-wide-alert-banner.countdown.hours', { hours }) : '',
    t('ng:system-wide-alert-banner.countdown.minutes', { minutes }),
  ].filter(Boolean).join(' ');
}

// Sets the browser's time zone offset and shows the stored countdown in local time.
const TZ_SCRIPT = `(function(){var f=document.getElementById('f-tz');if(!f)return;var d=document.getElementById('f-date'),t=document.getElementById('f-time');
var iso=d&&d.getAttribute('data-iso');var at=iso?new Date(iso):new Date();f.value=String(at.getTimezoneOffset());
if(iso&&!d.hasAttribute('data-posted')){var p=function(n){return String(n).padStart(2,'0')};d.value=at.getFullYear()+'-'+p(at.getMonth()+1)+'-'+p(at.getDate());t.value=p(at.getHours())+':'+p(at.getMinutes());}
var m=new Date();d&&d.setAttribute('min',m.getFullYear()+'-'+p2(m.getMonth()+1)+'-'+p2(m.getDate()));function p2(n){return String(n).padStart(2,'0')}})();`;

function serverOffset(at = new Date()) {
  return at.getTimezoneOffset();
}

function alertPage(ctx, { current, values, errors = {}, error = '', status }) {
  const { t } = ctx;
  const tz = serverOffset();
  const future = current?.countdownTo && new Date(current.countdownTo).getTime() > Date.now();
  const v = values ?? {
    message: current?.message ?? '',
    active: Boolean(current?.active),
    countdown: Boolean(future),
    ...(future ? localParts(current.countdownTo, serverOffset(new Date(current.countdownTo))) : { date: '', time: '' }),
    iso: future ? current.countdownTo : null,
  };
  const previewTo = v.countdown ? (v.iso ?? toIso(v.date, v.time, tz)) : null;
  const today = localParts(new Date().toISOString(), tz).date;
  return {
    title: t('ng:admin.system-wide-alert.title'),
    status,
    body: html`${adminHeader(ctx, t('ng:system-wide-alert.form.header'))}
${ctx.c.uiForm({
    action: '/admin/system-wide-alert',
    error,
    errors,
    submit: t('ng:system-wide-alert.form.save'),
    actions: html`<div class="ui-actions"><a class="button secondary" href="/">${t('ng:system-wide-alert.form.cancel')}</a>
<button type="submit" class="button">${t('ng:system-wide-alert.form.save')}</button></div>`,
    // Angular's switch saves the form at once and stays on the page (setActive):
    // here a submit button that posts the form with the state switched
    // (Enter in a field submits with the first button: that must be "Save")
    body: html`<button type="submit" class="visually-hidden" tabindex="-1" aria-hidden="true">${t('ng:system-wide-alert.form.save')}</button>
<div class="ui-field alert-active"><input type="hidden" name="active" value="${v.active ? 'true' : 'false'}">
<strong class="badge">${t(v.active ? 'ng:system-wide-alert.form.label.active' : 'ng:system-wide-alert.form.label.inactive')}</strong>
<button type="submit" class="button small${v.active ? ' secondary' : ''}" name="toggle" value="${v.active ? 'off' : 'on'}">${t(v.active ? 'alert.deactivate' : 'alert.activate')}</button></div>
<div class="ui-field${errors.message ? ' has-error' : ''}">${htmlEditor(ctx, {
      name: 'message', id: fieldId('message'), label: t('ng:system-wide-alert.form.label.message'), value: v.message, rows: 5,
      preview: false,
    })}${errors.message ? html`<div class="ui-note"><span class="ui-error">${errors.message}</span></div>` : ''}</div>
${ctx.c.uiCheckbox({ name: 'countdown', value: 'true', checked: v.countdown, label: t('ng:system-wide-alert.form.label.countdownTo.enable') })}
<fieldset class="ui-field alert-countdown"><legend class="visually-hidden">${t('ng:system-wide-alert.form.label.countdownTo.enable')}</legend>
<div class="admin-search">
${ctx.c.uiText({
      name: 'date', id: 'f-date', type: 'date', label: t('alert.date'), value: v.date, error: errors.date,
      attrs: { min: today, 'data-iso': v.iso || null, 'data-posted': values ? true : null, title: t('ng:system-wide-alert-form.select-date-by-calendar') },
    })}
${ctx.c.uiText({
      name: 'time', id: 'f-time', type: 'time', label: t('alert.time'), value: v.time, error: errors.time,
    })}
</div>
<input type="hidden" name="tz" id="f-tz" value="${values?.tz ?? tz}">
<p class="ui-hint">${t('ng:system-wide-alert.form.label.countdownTo.hint')}</p>
</fieldset>`,
  })}
${v.message ? html`<section class="alert-preview"><h2>${t('ng:system-wide-alert.form.label.preview')}</h2>
<div class="system-alert" role="status">${previewTo && countdownText(ctx, previewTo) ? html`<strong>${countdownText(ctx, previewTo)}</strong> ` : ''}<span class="system-alert-message">${safeHtml(v.message)}</span></div></section>` : ''}
<script>${ctx.raw(TZ_SCRIPT)}</script>`,
  };
}

// ---- end user agreement -----------------------------------------------------

/**
 * The editor of a text Angular shows with ds-markdown-viewer: Markdown when
 * markdown.enabled, else HTML. preview: show the rendered text under it (the
 * no-JS "Preview" button of the Markdown editor).
 */
export function siteTextEditor(ctx, { name, id, label, value, rows, preview = false }) {
  return markdownEnabled(ctx.config)
    ? markdownEditor(ctx, { name, id, label, value, rows, preview })
    : htmlEditor(ctx, { name, id, label, value, rows });
}

/** Angular's "… supports Markdown" notice; only true (so shown) when markdown.enabled. */
function markdownNotice(ctx, key) {
  // shown always, as Angular 10.1 does, even when markdown.enabled is off
  return html`<div class="admin-alert info">${ctx.raw(ctx.t(key))}</div>`;
}

/**
 * One tab per UI language around a text's editors (all of them are posted).
 * edit(lang) gives { value, editor }; a tab whose text is empty says so. The
 * tab shown first: the language being previewed, else the reader's, else the
 * first UI language.
 */
function languageTabs(ctx, edit, previewLang = null) {
  const { languages } = ctx.config;
  const active = [previewLang, ctx.lang].find((lang) => languages.includes(lang)) ?? languages[0];
  return ctx.c.uiTabPanels(languages.map((lang) => {
    const { value, editor } = edit(lang);
    return {
      id: `lang-${lang}`,
      label: html`${languageName(lang)}${String(value ?? '').trim() ? '' : html` <span class="ui-tab-note">(${ctx.t('site.lang-empty')})</span>`}`,
      body: editor,
    };
  }), { active: `lang-${active}`, label: ctx.t('site.languages') });
}

function agreementForm(ctx, site, texts, previewField = null) {
  const { t } = ctx;
  return html`${ctx.c.uiForm({
    action: '/admin/edit-user-agreement',
    submit: t('ng:admin.edit-user-agreement.save-button'),
    body: languageTabs(ctx, (lang) => {
      const value = texts?.[lang] ?? valueIn(site, USER_AGREEMENT_TEXT, lang);
      return {
        value,
        editor: siteTextEditor(ctx, {
          name: `text.${lang}`, id: `f-text-${lang}`, label: languageName(lang), rows: 12,
          value, preview: previewField === `text.${lang}`,
        }),
      };
    }, previewField?.replace(/^text\./, '')),
  })}`;
}

/** Browsers post textarea line breaks as CRLF; Angular (JSON) sends what the textarea holds: LF. */
const lf = (value) => String(value ?? '').replace(/\r\n?/g, '\n');

/** Angular's operations: replace with the first language, then add every other language. */
export function agreementOperations(languages, texts) {
  const [first, ...rest] = languages;
  return [
    { op: 'replace', path: `/metadata/${USER_AGREEMENT_TEXT}`, value: { value: texts[first] ?? '', language: first } },
    ...rest.map((lang) => ({ op: 'add', path: `/metadata/${USER_AGREEMENT_TEXT}`, value: { value: texts[lang] ?? '', language: lang } })),
  ];
}

/** Angular's operations for a CMS field: remove it (if set), then add every non-blank language. */
export function cmsOperations(site, field, texts) {
  const ops = [];
  if ((site?.metadata?.[field] ?? []).length) {
    ops.push({ op: 'remove', path: `/metadata/${field}` });
  }
  for (const [language, text] of Object.entries(texts)) {
    if (text && text.trim().length > 0) {
      ops.push({ op: 'add', path: `/metadata/${field}/-`, value: { value: text, language } });
    }
  }
  return ops;
}

/** The editor of one CMS field: a text per UI language (posted texts and a preview after a no-JS "Preview"). */
function cmsEditPage(ctx, site, field, { texts = null, previewField = null } = {}) {
  const { t } = ctx;
  const title = t('ng:admin.edit-cms-metadata.title');
  return {
    title,
    body: html`${ctx.c.breadcrumbs([{ href: '/admin/edit-cms-metadata', label: title }, { label: field }])}
<h1>${title} '${field}'</h1>
${markdownNotice(ctx, 'ng:admin.edit-cms-metadata.markdown')}
${ctx.c.uiForm({
    action: '/admin/edit-cms-metadata',
    actions: html`<div class="ui-actions"><button type="submit" class="button">${t('ng:admin.edit-cms-metadata.save-button')}</button>
<a class="button secondary" href="/admin/edit-cms-metadata">${t('ng:admin.edit-cms-metadata.back-button')}</a></div>`,
    body: html`<input type="hidden" name="field" value="${field}">
${languageTabs(ctx, (lang) => {
    const value = texts ? texts[lang] : valueIn(site, field, lang);
    return {
      value,
      editor: siteTextEditor(ctx, {
        name: `value.${lang}`, id: `f-value-${lang}`, label: languageName(lang), rows: 10,
        value, preview: previewField === `value.${lang}`,
      }),
    };
  }, previewField?.replace(/^value\./, ''))}`,
  })}`,
  };
}

export default {
  name: 'admin-site',
  setup(app) {
    useAdminCommon(app);
    useHtmlEditor(app);
    useMarkdownEditor(app);
    app.messages(messages);
    app.style(new URL('./site.css', import.meta.url), { scope: 'user' });
    app.menu('admin', { id: 'health', href: '/health' });
    app.menu('admin', { id: 'system-wide-alert', href: '/admin/system-wide-alert' });
    app.menu('admin', { id: 'edit-cms-metadata', href: '/admin/edit-cms-metadata' });
    app.menu('admin', { id: 'edit-user-agreement', href: '/admin/edit-user-agreement' });

    app.route('/health', async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const { t } = ctx;
      const tab = ctx.query.get('tab') === 'info' ? 'info' : 'status';
      const [health, info] = await Promise.all([ctx.api.get('/actuator/health'), ctx.api.get('/actuator/info')]);
      // actuator answers 503 with the same body when something is DOWN
      const healthBody = health.body?.status ? health.body : null;
      const infoBody = info.ok && info.body && typeof info.body === 'object' ? info.body : null;
      return {
        title: t('ng:health-page.title'),
        body: html`${ctx.c.breadcrumbs([{ label: t('ng:health.breadcrumbs') }])}
<h1>${t('ng:health-page.heading')}</h1>
${healthPage(ctx, healthBody, infoBody, tab)}`,
      };
    }, { cache: false });

    // ---- system-wide alert ----

    async function currentAlert(ctx) {
      const r = await ctx.api.get('/api/system/systemwidealerts');
      if (!r.ok) {
        return { error: ctx.t('ng:system-wide-alert-form.retrieval.error'), alert: null };
      }
      return { alert: embeddedList(r.body)[0] ?? null, error: '' };
    }

    app.route('/admin/system-wide-alert', async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const { t } = ctx;
      const { alert: current, error: loadError } = await currentAlert(ctx);
      if (ctx.req.method !== 'POST') {
        return alertPage(ctx, { current, error: loadError });
      }
      const form = await ctx.readForm();
      const tzRaw = Number.parseInt(form.get('tz') ?? '', 10);
      const tz = Number.isFinite(tzRaw) && Math.abs(tzRaw) <= 14 * 60 ? tzRaw : serverOffset();
      const values = {
        message: lf(form.get('message')).trim() ? lf(form.get('message')) : '',
        active: form.has('toggle') ? form.get('toggle') === 'on' : form.get('active') === 'true',
        countdown: form.get('countdown') === 'true',
        date: (form.get('date') ?? '').trim(),
        time: (form.get('time') ?? '').trim(),
        tz,
        iso: null,
      };
      const errors = {};
      if (!values.message) {
        errors.message = t('ng:system-wide-alert.form.error.message');
      }
      let countdownTo = null;
      if (values.countdown) {
        countdownTo = toIso(values.date, values.time || '00:00', tz);
        if (!countdownTo) {
          errors.date = t('alert.date.required');
        }
        values.iso = countdownTo;
      }
      if (Object.keys(errors).length) {
        return alertPage(ctx, {
          current, values, errors, status: 422,
        });
      }
      const alert = { message: values.message, active: values.active, countdownTo };
      const r = current
        ? await ctx.api.put(`/api/system/systemwidealerts/${current.alertId}`, { ...current, ...alert, _links: undefined })
        : await ctx.api.post('/api/system/systemwidealerts', alert);
      const prefix = current ? 'ng:system-wide-alert.form.update' : 'ng:system-wide-alert.form.create';
      if (!r.ok) {
        return alertPage(ctx, {
          current, values, error: `${t(`${prefix}.error`)} ${r.error.formMessage(t)}`, status: r.status >= 500 ? 502 : 422,
        });
      }
      forgetSiteData(ctx);
      ctx.flash(t(`${prefix}.success`), 'success');
      // Angular goes to the home page after saving, and stays after the switch
      ctx.redirect(form.has('toggle') ? '/admin/system-wide-alert' : '/');
      return null;
    }, { methods: ['POST'], cache: false });

    // ---- CMS texts ----

    app.route('/admin/edit-cms-metadata', async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const { t } = ctx;
      const site = await loadSite(ctx);
      const languages = ctx.config.languages;
      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        const field = form.get('field');
        if (!CMS_FIELDS.includes(field)) {
          ctx.fail(400);
        }
        const texts = Object.fromEntries(languages.map((lang) => [lang, lf(form.get(`value.${lang}`))]));
        const previewField = markdownPreviewOf(form);
        if (previewField) {
          // the Markdown editor's "Preview" without JavaScript: the form again, not saved
          return cmsEditPage(ctx, site, field, { texts, previewField });
        }
        const ops = cmsOperations(site, field, texts);
        const r = ops.length ? await ctx.api.patch(`/api/core/sites/${site.uuid}`, ops) : { ok: true };
        if (r.ok) {
          forgetSiteData(ctx);
          ctx.flash(t('ng:admin.edit-cms-metadata.success'), 'success');
        } else {
          ctx.flash(`${t('ng:admin.edit-cms-metadata.error')} ${r.error.formMessage(t)}`, 'error');
        }
        ctx.redirect(`/admin/edit-cms-metadata?field=${encodeURIComponent(field)}`);
      }
      const field = ctx.query.get('field');
      const title = t('ng:admin.edit-cms-metadata.title');
      if (!CMS_FIELDS.includes(field)) {
        return {
          title,
          body: html`${adminHeader(ctx, title)}
<h3>${t('ng:menu.section.cms.edit.metadata.head')}</h3>
<form method="get" action="/admin/edit-cms-metadata" class="ui-form">
${ctx.c.uiSelect({
    name: 'field', label: t('ng:admin.edit-cms-metadata.select-metadata'), empty: t('ng:admin.edit-cms-metadata.select-metadata'), options: CMS_FIELDS, required: true,
  })}
<div class="ui-actions"><button type="submit" class="button">${t('ng:admin.edit-cms-metadata.edit-button')}</button></div></form>`,
        };
      }
      return cmsEditPage(ctx, site, field);
    }, { methods: ['POST'], cache: false });

    // ---- end user agreement ----

    app.route('/admin/edit-user-agreement', async (ctx) => {
      await ctx.requireFeature(ADMIN);
      const { t } = ctx;
      const site = await loadSite(ctx);
      const languages = ctx.config.languages;
      const title = t('ng:admin.edit-user-agreement.title');
      const header = html`${ctx.c.breadcrumbs([{ label: t('ng:admin.edit-user-agreement.breadcrumbs') }])}`;
      if (ctx.req.method !== 'POST') {
        return {
          title,
          body: html`${header}
<h1>${t('ng:admin.edit-user-agreement.header')}</h1>
${markdownNotice(ctx, 'ng:admin.edit-user-agreement.markdown')}
${agreementForm(ctx, site)}`,
        };
      }
      const form = await ctx.readForm();
      const texts = Object.fromEntries(languages.map((lang) => [lang, lf(form.get(`text.${lang}`))]));
      const previewField = markdownPreviewOf(form);
      if (previewField) {
        // the Markdown editor's "Preview" without JavaScript: the form again, not saved
        return {
          title,
          body: html`${header}
<h1>${t('ng:admin.edit-user-agreement.header')}</h1>
${markdownNotice(ctx, 'ng:admin.edit-user-agreement.markdown')}
${agreementForm(ctx, site, texts, previewField)}`,
        };
      }
      const choice = form.get('choice');
      if (choice !== 'yes' && choice !== 'no') {
        // Angular asks in a modal: cancel, update only, or update and force acceptance
        return {
          title: t('ng:admin.edit-user-agreement.confirm.title'),
          body: html`<section class="ui-confirm">
<h1>${t('ng:admin.edit-user-agreement.confirm.title')}</h1>
<p>${t('ng:admin.edit-user-agreement.confirm.info')}</p>
<form method="post" action="/admin/edit-user-agreement">${tokenField(ctx)}
${languages.map((lang) => html`<input type="hidden" name="text.${lang}" value="${texts[lang]}">`)}
<div class="ui-actions">
<a class="button secondary" href="/admin/edit-user-agreement">${t('ng:admin.edit-user-agreement.confirm.cancel')}</a>
<button type="submit" class="button" name="choice" value="no">${t('ng:admin.edit-user-agreement.confirm.no')}</button>
<button type="submit" class="button danger" name="choice" value="yes">${t('ng:admin.edit-user-agreement.confirm.yes')}</button>
</div></form></section>`,
        };
      }
      const r = await ctx.api.patch(`/api/core/sites/${site.uuid}`, agreementOperations(languages, texts));
      if (!r.ok) {
        ctx.flash(`${t('ng:admin.edit-user-agreement.error')} ${r.error.formMessage(t)}`, 'error');
        ctx.redirect('/admin/edit-user-agreement');
      }
      forgetSiteData(ctx);
      ctx.flash(t('ng:admin.edit-user-agreement.success'), 'success');
      if (choice === 'yes') {
        // everybody has to accept the new text: Angular starts this script and does not wait for it
        const s = await startScript(ctx, 'metadata-deletion', [{ name: '-metadata', value: USER_AGREEMENT }]);
        if (!s.ok) {
          ctx.flash(`${t('ng:process.new.notification.error.title')}: ${s.error.formMessage(t)}`, 'error');
        }
      }
      ctx.redirect('/admin/edit-user-agreement');
      return null;
    }, { methods: ['POST'], cache: false });
  },
};
