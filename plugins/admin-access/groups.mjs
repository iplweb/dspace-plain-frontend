// Groups: list with search, create, edit (name, description), delete,
// members and subgroups (search, add, remove), the community/collection a
// role group belongs to (dspace-angular access-control/group-registry).

import { html, raw } from '../../src/core/html.mjs';
import { confirmed, validate } from '../../src/ui/forms.mjs';
import {
  ADMIN, adminHeader, embeddedList, getOrFail, pageOf, tokenField, uuidParam,
} from '../admin-common/lib.mjs';
import {
  PAGE_SIZE, deleteButtonForm, escapeHtml, featuresOf, pageFrom, pager, safeLocal,
} from './util.mjs';
import { epersonName } from './epeople.mjs';

const P = 'ng:admin.access-control.groups';
const M = `${P}.form.members-list`;
const S = `${P}.form.subgroups-list`;
const LIST = '/access-control/groups';
const MANAGE = 'canManageGroups';

/** The JSON Patch Angular sends when a group is edited (GroupFormComponent.editGroup). */
/** Text with [label](https://…) links (Angular renders this help text as Markdown). */
function markdownLinks(text) {
  return raw(escapeHtml(text).replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>'));
}

export function groupOperations(values) {
  const ops = [];
  if (values.description !== undefined && values.description !== null) {
    ops.push({ op: 'add', path: '/metadata/dc.description', value: values.description });
  }
  if (values.name !== undefined && values.name !== null) {
    ops.push({ op: 'replace', path: '/name', value: values.name });
  }
  return ops;
}

/** The body Angular posts to create a group. */
export function groupCreateBody(values) {
  return { name: values.name, metadata: { 'dc.description': [{ value: values.description }] } };
}

/** Is there a group with exactly this name? (Angular's groupExists validator) */
async function groupExists(api, name) {
  const r = await api.get(`/api/eperson/groups/search/byMetadata?query=${encodeURIComponent(name)}&page=0&size=100`);
  return embeddedList(r.body).some((g) => g.name === name);
}

/** May the user open the group's edit page? (groupPageGuard: canManageGroup on the group) */
async function requireGroupManager(ctx, uuid) {
  ctx.requireLogin();
  const granted = await featuresOf(ctx, 'groups', uuid, ['canManageGroup', 'canDelete']);
  if (!granted.has('canManageGroup')) {
    ctx.fail(403);
  }
  return granted;
}

function deleteGroupForm(ctx, group, { next, from }) {
  const { t } = ctx;
  const list = from !== 'form';
  return deleteButtonForm(ctx, {
    action: `${LIST}/${group.uuid}/delete`,
    label: list ? t(`${P}.form.delete-group.modal.confirm`) : t(`${P}.form.actions.delete`),
    title: list ? t(`${P}.table.edit.buttons.remove`, { name: group.name }) : null,
    confirm: t(list ? 'ng:admin.access-control.epeople.table.edit.buttons.remove.modal.info' : `${P}.form.delete-group.modal.info`, { dsoName: group.name }),
    fields: { next, from },
    small: list,
  });
}

async function listPage(ctx) {
  const { t } = ctx;
  const query = (ctx.query.get('query') ?? '').trim();
  const page = pageFrom(ctx.query);
  const [r, isAdmin] = await Promise.all([
    ctx.api.get(`/api/eperson/groups/search/byMetadata?query=${encodeURIComponent(query)}&page=${page}&size=${PAGE_SIZE}&embed=object`),
    ctx.can(ADMIN),
  ]);
  const groups = embeddedList(r.body);
  const rows = await Promise.all(groups.map(async (g) => {
    const [granted, subgroups, members] = await Promise.all([
      featuresOf(ctx, 'groups', g.uuid, ['canDelete', 'canManageGroup']),
      ctx.api.get(`/api/eperson/groups/${g.uuid}/subgroups?page=0&size=1`),
      ctx.api.get(`/api/eperson/groups/${g.uuid}/epersons?page=0&size=1`),
    ]);
    return {
      group: g,
      object: g._embedded?.object ?? null,
      canDelete: granted.has('canDelete'),
      canManage: isAdmin || granted.has('canManageGroup'),
      members: (subgroups.body?.page?.totalElements ?? 0) + (members.body?.page?.totalElements ?? 0),
    };
  }));
  const here = ctx.url.pathname + ctx.url.search;
  return {
    title: t(`${P}.title`),
    body: html`${adminHeader(ctx, t(`${P}.head`), [])}
<p><a class="button" href="${LIST}/create">${t(`${P}.button.add`)}</a></p>
<h2>${t(`${P}.search.head`)}</h2>
<form class="admin-search" method="get" action="${LIST}" role="search">
${ctx.c.uiText({ name: 'query', type: 'search', value: query, placeholder: t(`${P}.search.placeholder`), attrs: { 'aria-label': t(`${P}.search.placeholder`) } })}
<button type="submit" class="button">${t(`${P}.search.button`)}</button>
<a class="button secondary" href="${LIST}">${t(`${P}.button.see-all`)}</a>
</form>
${ctx.c.uiTable({
    columns: [
      { key: 'id', label: t(`${P}.table.id`), class: 'col-id', render: (row) => row.group.uuid },
      { key: 'name', label: t(`${P}.table.name`), render: (row) => row.group.name },
      { key: 'object', label: t(`${P}.table.collectionOrCommunity`), render: (row) => row.object?.name ?? '' },
      { key: 'members', label: t(`${P}.table.members`), class: 'num', render: (row) => row.members },
      {
        key: 'edit',
        label: t(`${P}.table.edit`),
        render: (row) => html`<div class="admin-row-actions">${row.canManage
          ? html`<a class="button small secondary" href="${LIST}/${row.group.uuid}/edit" title="${t(`${P}.table.edit.buttons.edit`, { name: row.group.name })}">${t(`${P}.table.edit`)}</a>`
          : html`<button type="button" class="button small secondary" disabled title="${t('ng:admin.access-control.epeople.table.edit.buttons.edit-disabled')}">${t(`${P}.table.edit`)}</button>`}
${!row.group.permanent && row.canDelete && !row.object ? deleteGroupForm(ctx, row.group, { next: here, from: 'list' }) : ''}</div>`,
      },
    ],
    rows,
    empty: t(`${P}.no-items`),
  })}
${pager(ctx, pageOf(r.body, PAGE_SIZE), 'page')}`,
  };
}

/** "Email: x" and "NetID: y" (Angular's identity column), "-" when empty. */
function identity(ctx, e) {
  return html`${ctx.t(`${M}.table.email`)}: ${e.email || '-'}<br>${ctx.t(`${M}.table.netid`)}: ${e.netid || '-'}`;
}

function memberAction(ctx, group, { kind, op, object, name, next }) {
  const { t } = ctx;
  const title = t(`${kind === 'members' ? M : S}.table.edit.buttons.${op}`, { name });
  return html`<form method="post" action="${LIST}/${group.uuid}/${kind}/${op}" class="inline-form">${tokenField(ctx)}
<input type="hidden" name="id" value="${object.uuid}"><input type="hidden" name="name" value="${name}"><input type="hidden" name="next" value="${next}">
<button type="submit" class="button small${op === 'remove' ? ' danger' : ''}" title="${title}" aria-label="${title}">${t(op === 'add' ? 'access.add' : 'access.remove')}</button></form>`;
}

async function membersSection(ctx, group, here) {
  const { t } = ctx;
  const mpage = pageFrom(ctx.query, 'mpage');
  const mquery = (ctx.query.get('mquery') ?? '').trim();
  const mspage = pageFrom(ctx.query, 'mspage');
  const [current, found] = await Promise.all([
    ctx.api.get(`/api/eperson/groups/${group.uuid}/epersons?page=${mpage}&size=${PAGE_SIZE}`),
    ctx.api.get(`/api/eperson/epersons/search/isNotMemberOf?query=${encodeURIComponent(mquery)}&group=${group.uuid}&page=${mspage}&size=${PAGE_SIZE}`),
  ]);
  const members = embeddedList(current.body);
  const candidates = embeddedList(found.body);
  const columns = (op) => [
    { key: 'id', label: t(`${M}.table.id`), class: 'col-id', render: (e) => e.uuid },
    { key: 'name', label: t(`${M}.table.name`), render: (e) => html`<a href="/access-control/epeople/${e.uuid}/edit">${epersonName(e)}</a>` },
    { key: 'identity', label: t(`${M}.table.identity`), render: (e) => identity(ctx, e) },
    { key: 'edit', label: t(`${M}.table.edit`), render: (e) => (memberAction(ctx, group, { kind: 'members', op, object: e, name: epersonName(e), next: here })) },
  ];
  return html`<section class="admin-section" id="members">
<h2>${t(`${M}.head`)}</h2>
<h3>${t(`${M}.headMembers`)}</h3>
${members.length ? html`${ctx.c.uiTable({ columns: columns('remove'), rows: members })}${pager(ctx, pageOf(current.body, PAGE_SIZE), 'mpage')}`
    : html`<p class="admin-alert info">${t(`${M}.no-members-yet`)}</p>`}
<h3>${t(`${M}.search.head`)}</h3>
<form class="admin-search" method="get" action="${ctx.url.pathname}#members" role="search">
${[...ctx.query].filter(([k]) => !['mquery', 'mspage'].includes(k)).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
${ctx.c.uiText({ name: 'mquery', type: 'search', value: mquery, attrs: { 'aria-label': t(`${M}.search.head`) } })}
<button type="submit" class="button">${t(`${M}.search.button`)}</button>
<a class="button secondary" href="${ctx.url.pathname}#members">${t(`${M}.button.see-all`)}</a>
</form>
${candidates.length ? html`${ctx.c.uiTable({ columns: columns('add'), rows: candidates })}${pager(ctx, pageOf(found.body, PAGE_SIZE), 'mspage')}`
    : html`<p class="muted">${t(`${M}.no-items`)}</p>`}
</section>`;
}

async function subgroupsSection(ctx, group, here) {
  const { t } = ctx;
  const spage = pageFrom(ctx.query, 'spage');
  const squery = (ctx.query.get('squery') ?? '').trim();
  const sspage = pageFrom(ctx.query, 'sspage');
  const [current, found] = await Promise.all([
    ctx.api.get(`/api/eperson/groups/${group.uuid}/subgroups?page=${spage}&size=${PAGE_SIZE}&embed=object`),
    ctx.api.get(`/api/eperson/groups/search/isNotMemberOf?query=${encodeURIComponent(squery)}&group=${group.uuid}&page=${sspage}&size=${PAGE_SIZE}&embed=object`),
  ]);
  const subgroups = embeddedList(current.body);
  const candidates = embeddedList(found.body);
  const columns = (op) => [
    { key: 'id', label: t(`${S}.table.id`), class: 'col-id', render: (g) => g.uuid },
    { key: 'name', label: t(`${S}.table.name`), render: (g) => html`<a href="${LIST}/${g.uuid}/edit">${g.name}</a>` },
    { key: 'object', label: t(`${S}.table.collectionOrCommunity`), render: (g) => g._embedded?.object?.name ?? '' },
    { key: 'edit', label: t(`${S}.table.edit`), render: (g) => (memberAction(ctx, group, { kind: 'subgroups', op, object: g, name: g.name, next: here })) },
  ];
  return html`<section class="admin-section" id="subgroups">
<h2>${t(`${S}.head`)}</h2>
<h3>${t(`${S}.headSubgroups`)}</h3>
${subgroups.length ? html`${ctx.c.uiTable({ columns: columns('remove'), rows: subgroups })}${pager(ctx, pageOf(current.body, PAGE_SIZE), 'spage')}`
    : html`<p class="admin-alert info">${t(`${S}.no-subgroups-yet`)}</p>`}
<h3>${t(`${S}.search.head`)}</h3>
<form class="admin-search" method="get" action="${ctx.url.pathname}#subgroups" role="search">
${[...ctx.query].filter(([k]) => !['squery', 'sspage'].includes(k)).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
${ctx.c.uiText({ name: 'squery', type: 'search', value: squery, attrs: { 'aria-label': t(`${S}.search.head`) } })}
<button type="submit" class="button">${t(`${S}.search.button`)}</button>
<a class="button secondary" href="${ctx.url.pathname}#subgroups">${t(`${S}.button.see-all`)}</a>
</form>
${candidates.length ? html`${ctx.c.uiTable({ columns: columns('add'), rows: candidates })}${pager(ctx, pageOf(found.body, PAGE_SIZE), 'sspage')}`
    : html`<p class="muted">${t(`${S}.no-items`)}</p>`}
</section>`;
}

function groupFields(ctx, { values, errors, object, disabled }) {
  const { t } = ctx;
  return html`${ctx.c.uiText({ name: 'groupName', label: t(`${P}.form.groupName`), value: values.name, required: !disabled, readonly: disabled, error: errors.groupName })}
${object ? ctx.c.uiText({ name: 'groupCommunity', label: t(`${P}.form.groupCommunity`), value: object.name, readonly: true }) : ''}
${ctx.c.uiTextarea({ name: 'groupDescription', label: t(`${P}.form.groupDescription`), value: values.description, readonly: disabled })}`;
}

async function createPage(ctx, { values = { name: '', description: '' }, errors = {}, error = '', status } = {}) {
  const { t } = ctx;
  return {
    title: t(`${P}.title.addGroup`),
    status,
    body: html`${ctx.c.breadcrumbs([{ href: LIST, label: t(`${P}.breadcrumbs`) }, { label: t(`${P}.addGroup.breadcrumbs`) }])}
<h1>${t(`${P}.form.head.create`)}</h1>
${ctx.c.uiForm({
    action: `${LIST}/create`, error, errors, submit: t('ng:form.submit'), cancel: LIST,
    body: groupFields(ctx, { values, errors, object: null, disabled: false }),
  })}`,
  };
}

async function editPage(ctx, group, granted, { values, errors = {}, error = '', status } = {}) {
  const { t } = ctx;
  const object = group._embedded?.object ?? null;
  const canEdit = !object && granted.has('canDelete');
  const disabled = !canEdit || group.permanent;
  const v = values ?? { name: group.name, description: group.metadata?.['dc.description']?.[0]?.value ?? '' };
  const here = ctx.url.pathname + ctx.url.search;
  const [members, subgroups] = await Promise.all([membersSection(ctx, group, here), subgroupsSection(ctx, group, here)]);
  let alert = '';
  if (group.permanent) {
    alert = html`<p class="admin-alert warning">${t(`${P}.form.alert.permanent`)}</p>`;
  } else if (object && !canEdit) {
    const route = `/${object.type === 'community' ? 'communities' : 'collections'}/${object.uuid}/edit/roles`;
    // the text holds a link: translate with escaped values, then trust it
    alert = html`<p class="admin-alert warning">${raw(t(`${P}.form.alert.workflowGroup`, {
      name: escapeHtml(object.name), comcol: escapeHtml(object.type), comcolEditRolesRoute: escapeHtml(route),
    }))}</p>`;
  }
  return {
    title: t(`${P}.title.singleGroup`),
    status,
    body: html`${ctx.c.breadcrumbs([{ href: LIST, label: t(`${P}.breadcrumbs`) }, { label: t(`${P}.singleGroup.breadcrumbs`) }])}
<h1>${t(`${P}.form.head.edit`)}</h1>
<p class="muted">${markdownLinks(t(`${P}.form.tooltip.editGroupPage`))}</p>
${alert}
${disabled
    ? html`<div class="ui-form">${groupFields(ctx, { values: v, errors, object, disabled })}<div class="ui-actions"><a class="button secondary" href="${LIST}">${t(`${P}.form.return`)}</a></div></div>`
    : ctx.c.uiForm({
      action: `${LIST}/${group.uuid}/edit`, error, errors, submit: t('ng:form.submit'), cancel: LIST,
      body: groupFields(ctx, { values: v, errors, object, disabled }),
    })}
${canEdit && !group.permanent ? html`<div class="admin-actions">${deleteGroupForm(ctx, group, { next: LIST, from: 'form' })}</div>` : ''}
${members}
${subgroups}`,
  };
}

export function registerGroups(app) {
  app.route(LIST, async (ctx) => {
    await ctx.requireFeature(MANAGE);
    return listPage(ctx);
  }, { cache: false });

  app.route(`${LIST}/create`, async (ctx) => {
    await ctx.requireFeature(MANAGE);
    if (ctx.req.method !== 'POST') {
      return createPage(ctx);
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    const { values: raw0, errors } = validate(form, { groupName: { required: true }, groupDescription: {} }, t);
    const values = { name: raw0.groupName, description: raw0.groupDescription };
    if (!errors.groupName && await groupExists(ctx.api, values.name)) {
      errors.groupName = t('ng:error.validation.groupExists');
    }
    if (Object.keys(errors).length) {
      return createPage(ctx, { values, errors, status: 422 });
    }
    const r = await ctx.api.post('/api/eperson/groups', groupCreateBody(values));
    if (!r.ok) {
      let error = t(`${P}.form.notification.created.failure`, { name: values.name });
      if (await groupExists(ctx.api, values.name)) {
        error = `${error} ${t(`${P}.form.notification.created.failure.groupNameInUse`, { name: values.name })}`;
      } else {
        error = `${error} ${r.error.formMessage(t)}`;
      }
      return createPage(ctx, { values, error, status: r.status >= 500 ? 502 : r.status });
    }
    ctx.flash(t(`${P}.form.notification.created.success`, { name: values.name }), 'success');
    ctx.redirect(`${LIST}/${r.body.uuid}/edit`);
    return null;
  }, { methods: ['POST'], cache: false });

  app.route(`${LIST}/:uuid/edit`, async (ctx) => {
    const uuid = uuidParam(ctx);
    const granted = await requireGroupManager(ctx, uuid);
    const group = await getOrFail(ctx, `/api/eperson/groups/${uuid}?embed=object`);
    if (ctx.req.method !== 'POST') {
      return editPage(ctx, group, granted);
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    if (group.permanent || group._embedded?.object || !granted.has('canDelete')) {
      ctx.fail(403); // the form is read-only for this group
    }
    const { values: raw0, errors } = validate(form, { groupName: { required: true }, groupDescription: {} }, t);
    const values = { name: raw0.groupName, description: raw0.groupDescription };
    if (Object.keys(errors).length) {
      return editPage(ctx, group, granted, { values, errors, status: 422 });
    }
    const r = await ctx.api.patch(`/api/eperson/groups/${uuid}`, groupOperations(values));
    if (!r.ok) {
      return editPage(ctx, group, granted, {
        values, error: `${t(`${P}.form.notification.edited.failure`, { name: group.name })} ${r.error.formMessage(t)}`, status: r.status >= 500 ? 502 : r.status,
      });
    }
    ctx.flash(t(`${P}.form.notification.edited.success`, { name: r.body?.name ?? values.name }), 'success');
    ctx.redirect(`${LIST}/${uuid}/edit`);
    return null;
  }, { methods: ['POST'], cache: false });

  app.route(`${LIST}/:uuid/delete`, async (ctx) => {
    const uuid = uuidParam(ctx);
    ctx.requireLogin();
    if (ctx.req.method !== 'POST') {
      ctx.redirect(`${LIST}/${uuid}/edit`);
    }
    const { t } = ctx;
    const group = await getOrFail(ctx, `/api/eperson/groups/${uuid}`);
    const form = await ctx.readForm();
    const fromForm = form.get('from') === 'form';
    const back = safeLocal(form.get('next'), LIST);
    if (!confirmed(form)) {
      const k = fromForm ? `${P}.form.delete-group.modal` : 'ng:admin.access-control.epeople.table.edit.buttons.remove.modal';
      return ctx.c.uiConfirm({
        title: t(`${k}.header`, { dsoName: group.name }),
        message: t(`${k}.info`, { dsoName: group.name }),
        confirm: t(`${k}.confirm`),
        fields: form,
        cancel: fromForm ? `${LIST}/${uuid}/edit` : back,
      });
    }
    const r = await ctx.api.del(`/api/eperson/groups/${uuid}`);
    const k = fromForm ? `${P}.form.notification` : `${P}.notification`;
    if (r.ok) {
      ctx.flash(t(`${k}.deleted.success`, { name: group.name }), 'success');
      ctx.redirect(fromForm ? LIST : back);
    }
    ctx.flash(`${t(`${k}.deleted.failure.title`, { name: group.name })} ${t(`${k}.deleted.failure.content`, { cause: r.error.formMessage(t) })}`, 'error');
    ctx.redirect(fromForm ? `${LIST}/${uuid}/edit` : back);
    return null;
  }, { methods: ['POST'], cache: false });

  // members and subgroups: add (text/uri-list) and remove (DELETE), as Angular's GroupDataService
  app.route(new RegExp(`^${LIST}/([0-9a-f-]{36})/(members|subgroups)/(add|remove)/?$`, 'i'), async (ctx) => {
    if (ctx.req.method !== 'POST') {
      ctx.fail(405);
    }
    const [uuid, kind, op] = [ctx.params[0], ctx.params[1], ctx.params[2]];
    await requireGroupManager(ctx, uuid);
    const { t } = ctx;
    const form = await ctx.readForm();
    const id = form.get('id') ?? '';
    const name = form.get('name') ?? id;
    const back = safeLocal(form.get('next'), `${LIST}/${uuid}/edit`);
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      ctx.fail(400);
    }
    const isMembers = kind === 'members';
    const prefix = isMembers ? M : S;
    const what = isMembers ? 'Member' : 'Subgroup';
    if (!isMembers && op === 'add' && id === uuid) {
      ctx.flash(t(`${S}.notification.failure.subgroupToAddIsActiveGroup`), 'error');
      ctx.redirect(back);
    }
    const sub = isMembers ? 'epersons' : 'subgroups';
    const r = op === 'add'
      ? await ctx.api.uriList('POST', `/api/eperson/groups/${uuid}/${sub}`, ctx.api.objectUri(`/eperson/${isMembers ? 'epersons' : 'groups'}/${id}`))
      : await ctx.api.del(`/api/eperson/groups/${uuid}/${sub}/${id}`);
    const action = `${op === 'add' ? 'add' : 'delete'}${what}`;
    if (r.ok) {
      ctx.flash(t(`${prefix}.notification.success.${action}`, { name }), 'success');
    } else {
      ctx.flash(`${t(`${prefix}.notification.failure.${action}`, { name })} ${r.error.formMessage(t)}`, 'error');
    }
    ctx.redirect(back);
    return null;
  }, { methods: ['POST'], cache: false });
}
