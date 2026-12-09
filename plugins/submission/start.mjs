// Starting a submission and choosing its collection, as dspace-angular does:
//
//   /submit?collection=<uuid>[&entityType=<type>]  asks, and its form (POST, with the
//       session's _token) creates the workspace item (SubmissionSubmitComponent: POST
//       workspaceitems, then /workspaceitems/<id>/edit). Angular creates it on opening
//       the address; here a link from another site cannot create one for the visitor.
//   /submit/select     the collection selector (CreateItemParentSelectorComponent:
//       collections/search/findSubmitAuthorized[ByEntityType], 10 per page)
//   /<kind>/<id>/edit/collection   changing the collection of a submission
//       (SubmissionFormCollectionComponent: replace /sections/collection)

import { html } from '../../src/core/html.mjs';
import { createWorkspaceItem, patchSubmission } from './rest.mjs';
import { editUrl, loadEnv, mydspaceUrl } from './edit.mjs';

/** Collections the user may submit to (with the parent community), one page of 10. */
export async function submitCollections(ctx, { entityType = '', query = '', page = 0 } = {}) {
  const params = new URLSearchParams({ query });
  let path = '/api/core/collections/search/findSubmitAuthorized';
  if (entityType) {
    path = '/api/core/collections/search/findSubmitAuthorizedByEntityType';
    params.set('entityType', entityType);
  }
  params.set('page', String(page));
  params.set('size', '10');
  params.set('embed', 'parentCommunity');
  const r = await ctx.api.get(`${path}?${params}`);
  return {
    ok: r.ok,
    collections: r.body?._embedded?.collections ?? [],
    page: r.body?.page ?? { number: 0, totalPages: 0, totalElements: 0 },
  };
}

/** Entity types the user may submit (findAllByAuthorizedCollection). */
export async function submitEntityTypes(ctx, { external = false } = {}) {
  const search = external ? 'findAllByAuthorizedExternalSource' : 'findAllByAuthorizedCollection';
  const r = await ctx.api.get(`/api/core/entitytypes/search/${search}?page=0&size=100`);
  return r.body?._embedded?.entitytypes ?? [];
}

/** Label of an entity type as Angular shows it in the dropdown ("none" -> Item). */
export function entityLabel(ctx, label) {
  const key = `ng:${label.toLowerCase()}.listelement.badge`;
  const text = ctx.t(key);
  if (text !== key) {
    return text;
  }
  return label === 'none' ? ctx.t('ng:menu.section.new_item') : label;
}

/** The chooser list: the collections, each a link, with search and paging (also used by contrib/plugins/iplweb-grobid). */
export function collectionChooser(ctx, { title, subtitle, list, query, target, hidden = {} }) {
  const { t } = ctx;
  const typeName = t('ng:dso-selector.placeholder.type.collection');
  return html`${subtitle ? html`<p>${subtitle}</p>` : ''}
<form class="search-form" method="get" role="search">
${Object.entries(hidden).filter(([, v]) => v).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<input type="search" name="query" value="${query}" placeholder="${t('ng:submission.sections.general.search-collection')}" aria-label="${t('ng:submission.sections.general.search-collection')}">
<button type="submit">${t('search')}</button></form>
${list.ok ? '' : html`<p class="ui-errors" role="alert">${t('ng:dso-selector.error.title', { type: typeName })}</p>`}
${list.collections.length ? html`<ul class="ui-select-list subm-collections">${list.collections.map((c) => html`<li>${target(c)}${c._embedded?.parentCommunity?.name ? html` <span class="muted">${c._embedded.parentCommunity.name}</span>` : ''}</li>`)}</ul>`
    : html`<p class="empty">${t('ng:submission.sections.general.no-collection')}</p>`}
${ctx.c.pagination({ page: list.page.number, totalPages: list.page.totalPages })}
${title ? '' : ''}`;
}

function pageNumber(ctx) {
  return Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
}

