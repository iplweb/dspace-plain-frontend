// The submission form page: /workspaceitems/<id>/edit (and
// /workflowitems/<id>/edit, the same form in the workflow scope), as
// dspace-angular's SubmissionEditComponent / SubmissionFormComponent: the
// collection, every section of the submission definition in one page, and the
// footer (discard, save, save for later, deposit).
//
// The whole page is one multipart form. Every button posts it: the server
// first uploads chosen files (streamed), then sends the JSON Patch for what
// changed in all sections (Angular's pending operations), then does what the
// button asked (deposit, open the file editor, the vocabulary or relation
// lookup, …) and redirects (POST-redirect-GET).

import { html, raw } from '../../src/core/html.mjs';
import { confirmed } from '../../src/ui/forms.mjs';
import { securitySettings } from '../common/metadata-security.mjs';
import { autosaveSettings } from './autosave.mjs';
import {
  SCOPE, isHidden, sectionVisibility, typeValuesFrom,
} from './model.mjs';
import {
  KINDS, definitionSections, deposit, discard, loadSubmission, patchSubmission, sectionConfig, uploadFile,
} from './rest.mjs';
import {
  INFO_TYPES, SECTION_TYPES, errorText, sectionErrors,
} from './sections.mjs';

export const TYPE_FIELD = 'dc.type';

/** Where Angular's redirectToMyDSpace() goes: MyDSpace (plugins/mydspace) when it is there, else home. */
export function mydspaceUrl(ctx) {
  return ctx.app.match('/mydspace') ? '/mydspace' : '/';
}

export function editUrl(kind, id) {
  return `/${kind}/${id}/edit`;
}

/** Where the page script posts the form for an autosave (handleAutosavePost). */
export const AUTOSAVE_PATH = '/_subm/save/';

/** "<kind>/<id>" of an autosave URL. */
export const KINDS_PATTERN = new RegExp(`^(${Object.keys(KINDS).join('|')})/(\\d+)$`);

export function autosaveUrl(kind, id) {
  return `${AUTOSAVE_PATH}${kind}/${id}`;
}

/**
 * Reads a posted form: multipart (files are uploaded to the submission as they
 * arrive) or urlencoded (confirmation pages). Returns { form, uploads }.
 */
export async function readPost(ctx, onFile) {
  const type = ctx.req.headers['content-type'] ?? '';
  if (!type.startsWith('multipart/')) {
    return { form: await ctx.readForm(), uploads: [] };
  }
  const form = new URLSearchParams();
  const uploads = [];
  for await (const part of ctx.readMultipart()) {
    if (part.filename !== undefined) {
      if (part.filename === '' || !onFile) {
        continue; // an empty file input (the parser skips the unread stream)
      }
      uploads.push({ name: part.filename, result: await onFile(part) });
    } else {
      form.append(part.name, part.value);
    }
  }
  return { form, uploads };
}

/**
 * Loads a submission object and everything its sections need.
 * @returns {Promise<object>} env (see sections.mjs)
 */
