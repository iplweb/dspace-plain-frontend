// Editing a bitstream (dspace-angular bitstream-page/edit-bitstream-page and
// replace-bitstream-page), with the same REST calls:
//
//   /bitstreams/<id>/edit      name, description, primary file, audio/video
//                              fields, format, IIIF fields (when the item has
//                              dspace.iiif.enabled and the file is an image)
//     metadata       PATCH /api/core/bitstreams/<id> (fast-json-patch of the first values, as DSOChangeAnalyzer)
//     primary        POST/PUT/DELETE <bundle>/primaryBitstream (uri-list: the bitstream)
//     format         PUT /api/core/bitstreams/<id>/format (uri-list: the format)
//   /bitstreams/<id>/replace   PUT /api/core/bitstreams/<id>/content?replaceName=<bool> (multipart "file")
//   /bitstreams/<id>/authorizations   resource policies (plugins/resource-policies)

import { list, meta } from '../../src/core/api.mjs';
import { objectFeatures } from '../../src/core/authz.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../src/layout/util.mjs';
import { formatBytes } from '../../src/ui/index.mjs';
import { failure, nameOf, purgePages } from '../edit-item/common.mjs';
import { useEditMessages } from '../edit-item/i18n.mjs';

const IIIF = {
  iiifLabel: 'iiif.label', iiifToc: 'iiif.toc', iiifWidth: 'iiif.image.width', iiifHeight: 'iiif.image.height',
};
const MEDIA_TYPES = ['neither', 'audio', 'video', 'audio+video'];
const OWN_PAGES = /^\/bitstreams\/[0-9a-f-]{36}\/(edit|replace|authorizations)(\/|$)/i;
const FORMATS_TTL_MS = 10 * 60 * 1000;

const messages = {
  en: {
    'bitstream.edit.size': 'Size',
    'bitstream.edit.item': 'Item',
  },
  pl: {
    'bitstream.edit.size': 'Rozmiar',
    'bitstream.edit.item': 'Pozycja',
  },
};

/**
 * Angular's formToBitstream + DSOChangeAnalyzer: the JSON Patch that sets the
 * first value of each field (fast-json-patch compare of the metadata):
 * replace /metadata/<f>/0/value, add /metadata/<f> [{value…}], remove /metadata/<f>.
 * values: { field: string | '' } ('' removes the field; undefined leaves it).
 */
export function firstValueOperations(metadata, values) {
  const ops = [];
  for (const [field, value] of Object.entries(values)) {
    if (value === undefined) {
      continue;
    }
    const current = metadata?.[field] ?? [];
    if (value === '' || value === null) {
      if (current.length) {
        ops.push({ op: 'remove', path: `/metadata/${field}` });
      }
    } else if (!current.length) {
      ops.push({ op: 'add', path: `/metadata/${field}`, value: [{ value, language: null, authority: null, confidence: -1, place: 0 }] });
    } else if (current[0].value !== value) {
      ops.push({ op: 'replace', path: `/metadata/${field}/0/value`, value });
    }
  }
  return ops;
}

/** Is the bitstream shown in the IIIF viewer (edit-bitstream-page getIiifStatus)? */
export function isIiif(item, bundle, format) {
  return Boolean(format?.mimetype?.includes('image/'))
    && !/OTHERCONTENT|THUMBNAIL|LICENSE/.test(bundle?.name ?? '')
    && /true|yes/i.test(meta(item, 'dspace.iiif.enabled'));
}

async function loadBitstream(ctx) {
  ctx.requireLogin();
  const id = ctx.params.id;
  if (!isUuid(id)) {
    ctx.fail(404);
  }
  const [found, can] = await Promise.all([
    ctx.api.get(`/api/core/bitstreams/${id}?embed=format&embed=bundle/item&embed=bundle/primaryBitstream`),
    objectFeatures(ctx.api, 'core.bitstreams', id, ['canManagePolicies', 'canReplaceBitstreamAdmin']),
  ]);
  if (found.status === 401 || found.status === 403) {
    ctx.fail(403);
  }
  if (!found.ok || !found.body) {
    ctx.fail(404);
  }
  const bitstream = found.body;
  const bundle = bitstream._embedded?.bundle ?? null;
  const item = bundle?._embedded?.item ?? null;
  return {
    bitstream, bundle, item, can, format: bitstream._embedded?.format ?? null, primary: bundle?._embedded?.primaryBitstream ?? null,
  };
}

function crumbs(ctx, item, bitstream, extra) {
  return ctx.c.breadcrumbs([
    ...(item ? [{ href: dsoUrl(item), label: nameOf(item) }, { href: `/items/${item.uuid}/edit/bitstreams`, label: ctx.t('ng:item.edit.head') }] : []),
    { label: extra ?? bitstream.name },
  ]);
}

