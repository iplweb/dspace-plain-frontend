// Processes, as dspace-angular's process-page: the overview (four tables by
// status), the detail page (arguments, output files, log, delete, "create
// similar") and "new process" (any script, with a form built from the
// script's parameter definitions).

import { html, raw } from '../../src/core/html.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import { proxy } from '../common/rest.mjs';
import { formatBytes, keepSelection } from '../../src/ui/index.mjs';
import { confirmed } from '../../src/ui/forms.mjs';
import {
  ADMIN, adminHeader, embeddedList, getOrFail, idParam, processIdOf, startScript, tokenField,
} from '../admin-common/lib.mjs';
import { readScriptForm } from './upload.mjs';

/** The four tables of the overview, in Angular's order (ProcessOverviewTableComponent). */
export const STATUS_TABLES = [
  { status: 'RUNNING', sort: 'creationTime', info: 'startTime', key: 'ru' },
  { status: 'SCHEDULED', sort: 'creationTime', info: 'creationTime', key: 'sc' },
  { status: 'COMPLETED', sort: 'endTime', info: 'endTime', key: 'co' },
  { status: 'FAILED', sort: 'endTime', info: 'endTime', key: 'fa' },
];
const OVERVIEW_SIZE = 5;
const REFRESH_MS = 5000;
const LOG_LIMIT = 2 * 1024 * 1024;