export async function loadEnv(ctx, kind, id, { query = ctx.query } = {}) {
  if (!/^\d+$/.test(String(id))) {
    ctx.fail(404);
  }
  const r = await loadSubmission(ctx.api, kind, id);
  if (r.status === 404) {
    ctx.fail(404);
  }
  if (r.status === 401 || r.status === 403) {
    ctx.fail(403);
  }
  if (!r.ok) {
    ctx.fail(r.status >= 500 ? 502 : r.status);
  }
  const submission = r.body;
  const scope = KINDS[kind].scope;
  const data = submission.sections ?? {};
  const collection = submission._embedded?.collection ?? null;
  // SubmissionEditComponent: the metadata security configuration of the collection's entity type
  const [defs, security] = await Promise.all([
    definitionSections(ctx.api, submission),
    securitySettings(ctx.api, collection?.metadata?.['dspace.entity.type']?.[0]?.value),
  ]);
  const added = new Set(query.getAll('add'));
  const env = {
    kind,
    id: String(submission.id),
    submission,
    item: submission._embedded?.item ?? null,
    collection,
    security,
    definition: submission._embedded?.submissionDefinition ?? null,
    data,
    scope,
    query,
    typeField: TYPE_FIELD,
    typeValues: typeValuesFrom(data, TYPE_FIELD),
    warnings: [],
    sections: [],
    collectionSection: null,
    optional: [],
  };
  const configs = await Promise.all(defs.map((def) => sectionConfig(ctx.api, def)));
  defs.forEach((def, i) => {
    const visibility = sectionVisibility(def, scope);
    if (visibility === 'hidden' || isHidden(def.visibility, scope)) {
      return;
    }
    const s = {
      id: def.id,
      type: def.sectionType,
      header: def.header ?? def.id,
      mandatory: Boolean(def.mandatory),
      config: configs[i],
      data: data[def.id],
      readOnly: visibility === 'readonly',
      errors: sectionErrors(submission.errors, def.id),
      def,
    };
    if (s.type === 'collection') {
      env.collectionSection = s;
      return;
    }
    // optional sections: shown when they have data or were added (Angular's "enabled")
    s.enabled = s.mandatory || Object.prototype.hasOwnProperty.call(data, def.id) || added.has(def.id);
    if (!s.enabled) {
      env.optional.push(s);
      return;
    }
    env.sections.push(s);
  });
  await Promise.all(env.sections.map((s) => SECTION_TYPES[s.type]?.load?.(ctx, env, s)));
  return env;
}

function statusOf(env, s) {
  if (INFO_TYPES.has(s.type)) {
    return 'info';
  }
  const has = s.errors.generic.length || s.errors.byPath.size;
  if (has) {
    return env.showErrors ? 'errors' : 'warnings';
  }
  return 'valid';
}

const STATUS_ICON = { errors: '✕', warnings: '!', valid: '✓', info: 'i' };

function sectionPanel(ctx, env, s) {
  const { t } = ctx;
  const type = SECTION_TYPES[s.type];
  const status = statusOf(env, s);
  const title = t(`ng:submission.sections.${s.header}`);
  const infoKey = `ng:submission.sections.${s.header}.info`;
  const info = t(infoKey);
  const generic = env.showErrors && s.type === 'submission-form' ? s.errors.generic : [];
  return html`<section class="subm-section subm-status-${status}" id="section_${s.id}" aria-labelledby="section_${s.id}-title">
<details open>
<summary><h2 id="section_${s.id}-title">${title}</h2>
<span class="subm-status" title="${t(`ng:submission.sections.status.${status}.title`)}" role="img" aria-label="${t(`ng:submission.sections.status.${status}.aria`)}">${STATUS_ICON[status]}</span>
${!s.mandatory && !s.readOnly ? html`<button type="submit" class="subm-remove-section" name="_action" value="removesection:${s.id}" formnovalidate title="${t('subm.section.remove')}" aria-label="${t('subm.section.remove')}">🗑</button>` : ''}</summary>
<div class="subm-section-body">
${info !== infoKey ? html`<div class="subm-alert info">${raw(info)}</div>` : ''}
${s.type === 'submission-form' && !s.readOnly ? html`<input type="hidden" name="sec.${s.id}.shown" value="1">` : ''}
${generic.map((m) => html`<div class="subm-alert error" role="alert">${errorText(ctx, m)}</div>`)}
${type ? type.render(ctx, env, s) : html`<p class="muted">${t('subm.section.unsupported', { type: s.type })}</p>`}
</div></details></section>`;
}

