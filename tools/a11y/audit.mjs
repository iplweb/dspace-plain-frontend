// Accessibility audit (docs/accessibility-audit.md): starts the site in each
// profile (theme + plugins) against a DSpace backend, collects a sample of
// the pages with the XSS crawler (a few of each kind, GET only, nothing is
// changed), opens them in Chromium (tools/a11y/browser.py: axe-core, keyboard,
// reflow, text spacing, headings, the accessibility tree, a virtual screen
// reader), then does a few tasks with the keyboard through the reader
// (tools/a11y/journeys.py), and writes the report to local/a11y/<date>/:
// report.json, summary.md, aria/ (accessibility trees), reader/ (what the
// reader says on each page) and journeys/ (what it says along each task).
//
//   make a11y                          (the demo backend: make a11y-demo)
//   REST=https://repo.example.org/server node tools/a11y/audit.mjs
//
// Settings (environment):
//   REST                 backend (default http://localhost:18080/server, the demo)
//   A11Y_PROFILES        dspace,plain,iplweb (default all three)
//   A11Y_VARIANTS        light,dark,contrast,mobile (default all four)
//   A11Y_PAGES           most pages per profile and account (default 60)
//   A11Y_PER_KIND        pages of one kind (/items/:id, /search?query, ...) (default 2)
//   A11Y_USER, A11Y_PASSWORD  also audit logged in; read from local/a11y/demo.env
//                        when not set (make a11y-demo writes it); A11Y_USER=- : anonymous only
//   A11Y_LANGUAGE        the site's first language (default pl)
//   A11Y_OUT             report directory (default local/a11y/<date-time>)
//   A11Y_READER          0: without the virtual screen reader (default on)
//
// Needs uv: Playwright and axe-core come with `uv run --with` (versions
// pinned below), the browser with
// `uv run --no-project --with playwright==1.66.1 playwright install chromium`.
// The virtual screen reader comes from npm (`npm pack`, version and checksum
// pinned below) into the user's cache, once.

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import config from '../../plain.config.mjs';
import { createServer } from '../../src/core/server.mjs';
import { buildApp } from '../../src/main.mjs';
import { presetById } from '../../contrib/themes/iplweb/engine/presets.mjs';
import { crawl, pattern } from '../../test/helpers/xss-crawl.mjs';
import { summarize } from './summary.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const PYTHON_DEPS = ['--with', 'playwright==1.66.1', '--with', 'axe-playwright-python==0.1.10'];

// @guidepup/virtual-screen-reader (MIT): its browser bundle, one file without
// dependencies; the checksum is npm's ("dist.integrity") for this version
export const READER = {
  name: '@guidepup/virtual-screen-reader', version: '0.33.0',
  integrity: 'sha512-CXMkIx19oFZ7BS7TcvDibXn6A2RsEs8nVX9IijHW7HQ0qTGHgc2WErkaMi12YPQi1Zypxr36NfRYWgBxUNvMtQ==',
  file: 'package/lib/esm/index.browser.js',
};

// journeys per account (tools/a11y/journeys.py JOURNEYS), for the progress line
const JOURNEYS = { anonymous: 6, 'logged-in': 2 };

/** The reader's bundle in the user's cache, fetched with npm the first time; its path. */
export function readerBundle() {
  const cache = path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), '.cache'), 'dspace-plain-frontend', 'a11y');
  const bundle = path.join(cache, `virtual-screen-reader-${READER.version}.js`);
  if (existsSync(bundle)) {
    return bundle;
  }
  mkdirSync(cache, { recursive: true });
  const work = mkdtempSync(path.join(tmpdir(), 'plain-a11y-reader-'));
  try {
    const tarball = execFileSync('npm', ['pack', '--silent', '--pack-destination', work, `${READER.name}@${READER.version}`],
      { encoding: 'utf8' }).trim().split('\n').pop();
    const file = path.join(work, tarball);
    const sum = `sha512-${createHash('sha512').update(readFileSync(file)).digest('base64')}`;
    if (sum !== READER.integrity) {
      throw new Error(`${READER.name}@${READER.version}: checksum ${sum}, expected ${READER.integrity}`);
    }
    writeFileSync(bundle, execFileSync('tar', ['-xzOf', file, READER.file], { maxBuffer: 16 * 1024 * 1024 }));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return bundle;
}

const env = process.env;
const REST = env.REST || 'http://localhost:18080/server';
const PROFILES = (env.A11Y_PROFILES || 'dspace,plain,iplweb').split(',').map((s) => s.trim()).filter(Boolean);
const VARIANTS = (env.A11Y_VARIANTS || 'light,dark,contrast,mobile').split(',').map((s) => s.trim()).filter(Boolean);
const PAGES = Number(env.A11Y_PAGES || 60);
const PER_KIND = Number(env.A11Y_PER_KIND || 2);
const LANGUAGE = env.A11Y_LANGUAGE || 'pl';
const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const OUT = path.resolve(ROOT, env.A11Y_OUT || `local/a11y/${stamp}`);

