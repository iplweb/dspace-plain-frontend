// New submissions from a PDF: GROBID reads the title, authors, DOI and more
// from the file into the submission form (GROBID_URL).
//
// An iplweb extra, not in dspace-angular 10.1 (DSpace 10.1 reads metadata only
// from bibliographic files — BibTeX, RIS, EndNote, CSV/TSV, PubMed XML — when
// a file is dropped on MyDSpace; a PDF gives an empty submission). Opt-in:
// PLUGINS=iplweb-grobid and GROBID_URL (docs/grobid.md); without GROBID_URL
// it does nothing but log a hint.
//
//   /submit/pdf[?entityType=…]               choose the collection (the submission plugin's chooser)
//   /submit/pdf?collection=<uuid>            upload the PDF; then, as dspace-angular for a new submission:
//       POST  /api/submission/workspaceitems?embed=item,sections,collection&owningCollection=<uuid>
//       POST  /api/submission/workspaceitems/<id>          multipart "file" (the upload section's uploader)
//       PATCH /api/submission/workspaceitems/<id>          add /sections/<form>/<metadata> (only fields of the form)
//     and opens /workspaceitems/<id>/edit with a summary of what was filled.
//   /workspaceitems/<id>/edit/pdf            "Fill from PDF" on a submission: fills only empty fields,
//                                            optionally adds the file (same upload and PATCH)
//
// Buttons: MyDSpace's "New submission" row (slot mydspace.new-submission) and
// the head of the submission form (slot submission.header; the button saves
// the form first, action open:pdf). The PDF goes to GROBID from memory, as
// "document.pdf" (grobid.mjs); the TEI answer is read without an XML library
// and without entity expansion (tei.mjs); the field mapping is in settings.mjs,
// the patch in fill.mjs (with plugins/submission's builders).

import { html } from '../../../src/core/html.mjs';
import { formatBytes } from '../../../src/ui/index.mjs';
import { editUrl, loadEnv, mydspaceUrl, saveFailure } from '../../../plugins/submission/edit.mjs';
import {
  createWorkspaceItem, patchSubmission, uploadFile,
} from '../../../plugins/submission/rest.mjs';
import { SECTION_TYPES } from '../../../plugins/submission/sections.mjs';
import { collectionChooser, entityLabel, submitCollections } from '../../../plugins/submission/start.mjs';
import { planFill } from './fill.mjs';
import { isAlive, looksLikePdf, processHeader } from './grobid.mjs';
import messages from './messages.mjs';
import { grobidSettings } from './settings.mjs';

const UUID = /^[0-9a-f-]{36}$/i;

/** The posted form: its fields and the one PDF (in memory, at most maxBytes; over it: HTTP 413). */
async function readPdfPost(ctx, settings) {
  const fields = new URLSearchParams();
  let file = null;
  const fileBytes = Math.min(ctx.limits.fileBytes, settings.maxBytes);
  for await (const part of ctx.readMultipart({ fileBytes })) {
    if (part.filename === undefined) {
      fields.append(part.name, part.value);
      continue;
    }
    if (part.name !== 'file' || !part.filename || file) {
      continue; // not read: the parser skips it
    }
    const chunks = [];
    for await (const chunk of part.stream) {
      chunks.push(chunk);
    }
    // the name as DSpace will show it: no path (old browsers send C:\…\name.pdf)
    file = { name: part.filename.split(/[\\/]/).pop() || 'document.pdf', data: Buffer.concat(chunks) };
  }
  return { fields, file };
}

/** An error text for the form, or null when the file can go to GROBID. */
function fileError(ctx, file) {
  if (!file || !file.data.length) {
    return ctx.t('grobid.error.nofile');
  }
  return looksLikePdf(file.data) ? null : ctx.t('grobid.error.notpdf');
}

/** "Title, Authors (3), Date" from the plan's entries. */
function fieldList(ctx, entries, { values = false } = {}) {
  return entries.map((e) => {
    if (values) {
      const shown = e.values.join('; ');
      return `${ctx.t(`grobid.key.${e.key}`)} (${shown.length > 80 ? `${shown.slice(0, 79)}…` : shown})`;
    }
    return e.count > 1 ? `${e.label} (${e.count})` : e.label;
  }).join(', ');
}

/**
 * Puts a header into the form sections of a workspace item (only empty fields)
 * with one PATCH, and flashes what was done.
 */
