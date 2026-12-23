// E-people: list with search, create, edit, delete, reset password e-mail,
// impersonate, groups of a person (dspace-angular access-control/epeople-registry).

import { html } from '../../src/core/html.mjs';
import { confirmed, validate } from '../../src/ui/forms.mjs';
import {
  ADMIN, adminHeader, buttonForm, embeddedList, getOrFail, pageOf, uuidParam,
} from '../admin-common/lib.mjs';
import {
  PAGE_SIZE, deleteButtonForm, featuresOf, pageFrom, pager, safeLocal,
} from './util.mjs';

const P = 'ng:admin.access-control.epeople';
const LIST = '/access-control/epeople';

const epersonName = (e) => e?.name || [e?.metadata?.['eperson.firstname']?.[0]?.value, e?.metadata?.['eperson.lastname']?.[0]?.value]
  .filter(Boolean).join(' ') || e?.email || e?.uuid || '';

/**
 * May the second login step of this account be turned off here (lost phone)?
 * dspace-iplweb's REST API only; other backends answer 404. Not for the own
 * account: /profile/two-factor asks for a confirmation.
 */
async function hasTwoFactor(ctx, uuid) {
  if (uuid === ctx.realUser.uuid) {
    return false;
  }
  const r = await ctx.api.get(`/api/iplweb/two-factor/users/${uuid}`);
  return r.ok && r.body?.active === true;
}

/** An EPerson by e-mail, or null (DSpace answers 204 when there is none). */
export async function epersonByEmail(api, email) {
  const r = await api.get(`/api/eperson/epersons/search/byEmail?email=${encodeURIComponent(email)}`);
  return r.ok && r.body?.uuid ? r.body : null;
}

/**
 * The JSON Patch Angular sends when an EPerson is edited
 * (EPersonDataService.generateOperations): DSOChangeAnalyzer's diff of the
 * metadata, keeping only add/replace, then replaces of email, certificate and
 * canLogIn when they changed.
 */
export function epersonOperations(old, values) {
  const ops = [];
  for (const [field, value] of [['eperson.firstname', values.firstName], ['eperson.lastname', values.lastName]]) {
    const current = old.metadata?.[field] ?? [];
    const next = value || current[0]?.value; // Angular keeps the old value when the field is empty
    if (!current.length) {
      if (next) {
        ops.push({ op: 'add', path: `/metadata/${field}`, value: [{ value: next }] });
      }
    } else if (current[0].value !== next) {
      ops.push({ op: 'replace', path: `/metadata/${field}/0/value`, value: next });
    }
  }
  if (old.email != null && old.email !== values.email) {
    ops.push({ op: 'replace', path: '/email', value: values.email });
  }
  if (old.requireCertificate != null && old.requireCertificate !== values.requireCertificate) {
    ops.push({ op: 'replace', path: '/certificate', value: values.requireCertificate });
  }
  if (old.canLogIn != null && old.canLogIn !== values.canLogIn) {
    ops.push({ op: 'replace', path: '/canLogIn', value: values.canLogIn });
  }
  return ops;
}

/** The body Angular posts to create an EPerson. */
export function epersonCreateBody(values) {
  return {
    metadata: {
      'eperson.firstname': [{ value: values.firstName }],
      'eperson.lastname': [{ value: values.lastName }],
    },
    email: values.email,
    canLogIn: values.canLogIn,
    requireCertificate: values.requireCertificate,
  };
}

function deleteForm(ctx, eperson, { next, from }) {
  const { t } = ctx;
  const name = epersonName(eperson);
  const list = from !== 'form';
  return deleteButtonForm(ctx, {
    action: `${LIST}/${eperson.uuid}/delete`,
    label: list ? t('ng:confirmation-modal.delete-eperson.confirm') : t(`${P}.actions.delete`),
    title: list ? t(`${P}.table.edit.buttons.remove`, { name }) : null,
    confirm: t('ng:confirmation-modal.delete-eperson.info', { dsoName: name }),
    fields: { next, from },
    small: list,
  });
}

