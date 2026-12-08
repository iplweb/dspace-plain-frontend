// Authors, editors and advisors suggested from the names already in the
// repository while typing (submission form, metadata editor).
//
// While typing a name into a plain name field, a list under the field offers
// the names already in the repository, with their item counts, and as the
// last option "Add new: «typed text»" (keeps the text).
//
// An iplweb extra, not in dspace-angular 10.1: Angular suggests only for
// fields with an authority or a vocabulary; a stock dc.contributor.author is
// a onebox (or a "name" pair) without either. Opt-in: PLUGINS=iplweb-name-suggest
// (docs/name-suggest.md). Nothing changes in DSpace: the value saved is the
// text, as if typed.
//
//   GET  /_iplweb/name-suggest?field=<metadata>&q=<text>     JSON for the page script (logged in only):
//        { field, query, names: [{ value, count }], status }; the server asks REST as the user:
//          GET /api/discover/facets/<facet>?prefix=<text>&size=<n>
//          GET /api/discover/browses/<index>/entries?sort=default,ASC&startsWith=<text>&size=<n>
//        (sources per field: settings.mjs), merged and ranked (model.mjs); answers kept a
//        short while per user, at most NAME_SUGGEST_RATE requests a minute per session.
//   /<workspaceitems|workflowitems>/<id>/edit/name-suggest?section=&field=&index=[&q=]
//        without JavaScript: the "Find" button next to a field saves the form, then opens
//        this page (action open:name-suggest:<query>); "Use" or "Add as new" saves the
//        value at that position (PATCH as the form's save) and goes back to the form.
//
// Markup: slot submission.field.row (a hook and the "Find" button in each row of a
// configured field), submission.header and item.edit.metadata (the settings of the
// page script). Browser: ns-loader.js in the bundle of logged-in visitors loads
// ns.js on pages that have the settings (also after a plain:load content swap).

import { isBackendDown } from '../../../src/core/api.mjs';
import { html } from '../../../src/core/html.mjs';
import { editUrl, loadEnv, mydspaceUrl } from '../../../plugins/submission/edit.mjs';
import { fieldValues, isVirtual } from '../../../plugins/submission/model.mjs';
import { metadataOps } from '../../../plugins/submission/patch.mjs';
import { patchSubmission } from '../../../plugins/submission/rest.mjs';
import messages from './messages.mjs';
import {
  MAX_QUERY_LENGTH, browseFor, cleanQuery, createCache, createRateLimiter, isSearchable, mergeNames, namesOf, sourcePath,
} from './model.mjs';
import { nameSuggestSettings } from './settings.mjs';

export const ENDPOINT = '/_iplweb/name-suggest';
const SCRIPT = 'iplweb-name-suggest';
/** Answers of a source the repository does not have (unknown facet or browse index): no names, not an error. */
const UNSUPPORTED = [400, 404, 422];
/** Input types that get suggestions; others (vocabularies, lookups, relations) have their own. */
const KINDS = new Set(['onebox', 'name']);

/** Does a form field get suggestions? */
export function eligible(settings, field) {
  return Boolean(field) && KINDS.has(field.kind) && !field.readOnly && !field.vocabulary && !field.relationship
    && field.metadata?.length === 1 && settings.fields.includes(field.metadata[0]);
}

/** One REST read; a REST API that does not answer counts as a failed request (null). */
async function read(api, path) {
  try {
    return await api.get(path);
  } catch (error) {
    if (isBackendDown(error)) {
      console.warn(`name suggest: REST did not answer: ${path}`, error.message);
      return null;
    }
    throw error;
  }
}

/** The sources of a field with "browse" resolved to the browse index that covers it. */
async function resolveSources(ctx, sources, field) {
  if (!sources.some((s) => s.type === 'browse' && !s.name)) {
    return sources;
  }
  const r = await read(ctx.api, '/api/discover/browses');
  const index = r?.ok ? browseFor(r.body?._embedded?.browses, field) : null;
  return sources.map((s) => (s.type === 'browse' && !s.name ? (index ? { type: 'browse', name: index } : null) : s))
    .filter(Boolean)
    // the same index named twice: asked once
    .filter((s, i, all) => all.findIndex((o) => o.type === s.type && o.name === s.name) === i);
}

/**
 * The names for a query: every source of the field asked in parallel, as the
 * visitor. A failed request leaves its names out and the answer is not kept.
 * @returns {Promise<{ names: {value: string, count: number|null}[], complete: boolean, state: string }>}
 */