function createFormats(config) {
  let cached = null;
  let at = 0;
  return async function formats(ctx) {
    if (!cached || Date.now() - at > FORMATS_TTL_MS) {
      const r = await ctx.publicApi.get('/api/core/bitstreamformats?size=1000');
      if (r.ok) {
        cached = list(r.body, 'bitstreamformats');
        at = Date.now();
      }
    }
    void config;
    return cached ?? [];
  };
}

function editForm(ctx, loaded, formats, { values, error }) {
  const { t } = ctx;
  const { bitstream, item, bundle, format, can } = loaded;
  const iiif = isIiif(item, bundle, format);
  const v = (name, fallback) => (values?.[name] ?? fallback);
  const mediaType = v('mediaType', meta(bitstream, 'dc.type') || 'neither');
  const selected = String(v('selectedFormat', format?.id ?? ''));
  const label = (key) => t(`ng:bitstream.edit.form.${key}.label`);
  const hint = (key) => raw(t(`ng:bitstream.edit.form.${key}.hint`));
  return ctx.c.uiForm({
    action: ctx.url.pathname + ctx.url.search,
    error,
    class: 'edit-bitstream',
    body: html`${ctx.c.uiText({ name: 'fileName', label: label('fileName'), hint: hint('fileName'), value: v('fileName', bitstream.name), required: true })}
${ctx.c.uiCheckbox({ name: 'primaryBitstream', label: label('primaryBitstream'), checked: v('primaryBitstream', loaded.primary?.uuid === bitstream.uuid) })}
${ctx.c.uiTextarea({ name: 'description', label: label('description'), hint: hint('description'), value: v('description', meta(bitstream, 'dc.description')) })}
${ctx.c.uiSelect({
    name: 'mediaType', label: label('mediaType'), hint: hint('mediaType'), value: mediaType,
    options: MEDIA_TYPES.map((m) => [m, t(`ng:bitstream.edit.form.mediaType.option.${m === 'audio+video' ? 'audio-video' : m}`)]),
    attrs: { 'data-media-type': true },
  })}
<div data-media="audio">${ctx.c.uiTextarea({ name: 'audioTranscript', label: label('audioTranscript'), hint: hint('audioTranscript'), rows: 6, value: v('audioTranscript', meta(bitstream, 'dspace.bitstream.transcript')) })}</div>
<div data-media="video">${ctx.c.uiTextarea({ name: 'videoDescription', label: label('videoDescription'), hint: hint('videoDescription'), rows: 6, value: v('videoDescription', meta(bitstream, 'dspace.bitstream.textalternative')) })}</div>
${iiif ? Object.entries(IIIF).map(([name, field]) => ctx.c.uiText({ name, label: label(name), hint: hint(name), value: v(name, meta(bitstream, field)) })) : ''}
${ctx.c.uiSelect({
    name: 'selectedFormat', label: label('selectedFormat'), hint: hint('selectedFormat'), value: selected,
    options: formats.map((f) => [String(f.id), f.supportLevel === 'UNKNOWN' ? t('ng:bitstream.edit.form.selectedFormat.unknown') : f.shortDescription]),
  })}
<div data-new-format>${ctx.c.uiText({ name: 'newFormat', label: label('newFormat'), hint: hint('newFormat'), value: v('newFormat', meta(bitstream, 'dc.format')) })}</div>
<p><a href="/bitstreams/${bitstream.uuid}/authorizations">${t('ng:bitstream.edit.authorizations.link')}</a></p>
${can.has('canReplaceBitstreamAdmin') ? html`<p><a href="/bitstreams/${bitstream.uuid}/replace">${t('ng:bitstream.edit.replace.link')}</a></p>` : ''}`,
    submit: t('ng:form.save'),
    cancel: backHref(ctx, loaded),
  });
}

function backHref(ctx, { item }) {
  const itemId = ctx.query.get('itemId');
  if (isUuid(itemId)) {
    return `/items/${itemId}/edit/bitstreams`;
  }
  return item ? `/items/${item.uuid}/edit/bitstreams` : '/';
}

const SCRIPT = `(() => {
  const form = document.querySelector('form.edit-bitstream');
  if (!form) return;
  const media = form.querySelector('[data-media-type]');
  const format = form.querySelector('[name="selectedFormat"]');
  const update = () => {
    const m = media.value;
    form.querySelector('[data-media="audio"]').hidden = !(m === 'audio' || m === 'audio+video');
    form.querySelector('[data-media="video"]').hidden = !(m === 'video' || m === 'audio+video');
    const box = form.querySelector('[data-new-format]');
    box.hidden = !format.selectedOptions[0] || !format.selectedOptions[0].hasAttribute('data-unknown');
  };
  media.addEventListener('change', update);
  format.addEventListener('change', update);
  update();
})();`;

