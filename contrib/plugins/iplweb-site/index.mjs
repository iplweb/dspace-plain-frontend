// Installation content from SITE_DIR: logo, favicon, translation overrides,
// privacy and agreement texts.
//
// dspace-iplweb per-installation content (dspace-iplweb docs/site.md): the
// same site/ directory the dspace-iplweb frontend image reads, so one
// installation can run both UIs.
//
//   SITE_DIR (default site; relative to the project root; IPLWEB_SITE_DIR also works)
//     branding/logo.{svg,png,jpg,jpeg,webp,gif}  header logo instead of SITE_NAME (SVG wins)
//     branding/favicon.{svg,ico,png}             icons; PNG also the touch icon and web manifest icon
//     branding/banner.{jpg,jpeg,webp}            photo behind the home page text (dspace.cms.home-news)
//     css/*.css                                  appended to the stylesheet, in name order
//     i18n/<lang>.json                           translation overrides: dspace-angular keys
//                                                ("repository.title": …), as the ng:<key> texts here;
//                                                "plain:<key>" overrides a text of this frontend;
//                                                submission form texts with the text as the key
//                                                ("Author": "Autor"), as in Angular
//     texts/privacy.<lang>.html                  privacy statement when the Site has none
//     texts/end-user-agreement.<lang>.html       end user agreement when the Site has none
//   UI_LANGUAGES (e.g. "pl,en"), UI_DEFAULT_LANGUAGE   languages of the UI (default first)
//   dspace__P__name                              web manifest name (else SITE_NAME)
//   SITE_LOGO_NAME=1                             show SITE_NAME next to the logo
//
// Files ending in .example, dotfiles and README* are ignored. A broken file
// is reported in the log ("site: …") and skipped. Files are read at start:
// restart after changes (as dspace-iplweb). ui/config.yml (Angular settings)
// and license/, dspace-config/ (backend) have no meaning here.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { siteDir } from '../../../src/core/catalog.mjs';
import { html, raw } from '../../../src/core/html.mjs';
import { envFlag } from '../../../src/core/settings.mjs';
import { useAngularMessages } from '../../../plugins/common/i18n.mjs';
import { LANGUAGE_LABELS } from '../../../plugins/common/site-admin.mjs';

const PREFIX = '/_plugin/iplweb-site';

const TEXT_PAGES = {
  privacy: { key: 'iplweb.site.privacy', builtin: 'info.privacy.text' },
  'end-user-agreement': { key: 'iplweb.site.end-user-agreement', builtin: 'info.eua.text' },
};

const log = (msg) => console.log(`site: ${msg}`);
const error = (msg) => console.error(`site: ERROR: ${msg}`);
const warn = (msg) => console.error(`site: WARNING: ${msg}`);

/** Active files of a site/ subdirectory, sorted (no dotfiles, *.example, README*). */
export function siteFiles(dir, sub) {
  const full = path.join(dir, sub);
  if (!existsSync(full)) {
    return [];
  }
  return readdirSync(full)
    .filter((f) => !f.startsWith('.') && !f.endsWith('.example') && !/^README/i.test(f))
    .filter((f) => statSync(path.join(full, f)).isFile())
    .sort();
}

/** The first existing site/branding/<name>.<ext>, in the order of exts. */
function branding(dir, name, exts) {
  for (const ext of exts) {
    const file = path.join(dir, 'branding', `${name}.${ext}`);
    if (existsSync(file)) {
      return { file, ext };
    }
  }
  return null;
}

/** Width and height of a PNG, JPEG, GIF, WebP or SVG image, or null (port of apply-site.js). */
export function imageSize(buf, ext = '') {
  if (ext === 'svg') {
    const tag = /<svg\b[^>]*>/i.exec(buf.toString('utf8'))?.[0] ?? '';
    const num = (name) => Number(new RegExp(`\\b${name}="\\s*([\\d.]+)(px)?\\s*"`).exec(tag)?.[1]);
    const w = num('width');
    const h = num('height');
    if (w > 0 && h > 0) {
      return { w, h };
    }
    const box = /\bviewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(tag);
    return box ? { w: Number(box[1]), h: Number(box[2]) } : null;
  }
  if (buf.length > 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') {
    return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  }
  if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ') {
      return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X') {
      return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
    }
    return null;
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        return null;
      }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      // SOF0..SOF15 except DHT (c4), JPG (c8) and DAC (cc)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
    return null;
  }
  return null;
}

/** A JSON object of "key": "text" pairs from a file, or null (reported). */
function readJsonObject(file) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    if (e instanceof SyntaxError) {
      error(`${file} is not valid JSON, skipped: ${e.message}`);
      return null;
    }
    throw e;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)
      || Object.values(data).some((v) => typeof v !== 'string')) {
    error(`${file} must be a JSON object of "key": "text" pairs, skipped`);
    return null;
  }
  return data;
}