/** A11Y_USER / A11Y_PASSWORD, or the demo backend's account from local/a11y/demo.env. */
function account() {
  if (env.A11Y_USER === '-') {
    return null;
  }
  if (env.A11Y_USER && env.A11Y_PASSWORD) {
    return { user: env.A11Y_USER, password: env.A11Y_PASSWORD };
  }
  const file = path.join(ROOT, 'local/a11y/demo.env');
  if (!existsSync(file)) {
    return null;
  }
  const values = Object.fromEntries(readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  return values.A11Y_USER && values.A11Y_PASSWORD ? { user: values.A11Y_USER, password: values.A11Y_PASSWORD } : null;
}

// The home page of the iplweb profile: the portal with every part on, as a
// university repository would have it (contrib/plugins/iplweb-portal).
const PORTAL = {
  topbar: { links: [{ label: { pl: 'Strona uczelni', en: 'University' }, href: 'https://example.org/' }, { label: 'Kontakt', href: '/info/feedback' }] },
  brand: { title: { pl: 'Repozytorium', en: 'Repository' }, subtitle: { pl: 'Otwarte zasoby nauki', en: 'Open science' } },
  nav: { home: true, links: [{ label: { pl: 'O repozytorium', en: 'About' }, href: '/info/about' }] },
  hero: { eyebrow: 'Repozytorium', title: { pl: 'Wiedza\nw otwartym dostępie', en: 'Knowledge\nin open access' }, lead: { pl: 'Publikacje, dane i prace dyplomowe.', en: 'Publications, data and theses.' } },
  popular: { queries: ['test', { pl: 'dane', en: 'data' }] },
  stats: { counters: ['items', 'authors'] },
  communities: {},
  recent: { covers: { label: 'DEMO' } },
  browse: true,
  authors: { title: { pl: 'Dla autorów', en: 'For authors' }, text: { pl: 'Zdeponuj swoją pracę.', en: 'Deposit your work.' }, button: { label: { pl: 'Jak to zrobić?', en: 'How?' }, href: '/info/feedback' } },
  footer: { columns: [{ lines: ['ul. Przykładowa 1', '00-001 Miasto'] }, { title: 'Repozytorium', links: [{ label: 'Zbiory', href: '/community-list' }] }], copyright: '© {year} Uczelnia' },
};

/** Theme and extra plugins of each profile; iplweb as iplweb's installations run. */
function profileConfig(name, siteRoot) {
  if (name === 'dspace' || name === 'plain') {
    return { theme: name, plugins: [] };
  }
  if (name === 'iplweb') {
    const dir = path.join(siteRoot, 'iplweb');
    mkdirSync(path.join(dir, 'appearance'), { recursive: true });
    writeFileSync(path.join(dir, 'portal.json'), JSON.stringify(PORTAL));
    writeFileSync(path.join(dir, 'appearance/theme.json'), JSON.stringify(presetById('university').theme));
    return {
      theme: 'iplweb', siteDir: dir,
      plugins: ['iplweb-site', 'iplweb-portal', 'iplweb-quick-search', 'iplweb-share', 'iplweb-citation', 'iplweb-follow'],
    };
  }
  throw new Error(`unknown profile "${name}" (A11Y_PROFILES: dspace, plain, iplweb)`);
}

async function startSite(name, siteRoot) {
  const profile = profileConfig(name, siteRoot);
  const languages = [LANGUAGE, ...config.languages.filter((l) => l !== LANGUAGE)];
  const app = await buildApp({
    ...config, ...profile, plugins: [...config.plugins, ...profile.plugins], rest: REST, publicRest: REST,
    languages, colorScheme: 'auto', cache: { max: 0 },
  });
  const server = createServer(app).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function login(base, { user, password }) {
  const response = await fetch(`${base}/login`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: user, password, next: '/' }),
  });
  assert.ok(response.status === 303 || response.status === 302, `login as ${user}: ${response.status}`);
  return response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

// Where the crawler starts: every kind of public page reachable from these.
const SEEDS = ['/', '/community-list', '/search', '/search?view=grid', '/search?query=test', '/browse/title',
  '/browse/author', '/browse/subject', '/browse/dateissued', '/statistics', '/info/feedback', '/info/accessibility',
  '/login', '/search?configuration=person', '/search?configuration=orgunit',
  '/search?configuration=project', '/this-page-does-not-exist'];
// Logged in: the user's own pages (not the administration).
const USER_SEEDS = ['/mydspace', '/profile', '/subscriptions', '/submit/select'];
// Never the administration and editing pages: staff tools, audited apart if needed.
const STAFF = /^\/(admin|access-control|processes|auditlogs|notifications|workflowitems|workspaceitems|edit-items|items\/[^/]+\/(edit|bitstreams|request-a-copy)|(communities|collections)\/[^/]+\/edit|bitstreams\/[^/]+\/edit)/;

