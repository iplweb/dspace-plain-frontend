// Forms shared by items, communities and collections:
//
//   - "Curate" (dspace-angular curation-form): the tasks named in
//     plugin.named.org.dspace.curate.CurationTask; runs the "curate" script
//     (-t <task> -i <handle>) and opens the process.
//   - "Access control" (shared/access-control-form-container): item and/or
//     bitstream access conditions from /api/config/bulkaccessconditionoptions/default;
//     runs "bulk-access-control" (-f data.json -u <uuid>) with the same JSON file.
//
// Both work without JavaScript: the access control form shows a few empty
// condition rows and "Add more" posts the form back with one more.

import { html, raw } from '../../src/core/html.mjs';
import { accessConditionLabel } from '../common/access-conditions.mjs';
import { failure, processHref, runScript } from './common.mjs';

const CURATION_CFG = 'plugin.named.org.dspace.curate.CurationTask';
const MIN_ROWS = 1;

/** Task names of the curation configuration ("class = name" values). */
export async function curationTasks(ctx) {
  const r = await ctx.api.get(`/api/config/properties/${CURATION_CFG}`);
  return (r.body?.values ?? []).map((v) => v.split('=')[1]?.trim()).filter(Boolean);
}

/** A task's label; a task without one shows its name (Angular would show the key). */
function taskLabel(t, task) {
  const key = `ng:curation-task.task.${task}.label`;
  const label = t(key);
  return label === key ? task : label;
}

/** The curate form (the object's handle is fixed, as on Angular's edit pages). */
export async function curateForm(ctx, dso) {
  const { t } = ctx;
  const tasks = await curationTasks(ctx);
  return ctx.c.uiForm({
    action: ctx.url.pathname,
    class: 'curate-form',
    body: ctx.c.uiSelect({
      name: 'task', label: t('ng:curation.form.task-select.label'), value: tasks[0],
      options: tasks.map((task) => [task, taskLabel(t, task)]),
    }),
    submit: t('ng:curation.form.submit'),
  });
}

/** Posted curate form: starts the task and redirects to the process. */
export async function runCurate(ctx, dso, back) {
  const { t } = ctx;
  const form = await ctx.readForm();
  const tasks = await curationTasks(ctx);
  const task = form.get('task') ?? '';
  if (!tasks.includes(task)) {
    ctx.flash(t('ng:curation.form.submit.error.content'), 'error');
    ctx.redirect(back);
  }
  if (!dso.handle) {
    ctx.flash(`${t('ng:curation.form.submit.error.head')}: ${t('ng:curation.form.submit.error.invalid-handle')}`, 'error');
    ctx.redirect(back);
  }
  const r = await runScript(ctx, 'curate', [{ name: '-t', value: task }, { name: '-i', value: dso.handle }]);
  if (!r.ok || r.body?.processId === undefined) {
    ctx.flash(failure(ctx, r, 'ng:curation.form.submit.error.content'), 'error');
    ctx.redirect(back);
  }
  ctx.flash(`${t('ng:curation.form.submit.success.head')}. ${t('ng:curation.form.submit.success.content')}`, 'success');
  ctx.redirect(processHref(ctx, r.body.processId));
  return null;
}

async function accessOptions(ctx) {
  const r = await ctx.api.get('/api/config/bulkaccessconditionoptions/default');
  return {
    item: r.body?.itemAccessConditionOptions ?? [],
    bitstream: r.body?.bitstreamAccessConditionOptions ?? [],
  };
}

/** Angular's dateToISOFormat of a picked day: midnight UTC. */
function isoDay(value) {
  return value ? `${value}T00:00:00Z` : null;
}

/** The posted access control form as Angular's state, plus validation errors. */
export function readAccessForm(form, options) {
  const errors = [];
  const side = (key) => {
    const rows = [];
    const names = form.getAll(`${key}.name`);
    const starts = form.getAll(`${key}.startDate`);
    const ends = form.getAll(`${key}.endDate`);
    names.forEach((name, i) => {
      if (!name) {
        return;
      }
      const option = options[key].find((o) => o.name === name);
      if (!option) {
        errors.push({ key, row: i, message: 'unknown' });
        return;
      }
      const startDate = option.hasStartDate ? starts[i] || '' : '';
      const endDate = option.hasEndDate ? ends[i] || '' : '';
      for (const [value, max] of [[startDate, option.maxStartDate], [endDate, option.maxEndDate]]) {
        if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
          errors.push({ key, row: i, message: 'date' });
        } else if (value && max && value > max) {
          errors.push({ key, row: i, message: 'max', max });
        }
      }
      rows.push({ name, startDate, endDate });
    });
    return {
      toggleStatus: form.get(`${key}.enabled`) === 'on',
      accessMode: form.get(`${key}.mode`) === 'add' ? 'add' : 'replace',
      rows,
      raw: names.map((name, i) => ({ name, startDate: starts[i] ?? '', endDate: ends[i] ?? '' })),
    };
  };
  const state = { item: side('item'), bitstream: side('bitstream') };
  state.bitstream.changesLimit = form.get('bitstream.limit') === 'selected' ? 'selected' : 'all';
  state.bitstream.selected = form.getAll('bitstream.uuid');
  return { state, errors };
}

