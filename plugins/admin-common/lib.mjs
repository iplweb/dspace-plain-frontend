// Helpers shared by the administration plugins (plugins/admin-*).

import { html, raw } from '../../src/core/html.mjs';
import { HttpError } from '../../src/core/server.mjs';

export const ADMIN = 'administratorOf';

/** The first embedded list of a HAL page (whatever its name), or []. */
export function embeddedList(body) {
  const e = body?._embedded;
  if (!e) {
    return [];
  }
  const first = Object.values(e).find(Array.isArray);
  return first ?? [];
}

/** A DSpace "page" object, or an empty one. */
export function pageOf(body, size = 20) {
  return body?.page ?? { number: 0, size, totalPages: 0, totalElements: embeddedList(body).length };
}

/** Value of one metadata field ('' if none). */
export function mv(dso, field) {
  return dso?.metadata?.[field]?.[0]?.value ?? '';
}

/** Date and time in the page language ('' for nothing). */
export function formatDateTime(ctx, value) {
  if (!value) {
    return '';
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    return String(value);
  }
  return d.toLocaleString(ctx.lang === 'pl' ? 'pl-PL' : 'en-GB', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

/** Admin page header: breadcrumbs (Home > … > title) and the h1. */
export function adminHeader(ctx, title, crumbs = []) {
  return html`${ctx.c.breadcrumbs([...crumbs, { label: title }])}
<h1>${title}</h1>`;
}

/** Hidden _token input for hand-written forms. */
export function tokenField(ctx) {
  return html`<input type="hidden" name="_token" value="${ctx.session.formToken}">`;
}

/** The UUID route parameter `name`, or 404. */
export function uuidParam(ctx, name = 'uuid') {
  const v = ctx.params[name] ?? '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
    ctx.fail(404);
  }
  return v;
}

/** A numeric route parameter, or 404. */
export function idParam(ctx, name = 'id') {
  const v = ctx.params[name] ?? '';
  if (!/^\d+$/.test(v)) {
    ctx.fail(404);
  }
  return v;
}

/** GET that must succeed: 404 when DSpace says so, 403 for 401/403, else the error page. */
export async function getOrFail(ctx, path) {
  const r = await ctx.api.get(path);
  if (r.ok) {
    return r.body;
  }
  if (r.status === 404 || r.status === 422 || r.status === 400) {
    ctx.fail(404);
  }
  if (r.status === 401 || r.status === 403) {
    ctx.fail(403);
  }
  throw new HttpError(500, `DSpace answered ${r.status} for ${path}: ${r.body?.message ?? ''}`);
}

/** Flash the outcome of a REST write: success text, or DSpace's error. Returns r.ok. */
export function flashResult(ctx, r, successText, errorText) {
  if (r.ok) {
    if (successText) {
      ctx.flash(successText, 'success');
    }
    return true;
  }
  const detail = r.error?.formMessage(ctx.t) ?? '';
  ctx.flash(errorText ? `${errorText}${detail ? ` ${detail}` : ''}` : detail, 'error');
  return false;
}

/** A small "label: value" definition list. rows: [[label, value]], value skipped when empty. */
export function definitionList(rows, cls = 'admin-dl') {
  return html`<dl class="${cls}">${rows.filter(([, v]) => v !== '' && v !== null && v !== undefined)
    .map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;
}

/** A form with only a button (POST), e.g. a row action. */
export function buttonForm(ctx, { action, label, confirm, danger = false, fields = {}, cls = 'button small' }) {
  return html`<form method="post" action="${action}" class="inline-form">${tokenField(ctx)}
${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<button type="submit" class="${cls}${danger ? ' danger' : ''}"${confirm ? html` data-confirm="${confirm}"` : ''}>${label}</button></form>`;
}

/**
 * Starts a DSpace script as Angular does (ScriptDataService.invoke):
 * POST /api/system/scripts/<name>/processes, multipart with a "properties"
 * part (JSON [{name, value}]) and one "file" part per file.
 * files: [{ filename, type, data | stream }].
 */
export function startScript(ctx, name, parameters, files = []) {
  const parts = [{ name: 'properties', value: JSON.stringify(parameters) }];
  for (const f of files) {
    parts.push({ name: 'file', filename: f.filename, type: f.type || 'application/octet-stream', ...(f.stream ? { stream: f.stream } : { data: f.data }) });
  }
  return ctx.api.upload(`/api/system/scripts/${encodeURIComponent(name)}/processes`, parts);
}

/** Reads a file part into memory (for small files that cannot be streamed), up to `max` bytes. */
export async function readPart(part, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of part.stream) {
    size += chunk.length;
    if (size > max) {
      throw new HttpError(413, 'File too large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** "<process id>" link after a script start: the Location or the body's processId. */
export function processIdOf(r) {
  return r.body?.processId ?? r.body?.id ?? (r.location ? r.location.split('/').pop() : null);
}

/** Status badge of a process (Angular's ProcessStatus colours). */
export function processStatusBadge(ctx, status) {
  const cls = { COMPLETED: 'ok', FAILED: 'bad', RUNNING: 'run', SCHEDULED: 'wait' }[status] ?? '';
  return html`<span class="badge status-${cls}">${tOr(ctx, `ng:process.detail.status.${String(status).toLowerCase()}`, status)}</span>`;
}

/** Translation of `key`, or `fallback` when there is none. */
export function tOr(ctx, key, fallback) {
  const text = ctx.t(key);
  return text === key ? fallback : text;
}

export { html, raw };
