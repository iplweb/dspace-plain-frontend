// Page-load comparison of DSpace frontends in a real browser (docs/benchmarks.md).
//
//   SITES='plain=http://host:4411,angular=http://host:8096' \
//   CHROME=/path/to/chrome [NOCACHE=1] node bench/browser/compare.mjs
//
// Needs playwright-core (not a dependency of plain: npm i playwright-core in a
// scratch directory and run from there, or set NODE_PATH). For each site and
// page: a fresh browser context per load (empty browser cache), one warm-up
// load and three measured ones, the median printed. Times in ms:
//   TTFB  responseStart of the navigation (server time + network);
//   FCP   first-contentful-paint;
//   load  the load event; idle Playwright's networkidle (includes its ~500 ms
//   quiet window); KB all bytes transferred; req number of requests.
// NOCACHE=1 appends a unique ?nc=<tag>-<n> to every load, so server-side page
// caches miss (DSpace's own Solr and database caches stay warm).
// PAGES overrides the page list (comma-separated paths).
import { chromium } from 'playwright-core';

const sites = Object.fromEntries((process.env.SITES ?? '').split(',').filter(Boolean)
  .map((pair) => { const i = pair.indexOf('='); return [pair.slice(0, i), pair.slice(i + 1).replace(/\/$/, '')]; }));
if (!Object.keys(sites).length) {
  console.error('SITES=name=url,name=url is required');
  process.exit(2);
}
const pages = (process.env.PAGES ?? '/,/search?query=test,/browse/author,/community-list').split(',');
const nocache = process.env.NOCACHE === '1';
const tag = Date.now().toString(36);
let n = 0;
const url = (base, path) => (nocache ? `${base}${path}${path.includes('?') ? '&' : '?'}nc=${tag}-${n++}` : base + path);

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
console.log(['site', 'page', 'TTFB', 'FCP', 'load', 'idle', 'KB', 'req'].join('\t'));
for (const [name, base] of Object.entries(sites)) {
  for (const path of pages) {
    const runs = [];
    for (let i = 0; i < 4; i++) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      const t0 = Date.now();
      await page.goto(url(base, path), { waitUntil: 'load' });
      const load = Date.now() - t0;
      await page.waitForLoadState('networkidle');
      const idle = Date.now() - t0;
      const m = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        const resources = performance.getEntriesByType('resource');
        return {
          ttfb: nav.responseStart,
          fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN,
          bytes: resources.reduce((sum, r) => sum + (r.transferSize || 0), nav.transferSize || 0),
          reqs: resources.length + 1,
        };
      });
      runs.push({ ...m, load, idle });
      await context.close();
    }
    const measured = runs.slice(1);
    const median = (key) => measured.map((r) => r[key]).sort((a, b) => a - b)[1];
    console.log([name, path, Math.round(median('ttfb')), Math.round(median('fcp')), median('load'), median('idle'),
      Math.round(median('bytes') / 1024), median('reqs')].join('\t'));
  }
}
await browser.close();