export function registerStart(app) {
  // asks; the form creates the workspace item and opens it
  app.route('/submit', async (ctx) => {
    ctx.requireLogin();
    const { t } = ctx;
    const collection = ctx.query.get('collection') ?? '';
    const entityType = ctx.query.get('entityType') ?? '';
    if (!collection) {
      // MyDSpace's chooser when it is there (entity type, then collection), else ours
      const chooser = ctx.app.match('/mydspace/new-submission') && !entityType ? '/mydspace/new-submission' : '/submit/select';
      ctx.redirect(`${chooser}${entityType ? `?entityType=${encodeURIComponent(entityType)}` : ''}`, 302);
    }
    if (!/^[0-9a-f-]{36}$/i.test(collection)) {
      ctx.fail(404);
    }
    if (ctx.req.method !== 'POST') {
      const target = await ctx.api.get(`/api/core/collections/${collection}`);
      if (!target.ok) {
        ctx.fail(target.status === 404 ? 404 : 403);
      }
      const title = t('ng:mydspace.new-submission');
      return {
        title,
        cacheable: false,
        head: html`<meta name="robots" content="noindex">`,
        body: html`<h1>${title}</h1>
${ctx.c.uiForm({
    action: `/submit?${new URLSearchParams({ collection, ...(entityType ? { entityType } : {}) })}`,
    body: html`<p>${t('subm.start.question', { collection: target.body?.name ?? collection })}</p>`,
    submit: t('subm.start.submit'),
    cancel: mydspaceUrl(ctx),
  })}`,
      };
    }
    await ctx.readForm(); // from this site, with the session's _token
    const r = await createWorkspaceItem(ctx.api, { collection, entityType });
    if (!r.ok || !r.body?.id) {
      ctx.flash(t('ng:submission.general.cannot_submit'), 'info');
      ctx.redirect(mydspaceUrl(ctx), 302);
    }
    ctx.redirect(`${editUrl('workspaceitems', r.body.id)}?new=1`, 303);
    return null;
  }, { cache: false, methods: ['POST'] });

  // the collection selector (Angular's modal)
  app.route('/submit/select', async (ctx) => {
    ctx.requireLogin();
    const { t } = ctx;
    const entityType = ctx.query.get('entityType') ?? '';
    const query = (ctx.query.get('query') ?? '').trim();
    const list = await submitCollections(ctx, { entityType, query, page: pageNumber(ctx) });
    const title = t('ng:dso-selector.create.item.head');
    return {
      title,
      body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { label: title }])}
<h1>${title}</h1>
${entityType ? html`<p class="muted">${entityLabel(ctx, entityType)}</p>` : ''}
${collectionChooser(ctx, {
    subtitle: t('ng:dso-selector.create.item.sub-level'),
    list,
    query,
    hidden: { entityType },
    target: (c) => html`<a href="/submit?collection=${c.uuid}${entityType ? `&entityType=${encodeURIComponent(entityType)}` : ''}">${c.name}</a>`,
  })}`,
      ui: true,
    };
  }, { cache: false });

  // changing the collection of a submission
  for (const kind of ['workspaceitems', 'workflowitems']) {
    app.route(`/${kind}/:id/edit/collection`, async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const env = await loadEnv(ctx, kind, ctx.params.id);
      const back = editUrl(kind, env.id);
      if (!env.collectionSection || env.collectionSection.readOnly) {
        ctx.fail(403);
      }
      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        const collection = form.get('collection') ?? '';
        if (!/^[0-9a-f-]{36}$/i.test(collection)) {
          ctx.fail(400);
        }
        if (collection !== env.collection?.uuid) {
          const r = await patchSubmission(ctx.api, kind, env.id, [
            { op: 'replace', path: `/sections/${env.collectionSection.id}`, value: collection },
          ]);
          if (!r.ok) {
            ctx.flash(r.error.formMessage(t), 'error');
            ctx.redirect(ctx.url.pathname);
          }
          ctx.flash(t('subm.collection.changed'), 'success');
        }
        ctx.redirect(back);
      }
      const entityType = env.item?.metadata?.['dspace.entity.type']?.[0]?.value ?? '';
      const query = (ctx.query.get('query') ?? '').trim();
      const list = await submitCollections(ctx, { entityType, query, page: pageNumber(ctx) });
      const title = t('subm.collection.change');
      return {
        title,
        body: html`${ctx.c.breadcrumbs([{ href: mydspaceUrl(ctx), label: t('ng:mydspace.title') }, { href: back, label: t('ng:submission.edit.title') }, { label: title }])}
<h1>${title}</h1>
<p>${t('ng:submission.sections.general.collection')}: <strong>${env.collection?.name ?? ''}</strong></p>
${collectionChooser(ctx, {
    list,
    query,
    target: (c) => html`<form method="post" class="subm-inline"><input type="hidden" name="_token" value="${ctx.session.formToken}"><input type="hidden" name="collection" value="${c.uuid}"><button type="submit" class="link-button"${c.uuid === env.collection?.uuid ? ' disabled' : ''}>${c.name}</button></form>`,
  })}
<p><a class="button secondary" href="${back}">${t('ng:submission.general.cancel')}</a></p>`,
        ui: true,
      };
    }, { methods: ['POST'], cache: false });
  }
}
