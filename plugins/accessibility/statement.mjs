// The site's accessibility statement (deklaracja dostępności), built from
// the installation's facts in <SITE_DIR>/accessibility-statement.json
// (example: local/accessibility-statement.example.json).
//
// Polish: the structure, headings, fixed wording and HTML ids of the Ministry
// of Digital Affairs' "Warunki techniczne publikacji i struktura dokumentu
// elektronicznego deklaracji dostępności", version 2.0 (16 July 2024), for
// the Act of 4 April 2019 on digital accessibility (Dz. U. 2023 poz. 1440).
// Other languages: the same structure with the wording of the model
// accessibility statement of Commission Implementing Decision (EU) 2018/1523
// (English; languages without their own texts get the English ones).
//
// What the frontend itself still gets wrong is listed in SOFTWARE_ISSUES, so
// every installation's statement follows the version it runs; a site adds its
// own findings in "issues". Texts in the file are plain text, escaped; a text
// is a string or { "pl": …, "en": … }.

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { html } from '../../src/core/html.mjs';

/** The file in the site directory. */
export const STATEMENT_FILE = 'accessibility-statement.json';

/**
 * Known accessibility problems of this frontend (WCAG 2.1 AA) that are not
 * fixed yet, in the reader's words. Keep it true: remove an entry with the
 * fix, add one when an audit finds something that stays.
 */
export const SOFTWARE_ISSUES = [];

/** Problems every repository has, unless the site says otherwise ("depositedFiles": false). */
const DEPOSITED_FILES = {
  pl: 'Pliki publikacji (np. PDF) przesyłane przez autorów mogą nie być w pełni dostępne cyfrowo: mogą nie mieć '
    + 'opisów ilustracji, struktury nagłówków albo warstwy tekstowej (skany). Jeśli potrzebujesz dostępnej wersji '
    + 'konkretnego pliku, napisz do nas i podaj adres publikacji.',
  en: 'Files of publications (such as PDFs) uploaded by their authors may not be fully accessible: they may lack '
    + 'descriptions of images, a heading structure or a text layer (scans). If you need an accessible version of '
    + 'a file, write to us with the address of the publication.',
};

const STATUSES = ['full', 'partial', 'none'];

