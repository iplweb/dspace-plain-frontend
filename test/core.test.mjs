import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createPageCache } from '../src/core/cache.mjs';
import { escape, html, qs, raw } from '../src/core/html.mjs';

test('html escapes values and keeps nested templates', () => {
  const inner = html`<b>${'<x>'}</b>`;
  assert.equal(String(html`<p title="${'"q"'}">${inner}${raw('<i>ok</i>')}${['a', '&']}${null}${false}</p>`),
    '<p title="&quot;q&quot;"><b>&lt;x&gt;</b><i>ok</i>a&amp;</p>');
  assert.equal(escape("it's"), 'it&#39;s');
});

test('qs skips empty values and repeats arrays', () => {
  assert.equal(qs({ a: 1, b: '', c: ['x', 'y'], d: null }), '?a=1&c=x&c=y');
  assert.equal(qs({}), '');
});

test('routes: params, priority of later registrations, regex routes', async () => {
  const app = createApp({ languages: ['en'] });
  app.route('/items/:id', () => 'first');
  app.route('/items/:id', () => 'second');
  app.route(/^\/handle\/([^/]+)\/([^/]+)$/, () => 'handle');
  const m = app.match('/items/abc%20d');
  assert.equal(m.params.id, 'abc d');
  assert.equal(m.route.handler(), 'second');
  assert.deepEqual(app.match('/handle/1/2').params, { 0: '1', 1: '2' });
  assert.equal(app.match('/items/a/b'), null);
  assert.ok(app.match('/items/x/'));
});

test('components can wrap the previous definition', () => {
  const app = createApp({ languages: ['en'] });
  app.component('greet', (ctx, name) => `hi ${name}`);
  app.component('greet', (ctx, name, next) => `[${next(ctx, name)}]`);
  assert.equal(app.renderComponent({}, 'greet', 'Ann'), '[hi Ann]');
});

test('translator falls back to the first language and fills placeholders', () => {
  const app = createApp({ languages: ['en', 'pl'] });
  app.messages({ en: { a: 'A {n}', b: 'B' }, pl: { a: 'Pl {n}' } });
  const t = app.translator('pl');
  assert.equal(t('a', { n: 2 }), 'Pl 2');
  assert.equal(t('b'), 'B');
  assert.equal(t('missing'), 'missing');
});

test('page cache: hit, stale-while-revalidate, coalescing, max size', async () => {
  let renders = 0;
  const produce = async () => ({ cacheable: true, n: ++renders });
  const cache = createPageCache({ max: 2, ttlMs: 30, staleMs: 1000 });
  const [a, b] = await Promise.all([cache.get('k', produce), cache.get('k', produce)]);
  assert.equal(renders, 1, 'concurrent misses render once');
  assert.equal(a.value.n, b.value.n);
  assert.equal((await cache.get('k', produce)).state, 'hit');
  await new Promise((r) => setTimeout(r, 40));
  const stale = await cache.get('k', produce);
  assert.equal(stale.state, 'stale');
  assert.equal(stale.value.n, 1);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await cache.get('k', produce)).value.n, 2, 'refreshed in background');
  await cache.get('x', produce);
  await cache.get('y', produce);
  assert.equal(cache.size(), 2);
  const off = createPageCache({ max: 0 });
  assert.equal((await off.get('k', produce)).state, 'off');
});
