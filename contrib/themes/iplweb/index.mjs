// The look published by dspace-iplweb's appearance designer, with the designer
// for administrators at /admin/appearance (sets, layouts, palettes, fonts,
// logo).
//
// dspace-iplweb appearance as a dspace-plain-frontend theme: renders the
// look published by dspace-iplweb's appearance designer (Site metadata field
// dspace.cms.theme, one JSON value, version 1) — colours in light and dark,
// the 16 ready-made sets, 13 page layouts, 16 palettes, self-hosted fonts,
// logo and home banner — so a site configured in Angular dspace-iplweb looks
// the same here, and the other way round.
//
// Enable with THEME=iplweb (plain.config.mjs: theme).
// The designer (/admin/appearance) is contrib/plugins/iplweb-appearance-designer.
//
// How it works:
//  - the published JSON comes with the Site object every page already loads
//    (shared REST cache); while nothing is published, a seed file is used
//    (APPEARANCE_SEED_FILE, default <SITE_DIR>/appearance/theme.json);
//  - the theme is validated and rendered to CSS ONCE per version (keyed by
//    the JSON text), kept in memory with its brotli/gzip forms and served from
//    an immutable, hashed URL /_plugin/iplweb/theme/<hash>.css — pages only
//    get a <link>, a few attributes on <html> and ~300 bytes of inline script;
//  - nothing changes for a stock DSpace: no field, no theme, plain's default look;
//  - ?appearance=safe turns the theme off for the browser tab (sessionStorage,
//    like dspace-iplweb), ?appearance=on back on;
//  - light/dark: plain's switch and inline script (localStorage "plain-scheme",
//    one cached HTML for everyone); the theme decides the default mode
//    (scheme.default) and whether the switch is shown (scheme.toggle).
//
// Other plugins may use app.iplwebAppearance (see the end of setup).

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

import { siteDir as siteDirectory } from '../../../src/core/catalog.mjs';
import { html, raw } from '../../../src/core/html.mjs';
import { envFlag } from '../../../src/core/settings.mjs';
import { setupDesigner } from '../../plugins/iplweb-appearance-designer/index.mjs';
import { FONTS, fontById } from './engine/fonts.mjs';
import { parseThemeJson, validateTheme } from './engine/validate.mjs';
import { renderTheme } from './render.mjs';

export const THEME_FIELD = 'dspace.cms.theme';
const SAFE_KEY = 'dspace-appearance-safe';
const CSS_PREFIX = '/_plugin/iplweb/theme/';
const CACHE_SIZE = 40;
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');

function sha(text) {
  return createHash('sha1').update(text).digest('base64url').slice(0, 16);
}

/** The first file branding/<name>.<ext> of the site directory, or null. */
function brandingFile(siteDir, name, extensions) {
  const dir = path.join(siteDir, 'branding');
  if (!existsSync(dir)) {
    return null;
  }
  const files = readdirSync(dir);
  for (const ext of extensions) {
    if (files.includes(`${name}.${ext}`)) {
      return path.join(dir, `${name}.${ext}`);
    }
  }
  return null;
}

/** Reads and validates the seed theme (used while nothing is published); null when there is none. */
export function loadSeed(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null; // no seed theme
    }
    throw error;
  }
  const { theme, errors } = parseThemeJson(text);
  for (const error of errors) {
    console.error(`appearance: ${file}: ${error}`);
  }
  if (!theme) {
    return null;
  }
  console.log(`appearance: seed theme "${theme.name}" from ${file} (used while no theme is published)`);
  return JSON.stringify(theme);
}

/** Kind of page, for variant rules that apply to one kind only (data-ap-page). */
export function pageKind(pathname) {
  if (pathname === '/' || pathname === '/home') {
    return 'home';
  }
  if (/^\/(items|entities\/[^/]+)\/[^/]+(\/full)?\/?$/.test(pathname)) {
    return 'item';
  }
  if (/^\/(search|browse)(\/|$)/.test(pathname) || /^\/(communities|collections)\/[^/]+(\/search|\/browse\/[^/]+)?\/?$/.test(pathname)) {
    return 'search';
  }
  return 'other';
}

/** Puts attributes on the <html> start tag (replacing data-scheme when given). */
export function withHtmlAttributes(page, attrs) {
  return page.replace(/<html\b([^>]*)>/, (tag, existing) => {
    let rest = existing;
    if ('data-scheme' in attrs) {
      rest = rest.replace(/\sdata-scheme="[^"]*"/, '');
    }
    const added = Object.entries(attrs)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${String(v).replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}"`))
      .join('');
    return `<html${rest}${added}>`;
  });
}