/** Fixed wording, by language. */
const TEXT = {
  pl: {
    title: 'Deklaracja dostępności',
    intro: (entity) => [entity, ' zobowiązuje się zapewnić dostępność swojej ', 'strony internetowej',
      ' zgodnie z ustawą z dnia 4 kwietnia 2019 r. o dostępności cyfrowej stron internetowych i aplikacji mobilnych podmiotów publicznych.'],
    applies: 'Deklaracja dostępności dotyczy strony ',
    published: 'Data publikacji strony internetowej: ',
    updated: 'Data ostatniej istotnej aktualizacji: ',
    statusHead: 'Stan dostępności cyfrowej',
    status: {
      full: 'Ta strona internetowa jest w pełni zgodna z załącznikiem do ustawy o dostępności cyfrowej z dnia 4 kwietnia 2019 r. '
        + 'o dostępności cyfrowej stron internetowych i aplikacji mobilnych podmiotów publicznych.',
      partial: (why) => 'Ta strona internetowa jest częściowo zgodna z załącznikiem do ustawy o dostępności cyfrowej z dnia '
        + '4 kwietnia 2019 r. o dostępności cyfrowej stron internetowych i aplikacji mobilnych podmiotów publicznych z powodu '
        + `${why} wymienionych poniżej.`,
      none: (why) => 'Ta strona internetowa jest niezgodna z załącznikiem do ustawy z dnia 4 kwietnia 2019 r. o dostępności '
        + `cyfrowej stron internetowych i aplikacji mobilnych podmiotów publicznych z powodu ${why} wymienionych poniżej.`,
    },
    why: { both: 'niezgodności i wyłączeń', issues: 'niezgodności', exemptions: 'wyłączeń' },
    inaccessible: 'Niedostępne treści',
    issues: 'Niezgodność z załącznikiem',
    exemptions: 'Treści nieobjęte przepisami',
    burden: 'Nadmierne koszty',
    assessment: 'Wyniki oceny nadmiernych kosztów',
    preparation: 'Przygotowanie deklaracji dostępności i jej aktualizacja',
    prepared: 'Data sporządzenia deklaracji: ',
    reviewed: 'Data ostatniego przeglądu deklaracji: ',
    basis: {
      self: 'Deklarację sporządziliśmy na podstawie samooceny.',
      external: 'Deklarację sporządziliśmy na podstawie badania przeprowadzonego przez ',
      vendor: 'Deklarację sporządziliśmy na podstawie oświadczenia przedstawionego przez ',
    },
    report: 'Raport z badania',
    facilities: 'Udogodnienia, ograniczenia i inne informacje',
    facilitiesHead: 'Udogodnienia',
    builtIn: [
      'Pierwsze naciśnięcie klawisza Tab pokazuje link „Przejdź do treści”, który pozwala ominąć nagłówek strony.',
      'Przycisk ułatwień dostępu w nagłówku każdej strony pozwala wybrać jasne lub ciemne tło, wysoki kontrast, większy tekst '
        + '(do 150%), większe odstępy w tekście, czytelniejszą czcionkę, tekst wyrównany do lewej, podkreślone linki, wyraźne '
        + 'zaznaczenie elementu wybranego klawiaturą i wyłączenie animacji. Te same ustawienia są na stronie ',
      'Publikacje można wyszukiwać oraz przeglądać według autora, daty wydania i tytułu.',
    ],
    settingsPage: 'Ułatwienia dostępu',
    plans: 'Plany likwidacji błędów dostępności cyfrowej',
    contactHead: 'Informacje zwrotne i dane kontaktowe',
    contact: ['Wszystkie problemy z dostępnością cyfrową tej strony internetowej możesz zgłosić do ', ' — mejlowo ', ' lub telefonicznie '],
    request: [
      'Każdy ma prawo wystąpić z żądaniem zapewnienia dostępności cyfrowej tej strony internetowej lub jej elementów.',
      'Zgłaszając takie żądanie podaj:',
    ],
    requestItems: [
      'swoje imię i nazwisko,',
      'swoje dane kontaktowe (np. numer telefonu, e-mail),',
      'dokładny adres strony internetowej, na której jest niedostępny cyfrowo element lub treść,',
      'opis na czym polega problem i jaki sposób jego rozwiązania byłby dla Ciebie najwygodniejszy.',
    ],
    answer: [
      'Na Twoje zgłoszenie odpowiemy najszybciej jak to możliwe, nie później niż w ciągu 7 dni od jego otrzymania.',
      'Jeżeli ten termin będzie dla nas zbyt krótki poinformujemy Cię o tym. W tej informacji podamy nowy termin, do którego '
        + 'poprawimy zgłoszone przez Ciebie błędy lub przygotujemy informacje w alternatywny sposób. Ten nowy termin nie '
        + 'będzie dłuższy niż 2 miesiące.',
      'Jeżeli nie będziemy w stanie zapewnić dostępności cyfrowej strony internetowej lub treści, wskazanej w Twoim żądaniu, '
        + 'zaproponujemy Ci dostęp do nich w alternatywny sposób.',
    ],
    procedureHead: 'Obsługa wniosków i skarg związanych z dostępnością',
    procedure: [
      'Jeżeli w odpowiedzi na Twój wniosek o zapewnienie dostępności cyfrowej, odmówimy zapewnienia żądanej przez Ciebie '
        + 'dostępności cyfrowej, a Ty nie zgadzasz się z tą odmową, masz prawo złożyć skargę.',
      'Skargę masz prawo złożyć także, jeśli nie zgadzasz się na skorzystanie z alternatywnego sposobu dostępu, który '
        + 'zaproponowaliśmy Ci w odpowiedzi na Twój wniosek o zapewnienie dostępności cyfrowej.',
    ],
    complaintsTo: 'Ewentualną skargę złóż listownie lub mailem do kierownictwa naszej instytucji:',
    address: 'Adres: ', email: 'mejl: ',
    govHelp: 'Pomocne mogą być informacje, które można znaleźć na rządowym portalu gov.pl',
    govUrl: 'https://www.gov.pl/web/gov/zloz-wniosek-o-zapewnienie-dostepnosci-cyfrowej-strony-internetowej-lub-aplikacji-mobilnej',
    ombudsman: ['Możesz także poinformować o tej sytuacji ', 'Rzecznika Praw Obywatelskich', ' i poprosić o interwencję w Twojej sprawie.'],
    ombudsmanUrl: 'https://bip.brpo.gov.pl/',
    other: 'Pozostałe informacje',
    apps: 'Aplikacje mobilne',
    appsIntro: (entity) => `${entity} udostępnia następujące aplikacje mobilne:`,
    appStatement: 'deklaracja dostępności tej aplikacji',
    building: 'Dostępność architektoniczna',
    buildingLink: 'Szczegółowy opis dostępności architektonicznej',
    communication: 'Dostępność komunikacyjno-informacyjna',
    date: (d) => `${d.toLocaleDateString('pl', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} r.`,
  },
  en: {
    title: 'Accessibility statement',
    intro: (entity) => [entity, ' is committed to making its ', 'website',
      ' accessible in accordance with the Polish Act of 4 April 2019 on the digital accessibility of websites and mobile applications of public bodies.'],
    applies: 'This accessibility statement applies to ',
    published: 'Date of publication of the website: ',
    updated: 'Date of the last significant update: ',
    statusHead: 'Compliance status',
    status: {
      full: 'This website is fully compliant with the annex to the Act of 4 April 2019 on the digital accessibility of '
        + 'websites and mobile applications of public bodies.',
      partial: (why) => 'This website is partially compliant with the annex to the Act of 4 April 2019 on the digital '
        + `accessibility of websites and mobile applications of public bodies due to the ${why} listed below.`,
      none: (why) => 'This website is not compliant with the annex to the Act of 4 April 2019 on the digital accessibility '
        + `of websites and mobile applications of public bodies due to the ${why} listed below.`,
    },
    why: { both: 'non-compliances and the exemptions', issues: 'non-compliances', exemptions: 'exemptions' },
    inaccessible: 'Non-accessible content',
    issues: 'Non-compliance with the accessibility regulations',
    exemptions: 'The content is not within the scope of the applicable legislation',
    burden: 'Disproportionate burden',
    assessment: 'Assessment of the disproportionate burden',
    preparation: 'Preparation of this accessibility statement',
    prepared: 'This statement was prepared on ',
    reviewed: 'It was last reviewed on ',
    basis: {
      self: 'The statement is based on a self-assessment.',
      external: 'The statement is based on an assessment carried out by ',
      vendor: 'The statement is based on a declaration of conformity provided by ',
    },
    report: 'Assessment report',
    facilities: 'Facilities, limitations and other information',
    facilitiesHead: 'Facilities',
    builtIn: [
      'The first press of the Tab key shows a "Skip to main content" link that skips the page header.',
      'The accessibility button in the header of every page offers a light or dark background, high contrast, larger text '
        + '(up to 150%), more space in text, an easy-to-read font, left-aligned text, underlined links, a clear keyboard '
        + 'focus and no animations. The same settings are on the page ',
      'Publications can be searched and browsed by author, date issued and title.',
    ],
    settingsPage: 'Accessibility settings',
    plans: 'Plans to remove accessibility problems',
    contactHead: 'Feedback and contact information',
    contact: ['You can report any accessibility problem of this website to ', ' — by e-mail at ', ' or by phone at '],
    request: [
      'Everyone has the right to request that this website or any of its elements be made accessible.',
      'When you make such a request, give:',
    ],
    requestItems: [
      'your name,',
      'how to contact you (such as a phone number or an e-mail address),',
      'the exact address of the page with the inaccessible element or content,',
      'what the problem is and which way of solving it would suit you best.',
    ],
    answer: [
      'We will answer your request as soon as possible and not later than within 7 days of receiving it.',
      'If that is too short for us, we will tell you so, with a new date by which we will fix the problems you reported or '
        + 'provide the information in another way. That date will not be more than 2 months away.',
      'If we cannot make the page or content of your request accessible, we will offer you another way to access it.',
    ],
    procedureHead: 'Enforcement procedure',
    procedure: [
      'If, in answer to your request, we refuse to make the content accessible and you do not agree with the refusal, you '
        + 'have the right to file a complaint.',
      'You may also file a complaint if you do not accept the other way of access we offered you in answer to your request.',
    ],
    complaintsTo: 'Send a complaint by post or e-mail to the management of our institution:',
    address: 'Address: ', email: 'E-mail: ',
    govHelp: 'Information on the Polish government portal gov.pl may help',
    govUrl: 'https://www.gov.pl/web/gov/zloz-wniosek-o-zapewnienie-dostepnosci-cyfrowej-strony-internetowej-lub-aplikacji-mobilnej',
    ombudsman: ['You can also inform the ', 'Commissioner for Human Rights', ' (Rzecznik Praw Obywatelskich) and ask for their intervention.'],
    ombudsmanUrl: 'https://bip.brpo.gov.pl/',
    other: 'Other information',
    apps: 'Mobile applications',
    appsIntro: (entity) => `${entity} offers these mobile applications:`,
    appStatement: 'accessibility statement of this application',
    building: 'Physical accessibility of the premises',
    buildingLink: 'A detailed description of the physical accessibility',
    communication: 'Communication accessibility',
    date: (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
  },
};

/** A text of the file in a language: the language, else English, else the first one. */
export function localized(value, lang) {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return value == null ? '' : String(value);
  }
  return String(value[lang] ?? value.en ?? Object.values(value)[0] ?? '');
}

