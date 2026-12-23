// The second step of a two-factor login (dspace-iplweb's backend, its
// docs/two-factor.md): the form for a code or a security key, used after the
// password (/login) and to confirm changes in /profile/two-factor
// (plugins/account/two-factor.mjs). A code works without JavaScript; a
// security key needs it (two-factor.js: WebAuthn is a browser API).

import { html } from '../../src/core/html.mjs';
import messages from './two-factor-messages.mjs';

export function setupTwoFactor(app) {
  app.messages(messages);
  app.style(new URL('./two-factor.css', import.meta.url));
  app.pageScript('two-factor', new URL('./two-factor.js', import.meta.url));
}

/** DSpace's reason for a refused step as text (invalid, locked, expired, limit, password). */
export function twoFactorError(ctx, error) {
  const known = ['invalid', 'locked', 'expired', 'limit', 'password'];
  return error ? ctx.t(`twofactor.error.${known.includes(error) ? error : 'failed'}`) : '';
}

/**
 * The fields of the second step: the code, and the security key's button when
 * the account has keys. step: { ticket, methods, publicKey, error }.
 */
export function secondStepFields(ctx, step) {
  const { t } = ctx;
  const error = twoFactorError(ctx, step.error);
  const app = step.methods.includes('totp');
  const invalid = error ? html` aria-invalid="true" aria-describedby="two-factor-error"` : '';
  return html`<input type="hidden" name="ticket" value="${step.ticket ?? ''}">
<p class="form-error" id="two-factor-error" role="alert"${error ? '' : html` hidden`}>${error}</p>
${step.publicKey ? html`<input type="hidden" name="assertion" value="">
<div class="two-factor-key" data-public-key="${JSON.stringify(step.publicKey)}" data-failed="${t('twofactor.key.failed')}" data-unsupported="${t('twofactor.key.unsupported')}">
<p>${t('twofactor.key.intro')}</p>
<button type="button" class="button" data-key="get" hidden>${t('twofactor.key.use')}</button>
<noscript><p>${t('twofactor.key.noscript')}</p></noscript></div>
<p class="two-factor-or">${t('twofactor.or')}</p>` : ''}
<label for="two-factor-code">${t(app ? 'twofactor.code' : 'twofactor.code.recovery')}</label>
<input id="two-factor-code" type="text" name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="40" required${step.publicKey ? '' : html` autofocus`}${invalid}>
<p class="muted">${t(app ? 'twofactor.code.hint' : 'twofactor.code.recovery-hint')}</p>`;
}

/** The page's form after a right password. */
export function secondStepForm(ctx, step, next) {
  return html`<form class="login-form two-factor-form" method="post" action="/login/two-factor">
<input type="hidden" name="next" value="${next}">
${secondStepFields(ctx, { ...step, methods: step.methods ?? [] })}
<button type="submit" class="button">${ctx.t('auth.login')}</button>
</form>`;
}
