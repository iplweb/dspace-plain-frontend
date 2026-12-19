// Answering a request for a copy of a restricted file, from the link in the
// e-mail to the author (dspace-angular request-copy): /request-a-copy/<token>,
// …/grant and …/deny. REST: GET /api/tools/itemrequests/<token>, then
// PUT the same with { acceptRequest, responseMessage, subject, suggestOpenAccess, accessPeriod };
// access periods from request.item.grant.link.period.

import { citeAsUrl, handlesInternal } from '../../src/core/handles.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { dsoUrl, siteOrigin } from '../../src/layout/util.mjs';
import { failure, meta, nameOf } from './common.mjs';
import { epersonName } from '../resource-policies/index.mjs';

const TOKEN = /^[\w-]{8,128}$/;

async function loadRequest(ctx) {
  ctx.requireLogin();
  const token = ctx.params.token;
  if (!TOKEN.test(token)) {
    ctx.fail(404);
  }
  const r = await ctx.api.get(`/api/tools/itemrequests/${token}`);
  if (r.status === 401 || r.status === 403) {
    ctx.fail(403);
  }
  if (!r.ok || !r.body) {
    ctx.fail(404);
  }
  const itemRequest = r.body;
  const item = itemRequest.itemId ? (await ctx.api.get(`/api/core/items/${itemRequest.itemId}`)).body : null;
  return { itemRequest, item, token };
}

function page(ctx, title, body, status) {
  return { title, status, bodyClass: 'page-request-copy', body: html`<div class="request-copy"><h1>${title}</h1>${body}</div>` };
}

async function overview(ctx) {
  const { t } = ctx;
  const { itemRequest, item, token } = await loadRequest(ctx);
  const base = `/request-a-copy/${token}`;
  const open = !itemRequest.decisionDate || (itemRequest.acceptRequest === true && itemRequest.accessToken);
  const processed = itemRequest.decisionDate && (!itemRequest.acceptRequest || !itemRequest.accessToken);
  return page(ctx, t('ng:grant-deny-request-copy.header'), html`${open ? html`<p>${raw(t('ng:grant-deny-request-copy.intro1', {
    url: html`${item ? dsoUrl(item) : '#'}`, name: html`${item ? nameOf(item) : ''}`,
  }))}</p>
<p>${t('ng:grant-deny-request-copy.intro2')}</p>
${itemRequest.decisionDate ? html`<p>${t('ng:grant-deny-request-copy.previous-decision')}</p>` : ''}
<div class="ui-actions">${itemRequest.decisionDate ? '' : html`<a class="button" href="${base}/grant">${t('ng:grant-deny-request-copy.grant')}</a>
<a class="button danger" href="${base}/deny">${t('ng:grant-deny-request-copy.deny')}</a>`}
${itemRequest.decisionDate && itemRequest.acceptRequest === true && itemRequest.accessToken ? html`<a class="button danger" href="${base}/deny">${t('ng:grant-deny-request-copy.revoke')}</a>` : ''}</div>` : ''}
${processed ? html`<div class="processed-message"><p>${t('ng:grant-deny-request-copy.processed')}</p>
<p><a class="button" href="/">${t('ng:grant-deny-request-copy.home-page')}</a></p></div>` : ''}`);
}

