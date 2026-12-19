// plugins/accessibility/statement.mjs: the accessibility statement built
// from <SITE_DIR>/accessibility-statement.json in the template of the Polish
// Ministry of Digital Affairs (version 2.0, 16 July 2024): its fixed wording,
// ids, dates, the checks of the file.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  localized, readStatement, statementBody, statementErrors, statementGaps,
} from '../plugins/accessibility/statement.mjs';

const example = JSON.parse(readFileSync(new URL('../local/accessibility-statement.example.json', import.meta.url), 'utf8'));
const render = (facts, lang = 'pl') => String(statementBody(facts, { lang, url: 'https://repo.example.edu.pl/' }));
const ids = (text) => [...text.matchAll(/\bid="(a11y-[a-z-]+)"/g)].map((m) => m[1]);

test('the example file is a complete statement', () => {
  assert.deepEqual(statementErrors(example), []);
  assert.deepEqual(statementGaps(example), []);
});

test('Polish: the ministry\'s fixed wording, headings and ids, each id once', () => {
  const text = render(example);
  assert.match(text, /^<h1>Deklaracja dostępności<\/h1>/);
  assert.match(text, /<section id="a11y-wstep">\s*<p><span id="a11y-podmiot">Akademia Przykładowa w Przykładowie<\/span> zobowiązuje się zapewnić dostępność swojej <span id="a11y-zakres">strony internetowej<\/span> zgodnie z ustawą z dnia 4 kwietnia 2019 r\. o dostępności cyfrowej stron internetowych i aplikacji mobilnych podmiotów publicznych\.<\/p>/);
  assert.match(text, /<p>Deklaracja dostępności dotyczy strony <a href="https:\/\/repozytorium\.example\.edu\.pl\/" id="a11y-url">repozytorium\.example\.edu\.pl<\/a>\.<\/p>/);
  assert.match(text, /Data publikacji strony internetowej: <time id="a11y-data-publikacja" datetime="2019-05-01">1 maja 2019 r\.<\/time>/);
  assert.match(text, /Data ostatniej istotnej aktualizacji: <time id="a11y-data-aktualizacja" datetime="2026-12-19">19 grudnia 2026 r\.<\/time>/);
  assert.match(text, /<h2>Stan dostępności cyfrowej<\/h2>\s*<p id="a11y-status">Ta strona internetowa jest częściowo zgodna z załącznikiem do ustawy o dostępności cyfrowej z dnia 4 kwietnia 2019 r\. o dostępności cyfrowej stron internetowych i aplikacji mobilnych podmiotów publicznych z powodu niezgodności i wyłączeń wymienionych poniżej\.<\/p>/);
  for (const heading of ['<h2>Niedostępne treści</h2>', '<h3>Niezgodność z załącznikiem</h3>', '<h3>Treści nieobjęte przepisami</h3>',
    '<h2>Przygotowanie deklaracji dostępności i jej aktualizacja</h2>', '<h2>Udogodnienia, ograniczenia i inne informacje</h2>',
    '<h2>Informacje zwrotne i dane kontaktowe</h2>', '<h2>Obsługa wniosków i skarg związanych z dostępnością</h2>',
    '<h2>Pozostałe informacje</h2>', '<h3>Dostępność architektoniczna</h3>', '<h3>Dostępność komunikacyjno-informacyjna</h3>']) {
    assert.ok(text.includes(heading), heading);
  }
  assert.match(text, /nie później niż w ciągu 7 dni od jego otrzymania\./);
  assert.match(text, /Ten nowy termin nie będzie dłuższy niż 2 miesiące\./);
  assert.match(text, /<a href="https:\/\/bip\.brpo\.gov\.pl\/">Rzecznika Praw Obywatelskich<\/a>/);
  assert.match(text, /<a id="a11y-telefon" href="tel:\+48123456789">\+48 12 345 67 89<\/a>/);
  const found = ids(text);
  assert.deepEqual(found, [...new Set(found)], 'no id twice');
  for (const required of ['a11y-wstep', 'a11y-podmiot', 'a11y-zakres', 'a11y-url', 'a11y-data-publikacja', 'a11y-data-aktualizacja',
    'a11y-status', 'a11y-kontakt', 'a11y-email', 'a11y-telefon', 'a11y-procedura', 'a11y-data-sporzadzenie', 'a11y-architektura',
    'a11y-komunikacja']) {
    assert.ok(found.includes(required), required);
  }
  assert.ok(!found.includes('a11y-aplikacje'), 'no mobile applications: no section');
  // headings in order
  assert.ok(text.indexOf('Stan dostępności cyfrowej') < text.indexOf('Niedostępne treści'));
  assert.ok(text.indexOf('Informacje zwrotne') < text.indexOf('Obsługa wniosków') && text.indexOf('Obsługa wniosków') < text.indexOf('Pozostałe informacje'));
});