/** The form page. */
export function editPage(ctx, env) {
  const { t } = ctx;
  const workspace = env.kind === 'workspaceitems';
  const title = t(workspace ? 'ng:submission.edit.title' : 'ng:workflow-item.edit.title');
  const action = editUrl(env.kind, env.id);
  const anyErrors = (env.submission.errors ?? []).length > 0;
  const collection = env.collection;
  const cs = env.collectionSection;
  const autosave = autosaveSettings(ctx.config);
  const footer = html`<div class="subm-footer">
<div class="subm-autosave-notice" data-autosave-notice role="status" aria-live="polite"></div>
<div class="subm-footer-left">${workspace
    ? html`<button type="submit" class="button danger" name="_action" value="discard" formnovalidate data-confirm="${t('ng:submission.general.discard.confirm.info')}">${t('ng:submission.general.discard.submit')}</button>`
    : html`<a class="button secondary" href="${mydspaceUrl(ctx)}">${t('ng:submission.general.back.submit')}</a>`}</div>
<div class="subm-footer-right">
<span class="subm-state" data-state data-saved="${t('ng:submission.general.info.saved')}" data-pending="${t('ng:submission.general.info.pending-changes')}">${anyErrors ? html`<span class="subm-invalid">⚠ ${t('ng:submission.general.info.invalid')}</span> ` : ''}<span data-state-text>✓ ${t('ng:submission.general.info.saved')}</span></span>
<button type="submit" class="button secondary" name="_action" value="save" formnovalidate>${t('ng:submission.general.save')}</button>
<button type="submit" class="button ${workspace ? 'secondary' : ''}" name="_action" value="saveforlater" formnovalidate>${t('ng:submission.general.save-later')}</button>
${workspace ? html`<button type="submit" class="button success" name="_action" value="deposit" formnovalidate>${t('ng:submission.general.deposit')}</button>` : ''}
</div></div>`;
  return {
    title,
    body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { label: title }])}
<h1 class="visually-hidden">${title}</h1>
<form class="subm-form" method="post" action="${action}" enctype="multipart/form-data" data-submission data-instant="reload" novalidate
 data-autosave-url="${autosaveUrl(env.kind, env.id)}" data-autosave-timer="${autosave.timer}" data-autosave-error="${t('ng:submission.sections.general.save_error_notice')}">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<button type="submit" name="_action" value="save" class="subm-default" tabindex="-1" aria-hidden="true" formnovalidate></button>
