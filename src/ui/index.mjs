// Forms and UI kit for logged-in pages: form fields with errors, repeatable
// rows, file inputs, confirmation of destructive actions (a page without
// JavaScript, a browser dialog with it), sortable paged tables, tabs and a
// "choose a community / collection / item" page (DSO selector).
//
// Everything is a component (ctx.c.uiText(…)), so a theme can restyle or
// replace it. CSS and JavaScript go into the logged-in bundle only
// (scope: 'user'): anonymous pages do not get a byte of it. A page for
// anonymous visitors that uses the kit sets page.ui = true.
//
// Field options (all fields): name, label, value, error, hint, required, id,
// placeholder, autocomplete, disabled, readonly, attrs (extra attributes).

import { html, raw } from '../core/html.mjs';
import { withQuery } from '../layout/util.mjs';
import { useAngularMessages } from '../../plugins/common/i18n.mjs';
import messages from './messages.mjs';

/** Id for a field's element from its name ("m.dc.title.0" -> "f-m-dc-title-0"). */
export function fieldId(name) {
  return `f-${String(name).replace(/[^\w-]+/g, '-')}`;
}

function attributes(attrs = {}) {
  return raw(Object.entries(attrs)
    .filter(([, v]) => v !== false && v !== null && v !== undefined)
    .map(([k, v]) => (v === true ? ` ${k}` : html` ${raw(k)}="${v}"`))
    .join(''));
}

function common(o) {
  return {
    id: o.id ?? fieldId(o.name),
    name: o.name,
    required: o.required || null,
    disabled: o.disabled || null,
    readonly: o.readonly || null,
    placeholder: o.placeholder || null,
    autocomplete: o.autocomplete || null,
    'aria-invalid': o.error ? 'true' : null,
    'aria-describedby': o.error || o.hint ? `${o.id ?? fieldId(o.name)}-note` : null,
    ...o.attrs,
  };
}

/** Wraps a control with its label, hint and error. */
function wrap(ctx, o, control, { inline = false } = {}) {
  const id = o.id ?? fieldId(o.name);
  const note = o.error || o.hint
    ? html`<div class="ui-note" id="${id}-note">${o.error ? html`<span class="ui-error">${o.error}</span>` : ''}${o.hint ? html`<span class="ui-hint">${o.hint}</span>` : ''}</div>`
    : '';
  const required = o.required ? html` <span class="ui-req" aria-hidden="true">*</span>` : '';
  if (inline) {
    return html`<div class="ui-field ui-check${o.error ? ' has-error' : ''}">${control} <label for="${id}">${o.label}${required}</label>${note}</div>`;
  }
  return html`<div class="ui-field${o.error ? ' has-error' : ''}">${o.label ? html`<label for="${id}">${o.label}${required}</label>` : ''}${control}${note}</div>`;
}

function optionList(options) {
  return (options ?? []).map((o) => {
    if (Array.isArray(o)) {
      return { value: o[0], label: o[1] };
    }
    return typeof o === 'object' ? o : { value: o, label: o };
  });
}

/**
 * Attributes of a form whose checkbox selection survives paging (ui.js):
 * key names the list (one selection per key and browser tab), field the
 * checkboxes' name. The page works without them: then a selection covers one page.
 */
export function keepSelection(ctx, key, field = 'id') {
  return html` data-keep-selection="${key}" data-selection-field="${field}" data-selection-text="${ctx.t('ui.selection.count')}" data-selection-clear-text="${ctx.t('ui.selection.clear')}"`;
}

