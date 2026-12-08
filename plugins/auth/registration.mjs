// Registration of users who log in with ORCID but have no DSpace account yet,
// as dspace-angular 10.1's external-login pages:
//
//   /external-login/<token>   DSpace's OrcidLoginFilter sends the browser here
//                             (dspace.ui.url + orcid.registration-data.url)
//                             with the token of a new RegistrationData (type
//                             ORCID). Shows what ORCID sent; the visitor
//                             - confirms the e-mail address ORCID gave: the
//                               account is created (POST …/epersons?token=…)
//                               and the visitor logs in with ORCID again;
//                             - gives another (or a missing) address: DSpace
//                               e-mails a new link (PATCH of the registration)
//                               to /external-login/<new token> (no account with
//                               that address) or /review-account/<new token>
//                               (type VALIDATION_ORCID: the address belongs to
//                               an account);
//                             - or logs in to an existing account (password or
//                               another external method) and goes on to
//                               /review-account/<token>.
//   /email-confirmation       "confirmation e-mail sent".
//   /review-account/<token>   received vs. current values, which to override;
//                             saving merges the registration into the account
//                             (POST …/epersons/<uuid>?token=…&override=…).
//                             After a VALIDATION_ORCID merge the visitor logs
//                             in with ORCID; a logged-in visitor goes to /profile.
//
// The tokens are in the paths DSpace e-mails (AccountServiceImpl) and Angular
// routes; they are never logged and never put anywhere else. REST calls are
// Angular's (see the comments at each).

import { meta } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { confirmed } from '../../src/ui/forms.mjs';
import { findRegistration } from '../common/registration.mjs';
import { endPendingLogin, externalLoginPath } from './external.mjs';

