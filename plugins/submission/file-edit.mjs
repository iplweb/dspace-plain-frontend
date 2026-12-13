// Editing an uploaded file of a submission: dspace-angular's
// SubmissionSectionUploadFileEditComponent (a modal there, a page here):
// the bitstream metadata form of the upload configuration, the primary flag
// and the access conditions (embargo, lease, …). Saved with the same JSON
// Patch operations as Angular's saveBitstreamData().

import { html, raw } from '../../src/core/html.mjs';
import { renderFormFields } from './fields.mjs';
import { formTexts, translateEntries } from './form-texts.mjs';
import { parseForm, readField, typeValuesFrom } from './model.mjs';
import {
  accessConditions, accessConditionsChanged, metadataValue, primaryOps,
} from './patch.mjs';
import { allEntries, patchSubmission, vocabulary } from './rest.mjs';
import {
  accessRows, errorText, fileTitle, postedAccessRows,
} from './sections.mjs';
import { editUrl, loadEnv, mydspaceUrl } from './edit.mjs';

function findFile(ctx, env) {
  const sectionId = ctx.query.get('section');
  const s = env.sections.find((x) => x.type === 'upload' && (!sectionId || x.id === sectionId));
  if (!s) {
    ctx.fail(404);
  }
  const files = s.data?.files ?? [];
  const index = files.findIndex((f) => f.uuid === ctx.params.uuid);
  if (index < 0) {
    ctx.fail(404);
  }
  return { s, file: files[index], index };
}

/** The bitstream metadata form (upload configuration's "metadata"). */
function fileForm(ctx, s) {
  return parseForm(s.config?._embedded?.metadata ?? { rows: [] }, { readOnly: s.readOnly, translate: formTexts(ctx) });
}

/** Field errors of the file: paths files/<i>/metadata/<field>. */
function fileErrors(ctx, s, index, parsed) {
  const out = new Map();
  for (const [path, messages] of s.errors.byPath) {
    const m = new RegExp(`^files/${index}/metadata/([^/]+)`).exec(path);
    if (!m) {
      continue;
    }
    const field = parsed.fields.find((f) => f.metadata.includes(m[1]));
    if (field) {
      out.set(field.key, messages.map((msg) => (msg === 'error.validation.required' && field.mandatoryMessage
        ? field.mandatoryMessage : errorText(ctx, msg))));
    }
  }
  return out;
}

export async function fileEditPage(ctx, kind, { accessErrors = [], fieldErrors = null } = {}) {
  ctx.requireLogin();
  const { t } = ctx;
  const env = await loadEnv(ctx, kind, ctx.params.id);
  const { s, file, index } = findFile(ctx, env);
  const parsed = fileForm(ctx, s);
  const title = fileTitle(s, file);
  const back = `${editUrl(kind, env.id)}#section_${s.id}`;
  const isPrimary = s.data?.primary === file.uuid;
  const options = s.config?.accessConditionOptions ?? [];
  const entries = new Map();
  await Promise.all(parsed.fields.filter((f) => f.vocabulary).map(async (f) => {
    const voc = await vocabulary(ctx.api, f.vocabulary);
    if (!voc?.hierarchical && (f.kind === 'dropdown' || f.kind === 'list')) {
      entries.set(f.key, translateEntries(await allEntries(ctx.api, f.vocabulary), formTexts(ctx)));
    }
  }));
  const heading = t('ng:submission.sections.upload.edit.title');
  return {
    title: `${heading}: ${title}`,
    body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { href: back, label: t(kind === 'workspaceitems' ? 'ng:submission.edit.title' : 'ng:workflow-item.edit.title') }, { label: heading }])}
<h1>${heading}</h1>
<p class="muted">${title}</p>
<form class="ui-form wide subm-form subm-file-form" method="post" data-submission data-instant="reload">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<div class="ui-field ui-check"><input type="checkbox" name="primary" id="f-primary" value="true"${isPrimary ? raw(' checked') : ''}${s.readOnly ? raw(' disabled') : ''}>
<label for="f-primary">${t('ng:bitstream.edit.form.primaryBitstream.label')}</label></div>
${renderFormFields(ctx, `file${index}`, parsed, file.metadata ?? {}, {
    errorsByField: fieldErrors ?? fileErrors(ctx, s, index, parsed),
    entriesByField: entries,
    typeValues: typeValuesFrom({ file: file.metadata ?? {} }),
    typeField: 'dc.type',
  })}
