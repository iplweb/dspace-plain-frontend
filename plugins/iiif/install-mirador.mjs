// Installs Mirador's prebuilt viewer into node_modules/mirador/ of this
// plugin (run by `npm ci` here, i.e. by `make deps` / tools/install-plugin-deps.sh).
//
// The npm package "mirador" ships a ready-made browser bundle
// (dist/mirador.min.js, React and Material UI inside), but declares ~150
// packages (~200 MB) as dependencies for people who build it themselves. We
// only need the bundle, so instead of listing it in package.json this script
// downloads the package tarball with `npm pack` (registry, proxy and cache
// settings of npm apply), checks it against the pinned integrity, and keeps
// package.json, LICENSE (Apache-2.0) and the two dist files (~2.5 MB).
//
// Mirador 3.4.3: the version dspace-angular 10.1 builds (package.json "^3.4.3").

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

export const VERSION = '3.4.3';
// `npm view mirador@3.4.3 dist.integrity`
export const INTEGRITY = 'sha512-yHoug0MHy4e9apykbbBhK+4CmbZS94zMxmugw2E2VX6iB0b2PKKY0JfYr/QfXh9P29YnWAbymaXJVpgbHVpTVw==';
/** Files kept from the tarball (paths inside its "package/" directory). */
export const KEEP = ['package.json', 'LICENSE', 'dist/mirador.min.js', 'dist/mirador.min.js.LICENSE.txt'];

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TARGET = path.join(HERE, 'node_modules', 'mirador');

/** Throws unless buffer matches an SRI string ("sha512-<base64>"). */
export function checkIntegrity(buffer, integrity) {
  const [algorithm, expected] = integrity.split(/-(.*)/s);
  const actual = createHash(algorithm).update(buffer).digest('base64');
  if (actual !== expected) {
    throw new Error(`integrity mismatch: expected ${integrity}, got ${algorithm}-${actual}`);
  }
}

const field = (header, start, length) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '');

/**
 * The regular files of an uncompressed tar archive (ustar, with pax "path"
 * records): Map of path -> Buffer.
 */
export function readTar(buffer) {
  const files = new Map();
  let offset = 0;
  let paxPath = null;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) {
      break; // end of archive
    }
    const size = Number.parseInt(field(header, 124, 12).trim() || '0', 8);
    const type = field(header, 156, 1) || '0';
    const prefix = field(header, 345, 155);
    const name = paxPath ?? (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100));
    const data = buffer.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      paxPath = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8'))?.[1] ?? null;
      continue;
    }
    paxPath = null;
    if (type === '0') {
      files.set(name, data);
    }
  }
  return files;
}

/** Writes the KEEP files of a gzipped npm package tarball to target. */
export function extractPackage(tgz, target) {
  const files = readTar(gunzipSync(tgz));
  for (const name of KEEP) {
    const data = files.get(`package/${name}`);
    if (!data) {
      throw new Error(`package/${name} is missing from the tarball`);
    }
    const file = path.join(target, ...name.split('/'));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
  }
}

/** The version installed in target, or null. */
export function installedVersion(target = TARGET) {
  const manifest = path.join(target, 'package.json');
  if (!existsSync(manifest) || !existsSync(path.join(target, 'dist', 'mirador.min.js'))) {
    return null;
  }
  return JSON.parse(readFileSync(manifest, 'utf8')).version ?? null;
}

/** `npm pack mirador@VERSION` into a temporary directory; returns the tarball. */
function download() {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'plain-mirador-'));
  try {
    const args = ['pack', `mirador@${VERSION}`, '--pack-destination', tmp, '--silent'];
    // inside an npm lifecycle script npm_execpath is npm's own CLI
    const npm = process.env.npm_execpath;
    execFileSync(npm ? process.execPath : 'npm', npm ? [npm, ...args] : args, { stdio: ['ignore', 'ignore', 'inherit'] });
    return readFileSync(path.join(tmp, `mirador-${VERSION}.tgz`));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function install(target = TARGET) {
  if (installedVersion(target) === VERSION) {
    console.log(`mirador ${VERSION} already installed in ${target}`);
    return;
  }
  const tgz = download();
  checkIntegrity(tgz, INTEGRITY);
  rmSync(target, { recursive: true, force: true });
  extractPackage(tgz, target);
  console.log(`mirador ${VERSION} installed in ${target}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  install();
}
