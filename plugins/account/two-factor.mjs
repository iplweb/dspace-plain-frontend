// /profile/two-factor: the user's own two-factor login (dspace-iplweb's
// backend, GET/POST /api/iplweb/two-factor; other backends answer 404 and the
// card of /profile is not shown). The user turns it on and off; every change
// is confirmed with the password (while it is off) or a code or security key
// (once it is on), checked by the backend.
//
//   GET  /profile/two-factor                the state and what can be done
//   GET  /profile/two-factor/<action>       asks for the confirmation
//   POST /profile/two-factor/<action>       does it; app and key go on to
//   POST /profile/two-factor/<app|key>/finish
//
// Secrets (the app's key, recovery codes) are only in the answer to a POST:
// pages of logged-in users are never cached (docs/authentication.md).

import { html, raw } from '../../src/core/html.mjs';
import { secondStepFields, twoFactorError } from '../auth/two-factor.mjs';

const API = '/api/iplweb/two-factor';
const PAGE = '/profile/two-factor';

/** action -> its REST call, and the text that explains what will happen. */
const ACTIONS = {
  app: { path: '/totp/start' },
  key: { path: '/keys/start' },
  'app-remove': { path: '/totp/remove', note: 'twofactor.confirm.last' },
  'key-remove': { path: '/keys/remove', note: 'twofactor.confirm.last' },
  codes: { path: '/recovery-codes', note: 'twofactor.confirm.codes' },
  off: { path: '/disable', note: 'twofactor.confirm.off' },
};

/** The state from the backend, or null when there is no two-factor login here. */
async function load(ctx) {
  if (ctx.session.impersonating) {
    return null;
  }
  const r = await ctx.api.get(API);
  return r.ok && r.body?.enabled === true ? r.body : null;
}

/** The card's content for /profile, or null. */
export async function twoFactorCard(ctx) {
  const state = await load(ctx);
  if (!state) {
    return null;
  }
  const { t } = ctx;
  return html`<p>${t('twofactor.about')}</p><p><strong>${t(state.active ? 'twofactor.on' : 'twofactor.off')}</strong></p>
<p><a class="button secondary" href="${PAGE}">${t(state.active ? 'twofactor.manage' : 'twofactor.setup')}</a></p>`;
}

/** The QR code as SVG, from the backend's rows of 0 and 1. */
export function qrSvg(rows, label) {
  const margin = 4; // the quiet zone the standard asks for
  const size = rows.length + 2 * margin;
  const path = rows.flatMap((row, y) => [...row.matchAll(/1+/g)]
    .map((m) => `M${m.index + margin} ${y + margin}h${m[0].length}v1h-${m[0].length}z`)).join('');
  return html`<svg class="two-factor-qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="${label}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="#000" d="${path}"/></svg>`;
}

