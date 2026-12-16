// Controlled vocabularies of the submission form (dspace-angular's
// vocabulary treeview modal and the authority lookup of onebox/lookup
// fields). A page here: /<kind>/<id>/edit/vocabulary?section=<s>&field=<key>
//
//   hierarchical (e.g. srsc): the tree, level by level
//     GET /api/submission/vocabularyEntryDetails/search/top?vocabulary=<name>
//     GET /api/submission/vocabularyEntryDetails/<id>/children
//     GET /api/submission/vocabularyEntryDetails/<id>/parent
//   flat (authority lookup), and the tree's search:
//     GET /api/submission/vocabularies/<name>/entries?filter=…&exact=false
//
// The chosen entries are added to the field (PATCH like the form's save).
// /_subm/vocab?name=&filter= gives the same entries as JSON for suggestions
// while typing (submission.js).

import { html, raw } from '../../src/core/html.mjs';
import { fieldValues } from './model.mjs';
import { metadataOps } from './patch.mjs';
import { groupOps, hasVirtualValues, storedRows } from './group.mjs';
import { patchSubmission, vocabulary, vocabularyEntries } from './rest.mjs';
import { editUrl, loadEnv, mydspaceUrl } from './edit.mjs';

const SEP = '\u001f';

/**
 * An entry for the suggestions: display, value, authority, and detail, the
 * display after the value and a separator ("Nowak, Jan — Unit — ORCID …" →
 * "Unit — ORCID …"), or '' when the display is the value or something else.
 */
