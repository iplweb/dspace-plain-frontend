// The account pages of dspace-angular 10.1 for logged-in users, and the two
// pages the e-mail links lead to:
//
//   /profile             name, phone, language; password change with the
//                        current password (profile-page); groups
//   researcher profile   the /profile card: create (or claim an existing person
//                        item), public/private, view, delete (researcher.mjs)
//   /subscriptions       e-mail subscriptions: list, change frequency, delete
//   /forgot/<token>      set a new password ("forgot password" e-mail), then log in
//   /register/<token>    create the account (registration e-mail), then log in
//   end user agreement   a logged-in user who has not accepted it is sent to
//                        /info/end-user-agreement first (Angular's
//                        endUserAgreementCurrentUserGuard; config
//                        endUserAgreement, default on as in Angular)
//   impersonation        administrators act as another user (X-On-Behalf-Of on
//                        every REST request, like Angular); a banner offers
//                        "Stop impersonating". Started from
//                        ctx.c.impersonateButton(eperson) (admin e-people page).
//
// REST calls are those of Angular (see the comments at each).

import { list, meta } from '../../src/core/api.mjs';
import { DSpaceError, userFromEPerson } from '../../src/core/auth.mjs';
import { uriFeatures } from '../../src/core/authz.mjs';
import { html } from '../../src/core/html.mjs';
import { safeNext } from '../../src/core/server.mjs';
import { dsoUrl } from '../../src/layout/util.mjs';
import { confirmed, validate } from '../../src/ui/forms.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { findRegistration } from '../common/registration.mjs';
import { describeGroups } from './groups.mjs';
import messages from './messages.mjs';
import { findProfile, registerResearcher, researcherCard } from './researcher.mjs';
import { setupTwoFactorSettings, twoFactorCard } from './two-factor.mjs';
import {
  agreementOperations, passwordOperations, passwordProblem, profileOperations,
} from './profile.mjs';

