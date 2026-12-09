// Boolean settings from the environment (src/core/settings.mjs) and the ones
// plain.config.mjs reads with them, also under dspace-angular's names.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { envFlag } from '../src/core/settings.mjs';
import { opsSettings } from '../plugins/ops/settings.mjs';
import { errorReportingSettings } from '../contrib/plugins/iplweb-error-reporting/sentry.mjs';

test('envFlag: true and false spellings, any case and spacing', () => {
  for (const v of ['1', 'true', 'TRUE', ' yes ', 'on', true]) {
    assert.equal(envFlag(false, v), true, String(v));
  }
  for (const v of ['0', 'false', 'False', ' no', 'OFF', false]) {
    assert.equal(envFlag(true, v), false, String(v));
  }
});

test('envFlag: unset, empty and unknown values mean the default', () => {
  for (const v of [undefined, null, '', '  ', 'maybe', '2']) {
    assert.equal(envFlag(true, v), true, String(v));
    assert.equal(envFlag(false, v), false, String(v));
  }
});

test('envFlag: the first value that is a boolean wins', () => {
  assert.equal(envFlag(false, '', 'true'), true); // empty plain name, Angular's name set
  assert.equal(envFlag(false, '0', 'true'), false); // plain's own name wins
  assert.equal(envFlag(true, undefined, undefined), true);
});

/** plain.config.mjs read afresh with these variables (and without the others it reads as booleans). */
async function configWith(vars) {
  const names = ['END_USER_AGREEMENT', 'DSPACE_INFO_ENABLEENDUSERAGREEMENT', 'COOKIE_CONSENT',
    'DSPACE_INFO_ENABLECOOKIECONSENTPOPUP', 'MARKDOWN_ENABLED', 'DSPACE_MARKDOWN_ENABLED', 'SECURE_COOKIES',
    'INLINE_CSS', 'RATE_LIMIT_RETRY', 'DSPACE_RATELIMITRETRY_ENABLED'];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  for (const n of names) {
    delete process.env[n];
  }
  Object.assign(process.env, vars);
  try {
    const url = new URL(`../plain.config.mjs?case=${encodeURIComponent(JSON.stringify(vars))}`, import.meta.url);
    return (await import(url.href)).default;
  } finally {
    for (const [n, v] of Object.entries(saved)) {
      if (v === undefined) {
        delete process.env[n];
      } else {
        process.env[n] = v;
      }
    }
  }
}

test('plain.config.mjs: defaults when unset or empty', async () => {
  for (const vars of [{}, { END_USER_AGREEMENT: '', COOKIE_CONSENT: '', MARKDOWN_ENABLED: '', INLINE_CSS: '', RATE_LIMIT_RETRY: '' }]) {
    const config = await configWith(vars);
    assert.equal(config.endUserAgreement, true);
    assert.equal(config.cookieConsent, true);
    assert.equal(config.markdown.enabled, false);
    assert.equal(config.secureCookies, false);
    assert.equal(config.inlineCss, true);
    assert.equal(config.rateLimitRetry.enabled, true);
  }
});

test('plain.config.mjs: true/false as well as 1/0', async () => {
  const config = await configWith({
    END_USER_AGREEMENT: 'false', COOKIE_CONSENT: '0', MARKDOWN_ENABLED: 'true', SECURE_COOKIES: 'yes', INLINE_CSS: 'off',
  });
  assert.equal(config.endUserAgreement, false);
  assert.equal(config.cookieConsent, false);
  assert.equal(config.markdown.enabled, true);
  assert.equal(config.secureCookies, true);
  assert.equal(config.inlineCss, false);
});

test("plain.config.mjs: dspace-angular's names, plain's own name first", async () => {
  const angular = await configWith({
    DSPACE_INFO_ENABLEENDUSERAGREEMENT: 'false', DSPACE_INFO_ENABLECOOKIECONSENTPOPUP: 'false',
    DSPACE_MARKDOWN_ENABLED: 'true', DSPACE_RATELIMITRETRY_ENABLED: 'false',
  });
  assert.equal(angular.endUserAgreement, false);
  assert.equal(angular.cookieConsent, false);
  assert.equal(angular.markdown.enabled, true);
  assert.equal(angular.rateLimitRetry.enabled, false);
  const both = await configWith({ MARKDOWN_ENABLED: '0', DSPACE_MARKDOWN_ENABLED: 'true', COOKIE_CONSENT: '', DSPACE_INFO_ENABLECOOKIECONSENTPOPUP: 'false' });
  assert.equal(both.markdown.enabled, false);
  assert.equal(both.cookieConsent, false); // empty own name: Angular's applies
});

test('ops and error reporting flags take the same spellings', () => {
  assert.equal(opsSettings({ SECURITY_HEADERS: 'false' }).securityHeaders, false);
  assert.equal(opsSettings({ SECURITY_HEADERS: '' }).securityHeaders, true);
  assert.equal(opsSettings({ ACCESS_LOG_HEALTH: 'true' }).accessLogHealth, true);
  assert.equal(errorReportingSettings({ SENTRY_BROWSER: 'false' }).browser, false);
  assert.equal(errorReportingSettings({ SENTRY_BROWSER: '' }).browser, true);
});