<div class="subm-header">
${cs ? html`<div class="subm-collection"><span class="subm-label">${t('ng:submission.sections.general.collection')}</span>
<strong>${collection?.name ?? t('ng:submission.sections.general.no-collection')}</strong>
${cs.readOnly || env.submission._embedded?.item?.inArchive ? '' : html`<button type="submit" class="button small secondary" name="_action" value="collection" formnovalidate>${t('subm.collection.change')}</button>`}</div>` : ''}
${env.optional.length ? html`<div class="subm-add-section"><label for="subm-add">${t('subm.section.add')}</label>
<select id="subm-add" name="_add">${env.optional.map((s) => html`<option value="${s.id}">${t(`ng:submission.sections.${s.header}`)}</option>`)}</select>
<button type="submit" class="button small secondary" name="_action" value="addsection" formnovalidate>${t('ng:form.add')}</button></div>` : ''}
${ctx.slot('submission.header', env)}
</div>
${env.warnings.map((w) => html`<div class="subm-alert warning">${w}</div>`)}
<div class="subm-sections">${env.sections.map((s) => sectionPanel(ctx, env, s))}</div>
${footer}
</form>`,
    ui: true,
  };
}

/** A row button of a group field: "grp:<section>:<field key>:<up|down|remove>:<row id>". */
export function rowAction(action) {
  const m = /^grp:([^:]+):([^:]+):(up|down|remove):(\d+)$/.exec(action ?? '');
  return m ? {
    section: m[1], key: m[2], op: m[3], row: m[4],
  } : null;
}

/** The sections' operations for a posted form (after reading every form section first: type-bind). */
export function collectOps(ctx, env, form) {
  env.rowAction = rowAction(form.get('_action'));
  const formSections = env.sections.filter((s) => s.type === 'submission-form' && form.get(`sec.${s.id}.shown`) === '1');
  for (const s of formSections) {
    SECTION_TYPES['submission-form'].read(ctx, env, s, form);
  }
  // type-bind follows the type value as posted, else as stored
  for (const s of formSections) {
    const field = s.parsed.fields.find((f) => f.metadata.includes(env.typeField));
    if (field && s.posted?.has(field.key)) {
      env.typeValues = s.posted.get(field.key).map((v) => v.value);
    }
  }
  const ops = [];
  for (const s of env.sections) {
    const type = SECTION_TYPES[s.type];
    if (!type?.ops) {
      continue;
    }
    if (s.type === 'submission-form' && !formSections.includes(s)) {
      continue;
    }
    ops.push(...type.ops(ctx, env, s, form));
  }
  for (const s of formSections) {
    for (const field of s.invalid ?? []) {
      env.warnings.push(ctx.t('subm.date.invalid', { field: field.label }));
    }
    for (const field of s.invalidGroups ?? []) {
      env.warnings.push(ctx.t('subm.group.invalid', { field: field.label }));
    }
  }
  return ops;
}

/**
 * Saves a posted form: one JSON Patch with the operations of every section
 * that changed (Angular's pending operations, sent by
 * SubmissionObjectEffects.saveSubmission$ through
 * JsonPatchOperationsService.jsonPatchByResourceType). Nothing changed:
 * no request, as Angular sends none for an empty queue.
 * background: the autosave post (autosave.mjs).
 * @returns {Promise<{ env: object, ops: object[], latest: object, failed: object|null }>}
 *   latest: the submission object after the save; failed: the failed PATCH response
 */
export async function saveForm(ctx, kind, id, form, { background = false } = {}) {
  const env = await loadEnv(ctx, kind, id, { query: new URLSearchParams() });
  env.background = background;
  const ops = collectOps(ctx, env, form);
  if (!ops.length) {
    return { env, ops, latest: env.submission, failed: null };
  }
  // PATCH /api/submission/workspaceitems/<id> (/api/workflow/workflowitems/<id>), body: the operations
  const r = await patchSubmission(ctx.api, kind, id, ops);
  if (!r.ok) {
    return { env, ops, latest: env.submission, failed: r };
  }
  return { env, ops, latest: r.body ?? env.submission, failed: null };
}

/**
 * What Angular says when a save fails (parseErrorResponse / saveError$): the
 * submission's validation errors in the answer: invalid_state_error
 * (warning), else save_error_notice (error) with the REST error as detail.
 * @returns {{ text: string, level: 'warning'|'error', detail: string|null }}
 */
export function saveFailure(t, r) {
  if ((r.body?.errors ?? []).length) {
    return { text: t('ng:submission.sections.general.invalid_state_error'), level: 'warning', detail: null };
  }
  return { text: t('ng:submission.sections.general.save_error_notice'), level: 'error', detail: r.error ? r.error.formMessage(t) : null };
}

/** Flash for the result of the uploads (Angular: upload-successful / upload-failed notifications). */
function flashUploads(ctx, uploads) {
  for (const u of uploads) {
    if (u.result.ok) {
      ctx.flash(`${ctx.t('ng:submission.sections.upload.upload-successful')}: ${u.name}`, 'success');
    } else {
      ctx.flash(`${ctx.t('ng:submission.sections.upload.upload-failed')}: ${u.name} — ${u.result.error.formMessage(ctx.t)}`, 'error');
    }
  }
}

function stripTags(text) {
  return String(text).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '');
}

/**
 * Handles a post of the form. Returns a page (confirmation) or redirects.
 */
export async function handleEditPost(ctx, kind, id) {
  const { t } = ctx;
  const { form, uploads } = await readPost(ctx, (part) => uploadFile(ctx.api, kind, id, part));
  const action = form.get('_action') ?? 'save';
  const back = editUrl(kind, id);
  flashUploads(ctx, uploads);

  // discard: nothing is saved (Angular deletes the workspace item)
  if (action === 'discard' && kind === 'workspaceitems') {
    if (!confirmed(form)) {
      return ctx.c.uiConfirm({
        title: t('ng:submission.general.discard.confirm.title'),
        message: t('ng:submission.general.discard.confirm.info'),
        action: back,
        fields: { _action: 'discard' },
        confirm: t('ng:submission.general.discard.confirm.submit'),
        cancel: back,
      });
    }
    const r = await discard(ctx.api, id);
    if (r.ok || r.status === 404) {
      ctx.flash(t('ng:submission.sections.general.discard_success_notice'), 'success');
      ctx.redirect(mydspaceUrl(ctx));
    }
    ctx.flash(t('ng:submission.sections.general.discard_error_notice'), 'error');
    ctx.redirect(back);
  }

  const { env, latest, failed } = await saveForm(ctx, kind, id, form);
  if (failed) {
    const failure = saveFailure(t, failed);
    ctx.flash(failure.text, failure.level);
    if (failure.detail) {
      ctx.flash(failure.detail, 'error');
    }
    ctx.redirect(`${back}?errors=1`);
  }
  for (const w of env.warnings) {
    ctx.flash(w, 'warning');
  }
  const hasErrors = (latest.errors ?? []).length > 0;
  const [verb, sectionId, arg] = action.split(':');
  const anchor = (sid) => (sid ? `#section_${sid}` : '');

  switch (verb) {
    case 'save':
      ctx.flash(t('ng:submission.sections.general.save_success_notice'), 'success');
      if (hasErrors) {
        ctx.flash(t('ng:submission.sections.general.sections_not_valid'), 'warning');
      }
      ctx.redirect(`${back}?errors=1`);
      break;
    case 'saveforlater':
      ctx.flash(t('ng:submission.sections.general.save_success_notice'), 'success');
      ctx.redirect(mydspaceUrl(ctx));
      break;
    case 'deposit': {
      if (kind !== 'workspaceitems') {
        ctx.fail(400);
      }
      if (hasErrors) {
        ctx.flash(stripTags(t('ng:submission.sections.general.cannot_deposit')), 'warning');
        ctx.redirect(`${back}?errors=1`);
      }
      const r = await deposit(ctx.api, id);
      if (r.ok) {
        ctx.flash(t('ng:submission.sections.general.deposit_success_notice'), 'success');
        ctx.redirect(mydspaceUrl(ctx));
      }
      ctx.flash(t('ng:submission.sections.general.deposit_error_notice'), 'error');
      ctx.redirect(`${back}?errors=1`);
      break;
    }
    case 'upload':
      if (!uploads.length) {
        ctx.flash(t('subm.upload.none'), 'warning');
      }
      ctx.redirect(`${back}${anchor(env.sections.find((s) => s.type === 'upload')?.id)}`);
      break;
    case 'collection':
      ctx.redirect(`/${kind}/${id}/edit/collection`);
      break;
    case 'open': {
      // a plugin's page of this submission, /<kind>/<id>/edit/<name>[?<query>], after the save above
      // (a button of a plugin: name="_action" value="open:<name>" or "open:<name>:<query string>")
      if (!/^[a-z][a-z0-9-]*$/.test(sectionId ?? '')) {
        ctx.fail(400);
      }
      const query = new URLSearchParams(action.slice(`open:${sectionId}:`.length)).toString();
      ctx.redirect(`${back}/${sectionId}${query ? `?${query}` : ''}`);
      break;
    }
    case 'file':
      ctx.redirect(`/${kind}/${id}/edit/files/${encodeURIComponent(arg)}?section=${encodeURIComponent(sectionId)}`);
      break;
    case 'filedel': {
      if (!confirmed(form)) {
        return ctx.c.uiConfirm({
          title: t('ng:submission.sections.upload.delete.confirm.title'),
          message: t('ng:submission.sections.upload.delete.confirm.info'),
          action: back,
          fields: { _action: action },
          confirm: t('ng:submission.sections.upload.delete.confirm.submit'),
          cancel: `${back}${anchor(sectionId)}`,
        });
      }
      await deleteFile(ctx, env, kind, id, sectionId, arg);
      ctx.redirect(`${back}${anchor(sectionId)}`);
      break;
    }
    case 'vocab':
      ctx.redirect(`/${kind}/${id}/edit/vocabulary?section=${encodeURIComponent(sectionId)}&field=${encodeURIComponent(arg)}`);
      break;
    case 'rel':
      ctx.redirect(`/${kind}/${id}/edit/lookup?section=${encodeURIComponent(sectionId)}&field=${encodeURIComponent(arg)}`);
      break;
    case 'relremove': {
      if (!/^\d+$/.test(sectionId ?? '')) {
        ctx.fail(400);
      }
      const r = await ctx.api.del(`/api/core/relationships/${sectionId}`);
      ctx.flash(r.ok ? t('subm.relation.removed') : r.error.formMessage(t), r.ok ? 'success' : 'error');
      ctx.redirect(back);
      break;
    }
    case 'cc': {
      const params = new URLSearchParams();
      for (const [k, v] of form) {
        if (k.startsWith(`cc.${sectionId}.`) && !k.endsWith('.link') && !k.endsWith('.accepted') && v) {
          params.append(k, v);
        }
      }
      ctx.redirect(`${back}?${params}${anchor(sectionId)}`);
      break;
    }
    case 'opfrefresh': {
      // SectionOpfPoliciesComponent.refresh(): remove "retrievalTime" so DSpace asks again
      const r = await patchSubmission(ctx.api, kind, id, [{ op: 'remove', path: `/sections/${sectionId}/retrievalTime` }]);
      if (!r.ok) {
        ctx.flash(r.error.formMessage(t), 'error');
      }
      ctx.redirect(`${back}${anchor(sectionId)}`);
      break;
    }
    case 'addsection': {
      const add = form.get('_add');
      ctx.redirect(`${back}?add=${encodeURIComponent(add ?? '')}${anchor(add)}`);
      break;
    }
    case 'grp':
      // a row of a group moved or removed: done with the save above
      ctx.redirect(`${back}?errors=1${anchor(sectionId)}`);
      break;
    case 'removesection': {
      const r = await patchSubmission(ctx.api, kind, id, [{ op: 'remove', path: `/sections/${sectionId}` }]);
      if (!r.ok) {
        ctx.flash(r.error.formMessage(t), 'error');
      }
      ctx.redirect(back);
      break;
    }
    default:
      ctx.redirect(back);
  }
  return null;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' });
  res.end(JSON.stringify(body));
}