export function setupTwoFactorSettings(app) {
  function page(ctx, title, body, { status, script = false } = {}) {
    return {
      title,
      status,
      scripts: script ? ['two-factor'] : [],
      body: html`${ctx.c.breadcrumbs([{ href: '/profile', label: ctx.t('ng:profile.breadcrumbs') },
        ...(title === ctx.t('twofactor.title') ? [] : [{ href: PAGE, label: ctx.t('twofactor.title') }]), { label: title }])}
<h1>${title}</h1>
${body}`,
    };
  }

  function form(ctx, action, body, submit) {
    return html`<form class="login-form two-factor-form" method="post" action="${action}">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
${body}
<div class="ui-actions">${submit ? html`<button type="submit" class="button">${submit}</button>` : ''}<a class="button secondary" href="${PAGE}">${ctx.t('ng:form.cancel')}</a></div>
</form>`;
  }

  async function requireState(ctx) {
    ctx.requireLogin();
    const state = await load(ctx);
    if (!state) {
      ctx.fail(404);
    }
    return state;
  }

  const link = (action, label, id) => html`<a class="button secondary" href="${PAGE}/${action}${id ? `?id=${encodeURIComponent(id)}` : ''}">${label}</a>`;

  app.route(PAGE, async (ctx) => {
    const state = await requireState(ctx);
    const { t } = ctx;
    const date = (value) => new Intl.DateTimeFormat(ctx.lang, { dateStyle: 'medium' }).format(new Date(value));
    const external = state.passwordLogin ? '' : html`<p class="flash">${t('twofactor.external')}</p>`;
    if (!state.active) {
      return page(ctx, t('twofactor.title'), html`<p>${t('twofactor.about')}</p>${external}
<p><strong>${t('twofactor.off')}</strong></p>
${state.passwordLogin ? html`<h2>${t('twofactor.choose')}</h2>
<p>${link('app', t('twofactor.action.app'))} ${link('key', t('twofactor.action.key'))}</p>` : ''}`);
    }
    return page(ctx, t('twofactor.title'), html`<p>${t('twofactor.about')}</p>${external}
<p><strong>${t('twofactor.on')}</strong></p>
<section class="ui-card"><h2>${t('twofactor.app')}</h2><div class="ui-card-body"><p>${t(state.totp ? 'twofactor.app.on' : 'twofactor.app.none')}</p>
<p>${link('app', t(state.totp ? 'twofactor.action.app-again' : 'twofactor.action.app'))} ${state.totp ? link('app-remove', t('twofactor.action.app-remove')) : ''}</p></div></section>
<section class="ui-card"><h2>${t('twofactor.keys')}</h2><div class="ui-card-body">
${state.keys.length ? html`<ul class="plain-list">${state.keys.map((k) => html`<li><p><strong>${k.name}</strong> <span class="muted">(${t('twofactor.keys.added', { date: date(k.created) })}${k.lastUsed ? `, ${t('twofactor.keys.used', { date: date(k.lastUsed) })}` : ''})</span></p>
<p><a class="button secondary" href="${PAGE}/key-remove?id=${encodeURIComponent(k.id)}" aria-label="${t('twofactor.action.key-remove')}: ${k.name}">${t('twofactor.action.key-remove')}</a></p></li>`)}</ul>` : html`<p>${t('twofactor.keys.none')}</p>`}
<p>${link('key', t('twofactor.action.key'))}</p></div></section>
<section class="ui-card"><h2>${t('twofactor.recovery')}</h2><div class="ui-card-body"><p>${t('twofactor.recovery.left', { n: state.recoveryCodes })}</p>
<p>${link('codes', t('twofactor.action.codes'))}</p></div></section>
<p>${link('off', t('twofactor.action.off'))}</p>`);
  }, { cache: false });

  const titleOf = (ctx, action, state) => ctx.t(`twofactor.action.${action === 'app' && state.totp ? 'app-again' : action}`);

  /** Asks for the password (still off) or a code or key (on). */
  async function confirmPage(ctx, action, state, error = '') {
    const { t } = ctx;
    const note = action === 'app' && state.totp ? 'twofactor.confirm.app-again' : ACTIONS[action].note;
    const key = action === 'key-remove' && state.keys.find((k) => k.id === ctx.query.get('id'));
    let fields;
    if (state.active) {
      const step = { methods: state.totp ? ['totp'] : [], error };
      if (state.keys.length) {
        const r = await ctx.api.post(`${API}/confirm`, undefined);
        if (r.error) {
          throw r.error;
        }
        Object.assign(step, r.body);
      }
      fields = html`<p>${t('twofactor.confirm.step')}</p>${secondStepFields(ctx, step)}`;
    } else {
      const message = twoFactorError(ctx, error);
      fields = html`<p>${t('twofactor.confirm.password')}</p>
<p class="form-error" id="two-factor-error" role="alert"${message ? '' : raw(' hidden')}>${message}</p>
<label for="two-factor-password">${t('auth.password')}</label>
<input id="two-factor-password" type="password" name="password" autocomplete="current-password" required${message ? raw(' aria-invalid="true" aria-describedby="two-factor-error"') : ''}>`;
    }
    return page(ctx, titleOf(ctx, action, state), html`${key ? html`<p><strong>${key.name}</strong></p>` : ''}${note ? html`<p>${t(note)}</p>` : ''}
${form(ctx, ctx.url.pathname + ctx.url.search, fields, t('twofactor.continue'))}`, { status: error ? 422 : undefined, script: true });
  }

  function appPage(ctx, step, error = '') {
    const { t } = ctx;
    const message = twoFactorError(ctx, error);
    return page(ctx, t('twofactor.action.app'), html`${step.qr ? html`<p>${t('twofactor.app.scan')}</p>
${qrSvg(step.qr, t('twofactor.app.qr'))}
<p>${t('twofactor.app.secret')} <span class="two-factor-manual">${step.secret.replace(/(.{4})(?=.)/g, '$1 ')}</span></p>`
    : html`<p>${t('twofactor.app.retry')} <a href="${PAGE}/app">${t('twofactor.restart')}</a></p>`}
${form(ctx, `${PAGE}/app/finish`, html`<input type="hidden" name="ticket" value="${step.ticket}">
${message ? html`<p class="form-error" id="two-factor-error" role="alert">${message}</p>` : ''}
<label for="two-factor-code">${t('twofactor.app.first-code')}</label>
<input id="two-factor-code" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required${message ? raw(' aria-invalid="true" aria-describedby="two-factor-error"') : ''}>`, t('twofactor.app.finish'))}`,
    { status: message ? 422 : undefined });
  }

  function keyPage(ctx, step) {
    const { t } = ctx;
    return page(ctx, t('twofactor.action.key'), form(ctx, `${PAGE}/key/finish`, html`<input type="hidden" name="ticket" value="${step.ticket}">
<input type="hidden" name="credential" value="">
<p class="form-error" role="alert" hidden></p>
<label for="two-factor-name">${t('twofactor.key.name')}</label>
<input id="two-factor-name" type="text" name="name" maxlength="60" value="${t('twofactor.keys.unnamed')}" aria-describedby="two-factor-name-hint">
<p class="muted" id="two-factor-name-hint">${t('twofactor.key.name-hint')}</p>
<div class="two-factor-key" data-public-key="${JSON.stringify(step.publicKey)}" data-failed="${t('twofactor.key.create-failed')}" data-unsupported="${t('twofactor.key.unsupported')}">
<p>${t('twofactor.key.create-intro')}</p>
<button type="button" class="button" data-key="create" hidden>${t('twofactor.key.create')}</button>
<noscript><p>${t('twofactor.key.noscript')}</p></noscript></div>`), { script: true });
  }

  function codesPage(ctx, codes, done) {
    const { t } = ctx;
    return page(ctx, t('twofactor.codes.title'), html`${done ? html`<p class="flash flash-success" role="status">${t(done)}</p>` : ''}
<p>${t('twofactor.codes.intro')}</p>
<ul class="two-factor-codes">${codes.map((c) => html`<li>${c}</li>`)}</ul>
<p><a class="button" href="${PAGE}">${t('twofactor.codes.done')}</a></p>`);
  }

  app.route(`${PAGE}/:action`, async (ctx) => {
    const { action } = ctx.params;
    if (!Object.hasOwn(ACTIONS, action)) {
      ctx.fail(404);
    }
    const state = await requireState(ctx);
    if (!state.active && action !== 'app' && action !== 'key') {
      ctx.redirect(PAGE);
    }
    if (ctx.req.method !== 'POST') {
      return confirmPage(ctx, action, state);
    }
    const sent = await ctx.readForm();
    const fields = new URLSearchParams();
    for (const name of ['password', 'code', 'ticket', 'assertion']) {
      if (sent.get(name)) {
        fields.set(name, sent.get(name));
      }
    }
    if (action === 'key-remove') {
      fields.set('id', ctx.query.get('id') ?? '');
    }
    const r = await ctx.api.post(API + ACTIONS[action].path, undefined, { form: fields });
    if (r.status === 422) {
      return confirmPage(ctx, action, state, r.body?.error ?? 'failed');
    }
    if (r.status === 404) {
      ctx.redirect(PAGE); // the key was removed in another window
    }
    if (r.error) {
      throw r.error;
    }
    if (action === 'app') {
      return appPage(ctx, r.body);
    }
    if (action === 'key') {
      return keyPage(ctx, r.body);
    }
    if (action === 'codes') {
      return codesPage(ctx, r.body.recoveryCodes);
    }
    ctx.flash(ctx.t(`twofactor.done.${action}`), 'success');
    ctx.redirect(PAGE);
    return null;
  }, { methods: ['POST'], cache: false });

  app.route(`${PAGE}/:kind/finish`, async (ctx) => {
    const { kind } = ctx.params;
    if (kind !== 'app' && kind !== 'key') {
      ctx.fail(404);
    }
    await requireState(ctx);
    if (ctx.req.method !== 'POST') {
      ctx.redirect(PAGE);
    }
    const sent = await ctx.readForm();
    const names = kind === 'app' ? ['ticket', 'code'] : ['ticket', 'credential', 'name'];
    const r = await ctx.api.post(`${API}/${kind === 'app' ? 'totp' : 'keys'}/finish`, undefined,
      { form: Object.fromEntries(names.map((n) => [n, sent.get(n) ?? ''])) });
    if (r.status === 422) {
      if (kind === 'app' && r.body?.error === 'invalid') {
        return appPage(ctx, { ticket: sent.get('ticket') ?? '' }, 'invalid');
      }
      ctx.flash(kind === 'key' && r.body?.error === 'invalid' ? ctx.t('twofactor.key.create-failed') : twoFactorError(ctx, r.body?.error ?? 'failed'), 'error');
      ctx.redirect(PAGE);
    }
    if (r.error) {
      throw r.error;
    }
    if (r.body.recoveryCodes.length) {
      return codesPage(ctx, r.body.recoveryCodes, `twofactor.done.${kind}`);
    }
    ctx.flash(ctx.t(`twofactor.done.${kind}`), 'success');
    ctx.redirect(PAGE);
    return null;
  }, { methods: ['POST'], cache: false });
}