/** A sample of the pages: HTML, a few of each kind, at most PAGES. */
async function pagesOf(base, seeds, cookie, auth) {
  const { pages } = await crawl({ base, seeds, cookie, maxPages: PAGES * 4, perPattern: PER_KIND, reflect: false });
  const kinds = new Map();
  const chosen = [];
  for (const p of pages) {
    const url = p.url.replace(/ \[.*\]$/, '');
    if (url !== p.url || !/html/.test(p.type) || ![200, 404].includes(p.status) || STAFF.test(url)) {
      continue; // live-search fragments, files, errors, staff pages
    }
    const kind = pattern(url);
    const n = kinds.get(kind) ?? 0;
    if (n >= PER_KIND || chosen.some((c) => c.url === url)) {
      continue;
    }
    kinds.set(kind, n + 1);
    chosen.push({ url, kind, auth });
  }
  return chosen.slice(0, PAGES);
}

/** Runs tools/a11y/browser.py on the pages (or journeys.py on a profile); resolves to its result lines. */
function browse(job, script = 'browser.py', total = job.pages.length * job.variants.length) {
  return new Promise((resolve, reject) => {
    const child = spawn('uv', ['run', '--quiet', '--no-project', ...PYTHON_DEPS, 'python', '-I', `tools/a11y/${script}`], {
      cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'],
    });
    let out = '';
    let done = 0;
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const lines = out.split('\n').length - 1;
      if (lines > done) {
        done = lines;
        process.stderr.write(`\r  ${job.profile} ${job.auth ?? job.pages[0]?.auth}${script === 'browser.py' ? '' : ' journeys'}: ${done}/${total}`);
      }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      process.stderr.write('\n');
      if (code !== 0) {
        reject(new Error(`tools/a11y/${script} exited with ${code}`));
        return;
      }
      resolve(out.split('\n').filter(Boolean).map((line) => JSON.parse(line)));
    });
    child.stdin.end(JSON.stringify(job));
  });
}

async function main() {
  try {
    await fetch(`${REST}/api`, { signal: AbortSignal.timeout(5000) });
  } catch (error) {
    if (error instanceof TypeError || error.name === 'TimeoutError') {
      console.error(`The backend ${REST} does not answer. The demo backend: make a11y-demo`);
      process.exit(2);
    }
    throw error;
  }
  mkdirSync(OUT, { recursive: true });
  const siteRoot = mkdtempSync(path.join(tmpdir(), 'plain-a11y-'));
  const creds = account();
  const reader = process.env.A11Y_READER === '0' ? null : readerBundle();
  const results = [];
  const started = new Date().toISOString();
  try {
    for (const name of PROFILES) {
      console.error(`Profile ${name}`);
      const { server, base } = await startSite(name, siteRoot);
      try {
        const runs = [{ auth: 'anonymous', seeds: SEEDS, cookie: '' }];
        if (creds) {
          runs.push({ auth: 'logged-in', seeds: [...USER_SEEDS, ...SEEDS.slice(0, 4)], cookie: await login(base, creds) });
        }
        for (const run of runs) {
          const pages = await pagesOf(base, run.seeds, run.cookie, run.auth);
          console.error(`  ${run.auth}: ${pages.length} pages × ${VARIANTS.length} variants`);
          results.push(...await browse({ base, profile: name, cookie: run.cookie, pages, variants: VARIANTS, out: OUT, reader }));
          if (reader) {
            // tasks done with the keyboard, heard through the reader; the login journey with the account
            const login = run.auth === 'anonymous' && creds ? { user: creds.user, password: creds.password } : null;
            results.push(...await browse({ base, profile: name, auth: run.auth, cookie: run.cookie, out: OUT, reader, login },
              'journeys.py', JOURNEYS[run.auth]));
          }
        }
      } finally {
        server.close();
      }
    }
  } finally {
    rmSync(siteRoot, { recursive: true, force: true });
  }
  const meta = {
    started, finished: new Date().toISOString(), rest: REST, profiles: PROFILES, variants: VARIANTS, language: LANGUAGE,
    loggedIn: Boolean(creds), pages: PAGES, perKind: PER_KIND, tools: [...PYTHON_DEPS.filter((d) => d !== '--with'), ...(reader ? [`${READER.name}==${READER.version}`] : [])],
  };
  writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ meta, results }, null, 1));
  writeFileSync(path.join(OUT, 'summary.md'), summarize(meta, results));
  console.error(`\nReport: ${path.relative(ROOT, OUT)}/summary.md (all data: report.json, accessibility trees: aria/, what the screen reader says: reader/, journeys/)`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
