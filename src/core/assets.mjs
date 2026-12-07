// Static files of plugins (app.asset) and page-specific scripts and styles
// (app.pageScript / app.pageStyle), served by the server before anything
// else, like the core bundle: content types, precompression, ETag-free
// immutable caching for hashed URLs.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BROTLI_OPTIONS = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } };

export const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.csl': 'application/vnd.citationstyles.style+xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
};

/** Worth compressing (already compressed formats are not). */
function compressible(type) {
  return /^text\/|json|xml|javascript|svg|font\/(ttf|otf)/.test(type);
}

function contentHash(body) {
  return createHash('sha1').update(body).digest('base64url').slice(0, 12);
}

function walk(dir, prefix, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) {
      continue; // no dotfiles (.git, .env…)
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, `${prefix}/${entry.name}`, out);
    } else if (entry.isFile()) {
      out.set(`${prefix}/${entry.name}`, full);
    }
  }
}

export function createStaticAssets() {
  /** urlPath -> { file, type, body?, hash?, br?, gz?, immutableOnly? } */
  const files = new Map();
  const pageFiles = { js: new Map(), css: new Map() };

  function load(entry) {
    if (!entry.body) {
      entry.body = entry.text ?? readFileSync(entry.file);
      entry.hash = contentHash(entry.body);
      if (compressible(entry.type)) {
        entry.br = zlib.brotliCompressSync(entry.body, BROTLI_OPTIONS);
        entry.gz = zlib.gzipSync(entry.body, { level: 9 });
      }
    }
    return entry;
  }

  return {
    add(urlPath, fileOrDir, { type } = {}) {
      const base = `/${urlPath.replace(/^\/+|\/+$/g, '')}`;
      if (statSync(fileOrDir).isDirectory()) {
        const found = new Map();
        walk(fileOrDir, base, found);
        for (const [url, file] of found) {
          files.set(url, { file, type: CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream' });
        }
      } else {
        files.set(base, {
          file: fileOrDir, type: type ?? CONTENT_TYPES[path.extname(fileOrDir).toLowerCase()] ?? 'application/octet-stream',
        });
      }
    },

    url(urlPath) {
      const entry = files.get(urlPath);
      if (!entry) {
        throw new Error(`No static file registered at ${urlPath}`);
      }
      return `${urlPath}?v=${load(entry).hash}`;
    },

    addPageFile(kind, id, file) {
      const text = readFileSync(file, 'utf8');
      const hash = contentHash(text);
      const url = `/_plain/page/${id}.${hash}.${kind}`;
      pageFiles[kind].set(id, url);
      files.set(url, { file, text, type: CONTENT_TYPES[`.${kind}`], immutableOnly: true });
    },

    pageFileUrl(kind, id) {
      const url = pageFiles[kind].get(id);
      if (!url) {
        throw new Error(`Unknown page ${kind === 'js' ? 'script' : 'style'}: ${id}`);
      }
      return url;
    },

    /**
     * The response for a request path, or null when it is not a static file:
     * { status, headers, body(encoding) }.
     */
    find(pathname, search) {
      const entry = files.get(pathname);
      if (!entry) {
        return null;
      }
      load(entry);
      const versioned = entry.immutableOnly || new URLSearchParams(search).get('v') === entry.hash;
      return { entry, cacheControl: versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=3600' };
    },

    /** Writes a found file to the response (br/gzip when accepted and worth it). */
    send(req, res, { entry, cacheControl }, encoding) {
      const body = encoding === 'br' && entry.br ? entry.br : encoding === 'gzip' && entry.gz ? entry.gz : entry.body;
      const headers = {
        'Content-Type': entry.type,
        'Cache-Control': cacheControl,
        'Content-Length': Buffer.byteLength(body),
        'X-Content-Type-Options': 'nosniff',
      };
      if (entry.br) {
        headers.Vary = 'Accept-Encoding';
      }
      if (body !== entry.body) {
        headers['Content-Encoding'] = encoding;
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
    },
  };
}