/** convertToBulkAccessControlFileModel: the data.json of the bulk-access-control script. */
export function bulkAccessFile(state) {
  const out = {};
  const conditions = (rows) => rows.map((r) => ({ name: r.name, startDate: isoDay(r.startDate), endDate: isoDay(r.endDate) }));
  if (state.item.toggleStatus) {
    out.item = { mode: state.item.accessMode, accessConditions: conditions(state.item.rows) };
  }
  if (state.bitstream.toggleStatus) {
    out.bitstream = {
      constraints: { uuid: state.bitstream.changesLimit === 'selected' ? state.bitstream.selected : [] },
      mode: state.bitstream.accessMode,
      accessConditions: conditions(state.bitstream.rows),
    };
  }
  return out;
}

function conditionRows(ctx, key, options, rows, errors) {
  const { t } = ctx;
  return rows.map((row, i) => {
    const option = options.find((o) => o.name === row.name);
    const rowErrors = errors.filter((e) => e.key === key && e.row === i);
    return html`<div class="access-condition${rowErrors.length ? ' has-error' : ''}">
<div class="ui-field"><label for="${key}-name-${i}">${t('ng:access-control-option-label')}</label>
<select id="${key}-name-${i}" name="${key}.name" aria-describedby="${key}-note-${i}"><option value=""></option>
${options.map((o) => html`<option value="${o.name}"${o.name === row.name ? raw(' selected') : ''} data-start="${o.hasStartDate ? o.maxStartDate ?? 'yes' : ''}" data-end="${o.hasEndDate ? o.maxEndDate ?? 'yes' : ''}">${accessConditionLabel(t, o.name)}</option>`)}
</select><small id="${key}-note-${i}" class="ui-hint">${t('ng:access-control-option-note')}</small></div>
<div class="ui-row">
<div class="ui-field" data-when="start"><label for="${key}-start-${i}">${t('ng:access-control-option-start-date')}</label>
<input type="date" id="${key}-start-${i}" name="${key}.startDate" value="${row.startDate}"${option?.maxStartDate ? html` max="${option.maxStartDate}"` : ''}>
<small class="ui-hint">${t('ng:access-control-option-start-date-note')}</small></div>
<div class="ui-field" data-when="end"><label for="${key}-end-${i}">${t('ng:access-control-option-end-date')}</label>
<input type="date" id="${key}-end-${i}" name="${key}.endDate" value="${row.endDate}"${option?.maxEndDate ? html` max="${option.maxEndDate}"` : ''}>
<small class="ui-hint">${t('ng:access-control-option-end-date-note')}</small></div>
</div>
${rowErrors.map((e) => html`<p class="ui-error" role="alert">${t(`edit.access.error.${e.message}`, { max: e.max ?? '' })}</p>`)}
</div>`;
  });
}

function side(ctx, key, options, state, errors, extra = '') {
  const { t } = ctx;
  const rows = state.raw.length ? [...state.raw] : [];
  while (rows.length < MIN_ROWS) {
    rows.push({ name: '', startDate: '', endDate: '' });
  }
  const title = key === 'item' ? 'ng:access-control-item-header-toggle' : 'ng:access-control-bitstream-header-toggle';
  return html`<fieldset class="access-side" data-side="${key}">
<legend class="h3"><label class="ui-switch"><input type="checkbox" name="${key}.enabled"${state.toggleStatus ? raw(' checked') : ''}
 aria-label="${t(`ng:access-control-${key}-toggle.enable`)}"> ${t(title)}</label></legend>
${extra}
<fieldset class="ui-radios"><legend>${t('ng:access-control-mode')}</legend>
<label><input type="radio" name="${key}.mode" value="replace"${state.accessMode !== 'add' ? raw(' checked') : ''}> ${t('ng:access-control-replace-all')}</label>
<label><input type="radio" name="${key}.mode" value="add"${state.accessMode === 'add' ? raw(' checked') : ''}> ${t('ng:access-control-add-to-existing')}</label>
</fieldset>
<h3 class="h4">${t('ng:access-control-access-conditions')}</h3>
${state.toggleStatus && state.accessMode !== 'add' && !state.rows.length ? html`<div class="ui-alert warning">${t('ng:access-control-no-access-conditions-warning-message')}</div>` : ''}
${conditionRows(ctx, key, options, rows, errors)}
<button type="submit" class="button small secondary" name="more" value="${key}" formnovalidate>+ ${t('ng:access-control-add-more')}</button>
</fieldset>`;
}