export default {
  name: 'edit-bitstream',
  setup(app) {
    useEditMessages(app);
    app.messages(messages);
    const formats = createFormats(app.config);

    // plugins/bitstreams serves GET /bitstreams/* as a raw endpoint (downloads),
    // and endpoints are matched before pages: let this plugin's pages through.
    // INTEGRATOR: better done in plugins/bitstreams (or core: routes first).
    const findEndpoint = app.findEndpoint.bind(app);
    app.findEndpoint = (method, pathname) => (OWN_PAGES.test(pathname) ? null : findEndpoint(method, pathname));

    async function editPage(ctx, loaded, { values, error, status } = {}) {
      const { t } = ctx;
      const { bitstream, item } = loaded;
      const list_ = await formats(ctx);
      const unknownIds = list_.filter((f) => f.supportLevel === 'UNKNOWN').map((f) => String(f.id));
      // mark the "unknown" options so the page script can show "Describe new format"
      const form = String(editForm(ctx, loaded, list_, { values, error }))
        .replace(/<option value="(\d+)"/g, (m, id) => (unknownIds.includes(id) ? `${m} data-unknown` : m));
      return {
        title: `${t('ng:bitstream.edit.title')}: ${bitstream.name}`,
        status,
        bodyClass: 'page-edit-bitstream',
        body: html`${crumbs(ctx, item, bitstream)}
<h1>${bitstream.name} <span class="muted">(${formatBytes(bitstream.sizeBytes ?? 0)})</span></h1>
${relatedAlert(ctx, bitstream)}
${item ? html`<p>${t('bitstream.edit.item')}: <a href="${dsoUrl(item)}">${nameOf(item)}</a></p>` : ''}
${raw(form)}
<script>${raw(SCRIPT)}</script>`,
      };
    }

    app.route('/bitstreams/:id/edit', async (ctx) => {
      const loaded = await loadBitstream(ctx);
      if (ctx.req.method !== 'POST') {
        return editPage(ctx, loaded);
      }
      const { t } = ctx;
      const form = await ctx.readForm();
      const values = Object.fromEntries(['fileName', 'description', 'mediaType', 'audioTranscript', 'videoDescription',
        'selectedFormat', 'newFormat', ...Object.keys(IIIF)].map((k) => [k, (form.get(k) ?? '').trim()]));
      values.primaryBitstream = form.get('primaryBitstream') === 'on';
      if (!values.fileName) {
        return editPage(ctx, loaded, { values, error: `${t('ng:bitstream.edit.form.fileName.label')}: ${t('ui.error.required')}`, status: 422 });
      }
      const { bitstream, bundle, item, format } = loaded;
      const media = MEDIA_TYPES.includes(values.mediaType) ? values.mediaType : 'neither';
      const changes = {
        'dc.title': values.fileName,
        'dc.description': values.description,
        'dc.type': media === 'neither' ? '' : media,
        'dspace.bitstream.transcript': values.audioTranscript,
        'dspace.bitstream.textalternative': values.videoDescription,
        // Angular sets dc.format only when the field is not empty
        'dc.format': values.newFormat ? values.newFormat : undefined,
      };
      if (isIiif(item, bundle, format)) {
        for (const [name, field] of Object.entries(IIIF)) {
          changes[field] = values[name];
        }
      }
      const errors = [];
      const ops = firstValueOperations(bitstream.metadata, changes);
      if (ops.length) {
        const r = await ctx.api.patch(`/api/core/bitstreams/${bitstream.uuid}`, ops);
        if (!r.ok) {
          errors.push(failure(ctx, r, 'ng:bitstream.edit.notifications.error.title'));
        }
      }
      // primary bitstream of the bundle (PrimaryBitstreamService)
      const isPrimary = loaded.primary?.uuid === bitstream.uuid;
      if (bundle && values.primaryBitstream !== isPrimary) {
        const href = `/api/core/bundles/${bundle.uuid}/primaryBitstream`;
        const uri = ctx.api.objectUri(`/core/bitstreams/${bitstream.uuid}`);
        let r;
        if (isPrimary) {
          r = await ctx.api.del(href);
        } else if (loaded.primary) {
          r = await ctx.api.uriList('PUT', href, uri);
        } else {
          r = await ctx.api.uriList('POST', href, uri);
        }
        if (!r.ok) {
          errors.push(failure(ctx, r, 'ng:bitstream.edit.notifications.error.primaryBitstream.title'));
        }
      }
      if (/^\d+$/.test(values.selectedFormat) && values.selectedFormat !== String(format?.id ?? '')) {
        const r = await ctx.api.uriList('PUT', `/api/core/bitstreams/${bitstream.uuid}/format`,
          ctx.api.objectUri(`/core/bitstreamformats/${values.selectedFormat}`));
        if (!r.ok) {
          errors.push(failure(ctx, r, 'ng:bitstream.edit.notifications.error.format.title'));
        }
      }
      if (item) {
        purgePages(ctx, item.uuid);
      }
      if (errors.length) {
        return editPage(ctx, await loadBitstream(ctx), { values, error: errors.join(' '), status: 422 });
      }
      ctx.flash(t('ng:bitstream.edit.notifications.saved.content'), 'success');
      ctx.redirect(backHref(ctx, loaded));
      return null;
    }, { methods: ['POST'], cache: false });

    app.route('/bitstreams/:id/replace', async (ctx) => {
      const loaded = await loadBitstream(ctx);
      if (!loaded.can.has('canReplaceBitstreamAdmin')) {
        ctx.fail(403);
      }
      const { t } = ctx;
      const { bitstream, item } = loaded;
      if (ctx.req.method === 'POST') {
        let replaceName = false;
        let result = null;
        for await (const part of ctx.readMultipart()) {
          if (part.filename === undefined) {
            if (part.name === 'replaceName') {
              replaceName = part.value === 'on';
            }
            continue;
          }
          if (!part.filename || result) {
            await part.skip(); // an empty file input, or a second file
            continue;
          }
          result = await ctx.api.upload(`/api/core/bitstreams/${bitstream.uuid}/content?replaceName=${replaceName}`, [
            { name: 'file', filename: part.filename, type: part.type, stream: part.stream },
          ], { method: 'PUT' });
        }
        if (!result?.ok || !result.body?.uuid) {
          ctx.flash(result ? failure(ctx, result, 'ng:bitstream.replace.page.upload.failed') : t('ng:bitstream.replace.page.upload.failed'), 'error');
          ctx.redirect(ctx.url.pathname);
        }
        if (item) {
          purgePages(ctx, item.uuid);
        }
        ctx.flash(t('ng:bitstream.replace.page.upload.success'), 'success');
        ctx.redirect(`/bitstreams/${result.body.uuid}/edit`);
      }
      const size = formatBytes(bitstream.sizeBytes ?? 0);
      return {
        title: t('ng:bitstream.replace.page.title'),
        bodyClass: 'page-edit-bitstream',
        body: html`${crumbs(ctx, item, bitstream, t('ng:bitstream.replace.page.breadcrumbs'))}
<h1>${t('ng:bitstream.replace.page.header', { fileName: bitstream.name, fileSize: size })}</h1>
<p>${t('ng:bitstream.replace.page.content', { fileName: bitstream.name })}</p>
${ctx.c.uiForm({
    upload: true,
    action: ctx.url.pathname,
    body: html`${ctx.c.uiFile({ name: 'file', label: t('ng:item.bitstreams.upload.drop-message'), required: true, maxBytes: ctx.limits.fileBytes })}
${ctx.c.uiCheckbox({ name: 'replaceName', label: t('ng:bitstream.replace.page.replace-name'), checked: true, hint: t('ng:bitstream.replace.page.replace-name-hint') })}
<p class="muted">${t('ng:bitstream.replace.page.disclaimer')}</p>`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="/bitstreams/${bitstream.uuid}/edit">← ${t('ng:bitstream.replace.page.button.return')}</a>
<button type="submit" class="button danger">${t('ng:bitstream.replace.page.button.save')}</button></div>`,
  })}`,
      };
    }, { methods: ['POST'], cache: false });
  },
};

/** edit-bitstream-page-alerts: links to the file this one replaced / was replaced by. */
function relatedAlert(ctx, bitstream) {
  const sections = [];
  for (const [field, key] of [['dspace.bitstream.isReplacementOf', 'isReplacementOf'], ['dspace.bitstream.isReplacedBy', 'isReplacedBy']]) {
    const values = bitstream.metadata?.[field] ?? [];
    if (values.length) {
      sections.push(html`<li><span>${ctx.t(`ng:bitstream.related.${key}`)}</span>: ${values.map((v, i) => html`${i ? ', ' : ''}${isUuid(v.authority) ? html`<a href="/bitstreams/${v.authority}/edit">${v.value}</a>` : v.value}`)}</li>`);
    }
  }
  return sections.length ? html`<div class="ui-alert" role="alert"><ul class="plain">${sections}</ul></div>` : '';
}