async function listPage(ctx) {
  const { t } = ctx;
  const scope = ctx.query.get('scope') === 'email' ? 'email' : 'metadata';
  const query = (ctx.query.get('query') ?? '').trim();
  const page = pageFrom(ctx.query);
  let people = [];
  let pageInfo = null;
  if (scope === 'email') {
    // Angular wraps the single result of byEmail in a list of 0 or 1
    const found = query ? await epersonByEmail(ctx.api, query) : null;
    people = found ? [found] : [];
  } else {
    const r = await ctx.api.get(`/api/eperson/epersons/search/byMetadata?query=${encodeURIComponent(query)}&page=${page}&size=${PAGE_SIZE}`);
    people = embeddedList(r.body);
    pageInfo = pageOf(r.body, PAGE_SIZE);
  }
  const deletable = await Promise.all(people.map((e) => featuresOf(ctx, 'epersons', e.uuid, ['canDelete'])));
  const here = ctx.url.pathname + ctx.url.search;
  const title = t(`${P}.title`);
  return {
    title,
    body: html`${adminHeader(ctx, t(`${P}.head`), [])}
<p><a class="button" href="${LIST}/create">${t(`${P}.button.add`)}</a></p>
<h2>${t(`${P}.search.head`)}</h2>
<form class="admin-search" method="get" action="${LIST}" role="search">
${ctx.c.uiSelect({ name: 'scope', value: scope, options: [['metadata', t(`${P}.search.scope.metadata`)], ['email', t(`${P}.search.scope.email`)]], attrs: { 'aria-label': t(`${P}.search.head`) } })}
${ctx.c.uiText({ name: 'query', type: 'search', value: query, placeholder: t(`${P}.search.placeholder`), attrs: { 'aria-label': t(`${P}.search.placeholder`) } })}
<button type="submit" class="button">${t(`${P}.search.button`)}</button>
<a class="button secondary" href="${LIST}">${t(`${P}.button.see-all`)}</a>
</form>
${ctx.c.uiTable({
    columns: [
      { key: 'id', label: t(`${P}.table.id`), class: 'col-id', render: (e) => e.uuid },
      { key: 'name', label: t(`${P}.table.name`), render: (e) => epersonName(e) },
      { key: 'email', label: t(`${P}.table.email`), render: (e) => e.email ?? '' },
      {
        key: 'edit',
        label: t(`${P}.table.edit`),
        render: (e) => {
          const i = people.indexOf(e);
          return html`<div class="admin-row-actions"><a class="button small secondary" href="${LIST}/${e.uuid}/edit" title="${t(`${P}.table.edit.buttons.edit`, { name: epersonName(e) })}">${t(`${P}.table.edit`)}</a>
${deletable[i].has('canDelete') ? deleteForm(ctx, e, { next: here, from: 'list' }) : ''}</div>`;
        },
      },
    ],
    rows: people,
    page: null,
    empty: t(`${P}.no-items`),
  })}
${pageInfo ? pager(ctx, pageInfo, 'page') : ''}`,
  };
}

function formBody(ctx, { values, errors }) {
  const { t } = ctx;
  return html`${ctx.c.uiText({ name: 'firstName', label: t(`${P}.form.firstName`), value: values.firstName, required: true, error: errors.firstName })}
${ctx.c.uiText({ name: 'lastName', label: t(`${P}.form.lastName`), value: values.lastName, required: true, error: errors.lastName })}
${ctx.c.uiText({ name: 'email', type: 'email', label: t(`${P}.form.email`), value: values.email, required: true, hint: t(`${P}.form.emailHint`), error: errors.email })}
${ctx.c.uiCheckbox({ name: 'canLogIn', label: t(`${P}.form.canLogIn`), checked: values.canLogIn })}
${ctx.c.uiCheckbox({ name: 'requireCertificate', label: t(`${P}.form.requireCertificate`), checked: values.requireCertificate })}`;
}

function valuesOf(eperson) {
  return {
    firstName: eperson?.metadata?.['eperson.firstname']?.[0]?.value ?? '',
    lastName: eperson?.metadata?.['eperson.lastname']?.[0]?.value ?? '',
    email: eperson?.email ?? '',
    canLogIn: eperson ? Boolean(eperson.canLogIn) : true,
    requireCertificate: eperson ? Boolean(eperson.requireCertificate) : false,
  };
}

async function groupsOf(ctx, eperson) {
  const { t } = ctx;
  const page = pageFrom(ctx.query, 'gpage');
  const r = await ctx.api.get(`/api/eperson/epersons/${eperson.uuid}/groups?page=${page}&size=${PAGE_SIZE}&embed=object`);
  const groups = embeddedList(r.body);
  const pageInfo = pageOf(r.body, PAGE_SIZE);
  return html`<h2>${t(`${P}.form.groupsEPersonIsMemberOf`)}</h2>
${groups.length ? html`${ctx.c.uiTable({
    columns: [
      { key: 'id', label: t(`${P}.form.table.id`), class: 'col-id', render: (g) => g.uuid },
      { key: 'name', label: t(`${P}.form.table.name`), render: (g) => html`<a href="/access-control/groups/${g.uuid}/edit">${g.name}</a>` },
      { key: 'object', label: t(`${P}.form.table.collectionOrCommunity`), render: (g) => g._embedded?.object?.name ?? '' },
    ],
    rows: groups,
  })}${pager(ctx, pageInfo, 'gpage')}`
    : html`<p class="admin-alert info">${t(`${P}.form.memberOfNoGroups`)}</p>
<p><a class="button secondary" href="/access-control/groups">${t(`${P}.form.goToGroups`)}</a></p>`}`;
}

