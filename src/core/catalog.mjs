// Where plugins and themes live, how a reference to one is resolved, and the
// settings file (local/plain.env). Used by src/main.mjs and tools/configure.mjs.
//
//   plugins/, themes/                  core: what the default configuration uses
//   contrib/plugins/, contrib/themes/  optional extras that come with plain (iplweb-*, examples)
//   local/plugins/, local/themes/      this installation's own (not in git)
//
// A plugin or theme can be named by its directory name ("iplweb-citation",
// THEME=iplweb): local/ is searched first, then contrib/, then the core
// directory, so a copy in local/ replaces the one that comes with plain. A
// name found nowhere is imported as an npm package. Paths ("./…", "/…") are
// used as they are, relative to the project root.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Search order per kind; "where" is shown by the configurator. */
export const LOCATIONS = {
  plugin: [
    { where: 'local', dir: 'local/plugins' },
    { where: 'contrib', dir: 'contrib/plugins' },
    { where: 'core', dir: 'plugins' },
  ],
  theme: [
    { where: 'local', dir: 'local/themes' },
    { where: 'contrib', dir: 'contrib/themes' },
    { where: 'core', dir: 'themes' },
  ],
};

const NAME = /^[A-Za-z0-9_-]+$/;
// Names that changed: THEME=default (the default theme until 2026-12) is now "plain".
const RENAMED = { theme: { default: 'plain' } };
// "./plugins/<rest>" or "./themes/<rest>": what moved to contrib/ in 2026-12 is found there.
const OLD_PATH = /^\.\/(plugins|themes)\/(.+)$/;
export const DEFAULT_ENV_FILE = 'local/plain.env';

/** A comma-separated list: trimmed, empty entries dropped. */
export function splitList(text) {
  return String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * The module URL (or npm package name) for a plugin or theme reference: a
 * name, a path, or a module object (returned as it is).
 */
export function resolveModule(ref, kind = 'plugin', root = ROOT) {
  if (typeof ref !== 'string') {
    return ref;
  }
  if (NAME.test(ref)) {
    const renamed = RENAMED[kind]?.[ref];
    if (renamed && !LOCATIONS[kind].some(({ dir }) => existsSync(path.join(root, dir, ref, 'index.mjs')))) {
      return resolveModule(renamed, kind, root);
    }
    for (const { dir } of LOCATIONS[kind]) {
      const file = path.join(root, dir, ref, 'index.mjs');
      if (existsSync(file)) {
        return pathToFileURL(file).href;
      }
    }
    return ref; // an npm package
  }
  if (ref.startsWith('.') || ref.startsWith('/')) {
    let file = path.resolve(root, ref);
    const old = !existsSync(file) && ref.match(OLD_PATH);
    if (old && existsSync(path.resolve(root, 'contrib', old[1], old[2]))) {
      const name = old[2].split('/')[0];
      console.warn(`plain: ${ref} has moved to ./contrib/${old[1]}/${old[2]}; name it "${name}" in PLUGINS/THEME`);
      file = path.resolve(root, 'contrib', old[1], old[2]);
    }
    return pathToFileURL(file).href;
  }
  return ref;
}

/**
 * The first sentence of the module's leading comment (up to a line ending in
 * "." or an empty comment line), as a short description.
 */
function describe(source) {
  const text = [];
  for (const line of source.split('\n')) {
    const m = line.match(/^\s*\/\/\s?(.*)$/);
    const words = m?.[1].trim();
    if (!m || (!words && text.length)) {
      break;
    }
    if (words) {
      text.push(words);
      if (words.endsWith('.')) {
        break;
      }
    }
  }
  return text.join(' ').replace(/\.$/, '');
}

/**
 * Plugins or themes found on disk: [{ name, where, dir, description }],
 * one entry per name (the one that wins, local before contrib before core).
 */
export function listModules(kind, root = ROOT) {
  const seen = new Map();
  for (const { where, dir } of LOCATIONS[kind]) {
    const base = path.join(root, dir);
    if (!existsSync(base)) {
      continue;
    }
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      const index = path.join(base, entry.name, 'index.mjs');
      if (!entry.isDirectory() || seen.has(entry.name) || !existsSync(index)) {
        continue;
      }
      const source = readFileSync(index, 'utf8');
      seen.set(entry.name, {
        name: entry.name,
        where,
        dir: path.join(dir, entry.name),
        description: describe(source),
        hasDependencies: existsSync(path.join(base, entry.name, 'package.json')),
      });
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * KEY=value lines (the format of systemd's EnvironmentFile and Docker's
 * env_file): blank lines and lines starting with # are skipped, "export " is
 * allowed, a value may be in single or double quotes. No inline comments.
 */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) {
      throw new Error(`not KEY=value: ${raw}`);
    }
    let value = m[2];
    const quoted = value.match(/^(['"])(.*)\1$/);
    if (quoted) {
      value = quoted[1] === '"' ? quoted[2].replace(/\\(["\\$`])/g, '$1') : quoted[2];
    }
    out[m[1]] = value;
  }
  return out;
}

/** The settings file: ENV_FILE (relative to the project root), default local/plain.env; null when ENV_FILE is empty. */
export function envFilePath(env = process.env, root = ROOT) {
  return env.ENV_FILE === '' ? null : path.resolve(root, env.ENV_FILE ?? DEFAULT_ENV_FILE);
}

/**
 * Reads the settings file into process.env; variables already set in the
 * environment win. A missing default file is fine, a missing ENV_FILE is an
 * error, ENV_FILE= turns it off. Returns the file read, or null.
 */
export function loadEnvFile(env = process.env, root = ROOT) {
  const file = envFilePath(env, root);
  if (!file) {
    return null;
  }
  if (!existsSync(file)) {
    if (env.ENV_FILE) {
      throw new Error(`ENV_FILE ${file} does not exist`);
    }
    return null;
  }
  let values;
  try {
    values = parseEnv(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file}: ${err.message}`, { cause: err });
  }
  for (const [key, value] of Object.entries(values)) {
    if (env[key] === undefined) {
      env[key] = value;
    }
  }
  return file;
}

/**
 * The installation's content directory (logo, favicon, translations, texts;
 * dspace-iplweb's site/ layout), relative to the project root: config.siteDir,
 * else SITE_DIR, else IPLWEB_SITE_DIR (the older name the iplweb theme used),
 * else "site". The iplweb-site plugin and the iplweb theme both use it.
 */
export function siteDir(config = {}, env = process.env, root = ROOT) {
  return path.resolve(root, config.siteDir ?? config.iplweb?.siteDir ?? env.SITE_DIR ?? env.IPLWEB_SITE_DIR ?? 'site');
}
