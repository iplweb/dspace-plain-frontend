// Files: everything that comes from the REST API as bytes goes through this
// server, so pages work wherever the visitor is (the backend may be reachable
// only from here).
//
//   /bitstreams/<id>/download    file download (Angular's URL); a restricted
//                                file shows a page with "request a copy"
//   /bitstreams/<id>/content     inline content (thumbnails, logos)
//   /bitstream/handle/<prefix>/<suffix>/<filename>?sequence=N   DSpace 6 URLs
//   /bitstream/<prefix>/<suffix>/<sequence>/<filename>          DSpace 6 URLs
//   /items/<id>/request-a-copy   form to ask the author for a restricted file
//   /sitemap*, /opensearch/*     passed to the backend (sitemaps, RSS/Atom)

import { meta } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../src/layout/util.mjs';
import { localContent, proxy, readForm, sendJson, sendPage } from '../common/rest.mjs';
import { isPrefetch } from '../instant/rules.mjs';

const MESSAGES = {
  en: {
    'bs.restricted': 'Restricted file', 'bs.restricted.text': 'You do not have access to this file.',
    'bs.request': 'Request a copy', 'bs.login': 'Log in to download',
    'rc.title': 'Request a copy of the file',
    'rc.intro': 'Enter the following information to request a copy of the file from the author or the repository.',
    'rc.item': 'Requesting a copy of the item: {title}', 'rc.files': 'Files',
    'rc.file': 'Only the requested file ({name})', 'rc.all': 'All files (of this item) in restricted access',
    'rc.name': 'Name', 'rc.email': 'E-mail', 'rc.email.hint': 'The file will be sent to this address.',
    'rc.message': 'Message', 'rc.send': 'Request copy', 'rc.cancel': 'Back',
    'rc.sent': 'The item request has been submitted.', 'rc.failed': 'The request could not be sent: {message}',
    'rc.required': 'Please fill in your name and a valid e-mail address.',
  },
  pl: {
    'bs.restricted': 'Plik z ograniczonym dostępem', 'bs.restricted.text': 'Nie masz dostępu do tego pliku.',
    'bs.request': 'Poproś o kopię', 'bs.login': 'Zaloguj się, aby pobrać',
    'rc.title': 'Prośba o kopię pliku',
    'rc.intro': 'Wpisz poniższe informacje, aby poprosić autora lub repozytorium o kopię pliku.',
    'rc.item': 'Prośba o kopię pozycji: {title}', 'rc.files': 'Pliki',
    'rc.file': 'Tylko wskazany plik ({name})', 'rc.all': 'Wszystkie pliki tej pozycji z ograniczonym dostępem',
    'rc.name': 'Imię i nazwisko', 'rc.email': 'E-mail', 'rc.email.hint': 'Na ten adres zostanie wysłany plik.',
    'rc.message': 'Wiadomość', 'rc.send': 'Poproś o kopię', 'rc.cancel': 'Wróć',
    'rc.sent': 'Prośba została wysłana.', 'rc.failed': 'Nie udało się wysłać prośby: {message}',
    'rc.required': 'Wpisz imię i nazwisko oraz poprawny adres e-mail.',
  },
};

async function canRequestCopy(ctx, bitstreamId) {
  const uri = ctx.api.objectUri(`/core/bitstreams/${bitstreamId}`);
  const r = await ctx.api.get(`/api/authz/authorizations/search/object?uri=${encodeURIComponent(uri)}&feature=canRequestACopy`);
  return (r.body?.page?.totalElements ?? 0) > 0;
}

async function restrictedPage(ctx, res, id, status) {
  const { t } = ctx;
  const found = await ctx.api.get(`/api/core/bitstreams/${id}?embed=bundle%2Fitem`);
  if (!found.ok) {
    await sendPage(ctx, res, 404, ctx.c.errorPage(404));
    return;
  }
  const bitstream = found.body;
  const item = bitstream._embedded?.bundle?._embedded?.item;
  const request = item && await canRequestCopy(ctx, id);
  await sendPage(ctx, res, status, {
    title: t('bs.restricted'),
    body: html`${item ? ctx.c.breadcrumbs([{ href: dsoUrl(item), label: meta(item, 'dc.title') || item.name }, { label: bitstream.name }]) : ''}
<h1>${t('bs.restricted')}</h1>
<p>${t('bs.restricted.text')}</p>
<p><strong>${bitstream.name}</strong></p>
<p>${request ? html`<a class="button" href="/items/${item.uuid}/request-a-copy?bitstream=${id}">${t('bs.request')}</a> ` : ''}
${ctx.config.loginUrl ? html`<a class="button secondary" href="${ctx.config.loginUrl}">${t('bs.login')}</a>` : ''}</p>`,
  });
}