async function formPage(ctx, eperson, { values = valuesOf(eperson), errors = {}, error = '', status } = {}) {
  const { t } = ctx;
  const editing = Boolean(eperson);
  const title = t(editing ? `${P}.edit.title` : `${P}.add.title`);
  let actions = '';
  let groups = '';
  if (editing) {
    const [granted, impersonate, twoFactor] = await Promise.all([
      featuresOf(ctx, 'epersons', eperson.uuid, ['canDelete']),
      ctx.app.canImpersonate ? ctx.app.canImpersonate(ctx, eperson.uuid) : false,
      hasTwoFactor(ctx, eperson.uuid),
    ]);
    actions = html`<div class="admin-actions">
${buttonForm(ctx, { action: `${LIST}/${eperson.uuid}/reset`, label: t(`${P}.actions.reset`), cls: 'button secondary' })}
${twoFactor ? html`<a class="button secondary" href="${LIST}/${eperson.uuid}/two-factor-reset">${t('access.two-factor.reset')}</a>` : ''}
${impersonate ? ctx.c.impersonateButton(eperson, { next: '/' }) : ''}
${granted.has('canDelete') ? deleteForm(ctx, eperson, { next: LIST, from: 'form' }) : ''}
</div>`;
    groups = await groupsOf(ctx, eperson);
  }
  return {
    title,
    status,
    body: html`${ctx.c.breadcrumbs([{ href: LIST, label: t(`${P}.breadcrumbs`) }, { label: t(editing ? `${P}.edit.breadcrumbs` : `${P}.add.breadcrumbs`) }])}
<h1>${t(editing ? `${P}.form.edit` : `${P}.form.create`)}</h1>
${ctx.c.uiForm({
    action: editing ? `${LIST}/${eperson.uuid}/edit` : `${LIST}/create`,
    error,
    errors,
    submit: t(editing ? 'ng:form.submit' : `${P}.form.create`),
    cancel: LIST,
    body: formBody(ctx, { values, errors }),
  })}
${actions}
${groups}`,
  };
}

function readValues(form, t) {
  const { values, errors } = validate(form, {
    firstName: { required: true },
    lastName: { required: true },
    email: { required: true, email: true },
  }, t);
  if (errors.email && values.email) {
    errors.email = t('ng:error.validation.NotValidEmail');
  }
  values.canLogIn = form.get('canLogIn') !== null;
  values.requireCertificate = form.get('requireCertificate') !== null;
  return { values, errors };
}

