// Hierarchical browse (browseType "hierarchicalBrowse", e.g. srsc): dspace-angular
// 10.1's ds-browse-by-taxonomy with its ds-vocabulary-treeview, rendered on the
// server. Angular keeps the tree in memory; here it lives in the URL:
//
//   f.<facetType>=<value>,equals  selected entries (repeated), exactly the
//                                 filters the "Browse" button sends to /search
//   expand=<entry id>             nodes whose expansion differs from the
//                                 default (repeated): with the usual
//                                 preloadLevel 1 these are the expanded nodes
//   more=<entry id>|*             one more page of children of a node, or of
//                                 the top level (*); repeated = more pages
//   q=<text>, qpage=<n>           tree search ("Search" button), its page
//   qexpand=<entry id>            nodes toggled while showing search results
//
// Everything is one GET form; its buttons are submit buttons named "do"
// (toggle:<id>, more:<id>, page:<n>, search, browse). A request with "do" is
// answered by a redirect to the new state (or to /search for "browse"), so the
// URL stays clean and the back button works; checkbox changes made before a
// click are kept because the checkboxes are part of the form.
//
// REST calls are Angular's: the vocabulary (preloadLevel), search/top, the
// children of every expanded node (page=k&size=… for "Load more"), and for a
// tree search vocabularies/<name>/entries?filter=…&exact=false, the entry
// detail of each hit and the /parent chain of each one.
//
// Unlike Angular, only the nodes used by items and their ancestors are shown
// (used.mjs), with the number of items of a node that has no used node below
// it; when no node is used the page says so instead of showing the tree.
// Then every page of a list of children is fetched at once (no "Load more"),
// so a used node is not hidden on a later page.

import { list } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { withQuery } from '../../src/layout/util.mjs';
import { normalize, usedNodes } from './used.mjs';

/** Most expanded nodes whose children are fetched for one page. */
export const MAX_EXPANDED = 60;
/** Most "Load more" pages of one node. */
export const MAX_MORE = 20;
/** Page size of a tree search (Angular's searchByQueryAndPage). */
const SEARCH_SIZE = 20;
const ROOT = '*';

/** The short id of an entry (otherInformation.id without the "<vocabulary>:" prefix). */
function shortId(entry, vocabulary) {
  const id = entry.otherInformation?.id ?? entry.id ?? '';
  return id.startsWith(`${vocabulary}:`) ? id.slice(vocabulary.length + 1) : id;
}

/** REST id of an entry detail: Angular's findEntryDetailById adds the vocabulary prefix (the colon stays as it is). */
function restId(id, vocabulary) {
  return encodeURIComponent(id.startsWith(`${vocabulary}:`) ? id : `${vocabulary}:${id}`).replace(/%3A/g, ':');
}

const hasChildren = (entry) => entry.otherInformation?.hasChildren === 'true';

/** The state of the tree from the query string. */
function readState(q, field) {
  const more = new Map();
  for (const id of q.getAll('more')) {
    if (id) {
      more.set(id, Math.min(MAX_MORE, (more.get(id) ?? 0) + 1));
    }
  }
  const qpage = Number.parseInt(q.get('qpage') ?? '1', 10);
  return {
    selected: q.getAll(`f.${field}`).filter(Boolean),
    expand: [...new Set(q.getAll('expand').filter(Boolean))],
    qexpand: [...new Set(q.getAll('qexpand').filter(Boolean))],
    more,
    text: (q.get('q') ?? '').trim(),
    qpage: Number.isFinite(qpage) && qpage > 1 ? qpage : 1,
  };
}

/** A query string as Angular's router writes it: commas, colons and slashes not encoded, spaces as %20. */
function queryString(pairs) {
  const enc = (v) => encodeURIComponent(v).replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%2F/g, '/');
  return pairs.map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
}

/** Flips one id in a list. */
const flip = (ids, id) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