export default {
  name: 'ui',
  setup(app) {
    useAngularMessages(app);
    app.messages(messages);
    app.style(new URL('./ui.css', import.meta.url), { scope: 'user' });
    app.script(new URL('./ui.js', import.meta.url), { scope: 'user' });

    /**
     * A form with the session's _token first (needed before files in uploads).
     * o: { action, method='post', upload, body, error (text), errors ({name: text}),
     *      submit (label), cancel (href), actions (html instead of the buttons), class, id, attrs }
     */
    app.component('uiForm', (ctx, o) => {
      const method = (o.method ?? 'post').toLowerCase();
      return html`<form class="ui-form ${o.class ?? ''}" method="${method}"${o.action ? html` action="${o.action}"` : ''}${o.upload ? raw(' enctype="multipart/form-data"') : ''}${o.id ? html` id="${o.id}"` : ''}${attributes(o.attrs)}>
${method === 'post' && ctx.session ? html`<input type="hidden" name="_token" value="${ctx.session.formToken}">` : ''}
${ctx.c.uiErrors(o.errors, o.error)}
${o.body}
${o.actions ?? html`<div class="ui-actions">${o.submit !== false ? html`<button type="submit" class="button">${o.submit ?? ctx.t('ui.save')}</button>` : ''}${o.cancel ? html`<a class="button secondary" href="${o.cancel}">${ctx.t('ng:form.cancel')}</a>` : ''}</div>`}
</form>`;
    });

    /** Error summary at the top of a form: errors {name: text} link to their fields; error: one text. */
    app.component('uiErrors', (ctx, errors = {}, error = '') => {
      const entries = Object.entries(errors ?? {});
      if (!entries.length && !error) {
        return '';
      }
      return html`<div class="ui-errors" role="alert">${error ? html`<p>${error}</p>` : ''}${entries.length ? html`<p>${ctx.t('ui.errors')}</p>
<ul>${entries.map(([name, text]) => html`<li><a href="#${fieldId(name)}">${text}</a></li>`)}</ul>` : ''}</div>`;
    });

    /** o.type: text (default), email, password, tel, url, number, search, hidden. */
    app.component('uiText', (ctx, o) => {
      const type = o.type ?? 'text';
      const value = type === 'password' && !o.keepValue ? '' : o.value;
      return wrap(ctx, o, html`<input type="${type}"${attributes({ ...common(o), value: value ?? null })}>`);
    });

    app.component('uiTextarea', (ctx, o) => wrap(ctx, o,
      html`<textarea rows="${o.rows ?? 4}"${attributes(common(o))}>${o.value ?? ''}</textarea>`));

    /** o.options: [{value, label}] | [[value, label]] | [value]; o.empty: label of an empty first option. */
    app.component('uiSelect', (ctx, o) => {
      const selected = [o.value].flat().map(String);
      return wrap(ctx, o, html`<select${attributes({ ...common(o), multiple: o.multiple || null })}>
${o.empty !== undefined ? html`<option value="">${o.empty === true ? '' : o.empty}</option>` : ''}
${optionList(o.options).map((opt) => html`<option value="${opt.value}"${selected.includes(String(opt.value)) ? raw(' selected') : ''}>${opt.label}</option>`)}
</select>`);
    });

    app.component('uiCheckbox', (ctx, o) => wrap(ctx, o,
      html`<input type="checkbox"${attributes({ ...common(o), value: o.value ?? 'on', checked: o.checked || null })}>`,
      { inline: true }));

    /**
     * Dates. partial: DSpace dates may be "2024", "2024-05" or "2024-05-17"
     * (a text input with that pattern); otherwise a date picker.
     */
    app.component('uiDate', (ctx, o) => {
      if (o.partial) {
        return wrap(ctx, { ...o, hint: o.hint ?? ctx.t('ui.date.partial') }, html`<input type="text" inputmode="numeric"${attributes({
          ...common(o), value: o.value ?? null, pattern: '\\d{4}(-\\d{2}(-\\d{2})?)?', placeholder: o.placeholder ?? 'YYYY-MM-DD',
        })}>`);
      }
      return wrap(ctx, o, html`<input type="date"${attributes({ ...common(o), value: o.value ?? null })}>`);
    });

    /** o.accept, o.multiple, o.maxBytes (checked in the browser; the server enforces its own limit). */
    app.component('uiFile', (ctx, o) => wrap(ctx, {
      ...o, hint: o.hint ?? (o.maxBytes ? ctx.t('ui.file.max', { size: formatBytes(o.maxBytes) }) : null),
    }, html`<input type="file"${attributes({
      ...common(o), accept: o.accept || null, multiple: o.multiple || null, 'data-max-bytes': o.maxBytes || null,
      'data-too-large': o.maxBytes ? ctx.t('ui.file.too-large', { size: formatBytes(o.maxBytes) }) : null,
    })}>`));

    /**
     * Repeatable rows of one field: the same name repeated (read them with
     * form.getAll(name); empty rows are dropped by validate({multiple})).
     * o: { name, label, values: [], extra = 1 empty rows, field: (ctx, {name, value, index, id}) -> html,
     *      error, hint }
     * Without JavaScript: `extra` empty rows; with it: "Add more" and "Remove".
     */
    app.component('uiRepeatable', (ctx, o) => {
      const values = [...(o.values ?? []), ...Array.from({ length: o.extra ?? 1 }, () => '')];
      const field = o.field ?? ((c, f) => html`<input type="text" name="${f.name}" id="${f.id}" value="${f.value}" aria-label="${o.label}">`);
      const row = (value, index) => html`<div class="ui-row" data-repeat-row>${field(ctx, {
        name: o.name, value, index, id: `${fieldId(o.name)}-${index}`,
      })}<button type="button" class="ui-remove js-only" data-repeat-remove aria-label="${ctx.t('ng:form.remove')}" title="${ctx.t('ng:form.remove')}">×</button></div>`;
      return html`<fieldset class="ui-field ui-repeat${o.error ? ' has-error' : ''}" data-repeat>
<legend>${o.label}${o.required ? html` <span class="ui-req" aria-hidden="true">*</span>` : ''}</legend>
${values.map(row)}
<template data-repeat-template>${row('', 'N')}</template>
<button type="button" class="button secondary js-only" data-repeat-add>${ctx.t('ng:form.add')}</button>
${o.error || o.hint ? html`<div class="ui-note">${o.error ? html`<span class="ui-error">${o.error}</span>` : ''}${o.hint ? html`<span class="ui-hint">${o.hint}</span>` : ''}</div>` : ''}
</fieldset>`;
    });

    /**
     * A button for a destructive action. With JavaScript it asks `confirm`
     * in the browser and sends _confirm=1; without, the handler answers with
     * ctx.c.uiConfirm(…) (see confirmed() in src/ui/forms.mjs).
     * o: { label, confirm (question), name, value, formaction, danger = true }
     */
    app.component('uiDangerButton', (ctx, o) => html`<button type="submit" class="button${o.danger === false ? '' : ' danger'}"${attributes({
      name: o.name || null, value: o.value || null, formaction: o.formaction || null, 'data-confirm': o.confirm || null,
    })}>${o.label}</button>`);

    /**
     * The confirmation page for a destructive action posted without
     * JavaScript: the same fields again, with _confirm=1.
     * o: { title, message, action, fields (URLSearchParams | object), confirm (label), cancel (href), danger }
     * Returns a page ({ title, body }) for a route handler.
     */
    app.component('uiConfirm', (ctx, o) => {
      const fields = o.fields instanceof URLSearchParams ? [...o.fields] : Object.entries(o.fields ?? {});
      return {
        title: o.title,
        status: 200,
        body: html`<section class="ui-confirm">
<h1>${o.title}</h1>
<p>${o.message}</p>
<form method="post" action="${o.action ?? ctx.url.pathname + ctx.url.search}">
${fields.filter(([k]) => k !== '_confirm' && k !== '_token').map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
${ctx.session ? html`<input type="hidden" name="_token" value="${ctx.session.formToken}">` : ''}
<input type="hidden" name="_confirm" value="1">
<div class="ui-actions"><button type="submit" class="button${o.danger === false ? '' : ' danger'}">${o.confirm ?? ctx.t('ui.confirm')}</button>
<a class="button secondary" href="${o.cancel ?? '/'}">${ctx.t('ng:form.cancel')}</a></div>
</form></section>`,
      };
    });

    /**
     * A table for admin lists, with sort links and DSpace paging.
     * o: { columns: [{ key, label, sort (DSpace sort field; omit: not sortable), render(row, ctx), class }],
     *      rows, sort ('field,ASC', from listParams), page (DSpace "page" object), empty (text), caption }
     */
    app.component('uiTable', (ctx, o) => {
      const [sortField, sortDir = 'ASC'] = (o.sort ?? '').split(',');
      const head = o.columns.map((c) => {
        if (!c.sort) {
          return html`<th scope="col" class="${c.class ?? ''}">${c.label}</th>`;
        }
        const active = c.sort === sortField;
        const dir = active && sortDir.toUpperCase() === 'ASC' ? 'DESC' : 'ASC';
        const aria = active ? (sortDir.toUpperCase() === 'ASC' ? 'ascending' : 'descending') : null;
        return html`<th scope="col" class="${c.class ?? ''}"${aria ? html` aria-sort="${aria}"` : ''}><a href="${withQuery(ctx.url, { sort: `${c.sort},${dir}`, page: null })}">${c.label}${active ? (dir === 'DESC' ? ' ▲' : ' ▼') : ''}</a></th>`;
      });
      const rows = o.rows ?? [];
      const page = o.page;
      return html`<div class="ui-table-wrap"><table class="ui-table">
${o.caption ? html`<caption>${o.caption}</caption>` : ''}
<thead><tr>${head}</tr></thead>
<tbody>${rows.length ? rows.map((row) => html`<tr>${o.columns.map((c) => html`<td class="${c.class ?? ''}">${c.render ? c.render(row, ctx) : row[c.key]}</td>`)}</tr>`)
    : html`<tr><td colspan="${o.columns.length}" class="empty">${o.empty ?? ctx.t('ng:form.no-results')}</td></tr>`}</tbody>
</table></div>
${page ? html`${page.totalElements > rows.length ? html`<p class="muted ui-count">${ctx.t('ui.table.count', {
    from: page.number * page.size + (rows.length ? 1 : 0), to: page.number * page.size + rows.length, total: page.totalElements,
  })}</p>` : ''}${ctx.c.pagination({ page: page.number, totalPages: page.totalPages })}` : ''}`;
    });

    /** Tabs (links): [{ href, label, current, external }]; o.label names the nav for screen readers. */
    app.component('uiTabs', (ctx, tabs, o = {}) => html`<nav class="ui-tabs" aria-label="${o.label ?? ''}"><ul>
${tabs.map((tab) => html`<li><a href="${tab.href}"${tab.current || (tab.current === undefined && tab.href === ctx.url.pathname) ? raw(' aria-current="page"') : ''}>${tab.label}${tab.external ? html`<span aria-hidden="true"> ↗</span>` : ''}</a></li>`)}
</ul></nav>`);

    /**
     * Tabs within one page, e.g. a form's language versions: [{ id, label, body }].
     * Every panel stays in the page (and in the form: all are posted); with
     * JavaScript only the chosen one shows, without it they show one under
     * another. o.active: the id shown first (default the first panel);
     * o.label names the tab list for screen readers.
     */
    app.component('uiTabPanels', (ctx, panels, o = {}) => {
      const active = panels.some((p) => p.id === o.active) ? o.active : panels[0]?.id;
      return html`<div class="ui-tabpanels" data-tabpanels>
<div class="ui-tablist js-only" role="tablist" aria-label="${o.label ?? ''}">${panels.map((p) => html`<button type="button" role="tab" id="tab-${p.id}" aria-controls="panel-${p.id}" aria-selected="${p.id === active ? 'true' : 'false'}"${p.id === active ? '' : raw(' tabindex="-1"')}>${p.label}</button>`)}</div>
${panels.map((p) => html`<div class="ui-tabpanel${p.id === active ? ' active' : ''}" role="tabpanel" id="panel-${p.id}" aria-labelledby="tab-${p.id}">${p.body}</div>`)}
</div>`;
    });

    // ---- DSO selector -------------------------------------------------------
    // dspace-angular asks in a modal which community/collection/item to
    // create in or edit (shared/dso-selector). Here that is a page:
    // /select/<purpose>?query=… lists what the user may choose, each result
    // links to def.target(ctx, dso).

    const selectors = new Map();

    /**
     * Registers (or changes, merging by purpose) a selector page.
     * def: { title (message key), type ('community'|'collection'|'item'),
     *        search: (query) -> REST path returning a page of objects (e.g.
     *          `/api/core/communities/search/findAdminAuthorized?query=${q}`),
     *        target: (ctx, dso) -> href, top: { label, href (or (ctx) -> href), feature } (an extra first choice),
     *        feature: site feature needed to open the page }
     */
    app.selector = (purpose, def) => {
      selectors.set(purpose, { ...selectors.get(purpose), ...def });
    };
    app.selectorUrl = (purpose) => `/select/${purpose}`;

    app.route('/select/:purpose', async (ctx) => {
      const def = selectors.get(ctx.params.purpose);
      if (!def) {
        ctx.fail(404);
      }
      ctx.requireLogin();
      if (def.feature) {
        await ctx.requireFeature(def.feature);
      }
      const { t } = ctx;
      const query = (ctx.query.get('query') ?? '').trim();
      const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
      const path = def.search(encodeURIComponent(query));
      const r = await ctx.api.get(`${path}${path.includes('?') ? '&' : '?'}page=${page}&size=10`);
      const objects = Object.values(r.body?._embedded ?? {})[0] ?? [];
      const pageInfo = r.body?.page ?? { number: 0, totalPages: 0, totalElements: 0, size: 10 };
      const typeName = t(`ng:dso-selector.placeholder.type.${def.type}`);
      const top = def.top && (!def.top.feature || await ctx.can(def.top.feature)) ? def.top : null;
      return {
        title: t(def.title),
        body: html`${ctx.c.breadcrumbs([{ label: t(def.title) }])}
<h1>${t(def.title)}</h1>
${top ? html`<p><a class="button" href="${typeof top.href === 'function' ? top.href(ctx) : top.href}">${t(top.label)}</a></p><p class="ui-or">${t('ng:dso-selector.create.community.or-divider')}</p>` : ''}
${def.subtitle ? html`<p>${t(def.subtitle)}</p>` : ''}
<form class="search-form" method="get" role="search">
<input type="search" name="query" value="${query}" placeholder="${t('ng:dso-selector.placeholder', { type: typeName })}" aria-label="${t('ng:dso-selector.placeholder', { type: typeName })}">
<button type="submit">${t('search')}</button></form>
${r.ok ? '' : html`<p class="ui-errors" role="alert">${t('ng:dso-selector.error.title', { type: typeName })}</p>`}
${objects.length ? html`<ul class="ui-select-list">${objects.map((dso) => {
    const parent = dso._embedded?.parentCommunity ?? dso._embedded?.owningCollection;
    return html`<li><a href="${def.target(ctx, dso)}">${dso.name || dso.uuid}</a>${parent?.name ? html` <span class="muted">${parent.name}</span>` : ''}</li>`;
  })}</ul>` : html`<p class="empty">${t('ng:dso-selector.no-results', { type: typeName })}</p>`}
${ctx.c.pagination({ page: pageInfo.number, totalPages: pageInfo.totalPages })}`,
      };
    }, { cache: false });
  },
};

/** "12.5 MB". */
export function formatBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${Number(value.toFixed(unit ? 1 : 0))} ${units[unit]}`;
}