function requestForm(ctx, item, bitstream, { values = {}, error = '' } = {}) {
  const { t } = ctx;
  const title = meta(item, 'dc.title') || item.name;
  return {
    title: t('rc.title'),
    body: html`${ctx.c.breadcrumbs([{ href: dsoUrl(item), label: title }, { label: t('rc.title') }])}
<h1>${t('rc.title')}</h1>
<p>${t('rc.intro')}</p>
<p>${t('rc.item', { title })}</p>
${error ? html`<p class="notice">${error}</p>` : ''}
<form class="stacked-form" method="post" action="/_plain/request-a-copy">
<input type="hidden" name="item" value="${item.uuid}">
<input type="hidden" name="bitstream" value="${bitstream?.uuid ?? ''}">
<label>${t('rc.name')} <input name="name" required value="${values.name ?? ''}" autocomplete="name"></label>
<label>${t('rc.email')} <input name="email" type="email" required value="${values.email ?? ''}" autocomplete="email">
<small class="muted">${t('rc.email.hint')}</small></label>
<fieldset><legend>${t('rc.files')}</legend>
${bitstream ? html`<label class="inline"><input type="radio" name="allfiles" value="false"${values.allfiles === 'true' ? '' : ' checked'}> ${t('rc.file', { name: bitstream.name })}</label>` : ''}
<label class="inline"><input type="radio" name="allfiles" value="true"${bitstream && values.allfiles !== 'true' ? '' : ' checked'}> ${t('rc.all')}</label>
</fieldset>
<label>${t('rc.message')} <textarea name="message" rows="5">${values.message ?? ''}</textarea></label>
<p><button type="submit">${t('rc.send')}</button> <a class="button secondary" href="${dsoUrl(item)}">${t('rc.cancel')}</a></p>
</form>`,
  };
}

async function loadRequestTarget(ctx, itemId, bitstreamId) {
  if (!isUuid(itemId) || (bitstreamId && !isUuid(bitstreamId))) {
    return null;
  }
  const [item, bitstream] = await Promise.all([
    ctx.api.get(`/api/core/items/${itemId}`),
    bitstreamId ? ctx.api.get(`/api/core/bitstreams/${bitstreamId}`) : null,
  ]);
  if (!item.ok) {
    return null;
  }
  return { item: item.body, bitstream: bitstream?.ok ? bitstream.body : null };
}

