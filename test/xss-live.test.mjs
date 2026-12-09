// Stored XSS with poisoned data from a real DSpace: the site runs against a
// proxy (test/helpers/poison-proxy.mjs) that puts a numbered payload into
// every piece of data people type in (titles, authors, all other metadata,
// names of communities, collections, files and people, file descriptions,
// browse and facet values, search highlights, alerts), and a crawler visits a
// sample of the pages (a few of each kind) and their live-search fragments,
// plus every GET form with payloads in its fields. DSpace is only read.
// Skipped when the backend does not answer.
//
//   REST=http://localhost:8080/server node --test test/xss-live.test.mjs
//
// Settings (environment):
//   XSS_PAGES=300        most pages visited (default 300)
//   XSS_PER_PATTERN=3    pages of one kind (/items/:id, /search?query, ...)
//   XSS_USER, XSS_PASSWORD  also crawl logged in (edit forms, MyDSpace, admin); GET only
//   XSS_PLUGINS=a,b      plugins added to the default ones (e.g. contrib iplweb-*)
//   XSS_MODES=text,url   payloads: text (composite; addresses as javascript:), url (every value
//                        a javascript: address); default both, one crawl each
//   XSS_REPORT=file.md   write the report there, with what was left unpoisoned
// The proxy lets through no writes to DSpace but logging in and out.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

import config from '../plain.config.mjs';
import { createServer } from '../src/core/server.mjs';
import { buildApp } from '../src/main.mjs';
import { poisonProxy } from './helpers/poison-proxy.mjs';
import { crawl, pattern, REFLECTED_BASE, statusCounts } from './helpers/xss-crawl.mjs';

const REST = process.env.REST ?? config.rest;
let backendUp = false;
try {
  backendUp = (await fetch(`${REST}/api`, { signal: AbortSignal.timeout(3000) })).ok;
} catch (error) {
  if (!(error instanceof TypeError || error.name === 'TimeoutError')) {
    throw error;
  }
}
const skip = backendUp ? false : `backend ${REST} not available`;
const MAX = Number(process.env.XSS_PAGES ?? 300);
const PER = Number(process.env.XSS_PER_PATTERN ?? 3);

let proxy;
let server;
let base;

before(async () => {
  if (!backendUp) {
    return;
  }
  proxy = await poisonProxy(REST);
  const extra = (process.env.XSS_PLUGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const app = await buildApp({
    ...config, plugins: [...config.plugins, ...extra], rest: proxy.rest, publicRest: proxy.rest, cache: { max: 0 },
  });
  server = createServer(app).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  await proxy?.close();
});

const SEEDS = ['/', '/home', '/community-list', '/search', '/search?view=grid', '/search?query=a', '/browse/title',
  '/browse/author', '/browse/subject', '/browse/dateissued', '/browse/map', '/statistics', '/info/feedback',
  '/info/accessibility', '/login', '/news', '/announcement', '/search?configuration=person', '/search?configuration=orgunit',
  '/search?configuration=project'];

async function login() {
  const response = await fetch(`${base}/login`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: process.env.XSS_USER, password: process.env.XSS_PASSWORD, next: '/' }),
  });
  const cookies = response.headers.getSetCookie().map((c) => c.split(';')[0]);
  assert.ok(response.status === 303 || response.status === 302, `login: ${response.status}`);
  return cookies.join('; ');
}

