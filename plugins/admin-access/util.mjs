// Small helpers of the access control pages.

import { html } from '../../src/core/html.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import { uriFeatures } from '../../src/core/authz.mjs';

export const PAGE_SIZE = 5; // Angular's page size on every access control list

/** 0-based page number from a 1-based query parameter (default "page"). */
export function pageFrom(query, param = 'page') {
  return Math.max(0, (Number.parseInt(query.get(param) ?? '1', 10) || 1) - 1);
}

/**
 * Pagination of one of several lists on a page: like the layout's
 * pagination component, but with its own query parameter (e.g. "mpage").
 */
export function pager(ctx, page, param) {
  if (!page || page.totalPages < 2) {
    return '';
  }
  const current = page.number;
  const link = (n, label, cls = '') => html`<a class="${cls}" href="${withQuery(ctx.url, { [param]: n > 0 ? n + 1 : null })}">${label}</a>`;
  const numbers = [];
  const from = Math.max(0, current - 2);
  const to = Math.min(page.totalPages - 1, current + 2);
  if (from > 0) {
    numbers.push(link(0, '1'), from > 1 ? html`<span class="gap">…</span>` : '');
  }
  for (let n = from; n <= to; n += 1) {
    numbers.push(n === current ? html`<span class="current" aria-current="page">${n + 1}</span>` : link(n, String(n + 1)));
  }
  if (to < page.totalPages - 1) {
    numbers.push(to < page.totalPages - 2 ? html`<span class="gap">…</span>` : '', link(page.totalPages - 1, String(page.totalPages)));
  }
  return html`<nav class="pagination" aria-label="${ctx.t('pagination')}">
${current > 0 ? link(current - 1, ctx.t('prev'), 'prev') : ''}${numbers}${current < page.totalPages - 1 ? link(current + 1, ctx.t('next'), 'next') : ''}
</nav>`;
}

/** Granted features of an EPerson or Group (one request), as Angular asks them on its self link. */
export function featuresOf(ctx, kind, uuid, features) {
  return uriFeatures(ctx.api, ctx.api.objectUri(`/eperson/${kind}/${uuid}`), features);
}

/** A local path from a ?next= value (never another site). */
export function safeLocal(value, fallback) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : fallback;
}

/** Escapes a value for use inside a translated text that contains HTML. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

/**
 * A delete button in its own POST form. In tables the visible label is short
 * ("Delete") and the full one ('Delete "name"', Angular's title) is the
 * accessible name and tooltip.
 */
export function deleteButtonForm(ctx, { action, label, title, confirm, fields, small }) {
  return html`<form method="post" action="${action}" class="inline-form"><input type="hidden" name="_token" value="${ctx.session.formToken}">
${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<button type="submit" class="button danger${small ? ' small' : ''}" data-confirm="${confirm}"${title ? html` title="${title}" aria-label="${title}"` : ''}>${label}</button></form>`;
}
