// Results grouped by kind under every search field while typing (the header
// field, the home page box, the search page, community and collection search
// tabs); "/" focuses the search field.
//
// dspace-iplweb quick search (feature S1 of docs/parity-iplweb.md; behaviour,
// texts and REST requests of dspace-iplweb's docs/quick-search.md).
//
// The search fields stay plain forms (they work without JavaScript). The
// server marks them with data-quick-search (core searchForm component, the
// search page form, this plugin's header form; data-quick-search="page" for the
// search page's own field, data-quick-search-scope for a fixed scope). With
// JavaScript (qs-loader.js in the bundle, ~0.7 KB gzipped: the "/" shortcut;
// qs.js, ~4 KB gzipped, a page script loaded when a marked field is first
// focused) typing shows the results grouped by kind under that field: Items,
// Authors (Person entities, then author names), Communities and collections,
// Subjects, and "Show all results for …" (which sends the field's own form).
// The browser never talks to REST: it asks this server's endpoint
// GET /_iplweb/quick-search?q=… (&scope=<uuid> for a field of a scoped form:
// the search within that community or collection), which runs dspace-iplweb's
// five discovery requests in parallel (with the visitor's login when logged
// in) and answers with an HTML fragment (or JSON with ?format=json).
// Answers for anonymous visitors are kept a short while (QUICK_SEARCH_CACHE_MS)
// in a bounded cache, and identical concurrent queries run once.
//
// Settings: `quickSearch: { enabled, resultsPerGroup, cacheMs, cacheMax }` in
// plain.config.mjs, or QUICK_SEARCH (0 = off: the plain header form only),
// QUICK_SEARCH_PER_GROUP (10, 1–50), QUICK_SEARCH_CACHE_MS (30000),
// QUICK_SEARCH_CACHE_MAX (500 queries).

import { promisify } from 'node:util';
import zlib from 'node:zlib';

import { isBackendDown } from '../../../src/core/api.mjs';
import { html } from '../../../src/core/html.mjs';
import { valueLanguages } from '../../../plugins/common/value-language.mjs';
import messages from './messages.mjs';
import {
  MAX_QUERY_LENGTH, buildGroups, facetValues, isSearchable, quickSearchRequests, quickSearchSettings, rankFacetValues, readScope,
} from './model.mjs';

export const ENDPOINT = '/_iplweb/quick-search';

/** Statuses of a search the repository cannot run (unknown filter or facet): an empty group, not an error. */
const UNSUPPORTED = [400, 404, 422];

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/**
 * A small LRU of finished searches with a time limit, plus coalescing of
 * identical searches that are running. Only complete answers (no failed
 * request) are kept.
 */
export function createSearchCache({ max, ttlMs }) {
  const entries = new Map();
  const running = new Map();
  return {
    async get(key, produce) {
      const entry = entries.get(key);
      if (entry && Date.now() - entry.at < ttlMs) {
        entries.delete(key);
        entries.set(key, entry);
        return { value: entry.value, state: 'hit' };
      }
      if (running.has(key)) {
        return { value: await running.get(key), state: 'joined' };
      }
      const promise = produce().finally(() => running.delete(key));
      running.set(key, promise);
      const value = await promise;
      if (value.complete && max > 0 && ttlMs > 0) {
        entries.delete(key);
        entries.set(key, { value, at: Date.now() });
        while (entries.size > max) {
          entries.delete(entries.keys().next().value);
        }
      }
      return { value, state: 'miss' };
    },
    clear: () => entries.clear(),
    size: () => entries.size,
  };
}

/** One REST read; a REST API that does not answer counts as a failed request (null). */
async function read(api, path) {
  try {
    return await api.get(path);
  } catch (error) {
    if (isBackendDown(error)) {
      console.warn(`quick search: REST did not answer: ${path}`, error.message);
      return null;
    }
    throw error;
  }
}

/**
 * The five requests of one query, in parallel. A group whose request fails
 * stays empty; `complete` is false then (the answer is not cached).
 */