/**
 * The autosave post (autosave.js): the same form as the buttons post, saved
 * the same way (saveForm), answered with JSON instead of a redirect:
 *   200 { saved: did a PATCH go out, warnings: [texts] (values not saved) }
 *   422 / 502 { error, level, detail }: the PATCH failed (Angular's notification texts)
 *   403 { error }: not logged in
 * Files are not uploaded and no button action is done. Angular shows no
 * notification after a successful autosave (SaveSubmissionFormSuccessAction
 * with showNotifications false), so the answer carries no success text.
 * Other failures (form token, submission not found) answer with the error page.
 */
export async function handleAutosavePost(ctx, res, kind, id) {
  const { t } = ctx;
  if (!ctx.session) {
    sendJson(res, 403, { error: t('ng:submission.sections.general.save_error_notice'), level: 'error' });
    return;
  }
  const { form } = await readPost(ctx);
  const { env, ops, failed } = await saveForm(ctx, kind, id, form, { background: true });
  if (failed) {
    const failure = saveFailure(t, failed);
    sendJson(res, failure.level === 'warning' ? 422 : 502, { error: failure.text, level: failure.level, detail: failure.detail });
    return;
  }
  sendJson(res, 200, { saved: ops.length > 0, warnings: env.warnings });
}

/** Deletes a file of the upload section (SectionUploadFileComponent.deleteFile). */
export async function deleteFile(ctx, env, kind, id, sectionId, uuid) {
  const { t } = ctx;
  const files = env.data?.[sectionId]?.files ?? [];
  const index = files.findIndex((f) => f.uuid === uuid);
  if (index < 0) {
    ctx.flash(t('api.error.404'), 'error');
    return;
  }
  const ops = [{ op: 'remove', path: `/sections/${sectionId}/files/${index}` }];
  if (env.data?.[sectionId]?.primary === uuid) {
    ops.push({ op: 'remove', path: `/sections/${sectionId}/primary` });
  }
  const r = await patchSubmission(ctx.api, kind, id, ops);
  ctx.flash(r.ok ? t('subm.file.deleted') : r.error.formMessage(t), r.ok ? 'success' : 'error');
}

export { SCOPE };