/**
 * UI_LANGUAGES / UI_DEFAULT_LANGUAGE as this frontend's language list (the
 * default first); unknown codes are reported and left out. null: not set.
 */
export function uiLanguages(raw, wantedDefault) {
  const codes = String(raw ?? '').trim().split(/[\s,]+/).filter(Boolean);
  if (!codes.length) {
    return null;
  }
  const known = Object.keys(LANGUAGE_LABELS);
  const languages = [];
  for (const code of codes) {
    const lang = known.find((k) => k.toLowerCase() === code.toLowerCase());
    if (!lang) {
      error(`UI_LANGUAGES: unknown language "${code}" (known: ${known.join(', ')})`);
    } else if (!languages.includes(lang)) {
      languages.push(lang);
    }
  }
  if (!languages.length) {
    return null;
  }
  const wanted = String(wantedDefault ?? '').trim();
  if (wanted) {
    const def = languages.find((l) => l.toLowerCase() === wanted.toLowerCase());
    if (!def) {
      error(`UI_DEFAULT_LANGUAGE "${wanted}" is not one of UI_LANGUAGES`);
    } else {
      languages.splice(languages.indexOf(def), 1);
      languages.unshift(def);
    }
  }
  return languages;
}

/** Translation overrides { lang: { key: text } } from site/i18n and site/texts. */
function loadTexts(dir, languages) {
  const perLang = {};
  const add = (lang, key, text) => {
    perLang[lang] ??= {};
    perLang[lang][key] = text;
  };
  for (const f of siteFiles(dir, 'i18n')) {
    const m = /^([\w-]+)\.json$/.exec(f);
    if (!m) {
      warn(`i18n/${f} ignored (expected <lang>.json)`);
      continue;
    }
    const data = readJsonObject(path.join(dir, 'i18n', f));
    if (!data) {
      continue;
    }
    for (const [key, text] of Object.entries(data)) {
      // dspace-angular placeholders {{ name }} are {name} here
      const value = text.replace(/\{\{\s*(\w+)\s*\}\}/g, '{$1}');
      add(m[1], key.startsWith('plain:') ? key.slice(6) : `ng:${key}`, value);
    }
    log(`i18n/${f}: ${Object.keys(data).length} translation(s) for ${m[1]}`);
  }
  const files = {};
  for (const f of siteFiles(dir, 'texts')) {
    const m = /^([\w-]+)\.([\w-]+)\.html$/.exec(f);
    if (!m || !TEXT_PAGES[m[1]]) {
      warn(`texts/${f} ignored (expected ${Object.keys(TEXT_PAGES).join('|')}.<lang>.html)`);
      continue;
    }
    const text = readFileSync(path.join(dir, 'texts', f), 'utf8').trim();
    if (text) {
      files[m[1]] = { ...files[m[1]], [m[2]]: text };
      log(`texts/${f}: ${m[1]} for ${m[2]}`);
    }
  }
  // a language without its own file shows the default language's file
  for (const [page, byLang] of Object.entries(files)) {
    for (const lang of new Set([...languages, ...Object.keys(byLang)])) {
      const text = byLang[lang] ?? byLang[languages[0]];
      if (text) {
        add(lang, TEXT_PAGES[page].key, text);
        add(lang, TEXT_PAGES[page].builtin, text);
      }
    }
  }
  return perLang;
}