export async function suggestNames(ctx, settings, cache, field, query) {
  const q = cleanQuery(query);
  const sources = isSearchable(q) ? await resolveSources(ctx, settings.sources.get(field) ?? [], field) : [];
  if (!sources.length) {
    return { names: [], complete: true, state: 'none' };
  }
  // per user: discovery shows each user what they may see
  const key = `${ctx.user?.uuid ?? ''}|${field}|${settings.limit}|${q.toLowerCase()}`;
  const { value, state } = await cache.get(key, async () => {
    let complete = true;
    const lists = await Promise.all(sources.map(async (source) => {
      const r = await read(ctx.api, sourcePath(source, q, settings.limit));
      if (r?.ok) {
        return namesOf(source, r.body);
      }
      if (!r || !UNSUPPORTED.includes(r.status)) {
        complete = false;
        if (r) {
          console.warn(`name suggest: ${source.type} ${source.name} failed (HTTP ${r.status})`);
        }
      }
      return [];
    }));
    return { names: mergeNames(lists, q, settings.limit), complete };
  });
  return { ...value, state };
}

function sendJson(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex',
    ...headers,
  });
  res.end(text);
}

/** The settings of the page script (texts, endpoint, script URL), on pages with name fields. */
function configMarkup(ctx, extra = {}) {
  const { t } = ctx;
  return html`<span hidden data-ns-config data-ns-endpoint="${ENDPOINT}" data-ns-script="${ctx.app.pageFileUrl('js', SCRIPT)}"
 data-ns-new="${t('ns.new')}" data-ns-list="${t('ns.list')}" data-ns-count="${t('ns.count')}" data-ns-failed="${t('ns.failed')}"${extra.fields ? html` data-ns-fields="${extra.fields}"` : ''}></span>`;
}

/** The section, field and position a lookup page is about (404 when it does not fit). */
function findTarget(ctx, env, settings) {
  const s = env.sections.find((x) => x.id === ctx.query.get('section') && x.type === 'submission-form' && !x.readOnly);
  const field = s?.parsed.fields.find((f) => f.key === ctx.query.get('field'));
  if (!s || !eligible(settings, field)) {
    ctx.fail(404);
  }
  const plain = fieldValues(field, s.data).filter((v) => !isVirtual(v));
  // 'N' (a row added by the script) or anything else that is not a position: a new value
  const n = Number.parseInt(ctx.query.get('index') ?? '', 10);
  const index = Number.isInteger(n) && n >= 0 && n < plain.length ? n : plain.length;
  return {
    s, field, plain, index,
  };
}

/** The values of a field after putting `value` at `index` (a new value when index is past the end). */
export function placeValue(field, plain, index, value) {
  const next = plain.map((v) => ({
    value: v.value, language: v.language ?? null, authority: v.authority ?? null, confidence: v.confidence ?? -1, securityLevel: v.securityLevel ?? null,
  }));
  const fresh = (old = {}) => ({
    value, language: old.language ?? null, authority: null, confidence: -1, securityLevel: old.securityLevel ?? null,
  });
  if (index < next.length) {
    if (next[index].value !== value) {
      next[index] = fresh(next[index]);
    }
  } else if (field.repeatable || !next.length) {
    next.push(fresh());
  } else {
    next[next.length - 1] = fresh(next[next.length - 1]);
  }
  return next;
}