export function suggestion(e) {
  const value = e.value ?? '';
  const display = e.display ?? value;
  const rest = value && display.startsWith(value) ? display.slice(value.length) : '';
  const detail = /^\s*[—–(:;,·|-]/.test(rest) ? rest.replace(/^\s*[—–:;,·|-]?\s*/, '').trim() : '';
  return { display, value, authority: e.authority ?? null, detail };
}
const PAGE = 20;

/**
 * The field of ?section=&field=: a field of the form, or a cell of a group
 * row, field=<group key>|<inner key>|<row id> (a stored row). { s, field, group, row }
 */
function findField(ctx, env) {
  const s = env.sections.find((x) => x.id === ctx.query.get('section') && x.type === 'submission-form');
  const [key, innerKey, row] = String(ctx.query.get('field') ?? '').split('|');
  let field = s?.parsed.fields.find((f) => f.key === key);
  let group = null;
  if (field && innerKey !== undefined) {
    group = field.group ? field : null;
    field = group?.group.find((f) => f.key === innerKey);
    const rows = group ? storedRows(group, s.data) : [];
    const rowOk = Boolean(row) && rows.some((r) => r.id === row);
    if (!group || !rowOk || group.readOnly || hasVirtualValues(group, s.data)) {
      ctx.fail(404);
    }
  }
  if (!s || !field || !field.vocabulary || field.readOnly || s.readOnly) {
    ctx.fail(404);
  }
  return { s, field, group, row: row ?? null };
}

/** The group's rows with the chosen value in one cell of a stored row (findField checked it exists). */
export function groupRowsWith(group, data, field, row, chosen) {
  const m = field.metadata[0];
  const rows = storedRows(group, data);
  const target = rows.find((r) => r.id === row);
  const main = target.cells[group.mandatoryField];
  const previous = target.cells[m];
  // the related values take the main value's language and level, the main one keeps its own
  const like = m === group.mandatoryField ? previous : main;
  target.cells[m] = { ...chosen, language: like?.language ?? null, securityLevel: like?.securityLevel ?? null };
  return rows;
}

async function treeLevel(ctx, name, node, page) {
  const path = node
    ? `/api/submission/vocabularyEntryDetails/${encodeURIComponent(node)}/children?page=${page}&size=${PAGE}`
    : `/api/submission/vocabularyEntryDetails/search/top?vocabulary=${encodeURIComponent(name)}&page=${page}&size=${PAGE}`;
  const [r, parent, self] = await Promise.all([
    ctx.api.get(path),
    node ? ctx.api.get(`/api/submission/vocabularyEntryDetails/${encodeURIComponent(node)}/parent`) : null,
    node ? ctx.api.get(`/api/submission/vocabularyEntryDetails/${encodeURIComponent(node)}`) : null,
  ]);
  return {
    entries: r.body?._embedded?.vocabularyEntryDetails ?? r.body?._embedded?.children ?? [],
    page: r.body?.page ?? { number: 0, totalPages: 0 },
    parent: parent?.ok ? parent.body : null,
    self: self?.ok ? self.body : null,
  };
}

export function registerVocabulary(app) {
  for (const kind of ['workspaceitems', 'workflowitems']) {
    app.route(`/${kind}/:id/edit/vocabulary`, async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const env = await loadEnv(ctx, kind, ctx.params.id, { query: new URLSearchParams() });
      const { s, field, group, row } = findField(ctx, env);
      const voc = await vocabulary(ctx.api, field.vocabulary);
      const back = `${editUrl(kind, env.id)}#section_${s.id}`;
      // a group cell holds one value
      const repeatable = !group && (field.repeatable || field.kind === 'tag');

      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        const chosen = form.getAll('entry').map((v) => {
          const [authority, ...rest] = v.split(SEP);
          return { value: rest.join(SEP), authority: authority || null, confidence: authority ? 600 : -1 };
        }).filter((v) => v.value);
        const free = (form.get('free') ?? '').trim();
        if (free && !field.closed) {
          chosen.push({ value: free, authority: null, confidence: -1 });
        }
        if (chosen.length && group) {
          const ops = groupOps(s.id, group, s.data, groupRowsWith(group, s.data, field, row, chosen[0]));
          if (ops.length) {
            const r = await patchSubmission(ctx.api, kind, env.id, ops);
            if (!r.ok) {
              ctx.flash(r.error.formMessage(t), 'error');
              ctx.redirect(ctx.url.pathname + ctx.url.search);
            }
          }
          ctx.flash(t('ng:submission.sections.general.save_success_notice'), 'success');
        } else if (chosen.length) {
          const metadata = field.metadata[0];
          const stored = fieldValues(field, s.data).filter((v) => v.metadata === metadata);
          const plain = stored.filter((v) => !String(v.authority ?? '').startsWith('virtual::'));
          const kept = repeatable ? plain.map((v) => ({
            value: v.value, language: v.language, authority: v.authority, confidence: v.confidence,
          })) : [];
          const known = new Set(kept.map((v) => v.value));
          const next = [...kept, ...(repeatable ? chosen : chosen.slice(0, 1)).filter((v) => !known.has(v.value))];
          const ops = metadataOps(s.id, metadata, stored, next);
          if (ops.length) {
            const r = await patchSubmission(ctx.api, kind, env.id, ops);
            if (!r.ok) {
              ctx.flash(r.error.formMessage(t), 'error');
              ctx.redirect(ctx.url.pathname + ctx.url.search);
            }
          }
          ctx.flash(t('ng:submission.sections.general.save_success_notice'), 'success');
        }
        ctx.redirect(back);
      }

      const filter = (ctx.query.get('filter') ?? '').trim();
      const node = ctx.query.get('node') ?? '';
      const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
      let entries = [];
      let pageInfo = { number: 0, totalPages: 0 };
      let level = null;
      if (voc?.hierarchical && !filter) {
        level = await treeLevel(ctx, field.vocabulary, node, page);
        ({ entries } = level);
        pageInfo = level.page;
      } else if (filter || !voc?.hierarchical) {
        const body = await vocabularyEntries(ctx.api, field.vocabulary, {
          filter, exact: false, page, size: PAGE,
        });
        entries = filter || voc?.scrollable ? (body?._embedded?.entries ?? []) : [];
        pageInfo = body?.page ?? pageInfo;
      }
      // a group cell: only that row's value is current (another row may use the same entry)
      const current = new Set(group
        ? [storedRows(group, s.data).find((r) => r.id === row)?.cells[field.metadata[0]]?.value].filter(Boolean)
        : fieldValues(field, s.data).map((v) => v.value));
      // the field as asked (a group cell: group|inner|row), kept by links and the search
      const fieldParam = ctx.query.get('field') ?? field.key;
      const base = `${ctx.url.pathname}?section=${encodeURIComponent(s.id)}&field=${encodeURIComponent(fieldParam)}`;
      const title = voc?.hierarchical ? t('ng:vocabulary-treeview.header') : t('ng:form.lookup');
      const descKey = `ng:vocabulary-treeview.tree.description.${field.vocabulary}`;
      const type = repeatable ? 'checkbox' : 'radio';
      return {
        title,
        body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { href: back, label: t('ng:submission.edit.title') }, { label: title }])}
<h1>${title}: ${field.label}</h1>
${t(descKey) !== descKey ? html`<div class="subm-alert info">${t(descKey)}</div>` : ''}
<form class="search-form" method="get" role="search">
<input type="hidden" name="section" value="${s.id}"><input type="hidden" name="field" value="${fieldParam}">
<input type="search" name="filter" value="${filter}" placeholder="${t('ng:vocabulary-treeview.search.form.search-placeholder')}" aria-label="${t('ng:vocabulary-treeview.search.form.search-placeholder')}">
<button type="submit">${t('ng:vocabulary-treeview.search.form.search')}</button>
${filter || node ? html`<a class="button secondary" href="${base}">${t('ng:vocabulary-treeview.search.form.reset')}</a>` : ''}
</form>
${level?.self ? html`<p class="subm-tree-path">${level.parent ? html`<a href="${base}&node=${encodeURIComponent(level.parent.id)}">↑ ${level.parent.display}</a>` : html`<a href="${base}">↑ ${t('ng:vocabulary-treeview.header')}</a>`} › <strong>${level.self.display}</strong></p>` : ''}
<form method="post" class="ui-form wide">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
${entries.length ? html`<ul class="subm-tree">${entries.map((e, i) => {
    const hasChildren = e.otherInformation?.hasChildren === 'true';
    const selectable = e.selectable !== false;
    const id = `entry-${i}`;
    return html`<li><label for="${id}"${e.otherInformation?.note ? html` title="${e.otherInformation.note}"` : ''}><input type="${type}" name="entry" id="${id}" value="${e.authority ?? ''}${SEP}${e.value}"${current.has(e.value) ? raw(' checked disabled') : ''}${selectable ? '' : raw(' disabled')}> ${e.display ?? e.value}</label>
${hasChildren && e.id && !filter ? html` <a class="subm-tree-open" href="${base}&node=${encodeURIComponent(e.id)}" aria-label="${e.display}">›</a>` : ''}</li>`;
  })}</ul>` : html`<p class="empty">${voc?.hierarchical || filter ? t('ng:vocabulary-treeview.search.no-result') : t('subm.vocab.type')}</p>`}
${ctx.c.pagination({ page: pageInfo.number, totalPages: pageInfo.totalPages })}
${field.closed ? '' : html`${ctx.c.uiText({ name: 'free', label: t('subm.vocab.free'), value: filter })}`}
<div class="ui-actions"><button type="submit" class="button">${t('ng:vocabulary-treeview.search.form.add')}</button>
<a class="button secondary" href="${back}">${t('ng:submission.general.cancel')}</a></div>
</form>`,
        ui: true,
      };
    }, { methods: ['POST'], cache: false });
  }

  // suggestions while typing (Angular's typeahead):
  // { entries: [{ display, value, authority, detail }], status, keep }
  // detail: the rest of the display after the value (e.g. "Unit — ORCID …" of
  // an author), shown smaller under it; status: for the screen reader's status
  // region; keep: the label of the option that keeps what was typed.
  app.endpoint('GET', '/_subm/vocab', async (req, res, ctx) => {
    const name = ctx.query.get('name') ?? '';
    const filter = (ctx.query.get('filter') ?? '').trim();
    if (!ctx.session || !/^[\w.-]+$/.test(name) || !filter) {
      res.writeHead(ctx.session ? 400 : 403, { 'Content-Type': 'application/json' }).end('{"entries":[]}');
      return;
    }
    const body = await vocabularyEntries(ctx.api, name, { filter, exact: false, size: 10 });
    const entries = (body?._embedded?.entries ?? []).map(suggestion);
    const t = ctx.t;
    const status = entries.length ? t('subm.vocab.status', { count: entries.length }) : t('subm.vocab.status.none');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' });
    res.end(JSON.stringify({ entries, status, keep: t('subm.vocab.keep', { text: filter }) }));
  });
}