export default {
  name: 'iplweb-site',
  setup(app) {
    const { config } = app;
    const env = process.env;

    const languages = uiLanguages(env.UI_LANGUAGES, env.UI_DEFAULT_LANGUAGE);
    if (languages) {
      config.languages = languages;
      log(`languages: ${languages.join(', ')} (default ${languages[0]})`);
    }

    const dir = siteDir(config, env);
    if (!existsSync(dir)) {
      log(`${dir} not found, upstream content only`);
      return;
    }

    // ---- translations: override every other plugin's texts --------------------
    useAngularMessages(app);
    const overrides = loadTexts(dir, config.languages);
    if (overrides[config.languages[0]]?.['ng:repository.title'] && !env.SITE_NAME) {
      config.siteName = overrides[config.languages[0]]['ng:repository.title'];
      log(`site name from i18n/${config.languages[0]}.json: ${config.siteName}`);
    }
    if (Object.keys(overrides).length) {
      const base = app.translator;
      app.translator = (lang) => {
        const t = base(lang);
        const own = overrides[lang];
        if (!own) {
          return t;
        }
        const site = (key, vars) => {
          if (!(key in own)) {
            return t(key, vars);
          }
          return vars ? own[key].replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '') : own[key];
        };
        // the text in this very language (no fallback): site file first
        site.lookup = (key) => (Object.hasOwn(own, key) ? own[key] : t.lookup?.(key));
        return site;
      };
    }

    // ---- CSS --------------------------------------------------------------------
    const css = siteFiles(dir, 'css').filter((f) => f.endsWith('.css'));
    for (const f of css) {
      app.style(path.join(dir, 'css', f));
    }
    if (css.length) {
      log(`custom CSS: ${css.join(', ')}`);
    }

    // ---- branding ---------------------------------------------------------------
    const logo = branding(dir, 'logo', ['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif']);
    if (logo) {
      const url = `${PREFIX}/logo.${logo.ext}`;
      app.asset(url, logo.file);
      const size = imageSize(readFileSync(logo.file), logo.ext);
      if (!size) {
        warn(`cannot read the image dimensions of ${logo.file}`);
      }
      log(`logo from ${logo.file}`);
      const withName = envFlag(false, env.SITE_LOGO_NAME);
      app.component('header', (ctx, chrome, next) => {
        const img = html`<img class="site-logo" src="${app.assetUrl(url)}" alt="${withName ? '' : ctx.config.siteName}"${size ? html` width="${size.w}" height="${size.h}"` : ''}>`;
        const out = String(next(ctx, chrome));
        return raw(out.replace(/(<a class="brand" href="\/">)([\s\S]*?)(<\/a>)/,
          (_, open, name, close) => `${open}${img}${withName ? html`<span class="site-logo-name">${raw(name)}</span>` : ''}${close}`));
      });
    }

    const favSvg = branding(dir, 'favicon', ['svg']);
    const favIco = branding(dir, 'favicon', ['ico']);
    const favPng = branding(dir, 'favicon', ['png']);
    const icon = (b, name) => {
      if (!b) {
        return null;
      }
      const url = `${PREFIX}/${name}.${b.ext}`;
      app.asset(url, b.file);
      return url;
    };
    const svgUrl = icon(favSvg, 'favicon');
    const icoUrl = icon(favIco, 'favicon');
    const pngUrl = icon(favPng, 'favicon');
    if (svgUrl || icoUrl || pngUrl) {
      log(`favicon from ${[favSvg, favIco, favPng].filter(Boolean).map((b) => b.file).join(', ')}`);
    }
    if (icoUrl) {
      // browsers ask for /favicon.ico by themselves
      app.endpoint('GET', '/favicon.ico', (req, res) => {
        res.writeHead(200, { 'Content-Type': 'image/x-icon', 'Cache-Control': 'max-age=3600' });
        res.end(readFileSync(favIco.file));
      });
    }
    if (pngUrl) {
      const name = env.dspace__P__name || config.siteName;
      const manifest = JSON.stringify({
        name,
        short_name: name,
        start_url: '/',
        display: 'standalone',
        icons: [
          { src: pngUrl, sizes: '192x192', type: 'image/png' },
          { src: pngUrl, sizes: '512x512', type: 'image/png' },
        ],
      });
      app.endpoint('GET', `${PREFIX}/manifest.webmanifest`, (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'max-age=3600' });
        res.end(manifest);
      });
    }
    const banner = branding(dir, 'banner', ['jpg', 'jpeg', 'webp']);
    let bannerUrl = null;
    if (banner) {
      bannerUrl = `${PREFIX}/banner.${banner.ext}`;
      app.asset(bannerUrl, banner.file);
      log(`home page banner from ${banner.file}`);
    }

    if (svgUrl || icoUrl || pngUrl || bannerUrl) {
      app.slot('head', (ctx) => {
        const tags = [];
        if (svgUrl) {
          tags.push(html`<link rel="icon" href="${app.assetUrl(svgUrl)}" type="image/svg+xml">`);
        }
        if (icoUrl) {
          tags.push(html`<link rel="icon" href="${app.assetUrl(icoUrl)}" sizes="any">`);
        }
        if (pngUrl) {
          if (!svgUrl && !icoUrl) {
            tags.push(html`<link rel="icon" href="${app.assetUrl(pngUrl)}" type="image/png">`);
          }
          tags.push(html`<link rel="apple-touch-icon" href="${app.assetUrl(pngUrl)}">`);
          tags.push(html`<link rel="manifest" href="${PREFIX}/manifest.webmanifest">`);
        }
        if (bannerUrl && ctx.route?.pattern === '/') {
          // the photo behind the home page text (dspace-iplweb: behind the home news)
          tags.push(html`<style>.home-hero{background:linear-gradient(rgba(0,0,0,.5),rgba(0,0,0,.35)),url("${raw(app.assetUrl(bannerUrl))}") center/cover no-repeat;color:#fff;border:0;min-height:12rem}.home-hero a{color:#fff}</style>`);
        }
        return tags;
      });
    }
    app.style(new URL('./site.css', import.meta.url));
  },
};