/** A YYYY-MM-DD date as a Date (UTC), or null. */
function day(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? '').trim());
  if (!m) {
    return null;
  }
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCDate() === Number(m[3]) ? d : null;
}

/** Problems of the file that make the statement unusable (none: it can be shown). */
export function statementErrors(facts) {
  const errors = [];
  if (!facts || typeof facts !== 'object') {
    return ['not an object'];
  }
  if (!localized(facts.entity, 'pl').trim()) {
    errors.push('"entity" (the name of the institution) is missing');
  }
  if (!String(facts.contact?.email ?? '').trim()) {
    errors.push('"contact.email" is missing');
  }
  if (facts.status != null && !STATUSES.includes(facts.status)) {
    errors.push(`"status" must be one of ${STATUSES.join(', ')}`);
  }
  for (const key of ['published', 'updated', 'prepared', 'reviewed']) {
    if (facts[key] != null && !day(facts[key])) {
      errors.push(`"${key}" must be a date as YYYY-MM-DD`);
    }
  }
  return errors;
}

/** Facts the statement needs by law but the file leaves out (shown as a warning at start). */
export function statementGaps(facts) {
  const gaps = [];
  for (const key of ['published', 'updated', 'prepared']) {
    if (!facts[key]) gaps.push(key);
  }
  if (!facts.contact?.phone) gaps.push('contact.phone');
  if (!facts.complaints?.name) gaps.push('complaints');
  if (!facts.building?.text && !facts.building?.url) gaps.push('building');
  if (!facts.communication) gaps.push('communication');
  return gaps;
}

