#!/usr/bin/env node
// `make configure`: a terminal wizard that writes local/plain.env (or the file
// in ENV_FILE) and, if asked, a systemd unit and an nginx site for this
// checkout into local/deploy/. No dependencies: raw-mode stdin and ANSI codes.
//
// Keys: ↑/↓ (or k/j) move, Space ticks, Enter confirms, Esc goes one step
// back, Ctrl-C quits without writing. Run again at any time: the current file
// gives the defaults, and settings the wizard does not ask about are kept.
//
//   tools/configure/files.mjs     the files it writes, the backend probe (pure)
//   tools/configure/steps.mjs     the questions
//   tools/configure/terminal.mjs  keys, screen, widgets

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULTS, DEFAULT_PLUGINS } from '../plain.config.mjs';
import { DEFAULT_ENV_FILE, ROOT, envFilePath, listModules, parseEnv, resolveModule, splitList } from '../src/core/catalog.mjs';
import { DEPLOY, MANAGED, dspaceNotes, envFileText, nginxSite, systemdUnit } from './configure/files.mjs';
import { DONE, steps, usesSiteDir } from './configure/steps.mjs';
import { BACK, QUIT, Terminal, bold, dim, warn } from './configure/terminal.mjs';

/** Runs the steps in order (Esc: back to the previous shown step); true when the last one finished. */
async function runWizard(term, list) {
  const history = [];
  let i = 0;
  while (i < list.length) {
    const step = list[i];
    if (step.skip?.()) {
      i++;
      continue;
    }
    const shown = list.filter((s) => !s.skip?.());
    const r = await step.run(term, { title: step.title, step: `${shown.indexOf(step) + 1}/${shown.length}` });
    if (r === QUIT) {
      return false;
    }
    if (r === BACK) {
      i = history.length ? history.pop() : 0;
      continue;
    }
    if (r === DONE) {
      return true;
    }
    history.push(i);
    i++;
  }
  return false;
}

/** Writes the settings file (the previous one kept as .bak), the site directory and the chosen deploy files. */
function write(ctx) {
  const v = ctx.values;
  const at = (file) => path.join(ctx.root, file);
  mkdirSync(path.dirname(ctx.file), { recursive: true });
  if (existsSync(ctx.file)) {
    renameSync(ctx.file, `${ctx.file}.bak`);
  }
  writeFileSync(ctx.file, envFileText(v, ctx.previous), { mode: 0o600 });
  const written = [ctx.file];
  if (v.SITE_DIR && usesSiteDir(v)) {
    mkdirSync(path.resolve(ctx.root, v.SITE_DIR), { recursive: true });
  }
  const contents = {
    systemd: () => systemdUnit({
      root: ctx.root, node: process.execPath, user: os.userInfo().username,
      envFile: ctx.file, defaultEnvFile: at(DEFAULT_ENV_FILE),
    }),
    nginx: () => nginxSite({
      root: ctx.root, publicUrl: v.PUBLIC_URL, port: v.PORT, rest: v.REST, publicRest: v.PUBLIC_REST,
      uploadBytes: Number(ctx.previous.UPLOAD_LIMIT_BYTES ?? DEFAULTS.UPLOAD_LIMIT_BYTES),
    }),
  };
  for (const kind of ctx.deploy) {
    mkdirSync(path.dirname(at(DEPLOY[kind].file)), { recursive: true });
    writeFileSync(at(DEPLOY[kind].file), contents[kind]());
    written.push(at(DEPLOY[kind].file));
  }
  return written;
}

/** Plugins (core ones too: iiif's Mirador) and the theme of this configuration that have npm dependencies (`make deps`). */
function needingDependencies(v) {
  const plugins = [...new Set([...DEFAULT_PLUGINS, ...splitList(v.PLUGINS)])];
  const refs = [...plugins.map((ref) => [ref, 'plugin']), [v.THEME, 'theme']];
  return refs.filter(([ref, kind]) => {
    const href = resolveModule(ref, kind);
    return href.startsWith('file:') && existsSync(path.join(path.dirname(fileURLToPath(href)), 'package.json'));
  }).map(([ref]) => ref);
}

function nextSteps(ctx, written) {
  const v = ctx.values;
  const out = [bold('Written:'), ...written.map((f) => `  ${ctx.rel(f)}`), ''];
  const notes = dspaceNotes(v, ctx.backend);
  if (notes.length) {
    out.push(bold('Check in DSpace:'), ...notes.map((n) => `  ${warn('!')} ${n}`), '');
  }
  out.push(bold('Next:'));
  let n = 1;
  const deps = needingDependencies(v);
  if (deps.length) {
    out.push(`  ${n++}. make deps             ${dim(`# npm dependencies of ${deps.join(', ')}`)}`);
  }
  out.push(`  ${n++}. make run              ${dim(`# try it: http://localhost:${v.PORT} (Ctrl-C stops)`)}`);
  for (const kind of ctx.deploy) {
    const [first, ...rest] = DEPLOY[kind].install(ctx.root);
    out.push(`  ${n++}. ${first}`, ...rest.map((line) => `     ${line}`));
    if (kind === 'nginx' && v.PUBLIC_URL.startsWith('https:')) {
      out.push(`     sudo certbot --nginx -d ${new URL(v.PUBLIC_URL).hostname}`);
    }
  }
  out.push('', `Full guide: ${ctx.rel(path.join(ctx.root, 'docs/installation.md'))}`);
  return out.join('\n');
}

export async function main({ root = ROOT, env = process.env } = {}) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error(`make configure needs a terminal. Without one, copy local/plain.env.example to ${DEFAULT_ENV_FILE} and edit it.`);
    return 2;
  }
  // ENV_FILE= (no file at run time) still writes the default file here
  const file = envFilePath(env, root) ?? path.join(root, DEFAULT_ENV_FILE);
  const existing = existsSync(file);
  const previous = existing ? parseEnv(readFileSync(file, 'utf8')) : {};
  const modules = {};
  const ctx = {
    root, file, existing, previous,
    values: Object.fromEntries(Object.entries(previous).filter(([k]) => MANAGED.has(k))),
    backend: null,
    deploy: [],
    modules: (kind) => (modules[kind] ??= listModules(kind, root)),
    rel: (f) => (f.startsWith(root + path.sep) ? path.relative(root, f) : f),
  };
  const term = new Terminal();
  term.open();
  let done;
  try {
    done = await runWizard(term, steps(ctx));
  } finally {
    term.close();
  }
  if (!done) {
    console.log('Nothing was written.');
    return 130;
  }
  console.log(nextSteps(ctx, write(ctx)));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