export default {
  name: 'bitstreams',
  setup(app) {
    app.messages(MESSAGES);
    const rest = app.config.rest;

    // thumbnails and logos: through this server
    app.component('thumbnail', (ctx, dso, options, next) => {
      const href = dso?._embedded?.thumbnail?._links?.content?.href;
      if (!href) {
        return next(ctx, dso, options);
      }
      const copy = { ...dso, _embedded: { ...dso._embedded, thumbnail: { ...dso._embedded.thumbnail, _links: { content: { href: localContent(href) } } } } };
      return next(ctx, copy, options);
    });

    app.component('contentUrl', (ctx, href) => localContent(href));

    const files = async (req, res, ctx) => {
      const m = /^\/bitstreams\/([0-9a-f-]{36})(?:\/(download|content))?\/?$/i.exec(ctx.url.pathname);
      if (!m) {
        await sendPage(ctx, res, 404, ctx.c.errorPage(404));
        return;
      }
      const [, id, kind] = m;
      if (kind && isPrefetch(req)) {
        // DSpace counts every file it hands out: a download loaded ahead by
        // the browser (and maybe never opened) must not be one
        res.writeHead(503, { 'Cache-Control': 'no-store', 'Retry-After': '0' });
        res.end();
        return;
      }
      if (!kind) {
        res.writeHead(301, { Location: `/bitstreams/${id}/download` });
        res.end();
        return;
      }
      const target = `${rest}/api/core/bitstreams/${id}/content`;
      if (kind === 'content') {
        await proxy(req, res, target, {
          intercept: [401, 403, 404],
          onError: (status) => {
            res.writeHead(status === 404 ? 404 : 403, { 'Content-Type': 'text/plain' });
            res.end();
          },
        });
        return;
      }
      // Matomo's visitor id, added to download links by plugins/cookies once the
      // visitor accepted Matomo; passed on as Angular's bitstream download page
      // does, so DSpace's Matomo listener (trackerId) links the download to the visit
      const trackerId = ctx.query.get('trackerId');
      await proxy(req, res, /^[0-9a-f]{16}$/.test(trackerId ?? '') ? `${target}?trackerId=${trackerId}` : target, {
        intercept: [401, 403, 404],
        onError: (status) => (status === 404
          ? sendPage(ctx, res, 404, ctx.c.errorPage(404))
          : restrictedPage(ctx, res, id, 403)),
      });
    };
    app.endpoint('GET', '/bitstreams/*', files);
    app.endpoint('HEAD', '/bitstreams/*', files);

    // DSpace 6 file URLs
    app.endpoint('GET', '/bitstream/*', async (req, res, ctx) => {
      const parts = ctx.url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      let prefix;
      let suffix;
      let sequence = ctx.query.get('sequence') ?? ctx.query.get('sequenceId');
      let filename;
      if (parts[1] === 'handle') {
        [, , prefix, suffix, filename] = parts;
      } else {
        [, prefix, suffix, sequence, filename] = parts;
      }
      const params = new URLSearchParams({ handle: `${prefix}/${suffix}` });
      if (sequence) {
        params.set('sequence', sequence);
      }
      if (filename) {
        params.set('filename', filename);
      }
      const found = prefix && suffix ? await ctx.api.get(`/api/core/bitstreams/search/byItemHandle?${params}`) : null;
      if (!found?.ok || !found.body?.uuid) {
        await sendPage(ctx, res, 404, ctx.c.errorPage(404));
        return;
      }
      res.writeHead(301, { Location: `/bitstreams/${found.body.uuid}/download` });
      res.end();
    });

    // sitemaps and OpenSearch (RSS/Atom) of the backend
    app.endpoint('GET', '/sitemap*', (req, res, ctx) => proxy(req, res, `${rest}/sitemaps${ctx.url.pathname}`));
    app.endpoint('GET', '/opensearch/*', (req, res, ctx) => proxy(req, res, `${rest}${ctx.url.pathname}${ctx.url.search}`));

    // request a copy of a restricted file
    app.route('/items/:id/request-a-copy', async (ctx) => {
      const target = await loadRequestTarget(ctx, ctx.params.id, ctx.query.get('bitstream'));
      if (!target) {
        ctx.fail(404);
      }
      return { ...requestForm(ctx, target.item, target.bitstream), cacheable: false, head: html`<meta name="robots" content="noindex">` };
    }, { cache: false });

    app.endpoint('POST', '/_plain/request-a-copy', async (req, res, ctx) => {
      const { t } = ctx;
      ctx.checkOrigin(); // DSpace e-mails the request: not from a form on another site
      let form;
      try {
        form = await readForm(req);
      } catch (error) {
        if (!(error instanceof RangeError)) {
          throw error;
        }
        res.writeHead(413).end();
        return;
      }
      const values = Object.fromEntries(form);
      const target = await loadRequestTarget(ctx, values.item, values.bitstream);
      if (!target) {
        await sendPage(ctx, res, 404, ctx.c.errorPage(404));
        return;
      }
      if (!values.name?.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(values.email ?? '')) {
        await sendPage(ctx, res, 400, requestForm(ctx, target.item, target.bitstream, { values, error: t('rc.required') }));
        return;
      }
      const answer = await sendJson(ctx, req, 'POST', '/api/tools/itemrequests', {
        itemId: target.item.uuid,
        bitstreamId: target.bitstream?.uuid ?? null,
        allfiles: values.allfiles === 'true',
        requestEmail: values.email,
        requestName: values.name,
        requestMessage: values.message ?? '',
      });
      if (!answer.ok) {
        const message = answer.body?.message ?? `HTTP ${answer.status}`;
        await sendPage(ctx, res, 400, requestForm(ctx, target.item, target.bitstream, { values, error: t('rc.failed', { message }) }));
        return;
      }
      await sendPage(ctx, res, 200, {
        title: t('rc.title'),
        body: html`<h1>${t('rc.title')}</h1><p class="notice ok">${t('rc.sent')}</p>
<p><a class="button" href="${dsoUrl(target.item)}">${t('rc.cancel')}</a></p>`,
      });
    });
  },
};