/**
 * Reads <siteDir>/accessibility-statement.json. Missing: null. A file that
 * cannot be read as a statement stops the start, as other broken settings do.
 */
export function readStatement(siteDir, log = console) {
  const file = path.join(siteDir, STATEMENT_FILE);
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
  const facts = JSON.parse(text);
  const errors = statementErrors(facts);
  if (errors.length) {
    throw new Error(`${file}: ${errors.join('; ')}`);
  }
  const gaps = statementGaps(facts);
  if (gaps.length) {
    log.warn(`${file}: the accessibility statement lacks ${gaps.join(', ')} (required by the Polish template)`);
  }
  return facts;
}

/** Plain text with blank lines between paragraphs → <p>s. */
function paragraphs(text) {
  return String(text).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => html`<p>${p}</p>`);
}

function list(items) {
  return html`<ul>${items.map((item) => html`<li>${item}</li>`)}</ul>`;
}

function time(T, id, text) {
  const d = day(text);
  return html`<time id="${id}" datetime="${String(text).trim()}">${T.date(d)}</time>`;
}

/** An address from the file for href: web or site addresses only (no javascript: and the like). */
function href(value) {
  const text = String(value ?? '').trim();
  return /^(https?:\/\/|\/(?!\/))/i.test(text) ? text : '#';
}