export function registerEPeople(app) {
  app.route(LIST, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    return listPage(ctx);
  }, { cache: false });

  app.route(`${LIST}/create`, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    if (ctx.req.method !== 'POST') {
      return formPage(ctx, null);
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    const { values, errors } = readValues(form, t);
    if (!errors.email && await epersonByEmail(ctx.api, values.email)) {
      errors.email = t('ng:error.validation.emailTaken'); // Angular's async emailTaken validator
    }
    if (Object.keys(errors).length) {
      return formPage(ctx, null, { values, errors, status: 422 });
    }
    const body = epersonCreateBody(values);
    const name = `${values.firstName} ${values.lastName}`;
    const r = await ctx.api.post('/api/eperson/epersons', body);
    if (!r.ok) {
      return formPage(ctx, null, {
        values, error: `${t(`${P}.form.notification.created.failure`, { name })} ${r.error.formMessage(t)}`, status: r.status >= 500 ? 502 : r.status,
      });
    }
    ctx.flash(t(`${P}.form.notification.created.success`, { name }), 'success');
    ctx.redirect(LIST);
    return null;
  }, { methods: ['POST'], cache: false });

  app.route(`${LIST}/:uuid/edit`, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    const uuid = uuidParam(ctx);
    const eperson = await getOrFail(ctx, `/api/eperson/epersons/${uuid}`);
    if (ctx.req.method !== 'POST') {
      return formPage(ctx, eperson);
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    const { values, errors } = readValues(form, t);
    if (Object.keys(errors).length) {
      return formPage(ctx, eperson, { values, errors, status: 422 });
    }
    const name = `${values.firstName} ${values.lastName}`;
    const ops = epersonOperations(eperson, values);
    const r = ops.length ? await ctx.api.patch(`/api/eperson/epersons/${uuid}`, ops) : { ok: true };
    if (!r.ok) {
      let error = t(`${P}.form.notification.edited.failure`, { name });
      if (values.email !== eperson.email && await epersonByEmail(ctx.api, values.email)) {
        error = t(`${P}.form.notification.edited.failure.emailInUse`, { name, email: values.email });
      } else {
        error = `${error} ${r.error.formMessage(t)}`;
      }
      return formPage(ctx, eperson, { values, error, status: r.status >= 500 ? 502 : r.status });
    }
    ctx.flash(t(`${P}.form.notification.edited.success`, { name }), 'success');
    ctx.redirect(LIST);
    return null;
  }, { methods: ['POST'], cache: false });

  app.route(`${LIST}/:uuid/delete`, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    const uuid = uuidParam(ctx);
    if (ctx.req.method !== 'POST') {
      ctx.redirect(`${LIST}/${uuid}/edit`);
    }
    const { t } = ctx;
    const eperson = await getOrFail(ctx, `/api/eperson/epersons/${uuid}`);
    const name = epersonName(eperson);
    const form = await ctx.readForm();
    const fromForm = form.get('from') === 'form';
    const back = safeLocal(form.get('next'), LIST);
    if (!confirmed(form)) {
      return ctx.c.uiConfirm({
        title: t('ng:confirmation-modal.delete-eperson.header', { dsoName: name }),
        message: t('ng:confirmation-modal.delete-eperson.info', { dsoName: name }),
        confirm: t('ng:confirmation-modal.delete-eperson.confirm'),
        fields: form,
        cancel: fromForm ? `${LIST}/${uuid}/edit` : back,
      });
    }
    const r = await ctx.api.del(`/api/eperson/epersons/${uuid}`);
    if (r.ok) {
      ctx.flash(t(fromForm ? `${P}.form.notification.deleted.success` : `${P}.notification.deleted.success`, { name }), 'success');
      ctx.redirect(fromForm ? LIST : back);
    }
    ctx.flash(`${t(`${P}.form.notification.deleted.failure`, { name })} ${r.error.formMessage(t)}`, 'error');
    ctx.redirect(fromForm ? `${LIST}/${uuid}/edit` : back);
    return null;
  }, { methods: ['POST'], cache: false });

  // Turn off the two-factor login of somebody who lost the phone and the recovery codes
  app.route(`${LIST}/:uuid/two-factor-reset`, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    const uuid = uuidParam(ctx);
    const { t } = ctx;
    const eperson = await getOrFail(ctx, `/api/eperson/epersons/${uuid}`);
    const back = `${LIST}/${uuid}/edit`;
    const form = ctx.req.method === 'POST' ? await ctx.readForm() : new URLSearchParams();
    if (!confirmed(form)) {
      return ctx.c.uiConfirm({
        title: t('access.two-factor.reset'),
        message: t('access.two-factor.question', { name: epersonName(eperson), email: eperson.email }),
        confirm: t('access.two-factor.reset'),
        cancel: back,
      });
    }
    const r = await ctx.api.post(`/api/iplweb/two-factor/users/${uuid}/reset`, undefined);
    ctx.flash(t(r.ok ? 'access.two-factor.done' : 'access.two-factor.failed', { email: eperson.email }), r.ok ? 'success' : 'error');
    ctx.redirect(back);
    return null;
  }, { methods: ['POST'], cache: false });

  // "Reset password": the forgot-password e-mail, as Angular's EPersonFormComponent.resetPassword
  app.route(`${LIST}/:uuid/reset`, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    const uuid = uuidParam(ctx);
    if (ctx.req.method !== 'POST') {
      ctx.redirect(`${LIST}/${uuid}/edit`);
    }
    const { t } = ctx;
    await ctx.readForm();
    const eperson = await getOrFail(ctx, `/api/eperson/epersons/${uuid}`);
    const r = await ctx.api.post('/api/eperson/registrations?accountRequestType=forgot', { email: eperson.email });
    if (r.ok) {
      ctx.flash(`${t(`${P}.actions.reset`)}: ${t('ng:forgot-email.form.success.content', { email: eperson.email })}`, 'success');
    } else {
      ctx.flash(`${t('ng:forgot-email.form.error.head')}: ${t('ng:forgot-email.form.error.content', { email: eperson.email })}`, 'error');
    }
    ctx.redirect(`${LIST}/${uuid}/edit`);
    return null;
  }, { methods: ['POST'], cache: false });
}

export { epersonName };