export default {
  name: 'iplweb-name-suggest',
  setup(app) {
    const settings = nameSuggestSettings(app.config, process.env);
    for (const problem of settings.problems) {
      console.warn(`iplweb-name-suggest: ${problem}`);
    }
    app.messages(messages);
    if (!settings.fields.length) {
      console.warn('iplweb-name-suggest: no field gets suggestions (NAME_SUGGEST_FIELDS / NAME_SUGGEST_SOURCES)');
      return;
    }
    app.style(new URL('./ns.css', import.meta.url), { scope: 'user' });
    app.script(new URL('./ns-loader.js', import.meta.url), { scope: 'user' });
    app.pageScript(SCRIPT, new URL('./ns.js', import.meta.url));
    const cache = createCache({ max: settings.cacheMax, ttlMs: settings.cacheMs });
    const limiter = createRateLimiter({ perMinute: settings.ratePerMinute });
    app.nameSuggestCache = cache;

    // the settings of the page script, when the form has a field with suggestions
    app.slot('submission.header', (ctx, env) => (env.sections.some((s) => s.type === 'submission-form' && !s.readOnly
      && s.parsed?.fields.some((f) => eligible(settings, f) || (f.group ?? []).some((g) => eligible(settings, g))))
      ? configMarkup(ctx) : ''));

    // each row of such a field: the hook of the script and, without JavaScript, "Find"
    app.slot('submission.field.row', (ctx, row) => {
      const { field } = row;
      if (!eligible(settings, field)) {
        return '';
      }
      const hook = html`<span class="ns-hook" hidden data-ns="${field.metadata[0]}" data-ns-kind="${field.kind}"></span>`;
      if (row.group) {
        return hook; // a cell of a group row: suggestions with JavaScript only
      }
      const query = new URLSearchParams({ section: row.sectionId, field: field.key, index: String(row.index) });
      const label = field.label || field.metadata[0];
      return html`${hook}<button type="submit" class="button small secondary ns-find js-hide" name="_action" value="open:name-suggest:${query}" formnovalidate title="${ctx.t('ns.find.label', { field: label })}" aria-label="${ctx.t('ns.find.label', { field: label })}">${ctx.t('ns.find')}</button>`;
    });

    // the item metadata editor (plugins/edit-item): the fields as a list, for the script
    app.slot('item.edit.metadata', (ctx) => configMarkup(ctx, { fields: settings.fields.join(',') }));

    app.endpoint('GET', ENDPOINT, async (req, res, ctx) => {
      if (!ctx.session) {
        sendJson(res, 403, { error: 'Log in first.' });
        return;
      }
      const field = ctx.query.get('field') ?? '';
      if (!settings.fields.includes(field)) {
        sendJson(res, 404, { error: 'No suggestions for this field.' });
        return;
      }
      const query = cleanQuery(ctx.query.get('q'));
      if (!isSearchable(query)) {
        sendJson(res, 200, {
          field, query, names: [], status: ctx.t('ns.hint'),
        });
        return;
      }
      const allowed = limiter.allow(ctx.session.id);
      if (!allowed.ok) {
        sendJson(res, 429, { error: ctx.t('ns.failed') }, { 'Retry-After': String(allowed.retryAfterS) });
        return;
      }
      const { names, state } = await suggestNames(ctx, settings, cache, field, query);
      sendJson(res, 200, {
        field,
        query,
        names,
        status: names.length ? ctx.t('ns.status', { count: names.length }) : ctx.t('ns.status.none'),
      }, { 'X-Name-Suggest-Cache': state, 'X-Rest-Calls': String(ctx.api.log?.length ?? 0) });
    });

    // without JavaScript: the list of names for one value of the submission form
    for (const kind of ['workspaceitems', 'workflowitems']) {
      app.route(`/${kind}/:id/edit/name-suggest`, async (ctx) => {
        ctx.requireLogin();
        const { t } = ctx;
        const env = await loadEnv(ctx, kind, ctx.params.id, { query: new URLSearchParams() });
        const {
          s, field, plain, index,
        } = findTarget(ctx, env, settings);
        const back = `${editUrl(kind, env.id)}#section_${s.id}`;
        const label = field.label || field.metadata[0];

        if (ctx.req.method === 'POST') {
          const form = await ctx.readForm();
          const value = String(form.get('value') ?? '').replace(/\s+/g, ' ').trim();
          if (!value) {
            ctx.redirect(back);
          }
          const metadata = field.metadata[0];
          const ops = metadataOps(s.id, metadata, fieldValues(field, s.data), placeValue(field, plain, index, value));
          if (!ops.length) {
            ctx.redirect(back); // the name was already there ("Add as new" of the text as saved)
          }
          // PATCH /api/submission/<kind>/<id>, as the form's save
          const r = await patchSubmission(ctx.api, kind, env.id, ops);
          if (!r.ok) {
            ctx.flash(r.error.formMessage(t), 'error');
            ctx.redirect(ctx.url.pathname + ctx.url.search);
          }
          ctx.flash(t('ns.saved', { field: label, name: value }), 'success');
          ctx.redirect(back);
        }

        const query = cleanQuery(ctx.query.get('q') ?? plain[index]?.value ?? '');
        const { names } = isSearchable(query)
          ? await suggestNames(ctx, settings, cache, field.metadata[0], query)
          : { names: [] };
        const title = t('ns.title');
        const hidden = { section: s.id, field: field.key, index: String(index) };
        return {
          title,
          body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { href: back, label: t('ng:submission.edit.title') }, { label: title }])}
<h1>${title}: ${label}</h1>
<p>${t('ns.intro')}</p>
<form class="search-form" method="get" role="search">
${Object.entries(hidden).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<input type="search" name="q" value="${query}" maxlength="${MAX_QUERY_LENGTH}" aria-label="${t('ns.query')}" placeholder="${t('ns.query')}">
<button type="submit">${t('ns.search')}</button>
</form>
<form method="post" class="ui-form wide ns-lookup">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
${isSearchable(query) ? '' : html`<p class="muted">${t('ns.hint')}</p>`}
${names.length ? html`<ul class="ns-results" aria-label="${t('ns.list')}">${names.map((n) => html`<li><span class="ns-name">${n.value}</span>${n.count !== null ? html` <span class="ns-count" title="${t('ns.count', { count: n.count })}">${n.count}</span>` : ''}
<button type="submit" class="button small secondary" name="value" value="${n.value}" aria-label="${t('ns.use.label', { name: n.value })}">${t('ns.use')}</button></li>`)}</ul>`
    : (isSearchable(query) ? html`<p class="empty">${t('ns.none')}</p>` : '')}
<div class="ui-actions">${query ? html`<button type="submit" class="button" name="value" value="${query}">${t('ns.new.button', { text: query })}</button>` : ''}
<a class="button secondary" href="${back}">${t('ng:submission.general.cancel')}</a></div>
</form>`,
          ui: true,
        };
      }, { methods: ['POST'], cache: false });
    }
  },
};
