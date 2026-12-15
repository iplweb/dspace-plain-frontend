// Own labels of the external login buttons (LOGIN_LABEL_OIDC and the like).
// The APOŻ site logs in with Microsoft 365 through OIDC; dspace-angular's
// "Zaloguj za pomocą OIDC" means nothing to its staff.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { externalButtons, externalLabel, loginLabelsFromEnv } from '../plugins/auth/external.mjs';

const t = (key) => ({ 'ng:login.form.oidc': 'Zaloguj za pomocą OIDC', 'ng:login.form.saml': 'Zaloguj za pomocą SAML' }[key] ?? key);
const ctx = (lang, labels) => ({ lang, t, config: { login: { labels } } });

test('no setting: the translation', () => {
  assert.deepEqual(loginLabelsFromEnv({}), {});
  assert.equal(externalLabel(ctx('pl', {}), 'oidc'), 'Zaloguj za pomocą OIDC');
  assert.equal(externalLabel({ lang: 'pl', t, config: {} }, 'oidc'), 'Zaloguj za pomocą OIDC');
});

test('one text for every language', () => {
  const labels = loginLabelsFromEnv({ LOGIN_LABEL_OIDC: ' Zaloguj przez Microsoft 365 ' });
  assert.deepEqual(labels, { oidc: { '*': 'Zaloguj przez Microsoft 365' } });
  assert.equal(externalLabel(ctx('en', labels), 'oidc'), 'Zaloguj przez Microsoft 365');
});

test('texts by language; a language left out keeps the translation', () => {
  const labels = loginLabelsFromEnv({ LOGIN_LABEL_OIDC: 'pl=Zaloguj przez Microsoft 365 | en=Log in with Microsoft 365' });
  assert.deepEqual(labels, { oidc: { pl: 'Zaloguj przez Microsoft 365', en: 'Log in with Microsoft 365' } });
  assert.equal(externalLabel(ctx('pl', labels), 'oidc'), 'Zaloguj przez Microsoft 365');
  assert.equal(externalLabel(ctx('en', labels), 'oidc'), 'Log in with Microsoft 365');
  assert.equal(externalLabel(ctx('de', labels), 'oidc'), 'Zaloguj za pomocą OIDC');
  assert.equal(externalLabel(ctx('pl', labels), 'saml'), 'Zaloguj za pomocą SAML');
});

test('a value that mixes both forms is ignored with a warning', () => {
  const warnings = [];
  assert.deepEqual(loginLabelsFromEnv({ LOGIN_LABEL_SAML: 'pl=Zaloguj|Log in' }, (w) => warnings.push(w)), {});
  assert.match(warnings[0], /LOGIN_LABEL_SAML/);
});

test('the button of the login page and the header menu carries the label, escaped', () => {
  const labels = loginLabelsFromEnv({ LOGIN_LABEL_OIDC: 'pl=Zaloguj przez <Microsoft>' });
  const out = String(externalButtons(ctx('pl', labels), [{ name: 'oidc', location: 'https://idp.example/' }], '/'));
  assert.match(out, /href="\/login\/external\/oidc">Zaloguj przez &lt;Microsoft&gt;<\/a>/);
});