${options.length ? html`<fieldset class="ui-field"><legend>${t('ng:submission.sections.upload.form.access-condition-label')}</legend>
${accessRows(ctx, 'ac', options, file.accessConditions, { labels: 'upload', readOnly: s.readOnly, errors: accessErrors })}</fieldset>` : ''}
<div class="ui-actions">
${s.readOnly ? '' : html`<button type="submit" class="button">${t('ng:submission.sections.upload.save-metadata')}</button>`}
<a class="button secondary" href="${back}">${t('ng:submission.sections.upload.undo')}</a>
</div>
</form>`,
    ui: true,
  };
}

/** Operations for the posted file form (Angular's saveBitstreamData). */
export function fileOps(s, file, index, parsed, form) {
  const base = `/sections/${s.id}/files/${index}`;
  const ops = [];
  const wantPrimary = form.get('primary') === 'true';
  const current = s.data?.primary ?? null;
  const isPrimary = current === file.uuid;
  if (wantPrimary !== isPrimary) {
    ops.push(...primaryOps(`/sections/${s.id}/primary`, current, wantPrimary ? file.uuid : null));
  }
  const typeField = parsed.fields.find((f) => f.metadata.includes('dc.type'));
  let typeValues = typeValuesFrom({ file: file.metadata ?? {} });
  const posted = new Map();
  const invalid = [];
  for (const field of parsed.fields) {
    if (field.readOnly) {
      continue;
    }
    const { values, invalid: bad } = readField(field, `file${index}`, form);
    if (bad) {
      invalid.push(field);
      continue;
    }
    posted.set(field.key, values);
  }
  if (typeField && posted.has(typeField.key)) {
    typeValues = posted.get(typeField.key).map((v) => v.value);
  }
  for (const field of parsed.fields) {
    if (!posted.has(field.key)) {
      continue;
    }
    let values = posted.get(field.key);
    // "neither" media type means no dc.type (Angular removes it)
    if (field === typeField) {
      values = values.filter((v) => v.value !== 'neither');
    }
    if (field.typeBind?.length && !typeValues.some((v) => field.typeBind.includes(v))) {
      values = [];
    }
    for (const metadata of field.metadata) {
      const mine = values.filter((v) => (v.metadata ?? field.metadata[0]) === metadata);
      const stored = file.metadata?.[metadata] ?? [];
      const path = `${base}/metadata/${metadata}`;
      if (mine.length) {
        const same = stored.length === mine.length && stored.every((v, i) => v.value === mine[i].value
          && (v.language ?? null) === (mine[i].language ?? null));
        if (!same) {
          ops.push({ op: 'add', path, value: mine.map((v, i) => metadataValue(v, i)) });
        }
      } else if (stored.length) {
        ops.push({ op: 'remove', path });
      }
    }
  }
  const rows = postedAccessRows(form, 'ac');
  const { conditions, errors } = accessConditions(rows, s.config?.accessConditionOptions ?? []);
  if (!errors.length && accessConditionsChanged(file.accessConditions, conditions)) {
    ops.push(conditions.length
      ? { op: 'add', path: `${base}/accessConditions`, value: conditions }
      : { op: 'remove', path: `${base}/accessConditions` });
  }
  return { ops, accessErrors: errors, invalid };
}

export async function fileEditPost(ctx, kind) {
  ctx.requireLogin();
  const { t } = ctx;
  const form = await ctx.readForm();
  const env = await loadEnv(ctx, kind, ctx.params.id);
  const { s, file, index } = findFile(ctx, env);
  if (s.readOnly) {
    ctx.fail(403);
  }
  const parsed = fileForm(ctx, s);
  const { ops, accessErrors, invalid } = fileOps(s, file, index, parsed, form);
  if (accessErrors.length || invalid.length) {
    const page = await fileEditPage(ctx, kind, { accessErrors });
    return { ...page, status: 422 };
  }
  if (ops.length) {
    const r = await patchSubmission(ctx.api, kind, env.id, ops);
    if (!r.ok) {
      ctx.flash(r.error.formMessage(t), 'error');
      ctx.redirect(ctx.url.pathname + ctx.url.search);
    }
    const errs = (r.body?.errors ?? []).flatMap((e) => (e.paths ?? []).filter((p) => p.startsWith(`/sections/${s.id}/files/${index}/`)));
    if (errs.length) {
      ctx.flash(t('ng:submission.sections.general.sections_not_valid'), 'warning');
      ctx.redirect(ctx.url.pathname + ctx.url.search);
    }
  }
  ctx.flash(t('ng:submission.sections.general.save_success_notice'), 'success');
  ctx.redirect(`${editUrl(kind, env.id)}#section_${s.id}`);
  return null;
}