export async function runSearch(api, query, size, scope = '', { lang = '', lookUp = null, get } = {}) {
  const answers = {};
  let complete = true;
  await Promise.all(quickSearchRequests(query, size, scope).map(async (r) => {
    let res = await read(api, r.path);
    if (res && !res.ok && r.fallbackPath && UNSUPPORTED.includes(res.status)) {
      res = await read(api, r.fallbackPath);
    }
    if (res?.ok) {
      answers[r.id] = res.body;
      return;
    }
    if (!res || !UNSUPPORTED.includes(res.status)) {
      complete = false;
      if (res) {
        console.warn(`quick search: ${r.id} failed (HTTP ${res.status})`);
      }
    }
  }));
  if (lookUp && answers.subjects) {
    // the subject facet has no language: each value shown is looked up once (remembered for an hour)
    const values = rankFacetValues(facetValues(answers.subjects), query);
    const facts = await Promise.all(values.map((v) => lookUp(api, 'subject', v.label, { get })));
    answers.subjectFacts = Object.fromEntries(values.map((v, i) => [v.label, facts[i]]));
  }
  return { groups: buildGroups(answers, query, size, scope, lang), complete };
}

/** The query of a request: trimmed, at most MAX_QUERY_LENGTH characters. */
export function readQuery(params) {
  return (params.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH).trim();
}

function badgeText(ctx, badge) {
  if (!badge) {
    return '';
  }
  if (badge.key) {
    return ctx.t(badge.key);
  }
  const key = `entity.${badge.entity}`;
  const text = ctx.t(key);
  return text === key ? badge.entity : text;
}

/** "Show all results": the search page with the query (and the scope). */
function allHref(query, scope) {
  return `/search?${new URLSearchParams({ query, ...(scope ? { scope } : {}) })}`;
}

const segments = (list) => list.map((s) => (s.match ? html`<mark>${s.text}</mark>` : s.text));

/** The HTML fragment qs.js puts under the search field. */
export function renderFragment(ctx, query, groups, scope = '') {
  const { t } = ctx;
  if (!isSearchable(query)) {
    return html`<p class="qs-msg">${t('qs.hint')}</p>`;
  }
  const count = groups.reduce((n, g) => n + g.results.length, 0);
  const all = allHref(query, scope);
  return html`<div id="qs-list" role="listbox" aria-label="${t('qs.results')}">
${groups.map((g) => html`<div class="qs-group" role="group" aria-labelledby="qs-g-${g.id}"><div class="qs-group-head"><span class="qs-group-title" id="qs-g-${g.id}">${t(`qs.group.${g.id}`)}</span></div>
${g.results.map((r) => {
    const badge = badgeText(ctx, r.badge);
    return html`<a class="qs-opt" role="option" aria-selected="false" tabindex="-1" id="${r.id}" href="${r.href}"><span class="qs-main"><span class="qs-title">${segments(r.title)}</span>${r.detail.length ? html`<span class="qs-detail">${segments(r.detail)}</span>` : ''}</span>${badge ? html`<span class="qs-badge">${badge}</span>` : ''}${r.count ? html`<span class="qs-count" aria-label="${t('qs.count', { count: r.count })}">${r.count}</span>` : ''}</a>`;
  })}</div>`)}
<div class="qs-group" role="group"><a class="qs-opt qs-all" role="option" aria-selected="false" tabindex="-1" id="qs-all" href="${all}"><span aria-hidden="true">→</span> ${t('qs.all', { query })}</a></div>
</div>
${count ? '' : html`<p class="qs-msg">${t('qs.empty', { query })}</p>`}
<div class="qs-foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> ${t('qs.keys.move')}</span><span><kbd>Tab</kbd> ${t('qs.keys.group')}</span><span><kbd>Enter</kbd> ${t('qs.keys.open')}</span><span><kbd>Esc</kbd> ${t('qs.keys.close')}</span></div>
<span hidden data-qs-status="${t('qs.status', { count })}"></span>`;
}

/** The same results as JSON (for other clients): groups with labels and links. */
export function renderJson(ctx, query, groups, scope = '') {
  return {
    query,
    scope: scope || null,
    groups: groups.map((g) => ({
      id: g.id,
      label: ctx.t(`qs.group.${g.id}`),
      results: g.results.map((r) => ({
        title: r.label,
        titleSegments: r.title,
        detail: r.detail.map((s) => s.text).join(''),
        detailSegments: r.detail,
        badge: badgeText(ctx, r.badge) || null,
        count: r.count ?? null,
        href: r.href,
      })),
    })),
    all: allHref(query, scope),
  };
}

