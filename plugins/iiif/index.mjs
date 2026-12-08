// The IIIF viewer on item pages: Mirador in an iframe, as dspace-angular 10.1
// (item-page/mirador-viewer, src/mirador-viewer); needs make deps.
//
// Shown above the title of item pages without an entity page of their own
// (untyped, Publication, Dataset…) when the item's dspace.iiif.enabled is
// "true" and the backend's iiif.enabled is "true" — Angular's
// ItemComponent.iiifEnabled and MiradorViewerService.isIiifEnabled.
//
//   /iiif/mirador/index.html?manifest=<REST>/iiif/<uuid>/manifest
//       [&searchable=true][&query=…][&multi=true][&notMobile=true]
//       the Mirador page, at the address Angular's server gives its build
//   /iiif/mirador/mirador.js, config.js   Mirador's prebuilt bundle, its configuration
//
// Mirador (Apache-2.0) is not part of plain: `make deps` (npm ci in this
// directory) puts its prebuilt bundle into node_modules/mirador
// (install-mirador.mjs). Without it, with IIIF_VIEWER=links, and without
// JavaScript, the viewer's place shows a link to the IIIF manifest and the
// item's images instead. IIIF_VIEWER=off shows nothing.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { html } from '../../src/core/html.mjs';
import { cspHeaderName } from '../ops/csp.mjs';
import messages from './messages.mjs';
import {
  iiifBase, iiifImages, imageCount, isIiifEnabled, isIiifSearchEnabled, manifestUrl, miradorPolicy, typeHasViewer, viewerUrl,
} from './model.mjs';

const MIRADOR = new URL('./node_modules/mirador/', import.meta.url);
const VIEWERS = new Set(['mirador', 'links', 'off']);

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch (error) {
    if (error instanceof TypeError) {
      return null; // not an absolute URL
    }
    throw error;
  }
}

/** The manifest and the images, where the viewer cannot be shown. */
function links(ctx, manifest, images) {
  const { t } = ctx;
  return html`<div class="iiif-links" data-test="iiif-links">
<h2>${t('iiif-viewer.title')}</h2>
<p><a href="${manifest}" type="application/ld+json" data-test="iiif-manifest">${t('iiif-viewer.manifest')}</a>
<span class="muted">${t('iiif-viewer.manifest.hint')}</span></p>
${images.length ? html`<ul>${images.map((f) => html`<li><a href="/bitstreams/${f.uuid}/download">${f.name}</a></li>`)}</ul>` : ''}
</div>`;
}

export default {
  name: 'iiif',
  setup(app) {
    app.messages(messages);
    const viewer = VIEWERS.has(app.config.iiif?.viewer) ? app.config.iiif.viewer : 'mirador';
    if (viewer === 'off') {
      return;
    }
    const rest = app.config.publicRest;
    const mirador = viewer === 'mirador' && existsSync(fileURLToPath(new URL('./dist/mirador.min.js', MIRADOR)));
    app.pageScript('iiif-viewer', new URL('./viewer.js', import.meta.url));
    app.pageStyle('iiif-viewer', new URL('./iiif.css', import.meta.url));

    if (mirador) {
      // what Angular's webpack.mirador.config.ts puts into dist/iiif/mirador, at the same address
      app.asset('/iiif/mirador/mirador.js', new URL('./dist/mirador.min.js', MIRADOR));
      // the licence notices mirador.min.js points to ("see mirador.min.js.LICENSE.txt"), and Mirador's own
      app.asset('/iiif/mirador/mirador.min.js.LICENSE.txt', new URL('./dist/mirador.min.js.LICENSE.txt', MIRADOR));
      app.asset('/iiif/mirador/LICENSE.txt', new URL('./LICENSE', MIRADOR), { type: 'text/plain; charset=utf-8' });
      app.asset('/iiif/mirador/config.js', new URL('./mirador-config.js', import.meta.url));

      const restOrigin = originOf(rest);
      const prefix = iiifBase(rest);
      const page = (req, res, ctx) => {
        const body = String(html`<!DOCTYPE html>
<html lang="${ctx.lang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Mirador</title>
</head>
<body>
<div id="mirador" data-manifest-prefix="${prefix}" data-no-manifest="${ctx.t('iiif-viewer.no-manifest')}"></div>
<script src="${app.assetUrl('/iiif/mirador/mirador.js')}"></script>
<script src="${app.assetUrl('/iiif/mirador/config.js')}"></script>
</body>
</html>
`);
        // texts follow the visitor's language: revalidate, the scripts themselves are cached for a year
        const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Length': Buffer.byteLength(body) };
        const ops = app.ops?.settings;
        if (ops?.securityHeaders) {
          headers['X-Content-Type-Options'] = 'nosniff';
          headers['Referrer-Policy'] = ops.referrerPolicy;
        }
        if (ops && ops.csp !== 'off') {
          headers[cspHeaderName(ops)] = miradorPolicy(ops, restOrigin);
        }
        res.writeHead(200, headers);
        res.end(req.method === 'HEAD' ? undefined : body);
      };
      app.endpoint('GET', '/iiif/mirador/index.html', page);
      app.endpoint('HEAD', '/iiif/mirador/index.html', page);
    }

    // ---- item pages: above the title (untyped-item.component.html) ----------------
    // The data is the item page's own (bundles with their files and formats are
    // loaded already), so the image count needs no requests of its own; Angular
    // asks GET /api/core/items/<uuid>/bundles and, per IIIF bundle,
    // GET /api/core/bundles/<id>/bitstreams?page=0&size=5&embed=format.
    app.hook('item.loaded', async (ctx, data) => {
      const { item } = data;
      data.iiif = false;
      if (ctx.url.pathname.endsWith('/full') || !typeHasViewer(item.entityType) || !isIiifEnabled(item)) {
        return; // the full item page has no viewer (full-item-page.component)
      }
      // MiradorViewerService.isIiifEnabled: GET /api/config/properties/iiif.enabled (shared cache)
      const config = await ctx.publicApi.get('/api/config/properties/iiif.enabled', ctx.shared);
      data.iiif = config.ok && config.body?.values?.[0] === 'true';
    });
    app.slot('item.top', (ctx, data) => {
      const { item } = data;
      if (!data.iiif) {
        return '';
      }
      ctx.useStyle('iiif-viewer');
      const manifest = manifestUrl(rest, item.uuid);
      const fallback = links(ctx, manifest, iiifImages(data.bundles));
      if (!mirador) {
        return html`<section class="iiif-viewer" id="iiif-viewer">${fallback}</section>`;
      }
      ctx.useScript('iiif-viewer');
      const searchable = isIiifSearchEnabled(item);
      const src = viewerUrl({ manifest, searchable, images: imageCount(data.bundles) });
      return html`<section class="iiif-viewer" id="iiif-viewer">
<div data-iiif-viewer${searchable ? html` data-searchable` : ''} hidden>
<p class="full-text-op">${ctx.t('ng:iiifviewer.fullscreen.notice')}</p>
<iframe title="Mirador Viewer" id="mirador-viewer" data-src="${src}" allowfullscreen data-test="iiif-viewer"></iframe>
</div>
<noscript>${fallback}</noscript>
</section>`;
    });
  },
};