async function fill(ctx, settings, id, header) {
  const { t } = ctx;
  const env = await loadEnv(ctx, 'workspaceitems', id, { query: new URLSearchParams() });
  // optional form sections not shown yet are filled too (their data turns them on)
  const optional = env.optional.filter((s) => s.type === 'submission-form');
  await Promise.all(optional.map((s) => SECTION_TYPES['submission-form'].load(ctx, env, s)));
  const sections = [...env.sections, ...optional].filter((s) => s.type === 'submission-form' && s.parsed);
  const plan = planFill(sections, header, settings.fields, env.typeValues);
  if (plan.ops.length) {
    // PATCH /api/submission/workspaceitems/<id>?embed=item,sections,collection, as Angular saves a form section
    const r = await patchSubmission(ctx.api, 'workspaceitems', id, plan.ops);
    if (!r.ok) {
      const failure = saveFailure(t, r);
      ctx.flash(t('grobid.save-failed', { message: failure.detail ?? failure.text }), 'error');
      return plan;
    }
    ctx.flash(t('grobid.filled', { fields: fieldList(ctx, plan.filled) }), 'success');
  } else {
    ctx.flash(t('grobid.nothing'), 'warning');
  }
  if (plan.kept.length) {
    ctx.flash(t('grobid.kept', { fields: fieldList(ctx, plan.kept) }), 'info');
  }
  if (plan.invalid.length) {
    ctx.flash(t('grobid.invalid', { fields: fieldList(ctx, plan.invalid, { values: true }) }), 'warning');
  }
  if (plan.missing.length) {
    ctx.flash(t('grobid.missing', { fields: fieldList(ctx, plan.missing, { values: true }) }), 'info');
  }
  return plan;
}

/** Flash of the upload result (the submission plugin's texts, Angular's notifications). */
function flashUpload(ctx, name, r) {
  if (r.ok) {
    ctx.flash(`${ctx.t('ng:submission.sections.upload.upload-successful')}: ${name}`, 'success');
  } else {
    ctx.flash(`${ctx.t('ng:submission.sections.upload.upload-failed')}: ${name} — ${r.error.formMessage(ctx.t)}`, 'error');
  }
}

function uploadForm(ctx, settings, { action, error, extra, cancel }) {
  const { t } = ctx;
  const maxBytes = Math.min(ctx.limits.fileBytes, settings.maxBytes);
  return ctx.c.uiForm({
    action,
    upload: true,
    error,
    submit: t('grobid.submit'),
    cancel,
    body: html`${extra}
${ctx.c.uiFile({
    name: 'file', label: t('grobid.file'), required: true, accept: 'application/pdf,.pdf', maxBytes,
    hint: `${t('ui.file.max', { size: formatBytes(maxBytes) })} ${t('grobid.privacy')}`,
  })}`,
  });
}