/** The canonical URL of a state (the order of the parameters is fixed). */
function stateUrl(ctx, field, state, urlScope) {
  const params = [];
  if (urlScope) {
    params.push(['scope', urlScope]);
  }
  for (const v of state.selected) {
    params.push([`f.${field}`, v]);
  }
  for (const id of state.expand) {
    params.push(['expand', id]);
  }
  for (const [id, n] of state.more) {
    for (let i = 0; i < n; i += 1) {
      params.push(['more', id]);
    }
  }
  if (state.text) {
    params.push(['q', state.text]);
    if (state.qpage > 1) {
      params.push(['qpage', String(state.qpage)]);
    }
    for (const id of state.qexpand) {
      params.push(['qexpand', id]);
    }
  }
  const text = queryString(params);
  return `${ctx.url.pathname}${text ? `?${text}` : ''}`;
}

/** The redirect for a submitted action ("do"), or null. */
function actionRedirect(ctx, field, state, scope, urlScope) {
  const action = ctx.query.get('do');
  if (action === null) {
    return null;
  }
  if (action === 'browse') {
    // Angular's routerLink to /search with f.<facetType> and scope
    const params = state.selected.map((v) => [`f.${field}`, v]);
    if (scope) {
      params.push(['scope', scope]);
    }
    const text = queryString(params);
    return `/search${text ? `?${text}` : ''}`;
  }
  const next = { ...state, more: new Map(state.more) };
  const [kind, ...rest] = action.split(':');
  const arg = rest.join(':');
  if (kind === 'search') {
    // a new search starts on its first page, with its default expansion
    next.qpage = 1;
    next.qexpand = [];
  } else if (kind === 'toggle' && arg) {
    if (state.text) {
      next.qexpand = flip(state.qexpand, arg);
    } else {
      next.expand = flip(state.expand, arg);
    }
  } else if (kind === 'more' && arg) {
    next.more.set(arg, Math.min(MAX_MORE, (state.more.get(arg) ?? 0) + 1));
  } else if (kind === 'page') {
    const n = Number.parseInt(arg, 10);
    next.qpage = Number.isFinite(n) && n > 1 ? n : 1;
  }
  return stateUrl(ctx, field, next, urlScope);
}

/**
 * Fetches a paged list: the first page as Angular asks for it (no page or
 * size), then `extra` more pages with page=k&size=<size of the first page>,
 * as Angular's "Load more". Returns { entries, more } (more: pages left).
 */
async function pages(ctx, path, name, extra, searchParams = '') {
  const sep = path.includes('?') ? '&' : '?';
  const first = await ctx.api.get(`${path}${searchParams ? `${sep}${searchParams}` : ''}`, ctx.shared);
  if (!first.ok) {
    return { entries: [], more: false };
  }
  const page = first.body.page ?? { number: 0, totalPages: 1, size: 20 };
  const last = Math.min(page.totalPages - 1, extra);
  const rest = [];
  for (let k = 1; k <= last; k += 1) {
    const params = `page=${k}&size=${page.size}${searchParams ? `&${searchParams}` : ''}`;
    rest.push(ctx.api.get(`${path}${sep}${params}`, ctx.shared));
  }
  const answers = await Promise.all(rest);
  const entries = [first, ...answers].flatMap((r) => (r.ok ? list(r.body, name) : []));
  return { entries, more: last + 1 < page.totalPages };
}

/**
 * A tree node; `used` (from used.mjs, or null: everything) decides whether
 * the node can be expanded (a used node below it) and its count.
 */
function node(entry, vocabulary, level, used) {
  const value = normalize(entry.value);
  return {
    entry, id: shortId(entry, vocabulary), level, children: null, more: false,
    expandable: hasChildren(entry) && (!used || used.branches.has(value)),
    count: used?.kept.get(value) ?? null,
  };
}

/** Entries of a list shown in the tree: the used ones (and their ancestors) when that is known. */
const shownEntries = (entries, used) => (used ? entries.filter((e) => used.kept.has(normalize(e.value))) : entries);

