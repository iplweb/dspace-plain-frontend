# Benchmarks

How fast plain shows a page compared with dspace-angular, measured in a real
browser on the same DSpace and the same data. The script is
[`bench/browser/compare.mjs`](../bench/browser/compare.mjs); anyone can repeat
the measurement against their own sites.

## Setup (9 December 2026)

- **Data:** a test copy of a university repository, DSpace 10.1, 11,083 items;
  one backend, one Solr, one PostgreSQL shared by all frontends.
- **Frontends:**
  - **plain** 0.1.1 (commit 02d472b), dspace theme, `INSTANT_NAV=off`,
    plugin `iplweb-quick-search`, its page cache on (the default);
  - **Angular**: dspace-angular 10.1 as built by dspace-iplweb, from an
    experimental branch with frontend speed-ups (SSR on, its server-side
    cache on);
  - **Turbo**: [dspace-turbo-frontend](https://github.com/iplweb/dspace-turbo-frontend)
    (archived), a read-only experiment that reads the DSpace database and
    Solr directly, with its Rust engine and memcached in front. A reference
    point for "how fast can it be", not a product.
- **Browser:** headless Chromium 159, 1280×800, a fresh context (empty
  browser cache) for every load; one warm-up and three measured loads per
  page, the median shown.
- **Machine:** AMD Ryzen 9 9950X (32 threads), 60 GB RAM; browser, frontends
  and DSpace on the same host, so there is no network latency. 1-minute load
  below 0.5 before each run; nothing else heavy was running.

Columns: **TTFB** time to the first byte of the page (server time),
**FCP** first contentful paint (the visitor sees content), **Load** the load
event, **Data** everything transferred, **Requests**. Times in ms.

## Server page caches warm

What a visitor gets for a page somebody has already opened.

| Page | Frontend | TTFB | FCP | Load | Data | Requests |
|---|---|---:|---:|---:|---:|---:|
| `/` | plain | 1 | **56** | 28 | 275 KB | 10 |
| | Angular | 4 | 248 | 479 | 8,654 KB* | 30 |
| | Turbo | 4 | 40 | 28 | 419 KB | 10 |
| `/search?query=test` | plain | 1 | **40** | 31 | 125 KB | 16 |
| | Angular | 2 | 260 | 120 | 2,685 KB | 45 |
| | Turbo | 2 | 36 | 46 | 160 KB | 9 |
| `/browse/author` | plain | 1 | **28** | 23 | 107 KB | 6 |
| | Angular | 2 | 280 | 134 | 2,606 KB | 25 |
| | Turbo | 2 | 32 | 27 | 146 KB | 7 |
| `/community-list` | plain | 1 | **28** | 22 | 109 KB | 6 |
| | Angular | 2 | 280 | 147 | 2,609 KB | 24 |
| | Turbo | 2 | 28 | 23 | 153 KB | 7 |

\* About 6 MB of it is that site's home-page banner photo; without it
Angular's home page is about 2.6 MB, like its other pages.

## Server page caches bypassed

Every load gets a unique `?nc=…` parameter, so no frontend can answer from
its page cache and each page is built anew from DSpace (DSpace's own Solr and
database caches stay warm). Turbo's `/` is measured as `/home`, because it
redirects `/` and drops the query string.

| Page | Frontend | TTFB | FCP | Load | Data | Requests |
|---|---|---:|---:|---:|---:|---:|
| `/` | plain | 47 | **96** | 74 | 275 KB | 10 |
| | Angular | 203 | 528 | 768 | 8,706 KB* | 31 |
| | Turbo | 13 | 48 | 39 | 419 KB | 10 |
| `/search?query=test` | plain | 72 | **108** | 101 | 125 KB | 16 |
| | Angular | 2 | 272 | 124 | 2,685 KB | 45 |
| | Turbo | 19 | 48 | 53 | 160 KB | 9 |
| `/browse/author` | plain | 9 | **32** | 27 | 107 KB | 6 |
| | Angular | 2 | 268 | 134 | 2,606 KB | 25 |
| | Turbo | 8 | 40 | 34 | 146 KB | 7 |
| `/community-list` | plain | 4 | **32** | 26 | 109 KB | 6 |
| | Angular | 2 | 268 | 126 | 2,609 KB | 24 |
| | Turbo | 15 | 40 | 36 | 153 KB | 7 |

Angular's TTFB of 2 ms on search, browse and the community list is not a fast
server: for those pages its server sends the application shell, and the
browser then loads about 2.5 MB of JavaScript and asks the REST API for the
content. The cost shows in FCP instead.

## What it means

- **plain shows content 5–10 times sooner than Angular** (28–56 ms against
  250–280 ms with caches warm; 32–108 ms against 270–530 ms without) and
  transfers about 20 times less data. Angular's floor is the time to download,
  parse and run its JavaScript, which no server cache removes.
- **plain and Turbo are level when the page cache is warm.** Without it Turbo
  builds the home page and search results faster (13–19 ms against 47–72 ms),
  because it reads PostgreSQL and Solr directly, while plain asks the DSpace
  REST API like any other client. plain stays on the REST API by design: it
  works with any DSpace 10 without database access, and DSpace's permission
  rules are applied by DSpace itself.
- The differences grow on a slow network or a phone: plain's pages need no
  JavaScript to show, and its requests are a fraction of Angular's.

## Caveats

- One machine, one data set, everything local; absolute numbers will differ
  elsewhere, the ratios less so.
- "idle" (not shown) includes Playwright's ~500 ms network-quiet window for
  every frontend; the raw output of the script has it.
- The Angular build measured has the experimental speed-ups of dspace-iplweb;
  stock dspace-angular 10.1 was not measured separately.

## Repeating it

```bash
mkdir /tmp/bench && cd /tmp/bench && npm i playwright-core playwright
npx playwright install chromium   # or pass CHROME=/path/to/chrome
SITES='plain=http://localhost:4400,angular=http://localhost:4000' \
  node /path/to/dspace-plain-frontend/bench/browser/compare.mjs
NOCACHE=1 SITES=… node /path/to/dspace-plain-frontend/bench/browser/compare.mjs
```

Run it on a quiet machine, and run the sites one after another, not in
parallel.