export default {
  name: 'iplweb-grobid',
  setup(app) {
    const settings = { ...grobidSettings(process.env), ...app.config.grobid };
    for (const problem of settings.problems ?? []) {
      console.warn(`iplweb-grobid: ${problem}`);
    }
    if (!settings.url) {
      console.warn('iplweb-grobid: GROBID_URL is not set; "New submission from a PDF" stays hidden (docs/grobid.md)');
      return;
    }
    if (settings.startupCheck) {
      // non-blocking: plain starts whatever GROBID does
      isAlive(settings).then((r) => {
        if (!r.ok) {
          console.warn(`iplweb-grobid: GROBID at ${settings.url} does not answer (${r.status ? `HTTP ${r.status}` : r.reason}); reading PDFs fails until it does`);
        }
      }).catch((error) => console.error('iplweb-grobid: the GROBID check failed', error));
    }
    app.messages(messages);

    app.slot('mydspace.new-submission', (ctx) => html`<a class="button secondary" href="/submit/pdf">📄 ${ctx.t('grobid.new')}</a>`);
    app.slot('submission.header', (ctx, env) => (env.kind === 'workspaceitems' && !env.item?.inArchive
      ? html`<button type="submit" class="button small secondary" name="_action" value="open:pdf" formnovalidate>📄 ${ctx.t('grobid.fill')}</button>`
      : ''));

    // a new submission from a PDF
    app.route('/submit/pdf', async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const title = t('grobid.new');
      const crumbs = [{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { label: title }];
      const entityType = ctx.query.get('entityType') ?? '';
      const collection = ctx.query.get('collection') ?? '';
      if (!collection) {
        const query = (ctx.query.get('query') ?? '').trim();
        const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
        const list = await submitCollections(ctx, { entityType, query, page });
        return {
          title,
          body: html`${ctx.c.breadcrumbs(crumbs)}<h1>${title}</h1>
${entityType ? html`<p class="muted">${entityLabel(ctx, entityType)}</p>` : ''}
${collectionChooser(ctx, {
    subtitle: t('grobid.choose'),
    list,
    query,
    hidden: { entityType },
    target: (c) => html`<a href="/submit/pdf?collection=${c.uuid}${entityType ? `&entityType=${encodeURIComponent(entityType)}` : ''}">${c.name}</a>`,
  })}`,
          ui: true,
        };
      }
      if (!UUID.test(collection)) {
        ctx.fail(404);
      }
      const col = await ctx.api.get(`/api/core/collections/${collection}`);
      if (!col.ok) {
        ctx.fail(col.status === 404 ? 404 : 403);
      }
      const here = `/submit/pdf?collection=${collection}${entityType ? `&entityType=${encodeURIComponent(entityType)}` : ''}`;
      let error = null;
      let anyway = true;
      if (ctx.req.method === 'POST') {
        const { fields, file } = await readPdfPost(ctx, settings);
        anyway = fields.get('anyway') === '1';
        error = fileError(ctx, file);
        if (!error) {
          const result = await processHeader(settings, file.data);
          console.info(`iplweb-grobid: ${file.data.length} B, ${result.error ?? 'read'} in ${result.ms} ms`);
          if (result.error && !anyway) {
            error = `${t(`grobid.error.${result.error}`)} ${t('grobid.error.again')}`;
          } else {
            // POST /api/submission/workspaceitems?embed=…&owningCollection=<uuid>[&entityType=…] (Angular's createSubmission)
            const r = await createWorkspaceItem(ctx.api, { collection, entityType });
            if (!r.ok || !r.body?.id) {
              ctx.flash(t('ng:submission.general.cannot_submit'), 'error');
              ctx.redirect(here);
            }
            const id = String(r.body.id);
            // POST /api/submission/workspaceitems/<id>, multipart "file" (the upload section's uploader)
            flashUpload(ctx, file.name, await uploadFile(ctx.api, 'workspaceitems', id, { filename: file.name, type: 'application/pdf', data: file.data }));
            if (result.error) {
              ctx.flash(t(`grobid.error.${result.error}`), 'warning');
              ctx.flash(t('grobid.file-only'), 'info');
            } else {
              await fill(ctx, settings, id, result.header);
            }
            ctx.redirect(`${editUrl('workspaceitems', id)}?new=1`);
          }
        }
      }
      return {
        title,
        status: error ? 422 : 200,
        body: html`${ctx.c.breadcrumbs(crumbs)}<h1>${title}</h1>
<p>${t('grobid.collection')}: <strong>${col.body.name}</strong> (<a href="/submit/pdf${entityType ? `?entityType=${encodeURIComponent(entityType)}` : ''}">${t('subm.collection.change')}</a>)</p>
<p>${t('grobid.intro')}</p>
${uploadForm(ctx, settings, {
    action: here,
    error,
    cancel: mydspaceUrl(ctx),
    extra: ctx.c.uiCheckbox({ name: 'anyway', value: '1', label: t('grobid.anyway'), checked: anyway }),
  })}`,
        ui: true,
      };
    }, { methods: ['POST'], cache: false });

    // "Fill from PDF" on a submission
    app.route('/workspaceitems/:id/edit/pdf', async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const env = await loadEnv(ctx, 'workspaceitems', ctx.params.id, { query: new URLSearchParams() });
      const back = editUrl('workspaceitems', env.id);
      const upload = [...env.sections, ...env.optional].find((s) => s.type === 'upload' && !s.readOnly);
      let error = null;
      let addFile = Boolean(upload);
      if (ctx.req.method === 'POST') {
        const { fields, file } = await readPdfPost(ctx, settings);
        addFile = Boolean(upload) && fields.get('addfile') === '1';
        error = fileError(ctx, file);
        if (!error) {
          const result = await processHeader(settings, file.data);
          console.info(`iplweb-grobid: ${file.data.length} B, ${result.error ?? 'read'} in ${result.ms} ms`);
          if (result.error) {
            error = `${t(`grobid.error.${result.error}`)} ${t('grobid.error.again')}`;
          } else {
            if (addFile) {
              flashUpload(ctx, file.name, await uploadFile(ctx.api, 'workspaceitems', env.id, { filename: file.name, type: 'application/pdf', data: file.data }));
            }
            await fill(ctx, settings, env.id, result.header);
            ctx.redirect(back);
          }
        }
      }
      const title = t('grobid.fill.title');
      return {
        title,
        status: error ? 422 : 200,
        body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { href: back, label: t('ng:submission.edit.title') }, { label: title }])}
<h1>${title}</h1>
${env.item?.metadata?.['dc.title']?.[0]?.value ? html`<p><strong>${env.item.metadata['dc.title'][0].value}</strong></p>` : ''}
<p>${t('grobid.fill.intro')}</p>
${uploadForm(ctx, settings, {
    action: `${back}/pdf`,
    error,
    cancel: back,
    extra: upload ? ctx.c.uiCheckbox({ name: 'addfile', value: '1', label: t('grobid.addfile'), checked: addFile }) : '',
  })}`,
        ui: true,
      };
    }, { methods: ['POST'], cache: false });
  },
};