/** Browse mode: top entries, then the children of every expanded node, level by level. */
async function browseTree(ctx, vocabulary, preloadLevel, state, used) {
  // filtered, a list is read whole: a used entry may be on any page
  const extra = (id) => (used ? MAX_MORE : state.more.get(id) ?? 0);
  const top = await pages(ctx, '/api/submission/vocabularyEntryDetails/search/top', 'vocabularyEntryDetails',
    extra(ROOT), `vocabulary=${encodeURIComponent(vocabulary)}`);
  const roots = shownEntries(top.entries, used).map((e) => node(e, vocabulary, 0, used));
  const toggled = new Set(state.expand);
  let level = roots;
  let budget = MAX_EXPANDED;
  while (level.length && budget > 0) {
    const open = level.filter((n) => n.expandable && ((n.level + 1 < preloadLevel) !== toggled.has(n.id))).slice(0, budget);
    budget -= open.length;
    await Promise.all(open.map(async (n) => {
      const children = await pages(ctx, `/api/submission/vocabularyEntryDetails/${restId(n.id, vocabulary)}/children`, 'children', extra(n.id));
      n.children = shownEntries(children.entries, used).map((e) => node(e, vocabulary, n.level + 1, used));
      n.more = children.more;
    }));
    level = open.flatMap((n) => n.children);
  }
  return { roots, more: top.more };
}

/**
 * Search mode (Angular's searchByQueryAndPage): the hits, the entry detail of
 * each, and the chain of parents up to the top; the tree is the hits with
 * their ancestors, the ancestors expanded with only the children on the way.
 */
async function searchTree(ctx, vocabulary, state, used) {
  const params = new URLSearchParams({ page: String(state.qpage - 1), size: String(SEARCH_SIZE), filter: state.text, exact: 'false' });
  const found = await ctx.api.get(`/api/submission/vocabularies/${encodeURIComponent(vocabulary)}/entries?${params}`);
  if (!found.ok) {
    return { roots: [], prev: false, next: false };
  }
  const page = found.body.page ?? { number: 0, totalPages: 1 };
  const hits = list(found.body, 'entries');
  const parents = new Map(); // id -> promise of the parent detail (or null)
  const parentOf = (detail) => {
    const id = shortId(detail, vocabulary);
    if (!detail.otherInformation?.parent) {
      return Promise.resolve(null);
    }
    if (!parents.has(id)) {
      parents.set(id, ctx.api.get(`/api/submission/vocabularyEntryDetails/${restId(id, vocabulary)}/parent`, ctx.shared)
        .then((r) => (r.ok && r.status !== 204 && r.body?.id ? r.body : null)));
    }
    return parents.get(id);
  };
  const chain = async (detail) => {
    const path = [detail];
    for (let p = await parentOf(detail); p && path.length < 20; p = await parentOf(p)) {
      path.unshift(p);
    }
    return path;
  };
  // filtered: only the hits used by items (their ancestors are then used too)
  const shownHits = used ? hits.filter((hit) => used.kept.has(normalize(hit.value))) : hits;
  const chains = await Promise.all(shownHits.map(async (hit) => {
    const detail = await ctx.api.get(`/api/submission/vocabularyEntryDetails/${restId(hit.otherInformation?.id ?? '', vocabulary)}`, ctx.shared);
    return detail.ok ? chain(detail.body) : [];
  }));
  // merge the chains into one tree, in the order of the hits
  const nodes = new Map();
  const roots = [];
  for (const path of chains) {
    let parent = null;
    path.forEach((detail, level) => {
      const id = shortId(detail, vocabulary);
      let n = nodes.get(id);
      if (!n) {
        n = node(detail, vocabulary, level, used);
        n.gathered = [];
        nodes.set(id, n);
        (parent ? parent.gathered : roots).push(n);
      } else if (parent && !parent.gathered.includes(n)) {
        parent.gathered.push(n);
      }
      parent = n;
    });
  }
  // expanded: nodes with gathered children, unless toggled; toggled leaves of
  // the search load their children like any expanded node
  const toggled = new Set(state.qexpand);
  const load = [];
  for (const n of nodes.values()) {
    const open = (n.gathered.length > 0) !== toggled.has(n.id);
    if (open && n.gathered.length) {
      n.children = n.gathered;
    } else if (open && n.expandable && load.length < MAX_EXPANDED) {
      load.push(n);
    }
  }
  await Promise.all(load.map(async (n) => {
    const children = await pages(ctx, `/api/submission/vocabularyEntryDetails/${restId(n.id, vocabulary)}/children`, 'children',
      used ? MAX_MORE : state.more.get(n.id) ?? 0);
    n.children = shownEntries(children.entries, used).map((e) => node(e, vocabulary, n.level + 1, used));
    n.more = children.more;
  }));
  return { roots, prev: page.number > 0, next: page.number + 1 < page.totalPages };
}