/** Paths a user who has not accepted the end user agreement may still open. */
const AGREEMENT_FREE = [/^\/info\//, /^\/login$/, /^\/logout$/, /^\/forgot(\/|$)/, /^\/register(\/|$)/, /^\/_plain\//,
  /^\/review-account\//];

function languageOptions(ctx, current) {
  const codes = [...new Set([...ctx.config.languages, current].filter(Boolean))];
  return codes.map((code) => {
    let label = code;
    try {
      label = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
      // not a language code Intl knows: show the code
    }
    return { value: code, label: label.charAt(0).toUpperCase() + label.slice(1) };
  });
}

function card(title, body) {
  return html`<section class="ui-card"><h2>${title}</h2><div class="ui-card-body">${body}</div></section>`;
}

/** The password fields of Angular's profile-page-security-form. */
function securityFields(ctx, prefix, { current = false, errors = {} } = {}) {
  const { t } = ctx;
  return html`<p class="muted">${t(`ng:${prefix}info`)}</p>
${current ? ctx.c.uiText({ name: 'current-password', type: 'password', label: t('ng:profile.security.form.label.current-password'), autocomplete: 'current-password', error: errors['current-password'] }) : ''}
${ctx.c.uiText({ name: 'password', type: 'password', label: t(`ng:${prefix}label.password`), autocomplete: 'new-password', error: errors.password })}
${ctx.c.uiText({ name: 'passwordrepeat', type: 'password', label: t(`ng:${prefix}label.passwordrepeat`), autocomplete: 'new-password', error: errors.passwordrepeat })}`;
}

export default {
  name: 'account',
  setup(app) {
    useAngularMessages(app);
    app.messages(messages);
    app.style(new URL('./account.css', import.meta.url), { scope: 'user' });
    app.menu('user', { id: 'profile', href: '/profile' });
    app.menu('user', { id: 'subscriptions', href: '/subscriptions' });
    const { config } = app;
    const agreementOn = config.endUserAgreement !== false;

    // ---- end user agreement ------------------------------------------------

    app.guard((ctx) => {
      if (!agreementOn || !ctx.session || ctx.session.impersonating || ctx.realUser.agreed) {
        return;
      }
      const path = ctx.url.pathname;
      if (ctx.req.method !== 'GET' || AGREEMENT_FREE.some((re) => re.test(path))) {
        return;
      }
      ctx.redirect(`/info/end-user-agreement?redirect=${encodeURIComponent(path + ctx.url.search)}`, 302);
    });

    // below the agreement text: "I have read and I agree", Cancel (logs out), Save
    app.slot('info.end-user-agreement', (ctx) => {
      if (!ctx.user || ctx.session.impersonating || !agreementOn) {
        return '';
      }
      const { t } = ctx;
      const redirect = safeNext(ctx.query.get('redirect'), '');
      return html`<form class="ui-form eua-form" method="post" action="/_plain/end-user-agreement">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="redirect" value="${redirect}">
${ctx.c.uiCheckbox({ name: 'accept', label: t('ng:info.end-user-agreement.accept'), checked: ctx.realUser.agreed, required: true })}
<div class="ui-actions"><button type="submit" class="button">${t('ng:info.end-user-agreement.buttons.save')}</button>
<button type="submit" class="button secondary" formaction="/logout" formnovalidate>${t('ng:info.end-user-agreement.buttons.cancel')}</button></div>
</form>`;
    });

    app.endpoint('POST', '/_plain/end-user-agreement', async (req, res, ctx) => {
      ctx.requireLogin();
      const form = await ctx.readForm();
      const { t } = ctx;
      const back = `/info/end-user-agreement${form.get('redirect') ? `?redirect=${encodeURIComponent(form.get('redirect'))}` : ''}`;
      if (form.get('accept') !== 'on') {
        ctx.redirect(back);
      }
      // Angular reads the user, then PATCHes dspace.agreements.end-user
      const person = await ctx.api.get(`/api/eperson/epersons/${ctx.realUser.uuid}`);
      const result = await ctx.api.patch(`/api/eperson/epersons/${ctx.realUser.uuid}`, agreementOperations(person.body?.metadata));
      if (!result.ok) {
        ctx.flash(t('ng:info.end-user-agreement.accept.error'), 'error');
        ctx.redirect(back);
      }
      ctx.session.user = { ...ctx.session.user, agreed: true };
      ctx.flash(t('ng:info.end-user-agreement.accept.success'), 'success');
      ctx.redirect(safeNext(form.get('redirect'), '/'));
    });

    // ---- profile -------------------------------------------------------------

    async function profilePage(ctx, { values, errors = {}, error = '', status } = {}) {
      const { t } = ctx;
      const uuid = ctx.user.uuid;
      // Angular: the EPerson, its groups (20 per page), canChangePassword on the
      // EPerson, the special groups of the auth status, researcher-profile.entity-type
      const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
      const [person, groups, canChange, special, researcher, twoFactor] = await Promise.all([
        ctx.api.get(`/api/eperson/epersons/${uuid}`),
        ctx.api.get(`/api/eperson/epersons/${uuid}/groups?page=${page}&size=20`),
        uriFeatures(ctx.api, ctx.api.objectUri(`/eperson/epersons/${uuid}`), ['canChangePassword']),
        ctx.api.get('/api/authn/status/specialGroups'),
        ctx.publicApi.get('/api/config/properties/researcher-profile.entity-type', ctx.shared),
        twoFactorCard(ctx),
      ]);
      const researcherEnabled = researcher.ok && researcher.body?.values?.length > 0;
      const profile = researcherEnabled ? await findProfile(ctx) : null;
      if (!person.ok) {
        ctx.fail(person.status === 404 ? 404 : 403);
      }
      const p = person.body;
      const v = values ?? {
        'eperson.firstname': meta(p, 'eperson.firstname'),
        'eperson.lastname': meta(p, 'eperson.lastname'),
        'eperson.phone': meta(p, 'eperson.phone'),
        'eperson.language': meta(p, 'eperson.language'),
      };
      const groupList = await describeGroups(ctx, list(groups.body, 'groups'));
      const specialList = list(special.body, 'specialGroups');
      const body = html`${ctx.c.breadcrumbs([{ label: t('ng:profile.breadcrumbs') }])}
<h1>${t('ng:profile.title')}</h1>
${researcherEnabled ? card(t('ng:profile.card.researcher'), researcherCard(ctx, profile)) : ''}
${ctx.c.uiForm({
    class: 'profile-form',
    error,
    errors,
    submit: t('ng:profile.form.submit'),
    body: html`${card(t('ng:profile.card.identify'), html`
${ctx.c.uiText({ name: 'email', label: t('ng:profile.metadata.form.label.email'), value: p.email, readonly: true, disabled: true })}
${ctx.c.uiText({ name: 'eperson.firstname', label: t('ng:profile.metadata.form.label.firstname'), value: v['eperson.firstname'], required: true, autocomplete: 'given-name', error: errors['eperson.firstname'] })}
${ctx.c.uiText({ name: 'eperson.lastname', label: t('ng:profile.metadata.form.label.lastname'), value: v['eperson.lastname'], required: true, autocomplete: 'family-name', error: errors['eperson.lastname'] })}
${ctx.c.uiText({ name: 'eperson.phone', type: 'tel', label: t('ng:profile.metadata.form.label.phone'), value: v['eperson.phone'], autocomplete: 'tel' })}
${ctx.c.uiSelect({ name: 'eperson.language', label: t('ng:profile.metadata.form.label.language'), value: v['eperson.language'], empty: true, options: languageOptions(ctx, v['eperson.language']) })}`)}
${canChange.has('canChangePassword') ? card(t('ng:profile.card.security'), securityFields(ctx, 'profile.security.form.', { current: true, errors })) : ''}`,
  })}
${twoFactor ? card(t('twofactor.title'), twoFactor) : ''}
${card(t('ng:profile.card.accessibility.header'), html`<p>${t('ng:profile.card.accessibility.content')}</p><p><a href="/info/accessibility">${t('ng:profile.card.accessibility.link')}</a></p>`)}
${groupList.length ? html`<h2>${t('ng:profile.groups.head')}</h2><ul class="plain-list profile-groups">${groupList.map((g) => html`<li>${groupLabel(ctx, g)}</li>`)}</ul>
${ctx.c.pagination({ page: groups.body?.page?.number ?? 0, totalPages: groups.body?.page?.totalPages ?? 0 })}` : ''}
${specialList.length ? html`<h2>${t('ng:profile.special.groups.head')}</h2><ul class="plain-list">${specialList.map((g) => html`<li>${g.name}</li>`)}</ul>` : ''}`;
      return { title: t('ng:profile.title'), status, body, person: p, canChange };
    }

    /** A group of /profile: "Editors — collection <a>Books</a>", or its own name. */
    function groupLabel(ctx, g) {
      if (!g.object) {
        return g.name;
      }
      const { t } = ctx;
      const role = g.role ? t(`account.group.role.${g.role}`) : g.rawRole;
      return html`${role} — ${t(`account.group.${g.object.type}`)} <a href="${g.object.href}">${g.object.name}</a>`;
    }

    registerResearcher(app);
    setupTwoFactorSettings(app);

    app.route('/profile', async (ctx) => {
      ctx.requireLogin();
      if (ctx.req.method !== 'POST') {
        const page = await profilePage(ctx);
        return page;
      }
      const { t } = ctx;
      const form = await ctx.readForm();
      const { values, errors } = validate(form, {
        'eperson.firstname': { required: true, message: 'ng:profile.metadata.form.error.firstname.required' },
        'eperson.lastname': { required: true, message: 'ng:profile.metadata.form.error.lastname.required' },
        'eperson.phone': {},
        'eperson.language': {},
      }, t);
      const password = form.get('password') ?? '';
      const current = form.get('current-password') ?? '';
      const problem = passwordProblem({
        password, repeat: form.get('passwordrepeat') ?? '', current, prefix: 'profile.security.form.',
      });
      if (problem) {
        errors[problem.endsWith('general') ? 'current-password' : 'passwordrepeat'] = t(`ng:${problem}`);
      }
      if (Object.keys(errors).length) {
        return profilePage(ctx, { values, errors, status: 422 });
      }
      const uuid = ctx.user.uuid;
      const person = await ctx.api.get(`/api/eperson/epersons/${uuid}`);
      if (!person.ok) {
        ctx.fail(403);
      }
      const ops = profileOperations(person.body.metadata, values);
      if (ops.length) {
        const r = await ctx.api.patch(`/api/eperson/epersons/${uuid}`, ops);
        if (!r.ok) {
          return profilePage(ctx, { values, error: r.error.formMessage(t), status: r.status >= 500 ? 502 : r.status });
        }
        // the header shows the new name at once
        const fresh = userFromEPerson(r.body ?? { ...person.body, metadata: { ...person.body.metadata } });
        if (ctx.session.impersonating) {
          ctx.session.impersonating = { ...ctx.session.impersonating, name: fresh.name };
        } else {
          ctx.session.user = { ...ctx.session.user, name: fresh.name, language: fresh.language };
        }
        ctx.flash(`${t('ng:profile.metadata.form.notifications.success.title')}: ${t('ng:profile.metadata.form.notifications.success.content')}`, 'success');
      }
      if (password) {
        const r = await ctx.api.patch(`/api/eperson/epersons/${uuid}`, passwordOperations(password, current));
        if (!r.ok) {
          const message = r.error.body?.message && r.status !== 500 ? t(r.error.body.message)
            : t('ng:profile.security.form.notifications.error.change-failed');
          return profilePage(ctx, {
            values,
            errors: { 'current-password': message },
            error: t('ng:profile.security.form.notifications.error.title'),
            status: 422,
          });
        }
        ctx.flash(`${t('ng:profile.security.form.notifications.success.title')}: ${t('ng:profile.security.form.notifications.success.content')}`, 'success');
      }
      if (!ops.length && !password) {
        ctx.flash(`${t('ng:profile.notifications.warning.no-changes.title')}: ${t('ng:profile.notifications.warning.no-changes.content')}`, 'warning');
      }
      ctx.redirect('/profile');
      return null;
    }, { methods: ['POST'], cache: false });

    // ---- "forgot password" and registration links ---------------------------

    function tokenPage(ctx, kind, reg, { values = {}, errors = {}, error = '', status } = {}) {
      const { t } = ctx;
      const forgot = kind === 'forgot';
      const prefix = forgot ? 'forgot-password.form.' : 'register-page.create-profile.security.';
      const title = forgot ? t('ng:forgot-password.form.head') : t('ng:register-page.create-profile.header');
      const identify = forgot
        ? html`<p><strong>${t('ng:forgot-password.form.identification.email')}</strong> ${reg.email}</p>`
        : html`<p><strong>${t('ng:register-page.create-profile.identification.email')}:</strong> ${reg.email}</p>
${ctx.c.uiText({ name: 'firstName', label: t('ng:register-page.create-profile.identification.first-name').replace(/\s*\*$/, ''), value: values.firstName, required: true, autocomplete: 'given-name', error: errors.firstName })}
${ctx.c.uiText({ name: 'lastName', label: t('ng:register-page.create-profile.identification.last-name').replace(/\s*\*$/, ''), value: values.lastName, required: true, autocomplete: 'family-name', error: errors.lastName })}
${ctx.c.uiText({ name: 'contactPhone', type: 'tel', label: t('ng:register-page.create-profile.identification.contact'), value: values.contactPhone, autocomplete: 'tel' })}
${ctx.c.uiSelect({ name: 'language', label: t('ng:register-page.create-profile.identification.language'), value: values.language ?? '', empty: true, options: languageOptions(ctx, values.language) })}`;
      return {
        title,
        status,
        ui: true, // anonymous page that uses the forms kit
        head: html`<meta name="robots" content="noindex">`,
        body: html`<h1>${title}</h1>
${ctx.c.uiForm({
    error,
    errors,
    submit: forgot ? t('ng:forgot-password.form.submit') : t('ng:register-page.create-profile.submit'),
    body: html`${card(forgot ? t('ng:forgot-password.form.identification.header') : t('ng:register-page.create-profile.identification.header'), identify)}
${card(forgot ? t('ng:forgot-password.form.card.security') : t('ng:register-page.create-profile.security.header'), securityFields(ctx, prefix, { errors }))}`,
  })}`,
      };
    }

    for (const kind of ['forgot', 'register']) {
      app.route(`/${kind}/:token`, async (ctx) => {
        const reg = await findRegistration(ctx, ctx.params.token);
        if (!reg || (kind === 'forgot' && !reg.user)) {
          ctx.fail(404);
        }
        if (ctx.req.method !== 'POST') {
          return tokenPage(ctx, kind, reg);
        }
        const { t } = ctx;
        const form = await ctx.readForm({ checkToken: false });
        const rules = kind === 'register' ? {
          firstName: { required: true, message: 'ng:register-page.create-profile.identification.first-name.error' },
          lastName: { required: true, message: 'ng:register-page.create-profile.identification.last-name.error' },
          contactPhone: {},
          language: {},
        } : {};
        const { values, errors } = validate(form, rules, t);
        const password = form.get('password') ?? '';
        const prefix = kind === 'forgot' ? 'forgot-password.form.' : 'register-page.create-profile.security.';
        const problem = passwordProblem({ password, repeat: form.get('passwordrepeat') ?? '', required: true, prefix });
        if (problem) {
          errors[problem.includes('empty') ? 'password' : 'passwordrepeat'] = t(`ng:${problem}`);
        }
        if (Object.keys(errors).length) {
          return tokenPage(ctx, kind, reg, { values, errors, status: 422 });
        }
        const token = encodeURIComponent(ctx.params.token);
        // Angular: forgot -> PATCH /api/eperson/epersons/<user>?token=… add /password;
        // register -> POST /api/eperson/epersons?token=… with the new EPerson
        const result = kind === 'forgot'
          ? await ctx.publicApi.patch(`/api/eperson/epersons/${reg.user}?token=${token}`, passwordOperations(password))
          : await ctx.publicApi.post(`/api/eperson/epersons?token=${token}`, {
            metadata: {
              'eperson.firstname': [{ value: values.firstName }],
              'eperson.lastname': [{ value: values.lastName }],
              'eperson.phone': [{ value: values.contactPhone }],
              'eperson.language': [{ value: values.language }],
            },
            email: reg.email,
            password,
            canLogIn: true,
            requireCertificate: false,
          });
        if (!result.ok) {
          const head = kind === 'forgot' ? t('ng:forgot-password.form.notification.error.title') : t('ng:register-page.create-profile.submit.error.head');
          return tokenPage(ctx, kind, reg, {
            values, error: `${head}: ${result.error.formMessage(t)}`, status: result.status >= 500 ? 502 : result.status,
          });
        }
        // then Angular logs in with the new password and goes home
        let login;
        try {
          login = await ctx.dspaceAuth.login(reg.email, password);
        } catch (error) {
          if (error instanceof DSpaceError) {
            ctx.redirect('/login');
          }
          throw error;
        }
        const cookie = ctx.beginSession(login);
        ctx.flash(kind === 'forgot'
          ? `${t('ng:forgot-password.form.notification.success.title')}: ${t('ng:forgot-password.form.notification.success.content')}`
          : `${t('ng:register-page.create-profile.submit.success.head')}: ${t('ng:register-page.create-profile.submit.success.content')}`, 'success');
        ctx.redirect('/', 303, { 'Set-Cookie': cookie });
        return null;
      }, { methods: ['POST'], cache: false });
    }

    // ---- impersonation ---------------------------------------------------------

    /** May the logged-in administrator impersonate this EPerson? (feature loginOnBehalfOf on it) */
    async function canImpersonate(ctx, uuid) {
      if (!ctx.session || ctx.session.impersonating || uuid === ctx.realUser.uuid) {
        return false;
      }
      const granted = await uriFeatures(ctx.api, ctx.api.objectUri(`/eperson/epersons/${uuid}`), ['loginOnBehalfOf']);
      return granted.has('loginOnBehalfOf');
    }
    app.canImpersonate = canImpersonate;

    /**
     * "Impersonate EPerson" for the admin e-people page. Render after
     * `await app.canImpersonate(ctx, uuid)` said yes (components are synchronous).
     */
    app.component('impersonateButton', (ctx, eperson, { next = '/' } = {}) => html`<form method="post" action="/_plain/impersonate" class="inline-form">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="eperson" value="${eperson.uuid ?? eperson.id}">
<input type="hidden" name="next" value="${next}">
<button type="submit" class="button secondary">${ctx.t('ng:admin.access-control.epeople.actions.impersonate')}</button></form>`);

    app.endpoint('POST', '/_plain/impersonate', async (req, res, ctx) => {
      ctx.requireLogin();
      const form = await ctx.readForm();
      const uuid = form.get('eperson') ?? '';
      if (!/^[0-9a-f-]{36}$/i.test(uuid) || !(await canImpersonate(ctx, uuid))) {
        ctx.fail(403);
      }
      const person = await ctx.api.get(`/api/eperson/epersons/${uuid}`);
      if (!person.ok) {
        ctx.fail(404);
      }
      const user = userFromEPerson(person.body);
      ctx.session.impersonating = { uuid: user.uuid, name: user.name, email: user.email, language: user.language, agreed: true };
      ctx.session.scriptCache = {};
      ctx.redirect(safeNext(form.get('next'), '/'));
    });

    app.endpoint('POST', '/_plain/impersonate/stop', async (req, res, ctx) => {
      ctx.requireLogin();
      const form = await ctx.readForm();
      ctx.session.impersonating = null;
      ctx.session.scriptCache = {};
      ctx.redirect(safeNext(form.get('next'), '/'));
    });

    app.slot('page.top', (ctx) => {
      const who = ctx.session?.impersonating;
      if (!who) {
        return '';
      }
      const { t } = ctx;
      return html`<div class="impersonating" role="status"><span>${t('account.impersonating', { name: who.name, email: who.email })}</span>
<form method="post" action="/_plain/impersonate/stop"><input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="next" value="${ctx.url.pathname + ctx.url.search}">
<button type="submit" class="button small">${t('ng:nav.stop-impersonating')}</button></form></div>`;
    }, { order: -10 });

    // ---- subscriptions ----------------------------------------------------------

    const FREQUENCIES = ['D', 'W', 'M'];

    function subscriptionRow(ctx, s) {
      const { t } = ctx;
      const dso = s._embedded?.resource;
      const frequencies = (s.subscriptionParameterList ?? []).filter((p) => p.name === 'frequency');
      return {
        subject: dso
          ? html`<span class="badge">${t(`type.${dso.type}`)}</span> <a href="${dsoUrl(dso)}">${dso.name}</a>`
          : html`<p>${t('ng:subscriptions.table.not-available')}</p><p class="muted">${t('ng:subscriptions.table.not-available-message')}</p>`,
        type: s.subscriptionType,
        frequency: frequencies.map((p) => t(`ng:subscriptions.frequency.${p.value}`)).join(', '),
        actions: html`${dso ? html`<a class="button small secondary" href="/subscriptions/${s.id}/edit">${t('ng:subscriptions.table.edit')}</a>` : ''}
<form method="post" action="/subscriptions/${s.id}/delete"><input type="hidden" name="_token" value="${ctx.session.formToken}">
${ctx.c.uiDangerButton({ label: t('ng:subscriptions.table.delete'), confirm: t('ng:confirmation-modal.delete-subscription.info', { dsoName: dso?.name ?? '' }) })}</form>`,
      };
    }

    app.route('/subscriptions', async (ctx) => {
      ctx.requireLogin();
      const { t } = ctx;
      const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
      // Angular: …/subscriptions/search/findByEPerson?uuid=<eperson> following resource and eperson
      const r = await ctx.api.get(`/api/core/subscriptions/search/findByEPerson?uuid=${ctx.user.uuid}`
        + `&page=${page}&size=10&embed=resource`);
      const subscriptions = list(r.body, 'subscriptions');
      return {
        title: t('ng:subscriptions.title'),
        body: html`${ctx.c.breadcrumbs([{ label: t('ng:subscriptions.title') }])}
<h1>${t('ng:subscriptions.title')}</h1>
${subscriptions.length || page > 0 ? ctx.c.uiTable({
    columns: [
      { key: 'subject', label: t('ng:subscriptions.table.dso') },
      { key: 'type', label: t('ng:subscriptions.table.subscription_type') },
      { key: 'frequency', label: t('ng:subscriptions.table.subscription_frequency') },
      { key: 'actions', label: t('ng:subscriptions.table.action'), class: 'actions' },
    ],
    rows: subscriptions.map((s) => subscriptionRow(ctx, s)),
    page: r.body?.page,
  }) : html`<p class="flash">${t('ng:subscriptions.table.empty.message')}</p>`}`,
      };
    }, { cache: false });

    async function ownSubscription(ctx) {
      ctx.requireLogin();
      if (!/^\d+$/.test(ctx.params.id)) {
        ctx.fail(404);
      }
      const r = await ctx.api.get(`/api/core/subscriptions/${ctx.params.id}?embed=resource&embed=eperson`);
      if (!r.ok || (r.body._embedded?.eperson?.uuid ?? r.body._embedded?.eperson?.id) !== ctx.user.uuid) {
        ctx.fail(404);
      }
      return r.body;
    }

    app.route('/subscriptions/:id/edit', async (ctx) => {
      const s = await ownSubscription(ctx);
      const { t } = ctx;
      const dso = s._embedded?.resource;
      if (!dso) {
        ctx.fail(404);
      }
      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();
        const chosen = FREQUENCIES.filter((f) => form.get(`frequency.${f}`) === 'on');
        // Angular's subscription modal: PUT …/subscriptions/<id>?resource=<dso>&eperson_id=<user>
        const r = await ctx.api.put(`/api/core/subscriptions/${s.id}?resource=${dso.uuid}&eperson_id=${ctx.user.uuid}`, {
          id: s.id,
          subscriptionType: s.subscriptionType,
          subscriptionParameterList: chosen.map((value) => ({ name: 'frequency', value })),
        });
        if (r.ok) {
          ctx.flash(t('ng:subscriptions.modal.update.success', { type: s.subscriptionType }), 'success');
        } else {
          ctx.flash(t('ng:subscriptions.modal.update.error'), 'error');
        }
        ctx.redirect('/subscriptions');
      }
      const current = new Set((s.subscriptionParameterList ?? []).filter((p) => p.name === 'frequency').map((p) => p.value));
      return {
        title: t('ng:subscriptions.modal.title'),
        body: html`${ctx.c.breadcrumbs([{ href: '/subscriptions', label: t('ng:subscriptions.title') }, { label: dso.name }])}
<h1>${t('ng:subscriptions.modal.title')}: ${dso.name}</h1>
${ctx.c.uiForm({
    submit: t('ng:subscriptions.modal.new-subscription-form.submit'),
    cancel: '/subscriptions',
    body: html`<fieldset class="ui-field"><legend>${t('ng:subscriptions.modal.type-frequency')}: ${t(`ng:subscriptions.modal.new-subscription-form.type.${s.subscriptionType}`)}</legend>
${FREQUENCIES.map((f) => ctx.c.uiCheckbox({ name: `frequency.${f}`, label: t(`ng:subscriptions.modal.new-subscription-form.frequency.${f}`), checked: current.has(f) }))}</fieldset>`,
  })}`,
      };
    }, { methods: ['POST'], cache: false });

    app.route('/subscriptions/:id/delete', async (ctx) => {
      if (ctx.req.method !== 'POST') {
        ctx.redirect('/subscriptions');
      }
      const s = await ownSubscription(ctx);
      const { t } = ctx;
      const form = await ctx.readForm();
      const name = s._embedded?.resource?.name ?? '';
      if (!confirmed(form)) {
        return ctx.c.uiConfirm({
          title: t('ng:confirmation-modal.delete-subscription.header'),
          message: t('ng:confirmation-modal.delete-subscription.info', { dsoName: name }),
          fields: form,
          confirm: t('ng:confirmation-modal.delete-subscription.confirm'),
          cancel: '/subscriptions',
        });
      }
      const r = await ctx.api.del(`/api/core/subscriptions/${s.id}`);
      ctx.flash(r.ok ? t('ng:subscriptions.modal.delete.success') : t('ng:subscriptions.modal.delete.error'), r.ok ? 'success' : 'error');
      ctx.redirect('/subscriptions');
      return null;
    }, { methods: ['POST'], cache: false });
  },
};