/** An address with payloads shortened to <payload n>. */
const short = (url) => decodeURIComponent(url.replace(/\+/g, ' ')).replace(/X(\d+) onmouseover=[\s\S]*?<\/xss-\1>(?=[^<]*(&|$| \[))/g, '<payload $1>').slice(0, 200);

/** Groups findings: one line per (kind, data source, page kind). */
function report(label, pages, reflected) {
  const rows = new Map();
  for (const page of pages) {
    for (const f of page.findings) {
      const source = f.n >= REFLECTED_BASE
        ? `reflected: ${reflected.get(f.n)?.url} ?${reflected.get(f.n)?.field}`
        : proxy.registry.get(f.n)?.where ?? `#${f.n}`;
      const where = pattern(new URL(page.url.replace(/ \[.*\]$/, ''), 'http://x').pathname);
      const key = `${f.severity}|${f.kind}|${f.n >= REFLECTED_BASE ? source.replace(/ \?.*/, '') : source}|${where}`;
      const row = rows.get(key) ?? {
        severity: f.severity, kind: f.kind, source, where, page: short(page.url), count: 0, detail: f.detail, snippet: f.snippet,
      };
      row.count += 1;
      rows.set(key, row);
    }
  }
  const sorted = [...rows.values()].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'xss' ? -1 : 1));
  const statuses = statusCounts(pages);
  const refused = [...new Set(proxy.stats.refused)];
  const lines = [`## ${label}`, '', `${pages.length} answers (${statuses}); ${proxy.registry.entries.length} poisoned values, ${proxy.stats.poisoned} REST answers poisoned.`,
    ...(refused.length ? ['', `Writes refused by the proxy (read only): ${refused.map((r) => `\`${r}\``).join(', ')}`] : []), ''];
  if (!sorted.length) {
    lines.push('Nothing found.', '');
  }
  for (const r of sorted) {
    lines.push(`- **${r.severity} / ${r.kind}** on \`${r.where}\` (${r.count}×), data: \`${r.source}\``, `  - e.g. \`${r.page}\``,
      `  - ${r.detail}`, `  - \`${r.snippet.replaceAll('`', "'")}\``);
  }
  const visited = [...new Set(pages.map((p) => pattern(p.url.replace(/ \[.*\]$/, ''))))].sort();
  lines.push('', `<details><summary>${visited.length} kinds of page visited</summary>`, '', ...visited.map((v) => `- \`${v}\``), '', '</details>', '');
  return { text: lines.join('\n'), rows: sorted, xss: sorted.filter((r) => r.severity === 'xss') };
}

const reports = [];
// text: the composite payload (a javascript: address for values that look like one);
// url: every value a javascript: address (any field that becomes a link)
const MODES = (process.env.XSS_MODES ?? 'text,url').split(',').map((m) => m.trim()).filter(Boolean);

/** Crawls once per mode; fails on any XSS found in any of them. */
async function crawlModes(t, label, options) {
  const found = [];
  for (const mode of MODES) {
    proxy.registry.mode = mode;
    const { pages, reflected } = await crawl({ base, maxPages: MAX, perPattern: PER, ...options });
    const r = report(`${label}, payloads: ${mode}`, pages, reflected);
    reports.push(r.text);
    t.diagnostic(`${mode}: ${r.text.split('\n')[2]}`);
    for (const x of r.rows) {
      t.diagnostic(`${mode}: ${x.severity} ${x.kind} on ${x.where}: ${x.source} (${x.count}×)`);
    }
    found.push(...r.xss.map((x) => `${mode}: ${x.kind} on ${x.where}: ${x.source}`));
  }
  assert.deepEqual(found, []);
}

test('anonymous: no poisoned data becomes markup or script', { skip, timeout: 30 * 60000 }, async (t) => {
  await crawlModes(t, 'Anonymous', { seeds: SEEDS });
});

const loggedIn = process.env.XSS_USER && process.env.XSS_PASSWORD ? skip : 'XSS_USER / XSS_PASSWORD not set';
test('logged in: no poisoned data becomes markup or script', { skip: loggedIn, timeout: 30 * 60000 }, async (t) => {
  const cookie = await login();
  const seeds = [...SEEDS, '/mydspace', '/profile', '/subscriptions', '/admin/search', '/admin/workflow', '/processes',
    '/access-control/epeople', '/access-control/groups', '/admin/registries/metadata', '/admin/registries/bitstream-formats',
    '/admin/system-wide-alert', '/admin/reports/collections', '/admin/reports/queries', '/admin/ldn', '/notifications/suggestion-targets',
    '/auditlogs', '/submit/select', '/admin/curation-tasks'];
  await crawlModes(t, 'Logged in', { seeds, cookie });
});

/** What the proxy left unpoisoned on purpose: the test says nothing about these. */
function skippedReport() {
  const rows = [...proxy.registry.skipped].sort((a, b) => b[1] - a[1]);
  return ['## Not poisoned (not covered by this test)', '',
    'Configuration, fixed names and fields that steer the program, left as they are so that pages work:', '',
    ...rows.map(([what, n]) => `- \`${what}\` (${n}×)`), ''].join('\n');
}

after(async () => {
  if (process.env.XSS_REPORT && reports.length) {
    await writeFile(process.env.XSS_REPORT, `# XSS with poisoned data\n\nREST: ${REST}\n\n${reports.join('\n')}\n${skippedReport()}`);
  }
});
