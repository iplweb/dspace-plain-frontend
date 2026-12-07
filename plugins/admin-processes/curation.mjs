// Site-wide curation tasks (/admin/curation-tasks), as dspace-angular's
// CurationFormComponent: the tasks come from the configuration property
// plugin.named.org.dspace.curate.CurationTask, the task runs as the "curate"
// script with -t <task> -i <handle | all>.

import { html } from '../../src/core/html.mjs';
import { ADMIN, adminHeader, processIdOf, startScript } from '../admin-common/lib.mjs';

/** Task names from "org.dspace.ctask.general.NoOpCurationTask = noop" lines. */
export function taskNames(values) {
  return (values ?? []).filter((v) => v.includes('=')).map((v) => v.split('=').pop().trim()).filter(Boolean);
}

/**
 * HandleService.normalizeHandle: "<canonical prefix>/1/2", ".../handle/1/2" or "1/2" -> "1/2", else null.
 */
export function normalizeHandle(input, canonicalPrefix) {
  const value = String(input ?? '').trim();
  const prefix = String(canonicalPrefix ?? '').replace(/\/$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const full = new RegExp(`(${prefix ? `${prefix}|` : ''}handle)/([^/]+/[^/]+)$`).exec(value);
  if (full) {
    return full[2];
  }
  return /^([^/]+\/[^/]+)$/.test(value) ? value : null;
}

async function configValues(ctx, name) {
  const r = await ctx.api.get(`/api/config/properties/${encodeURIComponent(name)}`);
  return r.ok ? r.body?.values ?? [] : [];
}

function curationPage(ctx, tasks, { task = '', handle = '', error = '', status } = {}) {
  const { t } = ctx;
  const title = t('ng:admin.curation-tasks.title');
  return {
    title,
    status,
    body: html`${ctx.c.breadcrumbs([{ label: t('ng:admin.curation-tasks.breadcrumbs') }])}
<h1>${t('ng:admin.curation-tasks.header')}</h1>
${ctx.c.uiForm({
    action: '/admin/curation-tasks',
    error,
    submit: t('ng:curation.form.submit'),
    body: html`${ctx.c.uiSelect({
      name: 'task',
      label: t('ng:curation.form.task-select.label'),
      value: task || tasks[0] || '',
      options: tasks.map((name) => {
        const key = `ng:curation-task.task.${name}.label`;
        const label = t(key);
        return [name, label === key ? name : label];
      }),
    })}
${ctx.c.uiText({ name: 'handle', label: t('ng:curation.form.handle.label'), value: handle, hint: t('ng:curation.form.handle.hint') })}`,
  })}`,
  };
}

export function registerCuration(app) {
  app.menu('admin', { id: 'curation_task', href: '/admin/curation-tasks' });

  app.route('/admin/curation-tasks', async (ctx) => {
    await ctx.requireFeature(ADMIN);
    const { t } = ctx;
    const tasks = taskNames(await configValues(ctx, 'plugin.named.org.dspace.curate.CurationTask'));
    if (ctx.req.method !== 'POST') {
      return curationPage(ctx, tasks);
    }
    const form = await ctx.readForm();
    const task = form.get('task') ?? '';
    const input = form.get('handle') ?? '';
    if (!tasks.includes(task)) {
      return curationPage(ctx, tasks, { task, handle: input, error: t('ng:curation.form.submit.error.content'), status: 422 });
    }
    const [prefix] = await configValues(ctx, 'handle.canonical.prefix');
    // the admin page: no or no valid handle means the whole repository
    const handle = normalizeHandle(input, prefix) ?? 'all';
    const r = await startScript(ctx, 'curate', [{ name: '-t', value: task }, { name: '-i', value: handle }]);
    if (!r.ok) {
      return curationPage(ctx, tasks, {
        task, handle: input, error: `${t('ng:curation.form.submit.error.head')}: ${t('ng:curation.form.submit.error.content')} ${r.error?.formMessage(t) ?? ''}`.trim(), status: 422,
      });
    }
    ctx.flash(`${t('ng:curation.form.submit.success.head')}. ${t('ng:curation.form.submit.success.content')}`, 'success');
    ctx.redirect(`/processes/${processIdOf(r)}`);
    return null;
  }, { methods: ['POST'], cache: false });
}