/** "yyyy-MM-dd HH:mm:ss" in UTC, as Angular's processes pages show times. */
export function utc(value) {
  if (!value) {
    return '';
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString().replace('T', ' ').slice(0, 19);
}

const finished = (p) => p.processStatus === 'COMPLETED' || p.processStatus === 'FAILED';

/** Display names of the users who started the processes (one request per distinct user). */
async function userNames(ctx, processes) {
  const ids = [...new Set(processes.map((p) => p.userId).filter(Boolean))];
  const found = await Promise.all(ids.map(async (id) => {
    const r = await ctx.api.get(`/api/eperson/epersons/${encodeURIComponent(id)}`);
    if (!r.ok) {
      return [id, null];
    }
    const m = r.body.metadata ?? {};
    const name = [m['eperson.firstname']?.[0]?.value, m['eperson.lastname']?.[0]?.value].filter(Boolean).join(' ');
    return [id, name || r.body.email || r.body.name];
  }));
  return new Map(found);
}

/** Pager for one of several lists on a page (its own query parameter "<key>.page"). */
function pager(ctx, key, page) {
  if (!page || page.totalPages < 2) {
    return '';
  }
  const param = `${key}.page`;
  const link = (n, label, current = false) => (current
    ? html`<span class="current" aria-current="page">${label}</span>`
    : html`<a href="${withQuery(ctx.url, { [param]: n > 0 ? n + 1 : null, new_process_id: null })}">${label}</a>`);
  const items = [];
  if (page.number > 0) {
    items.push(link(page.number - 1, ctx.t('prev')));
  }
  for (let n = 0; n < page.totalPages; n += 1) {
    if (n === 0 || n === page.totalPages - 1 || Math.abs(n - page.number) <= 2) {
      items.push(link(n, String(n + 1), n === page.number));
    } else if (Math.abs(n - page.number) === 3) {
      items.push(html`<span class="gap">…</span>`);
    }
  }
  if (page.number < page.totalPages - 1) {
    items.push(link(page.number + 1, ctx.t('next')));
  }
  return html`<nav class="pagination" aria-label="${ctx.t('pagination')}">${items}</nav>`;
}

function pageNumber(ctx, key) {
  return Math.max(0, (Number.parseInt(ctx.query.get(`${key}.page`) ?? '1', 10) || 1) - 1);
}

async function overview(ctx) {
  const { t } = ctx;
  const results = await Promise.all(STATUS_TABLES.map((table) => ctx.api.get(
    `/api/system/processes/search/byProperty?processStatus=${table.status}&page=${pageNumber(ctx, table.key)}`
    + `&size=${OVERVIEW_SIZE}&sort=${table.sort},DESC`,
  )));
  const lists = results.map((r) => embeddedList(r.body));
  const names = await userNames(ctx, lists.flat());
  const highlight = ctx.query.get('new_process_id');
  const active = results[0].body?.page?.totalElements > 0 || results[1].body?.page?.totalElements > 0;
  const buttons = html`<div class="admin-actions">
<button type="submit" class="button danger" formaction="/processes/delete" data-confirm="${t('ng:process.overview.delete.header')}">${t('ng:process.overview.delete', { count: '' }).replace(/\s+/g, ' ')}</button>
<a class="button" href="/processes/new">${t('ng:process.overview.new')}</a>
<a class="button secondary" href="${withQuery(ctx.url, { new_process_id: null })}">${t('admin.refresh')}</a>
</div>`;
  const tables = STATUS_TABLES.map((table, i) => {
    const r = results[i];
    const rows = lists[i];
    const status = table.status.toLowerCase();
    const total = r.body?.page?.totalElements ?? rows.length;
    return html`<details class="admin-section" id="${table.key}"${total > 0 ? raw(' open') : ''}>
<summary>${t(`ng:process.overview.table.${status}.title`)} <span class="badge">${total}</span></summary>
<div class="ui-table-wrap"><table class="ui-table">
<thead><tr><th scope="col">${t('ng:process.overview.table.id')}</th><th scope="col">${t('ng:process.overview.table.name')}</th>
<th scope="col">${t('ng:process.overview.table.user')}</th><th scope="col">${t(`ng:process.overview.table.${status}.info`)}</th>
<th scope="col" class="check"><span class="visually-hidden">${t('ng:process.overview.delete-process')}</span></th></tr></thead>
<tbody>${rows.length ? rows.map((p) => html`<tr${String(p.processId) === highlight ? raw(' class="row-highlight"') : ''}>
<td><a href="/processes/${p.processId}">${p.processId}</a></td>
<td><a href="/processes/${p.processId}">${p.scriptName}</a></td>
<td>${names.get(p.userId) ?? t('ng:process.overview.unknown.user')}</td>
<td>${utc(p[table.info])}</td>
<td class="check"><label class="trash-toggle" title="${t('ng:process.overview.delete-process')}"><input type="checkbox" name="id" value="${p.processId}" aria-label="${t('ng:process.overview.delete-process')} ${p.processId}"> <span aria-hidden="true">🗑</span></label></td></tr>`)
    : html`<tr><td colspan="5" class="empty">${r.ok ? t('ng:process.overview.table.empty') : r.error?.message ?? r.status}</td></tr>`}</tbody>
</table></div>
${pager(ctx, table.key, r.body?.page)}
</details>`;
  });
  return {
    title: t('ng:process.overview.title'),
    body: html`${adminHeader(ctx, t('ng:process.overview.title'))}
<form method="post" action="/processes/delete"${keepSelection(ctx, 'processes')}${active ? html` data-admin-refresh="${REFRESH_MS}"` : ''}>${tokenField(ctx)}
${buttons}
${tables}
${buttons}
</form>
${active ? html`<p class="muted">${t('ng:process.detail.refreshing')} <a href="${ctx.url.pathname + ctx.url.search}">${t('admin.refresh')}</a></p>` : ''}`,
  };
}

/** Bulk delete (ProcessBulkDeleteService): one DELETE after the other, errors reported per process. */
async function bulkDelete(ctx) {
  const { t } = ctx;
  const form = await ctx.readForm();
  const ids = [...new Set(form.getAll('id'))].filter((id) => /^\d+$/.test(id));
  if (!ids.length) {
    ctx.redirect('/processes');
  }
  if (!confirmed(form)) {
    return ctx.c.uiConfirm({
      title: t('ng:process.overview.delete.header'),
      message: t('ng:process.overview.delete.body', { count: ids.length }),
      fields: form,
      confirm: t('ng:process.overview.delete', { count: ids.length }),
      cancel: '/processes',
    });
  }
  let deleted = 0;
  for (const id of ids) {
    const r = await ctx.api.del(`/api/system/processes/${id}`);
    if (r.ok) {
      deleted += 1;
    } else {
      ctx.flash(`${t('ng:process.bulk.delete.error.head')}: ${t('ng:process.bulk.delete.error.body', { processId: id })}`, 'error');
    }
  }
  if (deleted) {
    ctx.flash(t('ng:process.bulk.delete.success', { count: deleted }), 'success');
  }
  ctx.redirect('/processes');
  return null;
}

/** The text of the process log (its "output" bitstream), or null when there is none. */
async function processLog(ctx, id) {
  const out = await ctx.api.get(`/api/system/processes/${id}/output`);
  if (!out.ok || !out.body?.uuid) {
    return null;
  }
  const headers = { Accept: 'text/plain, */*', Authorization: `Bearer ${ctx.session.jwt}` };
  if (ctx.session.impersonating) {
    headers['X-On-Behalf-Of'] = ctx.session.impersonating.uuid;
  }
  const response = await fetch(`${ctx.config.rest}/api/core/bitstreams/${out.body.uuid}/content`, {
    headers, signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || response.status === 204 || !response.body) {
    await response.arrayBuffer();
    return null;
  }
  const chunks = [];
  let size = 0;
  let truncated = false;
  for await (const chunk of response.body) {
    if (size + chunk.length > LOG_LIMIT) {
      chunks.push(Buffer.from(chunk).subarray(0, LOG_LIMIT - size));
      truncated = true;
      break;
    }
    chunks.push(Buffer.from(chunk));
    size += chunk.length;
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? { text, truncated } : null;
}

async function detail(ctx) {
  const { t } = ctx;
  const id = idParam(ctx);
  const process = await getOrFail(ctx, `/api/system/processes/${id}?embed=files`);
  const files = embeddedList(process._embedded?.files);
  const done = finished(process);
  const showLog = done && ctx.query.get('log') !== null;
  const log = showLog ? await processLog(ctx, id) : null;
  const title = t('ng:process.detail.title', { id: process.processId, name: process.scriptName });
  const field = (key, value) => html`<section class="process-field"><h2 class="h4">${t(key)}</h2>${value}</section>`;
  const params = process.parameters ?? [];
  return {
    title,
    body: html`${ctx.c.breadcrumbs([{ href: '/processes', label: t('ng:process.overview.breadcrumbs') },
      { label: `${process.processId} - ${process.scriptName}` }])}
<h1>${title}</h1>
${done ? '' : html`<p class="muted" data-admin-refresh="${REFRESH_MS}">${t('ng:process.detail.refreshing')} <a href="/processes/${id}">${t('admin.refresh')}</a></p>`}
${field('ng:process.detail.script', html`<p>${process.scriptName}</p>`)}
${params.length ? field('ng:process.detail.arguments', html`<pre class="admin-args">${params.map((p) => `${p.name} ${p.value ?? ''}`.trim()).join('\n')}</pre>`) : ''}
${files.length ? field('ng:process.detail.output-files', html`<ul>${files.map((f) => html`<li><a href="/processes/files/${id}/${f.uuid}/${encodeURIComponent(f.name)}">${f.name}</a> <span class="muted">(${formatBytes(f.sizeBytes ?? 0)})</span></li>`)}</ul>`) : ''}
${process.startTime ? field('ng:process.detail.start-time', html`<p>${utc(process.startTime)} UTC</p>`) : ''}
${process.endTime ? field('ng:process.detail.end-time', html`<p>${utc(process.endTime)} UTC</p>`) : ''}
${field('ng:process.detail.status', html`<p>${process.processStatus}</p>`)}
${done ? field('ng:process.detail.output', showLog
    ? (log ? html`<pre class="admin-log">${log.text}${log.truncated ? '\n…' : ''}</pre>` : html`<p class="muted">${t('ng:process.detail.logs.none')}</p>`)
    : (process._links?.output ? html`<p><a class="button secondary" href="/processes/${id}?log#output">${t('ng:process.detail.logs.button')}</a></p>` : html`<p class="muted">${t('ng:process.detail.logs.none')}</p>`)) : ''}
${field('ng:process.detail.actions', html`<div class="admin-actions" id="output">
<a class="button" href="/processes/new?id=${id}">${t('ng:process.detail.create')}</a>
${done ? html`<form method="post" action="/processes/${id}/delete" class="inline-form">${tokenField(ctx)}
${ctx.c.uiDangerButton({ label: t('ng:process.detail.delete.button'), confirm: t('ng:process.detail.delete.body') })}</form>` : ''}
</div>`)}
<p><a class="button secondary" href="/processes">${t('ng:process.detail.back')}</a></p>`,
  };
}

async function deleteOne(ctx) {
  const { t } = ctx;
  const id = idParam(ctx);
  const form = await ctx.readForm();
  if (!confirmed(form)) {
    return ctx.c.uiConfirm({
      title: t('ng:process.detail.delete.header'),
      message: t('ng:process.detail.delete.body'),
      fields: form,
      confirm: t('ng:process.detail.delete.confirm'),
      cancel: `/processes/${id}`,
    });
  }
  const r = await ctx.api.del(`/api/system/processes/${id}`);
  if (r.ok) {
    ctx.flash(t('ng:process.detail.delete.success'), 'success');
    ctx.redirect('/processes');
  }
  ctx.flash(t('ng:process.detail.delete.error'), 'error');
  ctx.redirect(`/processes/${id}`);
  return null;
}

// ---- new process ------------------------------------------------------------

/** All scripts the user may run (Angular pages through them 20 at a time). */
async function allScripts(ctx) {
  const scripts = [];
  for (let page = 0; page < 20; page += 1) {
    const r = await ctx.api.get(`/api/system/scripts?page=${page}&size=20`);
    if (!r.ok) {
      break;
    }
    scripts.push(...embeddedList(r.body));
    if (page + 1 >= (r.body.page?.totalPages ?? 0)) {
      break;
    }
  }
  return scripts;
}

/** Form field name of a script parameter ("-f" -> "p--f"). */
const fieldName = (p) => `p-${p.name}`;
const isFile = (p) => p.type === 'InputStream';
const isBoolean = (p) => p.type === 'boolean';

/** Values of a parameter in a previous process (for "create similar process"). */
function previousValues(process, name) {
  return (process?.parameters ?? []).filter((p) => p.name === name).map((p) => p.value ?? '');
}

/**
 * The parameter rows of one script. Angular adds rows with a "select
 * parameter" list and a typed input; without JavaScript every parameter is
 * shown here with its own typed input (text values may repeat).
 */
function parameterRows(ctx, script, values, errors) {
  const { t } = ctx;
  const ordered = [...script.parameters.filter((p) => !isFile(p)), ...script.parameters.filter(isFile)]; // files last
  return ordered.map((p) => {
    const name = fieldName(p);
    const label = html`<code>${p.name}</code>${p.nameLong ? html` <code>${p.nameLong}</code>` : ''}${p.mandatory ? html` <span class="ui-req" aria-hidden="true">*</span>` : ''}`;
    const labelText = `${p.nameLong || p.name}`;
    const hint = p.description ? html`<span class="ui-hint">${p.description}</span>` : '';
    const error = errors[name] ? html`<span class="ui-error">${errors[name]}</span>` : '';
    const id = `f-${name.replace(/[^\w-]+/g, '-')}`;
    if (isBoolean(p)) {
      const checked = values.getAll(name).includes('true');
      return html`<tr><td><input type="checkbox" id="${id}" name="${name}" value="true"${checked ? raw(' checked') : ''}></td>
<td><label for="${id}">${label}</label></td><td>${hint}${error}</td></tr>`;
    }
    if (isFile(p)) {
      return html`<tr><td></td><td><label for="${id}">${label}</label></td>
<td><input type="file" id="${id}" name="${name}" aria-label="${labelText}"${p.mandatory ? raw(' required') : ''}> ${hint}${error}</td></tr>`;
    }
    const given = values.getAll(name).filter((v) => v !== '');
    const inputs = [...given, ''].map((v, i) => html`<input type="${p.type === 'Integer' ? 'number' : 'text'}"${p.type === 'Integer' ? raw(' step="1"') : ''} name="${name}" value="${v}" id="${i ? `${id}-${i}` : id}" aria-label="${labelText} (${t('ng:process.new.parameter.label')})"${p.mandatory && i === 0 && !given.length ? raw(' required') : ''}>`);
    return html`<tr><td></td><td><label for="${id}">${label}</label></td><td><div class="param-values">${inputs}</div>${hint}${error}</td></tr>`;
  });
}

async function newProcessPage(ctx, { script = null, values = new URLSearchParams(), errors = {}, missing = [], error = '', status } = {}) {
  const { t } = ctx;
  const scripts = await allScripts(ctx);
  let previous = null;
  const fromId = ctx.query.get('id');
  if (!script && fromId && /^\d+$/.test(fromId)) {
    const r = await ctx.api.get(`/api/system/processes/${fromId}`);
    if (r.ok) {
      previous = r.body;
    }
  }
  const scriptName = script?.id ?? ctx.query.get('script') ?? previous?.scriptName ?? '';
  script ??= scripts.find((s) => s.id === scriptName) ?? null;
  if (previous && script) {
    values = new URLSearchParams();
    for (const p of script.parameters) {
      for (const v of previousValues(previous, p.name)) {
        values.append(fieldName(p), isBoolean(p) ? 'true' : v);
      }
    }
  }
  const title = t('ng:process.new.title');
  const chooser = html`<form method="get" action="/processes/new" class="admin-search">
<div class="ui-field"><label for="f-script">${t('ng:process.new.select-script')} <span class="ui-req" aria-hidden="true">*</span></label>
<select id="f-script" name="script" required data-autosubmit>
<option value="">${t('ng:process.new.select-script.placeholder')}</option>
${scripts.map((s) => html`<option value="${s.id}"${s.id === script?.id ? raw(' selected') : ''}>${s.name ?? s.id}</option>`)}
</select></div>
<button type="submit" class="button secondary">${t('admin.choose')}</button></form>`;
  const form = script ? html`<form method="post" action="/processes/new?script=${encodeURIComponent(script.id)}" enctype="multipart/form-data" class="ui-form">${tokenField(ctx)}
${error || missing.length || Object.keys(errors).length ? html`<div class="ui-errors" role="alert">${error ? html`<p>${error}</p>` : ''}
${missing.length ? html`<p>${t('ng:process.new.parameter.required.missing')}</p><ul>${missing.map((m) => html`<li>${m}</li>`)}</ul>` : ''}
${Object.keys(errors).length && !missing.length ? html`<p>${t('ui.errors')}</p>` : ''}</div>` : ''}
<fieldset><legend>${t('ng:process.new.select-parameters')}</legend>
${script.parameters.length ? html`<div class="ui-table-wrap"><table class="ui-table params">${parameterRows(ctx, script, values, errors)}</table></div>` : html`<p class="muted">${t('ng:process.detail.arguments.empty')}</p>`}
</fieldset>
<div class="ui-actions"><a class="button secondary" href="/processes">${t('ng:process.new.cancel')}</a>
<button type="submit" class="button">${t('ng:process.new.submit')}</button></div>
</form>` : '';
  const help = script ? html`<aside class="admin-help"><h2>${script.name ?? script.id}</h2><p>${script.description ?? ''}</p>
<table>${script.parameters.map((p) => html`<tr><td><code>${p.name} ${p.nameLong ?? ''}${isFile(p) ? ` <${t('ng:process.new.parameter.type.file')}>` : (isBoolean(p) || p.type === 'Integer' ? '' : ` <${t('ng:process.new.parameter.type.value')}>`)}</code></td><td>${p.description ?? ''}</td></tr>`)}</table></aside>` : '';
  return {
    title,
    status,
    body: html`${ctx.c.breadcrumbs([{ href: '/processes', label: t('ng:process.overview.breadcrumbs') }, { label: t('ng:process.new.breadcrumbs') }])}
<h1>${t('ng:process.new.header')}</h1>
<div class="admin-two"><div>${chooser}${form}</div>${help}</div>`,
  };
}

async function newProcessPost(ctx) {
  const { t } = ctx;
  const name = ctx.query.get('script') ?? '';
  const sr = await ctx.api.get(`/api/system/scripts/${encodeURIComponent(name)}`);
  if (!sr.ok) {
    ctx.fail(sr.status === 401 || sr.status === 403 ? 403 : 404);
  }
  const script = sr.body;
  const upload = await readScriptForm(ctx);
  try {
    const { fields } = upload;
    const parameters = [];
    const files = [];
    const errors = {};
    const missing = [];
    for (const p of script.parameters) {
      const key = fieldName(p);
      if (isBoolean(p)) {
        if (fields.getAll(key).includes('true')) {
          parameters.push({ name: p.name, value: true });
        }
      } else if (isFile(p)) {
        const f = upload.files.get(key);
        if (f) {
          parameters.push({ name: p.name, value: f.filename });
          files.push(key);
        }
      } else {
        for (const value of fields.getAll(key).map((v) => v.trim()).filter(Boolean)) {
          if (p.type === 'Integer' && !/^-?\d+$/.test(value)) {
            errors[key] = t('ng:process.new.parameter.integer.required');
          }
          parameters.push({ name: p.name, value });
        }
      }
      if (p.mandatory && !parameters.some((x) => x.name === p.name)) {
        missing.push(p.name);
        errors[key] = t(isFile(p) ? 'ng:process.new.parameter.file.required' : 'ng:process.new.parameter.string.required');
      }
    }
    if (missing.length || Object.keys(errors).length) {
      return await newProcessPage(ctx, { script, values: fields, errors, missing, status: 422 });
    }
    const r = await startScript(ctx, script.id, parameters, files.map((key) => upload.open(key)));
    if (!r.ok) {
      const content = r.status === 413 ? t('ng:process.new.notification.error.max-upload.content') : t('ng:process.new.notification.error.content');
      return await newProcessPage(ctx, {
        script, values: fields, error: `${t('ng:process.new.notification.error.title')}: ${content} ${r.error?.formMessage(t) ?? ''}`.trim(), status: 422,
      });
    }
    ctx.flash(`${t('ng:process.new.notification.success.title')}: ${t('ng:process.new.notification.success.content')}`, 'success');
    ctx.redirect(`/processes?new_process_id=${processIdOf(r)}`);
    return null;
  } finally {
    await upload.cleanup();
  }
}

export function registerProcesses(app) {
  app.menu('admin', { id: 'processes', href: '/processes' });
  app.menu('admin', { id: 'new_process', href: '/processes/new' });

  app.route('/processes', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    return overview(ctx);
  }, { cache: false });

  app.route('/processes/delete', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    if (ctx.req.method !== 'POST') {
      ctx.redirect('/processes');
    }
    return bulkDelete(ctx);
  }, { methods: ['POST'], cache: false, priority: 1 });

  app.route('/processes/new', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    return ctx.req.method === 'POST' ? newProcessPost(ctx) : newProcessPage(ctx);
  }, { methods: ['POST'], cache: false, priority: 1 });

  app.route('/processes/:id', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    return detail(ctx);
  }, { cache: false });

  app.route('/processes/:id/delete', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    if (ctx.req.method !== 'POST') {
      ctx.redirect(`/processes/${idParam(ctx)}`);
    }
    return deleteOne(ctx);
  }, { methods: ['POST'], cache: false });

  // output files: streamed from DSpace with the user's token (they are not public)
  app.endpoint('GET', '/processes/files/*', async (req, res, ctx) => {
    const m = /^\/processes\/files\/(\d+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/[^/]*)?$/i.exec(ctx.url.pathname);
    if (!m) {
      ctx.fail(404);
    }
    if (!ctx.session) {
      ctx.redirect(`/login?next=${encodeURIComponent(ctx.url.pathname)}`);
    }
    const headers = { Authorization: `Bearer ${ctx.session.jwt}` };
    if (ctx.session.impersonating) {
      headers['X-On-Behalf-Of'] = ctx.session.impersonating.uuid;
    }
    await proxy(req, res, `${ctx.config.rest}/api/core/bitstreams/${m[2]}/content`, {
      headers,
      intercept: [401, 403, 404],
      onError: (status) => {
        res.writeHead(status === 404 ? 404 : 403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(status === 404 ? 'Not found' : 'Forbidden');
      },
    });
  });
}