async function decide(ctx, grant) {
  const { t } = ctx;
  const { itemRequest, item, token } = await loadRequest(ctx);
  const base = `/request-a-copy/${token}`;
  const prefix = grant ? 'grant-request-copy' : 'deny-request-copy';
  const periods = grant && itemRequest.accessToken
    ? (await ctx.api.get('/api/config/properties/request.item.grant.link.period')).body?.values ?? []
    : [];
  let values = {
    subject: t(`ng:${prefix}.email.subject`),
    message: grant ? '' : t('ng:deny-request-copy.email.message', {
      recipientName: itemRequest.requestName ?? '',
      // HANDLE_INTERNAL_ONLY: the DOI, else the item's page, instead of its handle (src/core/handles.mjs)
      itemUrl: handlesInternal(ctx.config) ? (item ? citeAsUrl(item, `${siteOrigin(ctx)}${dsoUrl(item)}`) : '')
        : meta(item, 'dc.identifier.uri') || item?.handle || '',
      itemName: item ? nameOf(item) : '',
      authorName: epersonName(ctx.user) || ctx.user?.name || '',
      authorEmail: ctx.user?.email ?? '',
    }),
    accessPeriod: periods[0] ?? '',
    suggestOpenAccess: false,
  };
  let error = null;
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    values = {
      subject: (form.get('subject') ?? '').trim(),
      message: form.get('message') ?? '',
      accessPeriod: periods.includes(form.get('accessPeriod')) ? form.get('accessPeriod') : null,
      suggestOpenAccess: form.get('suggestOpenAccess') === 'on',
    };
    if (!values.subject) {
      error = t('ng:grant-deny-request-copy.email.subject.empty');
    } else {
      const r = await ctx.api.put(`/api/tools/itemrequests/${token}`, {
        acceptRequest: grant,
        responseMessage: values.message,
        subject: values.subject,
        suggestOpenAccess: grant ? values.suggestOpenAccess : false,
        accessPeriod: grant ? values.accessPeriod : null,
      });
      if (r.ok) {
        ctx.flash(t(`ng:${prefix}.success`), 'success');
        ctx.redirect('/');
      }
      error = failure(ctx, r, `ng:${prefix}.error`);
    }
  }
  const intro = grant
    ? html`<p>${t(`ng:grant-request-copy.intro.${itemRequest.accessToken ? 'link' : 'attachment'}`)}</p>
${itemRequest.accessToken && item ? html`<p>${t('ng:grant-request-copy.intro.link.preview')}
<a class="dont-break-out" href="${dsoUrl(item)}?accessToken=${itemRequest.accessToken}" target="_blank">${dsoUrl(item)}?accessToken=${itemRequest.accessToken}</a></p>` : ''}`
    : html`<p>${t('ng:deny-request-copy.intro')}</p>`;
  return page(ctx, t(`ng:${prefix}.header`), html`${intro}
${ctx.c.uiForm({
    action: ctx.url.pathname,
    error,
    body: html`${ctx.c.uiText({ name: 'subject', label: t('ng:grant-deny-request-copy.email.subject'), value: values.subject, required: true })}
${ctx.c.uiTextarea({ name: 'message', label: t('ng:grant-deny-request-copy.email.message'), value: values.message, rows: 8 })}
${periods.length ? ctx.c.uiSelect({
    name: 'accessPeriod', label: t('ng:grant-request-copy.access-period.header'), value: values.accessPeriod,
    options: periods.map((p) => [p, t(`ng:grant-request-copy.access-period.${p}`)]),
  }) : ''}
${grant ? html`<p>${t('ng:grant-deny-request-copy.email.permissions.info')}</p>
${ctx.c.uiCheckbox({ name: 'suggestOpenAccess', label: t('ng:grant-deny-request-copy.email.permissions.label'), checked: values.suggestOpenAccess })}` : ''}`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="${base}"><span aria-hidden="true">←</span> ${t('ng:grant-deny-request-copy.email.back')}</a>
<button type="submit" class="button" title="${t('ng:grant-deny-request-copy.email.send')}">✉ ${t('ng:grant-deny-request-copy.email.send')}</button></div>`,
  })}`, error ? 422 : undefined);
}

export function registerRequestCopy(app) {
  app.route('/request-a-copy/:token', overview, { cache: false });
  app.route('/request-a-copy/:token/grant', (ctx) => decide(ctx, true), { methods: ['POST'], cache: false });
  app.route('/request-a-copy/:token/deny', (ctx) => decide(ctx, false), { methods: ['POST'], cache: false });
}