test('status: full has no list of inaccessible content; the reason follows the lists', () => {
  const full = render({ ...example, status: 'full' });
  assert.match(full, /<p id="a11y-status">Ta strona internetowa jest w pełni zgodna z załącznikiem/);
  assert.ok(!full.includes('Niedostępne treści'));
  const onlyIssues = render({ ...example, exemptions: [] });
  assert.match(onlyIssues, /z powodu niezgodności wymienionych poniżej\./);
  const none = render({ ...example, status: 'none', issues: [], depositedFiles: false });
  assert.match(none, /jest niezgodna z załącznikiem do ustawy z dnia 4 kwietnia 2019 r\.[^<]* z powodu wyłączeń wymienionych poniżej\./);
});

test('English: the EU model statement\'s wording, the same ids; other languages get English', () => {
  const text = render(example, 'en');
  assert.match(text, /^<h1>Accessibility statement<\/h1>/);
  assert.match(text, /is committed to making its <span id="a11y-zakres">website<\/span> accessible/);
  assert.match(text, /<time id="a11y-data-publikacja" datetime="2019-05-01">1 May 2019<\/time>/);
  assert.match(text, /<h2>Enforcement procedure<\/h2>/);
  assert.match(text, /The building has a step-free entrance\./);
  assert.deepEqual(ids(text), ids(render(example)));
  assert.equal(render(example, 'de'), text);
});

test('texts from the file are escaped; addresses must be web or site addresses', () => {
  const text = render({ ...example, entity: '<b>X</b>', issues: ['<script>alert(1)</script>'], building: { url: 'javascript:alert(1)' } });
  assert.ok(!text.includes('<script>alert') && !text.includes('<b>X</b>'));
  assert.match(text, /&lt;b&gt;X&lt;\/b&gt;/);
  assert.match(text, /<a id="a11y-architektura-url" href="#">/);
});

test('localized: a language, English, the first one, or one text for all', () => {
  assert.equal(localized({ pl: 'a', en: 'b' }, 'pl'), 'a');
  assert.equal(localized({ pl: 'a', en: 'b' }, 'de'), 'b');
  assert.equal(localized({ pl: 'a' }, 'de'), 'a');
  assert.equal(localized('x', 'en'), 'x');
  assert.equal(localized(undefined, 'en'), '');
});

test('the file: missing is no statement, broken stops the start, gaps are warned about', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'statement-'));
  try {
    assert.equal(readStatement(dir), null);
    writeFileSync(path.join(dir, 'accessibility-statement.json'), JSON.stringify({ entity: 'X', status: 'maybe', published: '2020-02-30' }));
    assert.throws(() => readStatement(dir), /"contact\.email" is missing; "status" must be one of full, partial, none; "published" must be a date/);
    writeFileSync(path.join(dir, 'accessibility-statement.json'), '{not json');
    assert.throws(() => readStatement(dir), SyntaxError);
    const warnings = [];
    writeFileSync(path.join(dir, 'accessibility-statement.json'), JSON.stringify({ entity: 'X', contact: { email: 'a@b.pl' } }));
    assert.deepEqual(readStatement(dir, { warn: (m) => warnings.push(m) }), { entity: 'X', contact: { email: 'a@b.pl' } });
    assert.match(warnings[0], /lacks published, updated, prepared, contact\.phone, complaints, building, communication/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