const EMPTY_SIDE = () => ({ toggleStatus: false, accessMode: 'replace', rows: [], raw: [] });

/**
 * The access control form.
 * o: { titleKey, bitstreams (item pages: [{uuid, name}] for "limit to specific bitstreams"),
 *      state, errors, error, cancel }
 */
export async function accessForm(ctx, o) {
  const { t } = ctx;
  ctx.useScript('edit-access');
  const options = await accessOptions(ctx);
  const state = o.state ?? { item: EMPTY_SIDE(), bitstream: { ...EMPTY_SIDE(), changesLimit: 'all', selected: [] } };
  const errors = o.errors ?? [];
  const limit = o.bitstreams ? html`<fieldset class="ui-radios"><legend>${t('ng:access-control-limit-to-specific')}</legend>
<label><input type="radio" name="bitstream.limit" value="all"${state.bitstream.changesLimit !== 'selected' ? raw(' checked') : ''}> ${t('ng:access-control-process-all-bitstreams')}</label>
<label><input type="radio" name="bitstream.limit" value="selected"${state.bitstream.changesLimit === 'selected' ? raw(' checked') : ''}> ${t('ng:access-control-bitstreams-select')}:</label>
${o.bitstreams.length ? html`<ul class="plain bitstream-choice">${o.bitstreams.map((b) => html`<li><label><input type="checkbox" name="bitstream.uuid" value="${b.uuid}"${state.bitstream.selected.includes(b.uuid) ? raw(' checked') : ''}> ${b.name}</label></li>`)}</ul>`
    : html`<p class="muted">${t('ng:access-control-select-bitstreams-modal.no-items')}</p>`}
</fieldset>` : '';
  if (o.more === 'item' || o.more === 'bitstream') {
    state[o.more].raw = [...(state[o.more].raw.length ? state[o.more].raw : [{ name: '', startDate: '', endDate: '' }]), { name: '', startDate: '', endDate: '' }];
  }
  return html`<div class="ui-alert">${t(o.titleKey)}</div>
${ctx.c.uiForm({
    action: ctx.url.pathname,
    class: 'access-control-form',
    error: o.error,
    body: html`<button type="submit" name="op" value="execute" class="visually-hidden" tabindex="-1" aria-hidden="true">${t('ng:access-control-execute')}</button>
<div class="access-sides">
${side(ctx, 'item', options.item, state.item, errors)}
${side(ctx, 'bitstream', options.bitstream, state.bitstream, errors, limit)}
</div>`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="${o.cancel ?? ctx.url.pathname}">${t('ng:access-control-cancel')}</a>
<button type="submit" class="button" name="op" value="execute">${t('ng:access-control-execute')}</button></div>`,
  })}`;
}

/**
 * Posted access control form: runs bulk-access-control, or returns the form
 * options to show again ({ state, errors, error, more }).
 */
export async function runAccessControl(ctx, dso) {
  const { t } = ctx;
  const form = await ctx.readForm();
  const options = await accessOptions(ctx);
  const { state, errors } = readAccessForm(form, options);
  if (form.get('more')) {
    return { state, more: form.get('more') };
  }
  if (!state.item.toggleStatus && !state.bitstream.toggleStatus) {
    return { state, error: t('edit.access.error.none') };
  }
  if (errors.length) {
    return { state, errors, error: t('ui.errors') };
  }
  const content = bulkAccessFile(state);
  const r = await runScript(ctx, 'bulk-access-control', [{ name: '-f', value: 'data.json' }, { name: '-u', value: dso.uuid }], [
    { filename: 'data.json', type: 'application/json', data: Buffer.from(JSON.stringify(content, null, 2)) },
  ]);
  if (!r.ok || r.body?.processId === undefined) {
    return { state, error: failure(ctx, r, 'ng:process.new.notification.error.content') };
  }
  ctx.flash(t('ng:process.new.notification.success.content'), 'success');
  ctx.redirect(processHref(ctx, r.body.processId));
  return null;
}