// Font Awesome's fa-angle-right / fa-angle-down, drawn by browse.css
const chevron = (open) => html`<i class="tree-chevron${open ? ' open' : ''}" aria-hidden="true"></i>`;

function renderNodes(ctx, nodes, field, selected, shown) {
  const { t } = ctx;
  return nodes.map((n) => {
    const { entry } = n;
    const value = `${entry.value},equals`;
    const isSelected = selected.has(value);
    shown.add(value);
    const { expandable } = n;
    const open = expandable && n.children !== null;
    const note = entry.otherInformation?.note;
    const toggle = expandable
      ? html`<button type="submit" name="do" value="toggle:${n.id}" class="tree-toggle" aria-label="toggle ${entry.display}" aria-expanded="${open ? 'true' : 'false'}">${chevron(open)}</button>`
      : html`<span class="tree-toggle" aria-hidden="true">${chevron(false)}</span>`;
    const children = open
      ? html`<ul role="group">${renderNodes(ctx, n.children, field, selected, shown)}${n.more
        ? html`<li class="tree-load-more"><button type="submit" name="do" value="more:${n.id}" class="button secondary small" aria-label="${t('ng:vocabulary-treeview.load-more')}">${t('ng:vocabulary-treeview.load-more')}...</button></li>`
        : ''}</ul>`
      : '';
    return html`<li role="treeitem" aria-level="${n.level + 1}"${expandable ? html` aria-expanded="${open ? 'true' : 'false'}"` : ''}>
<div class="tree-node${expandable ? '' : ' leaf'}">${toggle}<label${isSelected ? html` class="selected"` : ''}${note ? html` title="${note}"` : ''}><input type="checkbox" name="f.${field}" value="${value}"${isSelected ? html` checked` : ''}${entry.selectable === false ? html` disabled` : ''}><span>${entry.display}</span></label>${n.count === null ? '' : html`<span class="count">${n.count}</span>`}</div>${children}</li>`;
  });
}

/**
 * The hierarchical browse: the tree view and the "Browse" button. Returns
 * { redirect } for a submitted action, else { content, heading, breadcrumb }.
 * `fixedScope`: the community or collection of a comcol browse tab (Angular
 * passes it to the search); on /browse/<id> ?scope= is kept instead (Angular's
 * queryParamsHandling "merge").
 */