/** Inline script of themed pages: safe mode for the tab, the switch's rules, the designer's preview mode. */
function headScript({ safe = false, toggle = true, mode = null } = {}) {
  if (safe) {
    return `<script>try{sessionStorage.setItem("${SAFE_KEY}","1")}catch(e){if(!(e instanceof DOMException))throw e}</script>`;
  }
  return '<script>(function(){var d=document.documentElement;try{var s=sessionStorage;'
    + `if(/[?&]appearance=on(&|$)/.test(location.search))s.removeItem("${SAFE_KEY}");`
    + `if(s.getItem("${SAFE_KEY}")){var l=document.getElementById("ap-theme");if(l)l.disabled=true;`
    + 'for(var a=d.attributes,i=a.length-1;i>=0;i--)if(a[i].name.indexOf("data-ap")===0)d.removeAttribute(a[i].name);return}'
    + '}catch(e){if(!(e instanceof DOMException))throw e}' // storage blocked: the theme stays on
    + (mode ? `d.setAttribute("data-scheme","${mode}")` : toggle ? '' : 'd.removeAttribute("data-scheme")')
    + '})()</script>';
}

export default {
  name: 'theme-iplweb',
  setup(app) {
    const { config } = app;
    const options = config.iplweb ?? {};
    const siteDir = siteDirectory(config);
    const seedFile = path.resolve(ROOT, process.env.APPEARANCE_SEED_FILE ?? path.join(siteDir, 'appearance/theme.json'));

    // plain's default look underneath (no theme published, ?appearance=safe)
    app.style(new URL('../../../themes/plain/theme.css', import.meta.url));
    app.style(new URL('./iplweb.css', import.meta.url));
    app.script(new URL('./scheme.js', import.meta.url));

    // fonts (OFL, Latin + Latin Extended), banner and logo
    app.asset('/_plugin/iplweb/fonts', new URL('./fonts/', import.meta.url));
    const logoFile = brandingFile(siteDir, 'logo', ['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif']);
    const bannerFile = brandingFile(siteDir, 'banner', ['webp', 'jpg', 'jpeg', 'png', 'avif'])
      ?? path.join(HERE, 'images/banner.webp');
    if (logoFile) {
      app.asset(`/_plugin/iplweb/branding/logo${path.extname(logoFile)}`, logoFile);
    }
    app.asset(`/_plugin/iplweb/branding/banner${path.extname(bannerFile)}`, bannerFile);
    // another plugin (site branding) may provide them: app.branding = { logoUrl, bannerUrl }
    const logoUrl = () => app.branding?.logoUrl
      ?? (logoFile ? app.assetUrl(`/_plugin/iplweb/branding/logo${path.extname(logoFile)}`) : null);
    const bannerUrl = () => app.branding?.bannerUrl
      ?? app.assetUrl(`/_plugin/iplweb/branding/banner${path.extname(bannerFile)}`);

    const seedJson = loadSeed(seedFile);

    // @font-face rules of a bundled font, with hashed (immutable) file URLs
    const faces = new Map();
    function fontFaces(id) {
      if (!faces.has(id)) {
        const font = fontById(id);
        let css = '';
        if (font?.pkg) {
          css = readFileSync(path.join(HERE, 'fonts', `${font.id}.css`), 'utf8')
            .replace(/url\(files\/([^)]+)\)/g, (_, file) => `url(${app.assetUrl(`/_plugin/iplweb/fonts/files/${file}`)})`);
        }
        faces.set(id, css);
      }
      return faces.get(id);
    }
    function fontPreloads(ids) {
      return ids.map((id) => {
        const file = `/_plugin/iplweb/fonts/files/${id}-latin-wght-normal.woff2`;
        return app.staticAssets.find(file, '') ? app.assetUrl(file) : null;
      }).filter(Boolean);
    }

    // ---- rendered themes, one per version (JSON text), most recent last ----
    const rendered = new Map();
    const byHash = new Map();

    /** Validated, rendered theme for a JSON text (cached), or null for no theme. */
    function renderJson(json) {
      const key = `${json}\n${bannerUrl()}`;
      const hit = rendered.get(key);
      if (hit) {
        rendered.delete(key);
        rendered.set(key, hit); // most recently used
        return hit;
      }
      const { theme, errors } = parseThemeJson(json);
      if (errors.length) {
        console.warn(`appearance: problems in the theme: ${errors.join('; ')}`);
      }
      const entry = theme ? renderEntry(theme) : null;
      rendered.set(key, entry);
      if (rendered.size > CACHE_SIZE) {
        const [oldestKey, oldest] = rendered.entries().next().value;
        rendered.delete(oldestKey);
        if (oldest) {
          byHash.delete(oldest.hash);
        }
      }
      return entry;
    }

    function renderEntry(theme) {
      let out;
      try {
        out = renderTheme(theme, { fontFaces, bannerUrl: bannerUrl() });
      } catch (error) {
        // a bug in a variant must not take the site down: plain's look, error logged with its stack
        console.error('appearance: rendering the theme failed, theme not applied', error);
        return null;
      }
      const hash = sha(out.css);
      const entry = {
        theme, hash, css: out.css, attrs: out.attrs, warnings: out.warnings,
        url: `${CSS_PREFIX}${hash}.css`, preloads: fontPreloads(out.fonts), encoded: {},
      };
      byHash.set(hash, entry);
      return entry;
    }

    /** The published theme JSON of the Site object (seed while none), or null. */
    function publishedJson(site) {
      return site?.metadata?.[THEME_FIELD]?.[0]?.value || seedJson;
    }

    /**
     * What a request shows: { entry, preview, safe }. A plugin (the designer)
     * may set app.appearancePreview = (ctx) => { theme, mode, admin } | null.
     */
    function resolve(ctx, site) {
      if (ctx.query.get('appearance') === 'safe') {
        return { entry: null, safe: true };
      }
      const preview = app.appearancePreview?.(ctx) ?? null;
      if (preview?.theme) {
        return { entry: renderJson(JSON.stringify(validateTheme(preview.theme).theme)), preview };
      }
      const json = publishedJson(site);
      return { entry: json ? renderJson(json) : null };
    }

    app.component('document', async (ctx, page, next) => {
      const out = String(await next(ctx, page));
      if (page?.plainLook) {
        return raw(out); // pages with a look of their own (the designer)
      }
      const { entry, preview, safe } = resolve(ctx, ctx.chrome?.site);
      if (!entry) {
        return raw(safe ? out.replace('</head>', `${headScript({ safe: true })}\n</head>`) : out);
      }
      const attrs = { ...entry.attrs, 'data-ap-page': pageKind(ctx.url.pathname) };
      if (preview) {
        attrs['data-ap-frame'] = '';
        if (preview.admin) attrs['data-ap-frame-admin'] = '';
        if (preview.mode) attrs['data-scheme'] = preview.mode;
      }
      const head = [
        ...entry.preloads.map((href) => `<link rel="preload" href="${href}" as="font" type="font/woff2" crossorigin>`),
        `<link rel="stylesheet" id="ap-theme" href="${entry.url}">`,
        headScript({ toggle: entry.theme.scheme.toggle, mode: preview?.mode ?? null }),
      ].join('\n');
      return raw(withHtmlAttributes(out, attrs).replace('</head>', `${head}\n</head>`));
    });

    // the logo in the header, and the current page marked in the menu
    app.component('header', (ctx, chrome, next) => {
      let out = String(next(ctx, chrome));
      const logo = logoUrl();
      if (logo) {
        out = out.replace(/<a class="brand" href="\/">[\s\S]*?<\/a>/, () => String(html`<a class="brand" href="/"><img class="ap-logo" src="${logo}" alt="${ctx.config.siteName}"></a>`));
      }
      const here = ctx.url.pathname;
      const nav = /<nav class="main-nav"[\s\S]*?<\/nav>/.exec(out);
      if (nav && here !== '/') {
        const marked = nav[0].replace(/<a href="([^"]+)"/g, (tag, href) => (href === here ? `${tag} aria-current="page"` : tag));
        out = out.replace(nav[0], () => marked);
      }
      return raw(out);
    });

    // the theme stylesheets: immutable, precompressed once
    app.endpoint('*', `${CSS_PREFIX}*`, async (req, res, ctx) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      const hash = ctx.url.pathname.slice(CSS_PREFIX.length).replace(/\.css$/, '');
      let entry = byHash.get(hash);
      if (!entry) {
        // another process rendered the page, or the entry was evicted: render the published theme here
        const sites = await ctx.publicApi.get('/api/core/sites?projection=allLanguages', ctx.shared);
        const json = publishedJson(sites.body?._embedded?.sites?.[0]);
        entry = json ? renderJson(json) : null;
        if (!entry || entry.hash !== hash) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('Not found');
          return;
        }
      }
      const accept = req.headers['accept-encoding'] ?? '';
      const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
      let body = entry.css;
      if (encoding) {
        entry.encoded[encoding] ??= encoding === 'br'
          ? brotli(entry.css, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } })
          : gzip(entry.css, { level: 9 });
        body = await entry.encoded[encoding];
      }
      const headers = {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Length': Buffer.byteLength(body),
        'X-Content-Type-Options': 'nosniff',
        Vary: 'Accept-Encoding',
      };
      if (encoding) {
        headers['Content-Encoding'] = encoding;
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
    });

    app.iplwebAppearance = {
      /** @font-face rules of every bundled font (the designer's font samples) */
      allFontFaces: () => FONTS.map((f) => fontFaces(f.id)).join('\n'),
      field: THEME_FIELD,
      /** the seed theme JSON (or null) */
      seedJson,
      /** published (or seed) theme JSON of a Site object */
      publishedJson,
      /** { hash, css, url, attrs, warnings, theme } of a theme (validated first; cached like the published one) */
      render: (theme) => renderJson(JSON.stringify(validateTheme(theme).theme)),
    };

    // the appearance designer (/admin/appearance), unless switched off
    if (options.designer !== false && envFlag(true, process.env.APPEARANCE_DESIGNER)) {
      setupDesigner(app);
    }
  },
};
