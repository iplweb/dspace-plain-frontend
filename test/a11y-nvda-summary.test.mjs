// tools/a11y/nvda/summary.mjs: what it reads out of an NVDA transcript.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { headings, landmarks, parse, suspects } from '../tools/a11y/nvda/summary.mjs';

const TRANSCRIPT = `# plain: http://localhost:4482/
# 2026-12-19T16:16:27.473Z

  kotwiczny, link, Przejdź do treści
› ↓ ×3 (read from the top)
  baner punkt orientacyjny, kotwiczny, link, D Space
  przycisk, zwinięte, Przeglądaj wypełniony mały trójkąt z wierzchołkiem skierowanym w dół
  nagłówek, poziom 2, Wyniki
› Ctrl+Home, H ×4 (headings)
  główne punkt orientacyjny, Angielski (nie jest wspierany), Financial Empowerment and Health, nagłówek, poziom 1
  Pliki, nagłówek, poziom 3
  Angielski (nie jest wspierany), Test Article 1, link, nagłówek, poziom 3
  koniec lista, Abstrakt, nagłówek, poziom 3
› Tab
  link
`;

test('parse: the title, and each step with its phrases', () => {
  const { title, steps } = parse(TRANSCRIPT);
  assert.equal(title, 'plain: http://localhost:4482/');
  assert.deepEqual(steps.map((s) => s.label), ['(page loaded)', '↓ ×3 (read from the top)', 'Ctrl+Home, H ×4 (headings)', 'Tab']);
  assert.equal(steps[2].phrases.length, 4);
});

test('headings: from the steps that move by H, names without NVDA\'s words', () => {
  assert.deepEqual(headings(parse(TRANSCRIPT).steps), [
    { level: 1, name: 'Financial Empowerment and Health' },
    { level: 3, name: 'Pliki' },
    { level: 3, name: 'Test Article 1' },
    { level: 3, name: 'Abstrakt' },
  ]);
});

test('landmarks and phrases worth a look', () => {
  const { steps } = parse(TRANSCRIPT);
  assert.deepEqual(landmarks(steps), ['baner', 'główne']);
  assert.deepEqual(suspects(steps).map((s) => [s.step, s.why]), [
    ['↓ ×3 (read from the top)', 'a sign read aloud'],
    ['Tab', 'a control or image without a name'],
  ]);
});