export async function taxonomyView(ctx, id, def, fixedScope = null) {
  const { t } = ctx;
  const field = def.facetType ?? 'subject';
  const { vocabulary } = def;
  const state = readState(ctx.query, field);
  const urlScope = fixedScope ? null : ctx.query.get('scope') || null;
  const scope = fixedScope || urlScope;
  const redirect = actionRedirect(ctx, field, state, scope, urlScope);
  if (redirect) {
    return { redirect };
  }
  const [vocab, used] = await Promise.all([
    ctx.api.get(`/api/submission/vocabularies/${encodeURIComponent(vocabulary)}`, ctx.shared),
    usedNodes(ctx, def, scope),
  ]);
  const heading = t('ng:browse.title', { field: t(`ng:browse.metadata.${vocabulary}`), startsWith: '', value: '' }).trim();
  const breadcrumbKey = `ng:browse.metadata.${id}.breadcrumbs`;
  const breadcrumb = t(breadcrumbKey) === breadcrumbKey ? heading : t(breadcrumbKey);
  if (used && !used.any) {
    return { content: html`<p class="empty taxonomy-empty">${t('browse.hierarchy.empty')}</p>`, heading, breadcrumb };
  }
  // Angular: the vocabulary's preloadLevel when above 1, else 1
  const preloadLevel = vocab.ok && vocab.body.preloadLevel > 1 ? vocab.body.preloadLevel : 1;
  const searching = Boolean(state.text);
  const tree = searching ? await searchTree(ctx, vocabulary, state, used) : await browseTree(ctx, vocabulary, preloadLevel, state, used);

  const selected = new Set(state.selected);
  const shown = new Set();
  const nodes = renderNodes(ctx, tree.roots, field, selected, shown);
  // selections not shown as a checkbox (collapsed, or outside the search) are kept
  const hiddenSelected = state.selected.filter((v) => !shown.has(v));
  const descriptionKey = `ng:browse.metadata.${vocabulary}.tree.description`;
  const description = t(descriptionKey) === descriptionKey ? descriptionKey.slice(3) : t(descriptionKey);
  const placeholder = t('ng:vocabulary-treeview.search.form.search-placeholder');
  const hidden = (name, values) => values.map((v) => html`<input type="hidden" name="${name}" value="${v}">`);
  const moreIds = [...state.more].flatMap(([mid, n]) => Array(n).fill(mid));
  const resetUrl = withQuery(ctx.url, { q: null, qpage: null, qexpand: null, [`f.${field}`]: null, do: null });
  const label = (key) => t(`ng:vocabulary-treeview.search.form.${key}`);
  ctx.useScript('browse-taxonomy');

  const content = html`<form class="taxonomy" action="${ctx.url.pathname}" method="get">
${hidden('scope', urlScope ? [urlScope] : [])}${hidden('expand', state.expand)}${hidden('more', moreIds)}${searching ? html`${hidden('qpage', state.qpage > 1 ? [state.qpage] : [])}${hidden('qexpand', state.qexpand)}` : ''}${hidden(`f.${field}`, hiddenSelected)}
<div class="vocabulary-treeview">
${description ? html`<div class="alert alert-info" role="alert">${description}</div>` : ''}
<div class="treeview-header">
<div class="input-group">
<input type="text" name="q" value="${state.text}" aria-label="${placeholder}" placeholder="${placeholder}">
<button type="submit" name="do" value="search" class="button secondary${searching ? '' : ' disabled'}" aria-label="${label('search')}"${searching ? '' : html` aria-disabled="true"`}>${label('search')}</button><a class="button secondary reset" href="${resetUrl}" role="button" aria-label="${label('reset')}">${label('reset')}</a><button type="button" class="button secondary disabled" aria-label="${label('add')}" aria-disabled="true">${label('add')}</button>
</div>
</div>
<div class="treeview-container">
<div aria-live="polite">${tree.roots.length === 0 ? html`<h2 class="no-result">${t('ng:vocabulary-treeview.search.no-result')}</h2>` : ''}</div>
<ul class="tree" role="tree">${nodes}${tree.more
    ? html`<li class="tree-load-more"><button type="submit" name="do" value="more:${ROOT}" class="button secondary small" aria-label="${t('ng:vocabulary-treeview.load-more')}">${t('ng:vocabulary-treeview.load-more')}...</button></li>`
    : ''}</ul>
</div>
${tree.prev || tree.next ? html`<div class="tree-pages">${tree.prev ? html`<button type="submit" name="do" value="page:${state.qpage - 1}" class="button secondary">${t('ng:browse.taxonomy.show_previous_results')}</button>` : ''}${tree.next ? html`<button type="submit" name="do" value="page:${state.qpage + 1}" class="button secondary">${t('ng:browse.taxonomy.show_next_results')}</button>` : ''}</div>` : ''}
</div>
<button type="submit" name="do" value="browse" class="button taxonomy-browse">${t('ng:browse.taxonomy.button')}</button>
</form>`;
  return { content, heading, breadcrumb };
}