async function compress(req, body) {
  const accepted = req.headers['accept-encoding'] ?? '';
  if (body.length < 1024) {
    return { body, encoding: null };
  }
  if (/\bbr\b/.test(accepted)) {
    return {
      body: await brotli(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }),
      encoding: 'br',
    };
  }
  if (/\bgzip\b/.test(accepted)) {
    return { body: await gzip(body, { level: 6 }), encoding: 'gzip' };
  }
  return { body, encoding: null };
}

export default {
  name: 'iplweb-quick-search',
  setup(app) {
    const settings = quickSearchSettings(app.config, process.env);
    app.messages(messages);
    if (!settings.enabled) {
      return; // the plain header form of the core layout
    }
    app.style(new URL('./qs.css', import.meta.url));
    // the bundle gets only the "/" shortcut and a loader (~0.7 KB gzipped);
    // the quick search itself is loaded when a search field is first focused
    app.script(new URL('./qs-loader.js', import.meta.url));
    app.pageScript('iplweb-quick-search', new URL('./qs.js', import.meta.url));
    const cache = createSearchCache({ max: settings.cacheMax, ttlMs: settings.cacheMs });
    app.quickSearchCache = cache;
    const lookUp = valueLanguages(); // the languages of subject values, remembered for an hour

    // The header field: still a plain form to /search. form[data-qs] carries the
    // endpoint, the script and the texts for every marked field of the page.
    app.component('headerSearch', (ctx) => html`<form class="quick-search qs" action="/search" role="search" data-qs="${ENDPOINT}" data-qs-script="${ctx.app.pageFileUrl('js', 'iplweb-quick-search')}" data-qs-recent="${ctx.t('qs.recent')}" data-qs-clear="${ctx.t('qs.recent.clear')}" data-qs-hint="${ctx.t('qs.hint')}" data-qs-loading="${ctx.t('qs.loading')}" data-qs-results="${ctx.t('qs.results')}">
    <input type="search" name="query" data-quick-search placeholder="${ctx.t('qs.input.placeholder')}" aria-label="${ctx.t('qs.input.label')}" title="${ctx.t('qs.open.hint')}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" maxlength="${MAX_QUERY_LENGTH}">
    <kbd class="qs-key" aria-hidden="true">/</kbd>
  </form>`);

    app.endpoint('GET', ENDPOINT, async (req, res, ctx) => {
      const query = readQuery(ctx.query);
      const scope = readScope(ctx.query.get('scope'));
      const json = ctx.query.get('format') === 'json';
      let groups = [];
      let state = 'none';
      if (isSearchable(query)) {
        const size = settings.resultsPerGroup;
        if (ctx.user) {
          // with the visitor's token: may find what only they can see, never shared
          ({ groups } = await runSearch(ctx.api, query, size, scope, { lang: ctx.lang, lookUp }));
          state = 'private';
        } else {
          let value;
          // per language: subjects and the names of communities and collections depend on it
          ({ value, state } = await cache.get(`${ctx.lang}|${size}|${scope}|${query}`,
            () => runSearch(ctx.api, query, size, scope, { lang: ctx.lang, lookUp, get: ctx.shared })));
          ({ groups } = value);
        }
      }
      const text = json
        ? JSON.stringify(renderJson(ctx, query, groups, scope))
        : String(renderFragment(ctx, query, groups, scope));
      const { body, encoding } = await compress(req, Buffer.from(text));
      const headers = {
        'Content-Type': json ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': ctx.user ? 'private, no-store' : `private, max-age=${Math.round(settings.cacheMs / 1000)}`,
        Vary: 'Cookie, Accept-Language, Accept-Encoding',
        'X-Robots-Tag': 'noindex',
        'X-Quick-Search-Cache': state,
        'X-Rest-Calls': String(ctx.api.log.length),
      };
      if (encoding) {
        headers['Content-Encoding'] = encoding;
      }
      res.writeHead(200, headers);
      res.end(body);
    });
  },
};