const VALIDATION = 'VALIDATION_';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The login method of a registration type: ORCID, VALIDATION_ORCID -> orcid (Angular's relatedAuthMethod). */
export function relatedMethod(registrationType) {
  return (registrationType ?? '').replace(VALIDATION, '').toLowerCase();
}

/** Angular's titlecase pipe. */
function titleCase(text) {
  return text.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

/**
 * The rows of Angular's review-account-info table (prepareDataToCompare): one
 * per registration metadata field except the one that repeats the netId.
 * `override` says whether the visitor may choose to override the current value.
 */
export function compareRows(reg) {
  return Object.entries(reg.registrationMetadata ?? {})
    .filter(([, values]) => values?.[0] && values[0].value !== reg.netId)
    .map(([key, values]) => {
      const received = values[0].value ?? '';
      const current = values[0].overrides ?? '';
      return {
        identifier: key,
        label: titleCase(key.split('.')[1] ?? key.split('.')[0]),
        received,
        current,
        override: Boolean(current) && received !== current,
      };
    });
}

/**
 * The new EPerson of Angular's confirm-email (postCreateAccountFromToken):
 * the registration's e-mail and netId, its metadata except "email" (and empty
 * ones), allowed to log in, without certificate, self-registered.
 */
export function newEPerson(reg) {
  const metadata = {};
  for (const [key, values] of Object.entries(reg.registrationMetadata ?? {})) {
    if (key !== 'email' && values?.[0]?.value) {
      metadata[key] = values;
    }
  }
  return {
    email: reg.email, netid: reg.netId, metadata, canLogIn: true, requireCertificate: false, selfRegistered: true,
  };
}

/**
 * @param {object} app
 * @param {object} o
 * @param {(ctx, next: string, exclude: string) => Promise<string>} o.loginBox the login methods
 *   (password form, external buttons) without `exclude`, coming back to `next`; '' when none is left
 */
export function setupExternalRegistration(app, { loginBox }) {
  // ---- /external-login/<token> -------------------------------------------------

  async function externalLoginPage(ctx, reg, { email, error = '', status } = {}) {
    const { t } = ctx;
    const token = ctx.params.token;
    const method = relatedMethod(reg.registrationType);
    const authMethod = method.toUpperCase();
    const firstname = meta({ metadata: reg.registrationMetadata }, 'eperson.firstname');
    const lastname = meta({ metadata: reg.registrationMetadata }, 'eperson.lastname');
    const confirm = Boolean(reg.email);
    const connect = await loginBox(ctx, `/review-account/${token}`, method);
    const ended = endPendingLogin(ctx);
    return {
      title: t('ng:external-login.confirmation.header'),
      status,
      ui: true, // anonymous page that uses the forms kit
      cacheable: false,
      head: html`<meta name="robots" content="noindex">`,
      headers: { 'Cache-Control': 'private, no-store', ...(ended ? { 'Set-Cookie': ended } : {}) },
      body: html`<section class="external-registration">
<h1>${t('ng:external-login.confirmation.header')}</h1>
<dl class="registration-data">
<dt>${reg.registrationType ?? ''}</dt><dd>${reg.netId ?? ''}</dd>
<dt>${t('ng:external-login-page.orcid-confirmation.lastname')}</dt><dd>${lastname}</dd>
<dt>${t('ng:external-login-page.orcid-confirmation.firstname')}</dt><dd>${firstname}</dd>
${confirm ? html`<dt>${t('ng:external-login-page.orcid-confirmation.email')}</dt><dd>${reg.email}</dd>` : ''}
</dl>
<p class="flash" role="note">${t(confirm ? 'ng:external-login.haveEmail.informationText' : 'ng:external-login.noEmail.informationText', { authMethod })}</p>
<div class="registration-choices">
<div>
<h2>${t(confirm ? 'ng:external-login.confirm-email.header' : 'ng:external-login.provide-email.header')}</h2>
${ctx.c.uiForm({
    error,
    submit: t(confirm ? 'ng:external-login.confirm.button.label' : 'ng:external-login.provide-email.button.label'),
    body: ctx.c.uiText({
      name: 'email',
      type: 'email',
      label: t(confirm ? 'ng:external-login.confirmation.email-label' : 'ng:external-login.confirmation.email'),
      value: email ?? reg.email ?? '',
      required: true,
      autocomplete: 'email',
    }),
  })}
</div>
${connect ? html`<p class="registration-or">${t('ng:external-login.component.or')}</p>
<details class="registration-connect"><summary class="button">${t('ng:external-login.connect-to-existing-account.label')}</summary>
${connect}</details>` : ''}
</div>
</section>`,
    };
  }

  app.route('/external-login/:token', async (ctx) => {
    if (ctx.user) {
      ctx.redirect('/'); // Angular's notAuthenticatedGuard
    }
    // Angular's registrationTokenGuard and RegistrationDataResolver (findByToken)
    const reg = await findRegistration(ctx, ctx.params.token);
    if (!reg) {
      ctx.fail(404);
    }
    if (ctx.req.method !== 'POST') {
      return externalLoginPage(ctx, reg);
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    const email = (form.get('email') ?? '').trim();
    if (!email || !EMAIL.test(email)) {
      return externalLoginPage(ctx, reg, {
        email,
        error: t(email ? 'ng:external-login.confirmation.email-invalid' : 'ng:external-login.confirmation.email-required'),
        status: 422,
      });
    }
    const token = encodeURIComponent(ctx.params.token);
    if (reg.email && reg.email === email) {
      // the address ORCID gave, confirmed: create the account
      if (!reg.netId) {
        return externalLoginPage(ctx, reg, {
          email, error: t('ng:external-login-page.confirm-email.create-account.notifications.error.no-netId'), status: 422,
        });
      }
      // Angular: EPersonDataService.createEPersonForToken -> POST /api/eperson/epersons?token=<token>
      const created = await ctx.publicApi.post(`/api/eperson/epersons?token=${token}`, newEPerson(reg));
      if (!created.ok) {
        console.error('external registration: DSpace did not create the account:', created.status);
        return externalLoginPage(ctx, reg, {
          email,
          error: `${t('ng:external-login-page.provide-email.create-account.notifications.error.header')}: ${t('ng:external-login-page.provide-email.create-account.notifications.error.content')}`,
          status: created.status >= 500 ? 502 : 422,
        });
      }
      // then Angular logs in with the same method again and goes to /profile
      ctx.redirect(externalLoginPath(relatedMethod(reg.registrationType), '/profile'));
    }
    // another (or a missing) address: DSpace e-mails a new link to it.
    // Angular: EpersonRegistrationService.patchUpdateRegistration ->
    // PATCH /api/eperson/registrations/<id>?token=<token> [{ op: add|replace, path: /email, value: [email] }]
    const patched = await ctx.publicApi.patch(`/api/eperson/registrations/${encodeURIComponent(reg.id)}?token=${token}`,
      [{ op: reg.email ? 'replace' : 'add', path: '/email', value: [email] }]);
    if (!patched.ok) {
      console.error('external registration: DSpace did not update the e-mail address:', patched.status);
      return externalLoginPage(ctx, reg, {
        email, error: t('ng:external-login-page.provide-email.notifications.error'), status: patched.status >= 500 ? 502 : 422,
      });
    }
    ctx.redirect('/email-confirmation');
    return null;
  }, { methods: ['POST'], cache: false });

  // ---- /email-confirmation -------------------------------------------------------

  app.route('/email-confirmation', (ctx) => {
    if (ctx.user) {
      ctx.redirect('/'); // Angular's notAuthenticatedGuard
    }
    const { t } = ctx;
    return {
      title: t('ng:external-login.confirm-email-sent.header'),
      cacheable: false,
      body: html`<section class="external-registration">
<h1>${t('ng:external-login.confirm-email-sent.header')}</h1>
<p>${raw(t('ng:external-login.confirm-email-sent.info'))}</p>
</section>`,
    };
  }, { cache: false });

  // ---- /review-account/<token> -------------------------------------------------------

  function reviewPage(ctx, reg, rows, { error = '', status } = {}) {
    const { t } = ctx;
    const same = t('auth.registration.same');
    return {
      title: t('ng:external-login-validation.review-account-info.header'),
      status,
      ui: true,
      cacheable: false,
      head: html`<meta name="robots" content="noindex">`,
      headers: { 'Cache-Control': 'private, no-store' },
      body: html`<section class="review-account">
<h1>${t('ng:external-login-validation.review-account-info.header')}</h1>
<p class="flash" role="note">${raw(t('ng:external-login-validation.review-account-info.info'))}</p>
${ctx.c.uiForm({
    error,
    actions: html`<div class="ui-actions">${ctx.c.uiDangerButton({
      label: t('ng:confirmation-modal.review-account-info.save'),
      confirm: t('ng:confirmation-modal.review-account-info.info'),
      danger: false,
    })}</div>`,
    body: ctx.c.uiTable({
      columns: [
        { key: 'label', label: t('ng:external-login-validation.review-account-info.table.header.information') },
        { key: 'received', label: t('ng:external-login-validation.review-account-info.table.header.received-value') },
        { key: 'current', label: t('ng:external-login-validation.review-account-info.table.header.current-value') },
        { key: 'action', label: t('ng:external-login-validation.review-account-info.table.header.action') },
      ],
      rows: [
        {
          label: html`<strong>${(reg.registrationType ?? '').toUpperCase()}</strong>`,
          received: reg.netId ?? '',
          current: t('ng:external-login-validation.review-account-info.table.row.not-applicable'),
          action: '',
        },
        ...rows.map((row) => ({
          label: html`<strong>${row.label}</strong>`,
          received: row.received,
          current: row.received === row.current ? html`<span class="review-same" role="img" aria-label="${same}" title="${same}">✓</span>` : row.current,
          action: row.override ? ctx.c.uiCheckbox({
            name: 'override',
            id: `override-${row.identifier}`,
            value: row.identifier,
            label: `${t('ng:external-login-validation.review-account-info.table.header.action')}: ${row.label}`,
          }) : '',
        })),
      ],
    }),
  })}
</section>`,
    };
  }

  app.route('/review-account/:token', async (ctx) => {
    // Angular's ReviewAccountGuard: a VALIDATION_ token is enough; any other
    // registration needs a logged-in visitor (who came via "connect to an existing user")
    const reg = await findRegistration(ctx, ctx.params.token);
    const validation = Boolean(reg?.registrationType?.includes(VALIDATION));
    if (!reg || (!validation && !ctx.user)) {
      ctx.fail(404);
    }
    const rows = compareRows(reg);
    if (ctx.req.method !== 'POST') {
      return reviewPage(ctx, reg, rows);
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    if (!confirmed(form)) {
      return ctx.c.uiConfirm({
        title: t('ng:confirmation-modal.review-account-info.header'),
        message: t('ng:confirmation-modal.review-account-info.info'),
        fields: form,
        confirm: t('ng:confirmation-modal.review-account-info.confirm'),
        cancel: ctx.url.pathname,
        danger: false,
      });
    }
    const allowed = new Set(rows.filter((row) => row.override).map((row) => row.identifier));
    const overrides = [...new Set(form.getAll('override'))].filter((key) => allowed.has(key));
    // Angular: the registration's account, else the logged-in user (onSave)
    const uuid = reg.user ?? ctx.user?.uuid;
    if (!uuid) {
      ctx.fail(404);
    }
    // Angular: EPersonDataService.mergeEPersonDataWithToken ->
    // POST /api/eperson/epersons/<uuid>?token=<token>[&override=<field>], as the visitor.
    // Angular sends one request per overridden field, but the first merge
    // deletes the token; DSpace takes the fields as a list, so one request.
    const query = new URLSearchParams({ token: ctx.params.token });
    for (const key of overrides) {
      query.append('override', key);
    }
    const merged = await ctx.api.post(`/api/eperson/epersons/${encodeURIComponent(uuid)}?${query}`);
    if (!merged.ok) {
      // shown on the page: an anonymous visitor (VALIDATION_ link) has no session for a flash message
      console.error('external registration: DSpace did not merge the registration:', merged.status);
      return reviewPage(ctx, reg, rows, {
        error: t('ng:review-account-info.merge-data.notification.error'), status: merged.status >= 500 ? 502 : 422,
      });
    }
    ctx.flash(t('ng:review-account-info.merge-data.notification.success'), 'success');
    // a validated account logs in with the method again (handleUnauthenticatedUser);
    // a logged-in user goes to the profile (handleAuthenticatedUser)
    if (reg.user && validation) {
      ctx.redirect(externalLoginPath(relatedMethod(reg.registrationType), '/profile'));
    }
    ctx.redirect('/profile');
    return null;
  }, { methods: ['POST'], cache: false });
}
