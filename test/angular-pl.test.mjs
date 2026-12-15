// The Polish texts of plugins/common/angular-messages-pl.mjs: every key is
// still one of dspace-angular's (the submission plugin's set or the common
// one), still English in at least one of them (else the override is no longer
// needed), worded as the set that translates it, with the same placeholders; and they win over the English value whichever set is
// registered last.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import common from '../plugins/common/angular-messages.mjs';
import pl from '../plugins/common/angular-messages-pl.mjs';
import submission from '../plugins/submission/angular-messages.mjs';
import { createApp } from '../src/core/app.mjs';
import { useAngularMessages } from '../plugins/common/i18n.mjs';

const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('angular pl: every override is a dspace-angular key still left in English there', () => {
  const keys = Object.keys(pl.pl);
  assert.ok(keys.length > 100);
  for (const key of keys) {
    const bare = key.slice(3);
    const sets = [];
    if (key in submission.en) {
      sets.push([submission.en[key], submission.pl[key]]);
    }
    if (bare in common.en) {
      sets.push([common.en[bare], common.pl[bare]]);
    }
    assert.ok(sets.length, `${key}: in neither set any more`);
    assert.ok(sets.some(([en, plValue]) => plValue === en), `${key}: dspace-angular translates it in both sets now, drop the override`);
    for (const [en, plValue] of sets) {
      assert.notEqual(pl.pl[key], en, `${key}: the same as the English text`);
      if (plValue !== en) {
        assert.equal(pl.pl[key], plValue, `${key}: worded differently than the set that translates it`);
      }
      assert.deepEqual(placeholders(pl.pl[key]), placeholders(en), `${key}: placeholders differ`);
    }
  }
});

test('angular pl: the Polish text wins in either order of registration', async () => {
  for (const order of [['common', 'submission'], ['submission', 'common']]) {
    const app = createApp({ languages: ['en', 'pl'], siteName: 'T' });
    for (const which of order) {
      if (which === 'common') {
        useAngularMessages(app);
      } else {
        await app.use(new URL('../plugins/submission/index.mjs', import.meta.url).href);
      }
    }
    const t = app.translator('pl');
    assert.equal(t('ng:submission.general.info.invalid'), 'Zgłoszenie jest niekompletne, uzupełnij brakujące pola', order.join(' → '));
    assert.equal(t('ng:form.copy'), 'Powiel', order.join(' → '));
  }
});