/** A phone number for tel: (digits and a leading +). */
function telHref(phone) {
  return `tel:${String(phone).replace(/[^\d+]/g, '')}`;
}

/**
 * The statement's body in a language. `facts`: the file; `url`: the site's
 * public address; `settingsHref`: the accessibility settings page.
 */
export function statementBody(facts, { lang, url, settingsHref = '/info/accessibility' }) {
  const T = TEXT[lang] ?? TEXT.en;
  const L = (value) => localized(value, lang);
  const entity = L(facts.entity);
  const siteUrl = facts.url || url;
  const status = facts.status ?? 'partial';
  const issues = [
    ...SOFTWARE_ISSUES.map(L),
    ...(facts.depositedFiles === false ? [] : [L(DEPOSITED_FILES)]),
    ...(facts.issues ?? []).map(L),
  ].filter(Boolean);
  const exemptions = (facts.exemptions ?? []).map(L).filter(Boolean);
  const burden = facts.burden ? L(facts.burden.text) : '';
  const why = issues.length && exemptions.length ? T.why.both : exemptions.length ? T.why.exemptions : T.why.issues;
  const statusText = status === 'full' ? T.status.full : T.status[status](why);
  const [intro1, intro2, scope, intro3] = T.intro(entity);
  const contact = facts.contact ?? {};
  const complaints = facts.complaints ?? {};
  const building = facts.building ?? {};
  const basis = facts.basis ?? {};
  const facilities = [...T.builtIn, ...(facts.facilities ?? []).map(L)].filter(Boolean);
  const apps = facts.apps ?? [];
  return html`<h1>${T.title}</h1>
<section id="a11y-wstep">
<p><span id="a11y-podmiot">${intro1}</span>${intro2}<span id="a11y-zakres">${scope}</span>${intro3}</p>
<p>${T.applies}<a href="${href(siteUrl)}" id="a11y-url">${siteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a>.</p>
</section>
${facts.published || facts.updated ? html`<ul>
${facts.published ? html`<li>${T.published}${time(T, 'a11y-data-publikacja', facts.published)}</li>` : ''}
${facts.updated ? html`<li>${T.updated}${time(T, 'a11y-data-aktualizacja', facts.updated)}</li>` : ''}
</ul>` : ''}
<h2>${T.statusHead}</h2>
<p id="a11y-status">${statusText}</p>
${status !== 'full' ? html`<h2>${T.inaccessible}</h2>
${issues.length ? html`<h3>${T.issues}</h3>${list(issues)}` : ''}
${exemptions.length ? html`<h3>${T.exemptions}</h3>${list(exemptions)}` : ''}
${burden ? html`<h3>${T.burden}</h3>${paragraphs(burden)}
${facts.burden.assessmentUrl ? html`<p><a id="a11y-ocena" href="${href(facts.burden.assessmentUrl)}">${T.assessment}</a></p>` : ''}` : ''}` : ''}
<h2>${T.preparation}</h2>
${facts.prepared || facts.reviewed ? html`<ul>
${facts.prepared ? html`<li>${T.prepared}${time(T, 'a11y-data-sporzadzenie', facts.prepared)}</li>` : ''}
${facts.reviewed ? html`<li>${T.reviewed}${time(T, 'a11y-data-przeglad', facts.reviewed)}</li>` : ''}
</ul>` : ''}
${T.basis[basis.method] ? html`<p>${T.basis[basis.method]}${basis.method !== 'self' && basis.by ? html`${L(basis.by)}.` : ''}
${basis.reportUrl ? html` <a href="${href(basis.reportUrl)}">${T.report}</a>.` : ''}</p>` : ''}
<h2>${T.facilities}</h2>
<h3>${T.facilitiesHead}</h3>
<ul>${facilities.map((item, i) => html`<li>${item}${i === 1 ? html`<a href="${settingsHref}">${T.settingsPage}</a>.` : ''}</li>`)}</ul>
${facts.plans ? html`<h3>${T.plans}</h3>${paragraphs(L(facts.plans))}` : ''}
<h2>${T.contactHead}</h2>
<p>${T.contact[0]}<span id="a11y-kontakt">${L(contact.name) || entity}</span>${T.contact[1]}<a id="a11y-email" href="mailto:${contact.email}">${contact.email}</a>${contact.phone ? html`${T.contact[2]}<a id="a11y-telefon" href="${telHref(contact.phone)}">${contact.phone}</a>` : ''}.</p>
<p>${T.request[0]}</p>
<p>${T.request[1]}</p>
${list(T.requestItems)}
${T.answer.map((p) => html`<p>${p}</p>`)}
<section id="a11y-procedura">
<h2>${T.procedureHead}</h2>
${T.procedure.map((p) => html`<p>${p}</p>`)}
${complaints.name || complaints.address || complaints.email ? html`<p>${T.complaintsTo}</p>
<ul>
${complaints.name ? html`<li>${L(complaints.name)},</li>` : ''}
${complaints.address ? html`<li>${T.address}${L(complaints.address)},</li>` : ''}
${complaints.email ? html`<li>${T.email}<a href="mailto:${complaints.email}">${complaints.email}</a>.</li>` : ''}
</ul>` : ''}
<p><a href="${T.govUrl}">${T.govHelp}</a>.</p>
<p>${T.ombudsman[0]}<a href="${T.ombudsmanUrl}">${T.ombudsman[1]}</a>${T.ombudsman[2]}</p>
</section>
<h2>${T.other}</h2>
${apps.length ? html`<section id="a11y-aplikacje">
<h3>${T.apps}</h3>
<p>${T.appsIntro(entity)}</p>
<ul>${apps.map((app) => html`<li><a href="${href(app.url)}">${L(app.name)}</a>${app.statementUrl ? html` — <a href="${href(app.statementUrl)}">${T.appStatement}</a>` : ''}</li>`)}</ul>
</section>` : ''}
<section id="a11y-architektura">
<h3>${T.building}</h3>
${building.address ? html`<h4>${L(building.address)}</h4>` : ''}
${building.text ? paragraphs(L(building.text)) : ''}
${building.url ? html`<p><a id="a11y-architektura-url" href="${href(building.url)}">${T.buildingLink}</a>.</p>` : ''}
</section>
<section id="a11y-komunikacja">
<h3>${T.communication}</h3>
${facts.communication ? paragraphs(L(facts.communication)) : ''}
</section>`;
}
