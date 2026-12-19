// The page of the home page editor (/admin/home-page): sections on the left,
// the section's form, the preview of the draft in a frame. Works without
// JavaScript: every button posts the form (editor.js only submits a section's
// form when a checkbox or select changes, so the preview follows).

import { html, raw } from '../../../../src/core/html.mjs';
import { iconSvg } from '../icons.mjs';
import { getPath, isOn, textOf } from './model.mjs';
import { ICON_NAMES, fieldsOf, sectionsOf } from './schema.mjs';

export const PATH = '/admin/home-page';
export const DEVICES = { desktop: '100%', tablet: '820px', phone: '390px' };

/** [Polish, English] → the one of the UI language. */
export const L = (ctx, pair) => (Array.isArray(pair) ? (ctx.lang.startsWith('pl') ? pair[0] : pair[1]) : pair);

const LANG_NAMES = { pl: 'PL', en: 'EN' };
const id = (path) => `pe-${path.replace(/[^\w-]/g, '-')}`;

function languagesOf(ctx) {
  return ctx.config.languages;
}

function textField(ctx, f, path, value, { area = false, rows = 2 } = {}) {
  const langs = languagesOf(ctx);
  return html`<div class="pe-text${langs.length > 1 ? ' pe-langs' : ''}">${langs.map((lang) => {
    const name = `v:${path}|${lang}`;
    const v = textOf(value, lang) || (typeof value === 'object' ? '' : '');
    const label = langs.length > 1 ? html`<span class="pe-lang" lang="${lang}">${LANG_NAMES[lang] ?? lang.toUpperCase()}</span>` : '';
    return area
      ? html`<label class="pe-lang-field">${label}<textarea name="${name}" rows="${rows}" lang="${lang}">${v}</textarea></label>`
      : html`<label class="pe-lang-field">${label}<input type="text" name="${name}" value="${v}" lang="${lang}"></label>`;
  })}</div>`;
}

function linkField(ctx, path, value) {
  const v = value && typeof value === 'object' ? value : {};
  return html`<div class="pe-link">
  ${textField(ctx, null, `${path}.label`, v.label)}
  <label class="pe-inline"><span>${L(ctx, ['Adres', 'Address'])}</span><input type="text" name="v:${path}.href" value="${v.href ?? ''}" placeholder="/news/… · https://…"></label>
</div>`;
}

function rowButtons(ctx, path, i, n) {
  return html`<span class="pe-row-buttons">
  <button class="button secondary" name="do" value="up:${path}.${i}"${i === 0 ? raw(' disabled') : ''} title="${L(ctx, ['W górę', 'Up'])}" aria-label="${L(ctx, ['W górę', 'Up'])}">↑</button>
  <button class="button secondary" name="do" value="down:${path}.${i}"${i === n - 1 ? raw(' disabled') : ''} title="${L(ctx, ['W dół', 'Down'])}" aria-label="${L(ctx, ['W dół', 'Down'])}">↓</button>
  <button class="button secondary pe-del" name="do" value="del:${path}.${i}" title="${L(ctx, ['Usuń', 'Remove'])}" aria-label="${L(ctx, ['Usuń', 'Remove'])}">✕</button>
</span>`;
}

function listField(ctx, f, path, value, data) {
  const list = Array.isArray(value) ? value : [];
  return html`<fieldset class="pe-list"><legend>${L(ctx, f.label)}</legend>
  ${list.length ? html`<ol>${list.map((item, i) => html`<li class="pe-item">
    <div class="pe-item-body">${f.itemText
    ? textField(ctx, null, `${path}.${i}`, item)
    : f.item.map((sub) => (sub.type === 'link' && sub.key === '' ? linkField(ctx, `${path}.${i}`, item) : field(ctx, sub, `${path}.${i}.${sub.key}`, item?.[sub.key], data)))}</div>
    ${rowButtons(ctx, path, i, list.length)}
  </li>`)}</ol>` : html`<p class="pe-muted">${L(ctx, ['Brak.', 'None.'])}</p>`}
  <button class="button secondary" name="do" value="add:${path}">+ ${L(ctx, f.add ?? ['Dodaj', 'Add'])}</button>
</fieldset>`;
}

function orderedField(ctx, path, selected, options, labelOf) {
  const rest = options.filter((o) => !selected.includes(o));
  const all = [...selected.filter((o) => options.includes(o)), ...rest];
  return html`<ul class="pe-ordered">${all.map((o) => {
    const on = selected.includes(o);
    const i = selected.indexOf(o);
    return html`<li><label><input type="checkbox" name="m:${path}" value="${o}"${on ? raw(' checked') : ''}> ${labelOf(o)}</label><input type="hidden" name="mo:${path}" value="${o}">
    ${on ? html`<span class="pe-row-buttons"><button class="button secondary" name="do" value="mup:${path}:${o}"${i === 0 ? raw(' disabled') : ''} aria-label="${L(ctx, ['W górę', 'Up'])}">↑</button><button class="button secondary" name="do" value="mdown:${path}:${o}"${i === selected.length - 1 ? raw(' disabled') : ''} aria-label="${L(ctx, ['W dół', 'Down'])}">↓</button></span>` : ''}</li>`;
  })}</ul>`;
}

function countersField(ctx, path, value, data) {
  const draftStats = getPath(data.draft, 'stats') ?? {};
  const selected = Array.isArray(value) ? value : ['items', 'authors', 'fulltext'];
  const all = [...selected.filter((c) => data.counters.includes(c)), ...data.counters.filter((c) => !selected.includes(c))];
  const year = new Date().getFullYear();
  const minimum = draftStats.minimum && typeof draftStats.minimum === 'object' ? draftStats.minimum : {};
  return html`<fieldset class="pe-list"><legend>${L(ctx, ['Liczniki (zaznaczone, w tej kolejności)', 'Counters (the checked ones, in this order)'])}</legend>
  <ol class="pe-counters">${all.map((c) => {
    const on = selected.includes(c);
    const i = selected.indexOf(c);
    const standard = ctx.t(`portal.stats.${c}`, { year, minutes: draftStats.onlineMinutes ?? 15 });
    return html`<li class="pe-item${on ? '' : ' pe-off'}">
    <div class="pe-item-body">
      <label class="pe-check"><input type="checkbox" name="m:${path}" value="${c}"${on ? raw(' checked') : ''}> <b>${standard}</b> <span class="pe-muted pe-mono">${c}</span></label>
      ${data.solrCounters.includes(c) && !data.solr ? html`<p class="pe-small pe-error">${L(ctx, ['Wymaga statystyk Solr (PORTAL_SOLR albo stats.solr w pliku na serwerze): bez nich nie będzie pokazany.', 'Needs the Solr statistics (PORTAL_SOLR or stats.solr in the file on the server): not shown without them.'])}</p>` : ''}
      <input type="hidden" name="mo:${path}" value="${c}">
      ${on ? html`<div class="pe-sub">${textField(ctx, null, `stats.labels.${c}`, draftStats.labels?.[c])}
      <label class="pe-inline"><span>${L(ctx, ['Ukryj, gdy mniej niż', 'Hide below'])}</span><input type="number" min="0" name="cm:${c}" value="${minimum[c] ?? ''}" placeholder="${c === 'online' ? 2 : 1}"></label></div>` : ''}
    </div>
    ${on ? html`<span class="pe-row-buttons"><button class="button secondary" name="do" value="mup:${path}:${c}"${i === 0 ? raw(' disabled') : ''} aria-label="${L(ctx, ['W górę', 'Up'])}">↑</button><button class="button secondary" name="do" value="mdown:${path}:${c}"${i === selected.length - 1 ? raw(' disabled') : ''} aria-label="${L(ctx, ['W dół', 'Down'])}">↓</button></span>` : ''}
  </li>`;
  })}</ol>
  <p class="pe-muted pe-small">${L(ctx, ['Własna nazwa: puste pole = nazwa standardowa. {year} = bieżący rok, {minutes} = okno „online”.', 'Own label: empty = the standard one. {year} = the current year, {minutes} = the "online" window.'])}</p>
</fieldset>`;
}

function cardsField(ctx, data) {
  const cards = data.cards ?? [];
  if (!cards.length) {
    return html`<p class="pe-muted">${L(ctx, ['Brak społeczności i zbiorów w repozytorium.', 'The repository has no communities or collections.'])}</p>`;
  }
  return html`<fieldset class="pe-list"><legend>${L(ctx, ['Kafle: kolejność i ikony', 'Cards: order and icons'])}</legend>
  <ol class="pe-cards">${cards.map((c, i) => html`<li class="pe-item">
    <input type="hidden" name="co" value="${c.key}">
    <div class="pe-item-body">
      <p class="pe-card-name"><b>${c.name}</b> <a class="pe-small" href="/${c.kind}/${c.uuid}/edit">${L(ctx, ['nazwa i opis w DSpace', 'name and description in DSpace'])}<span aria-hidden="true"> ↗</span></a></p>
      <div class="pe-icons" role="radiogroup" aria-label="${L(ctx, ['Ikona', 'Icon'])}: ${c.name}">
        <label class="pe-icon" title="${L(ctx, ['domyślna', 'default'])}"><input type="radio" name="icon:${c.key}" value=""${c.icon ? '' : raw(' checked')}><span>${L(ctx, ['domyślna', 'default'])}</span></label>
        ${ICON_NAMES.map((name) => html`<label class="pe-icon" title="${name}"><input type="radio" name="icon:${c.key}" value="${name}"${c.icon === name ? raw(' checked') : ''}><span aria-hidden="true">${raw(iconSvg(name))}</span><span class="pe-sr">${name}</span></label>`)}
      </div>
    </div>
    <span class="pe-row-buttons"><button class="button secondary" name="do" value="cup:${c.key}"${i === 0 ? raw(' disabled') : ''} aria-label="${L(ctx, ['W górę', 'Up'])}">↑</button><button class="button secondary" name="do" value="cdown:${c.key}"${i === cards.length - 1 ? raw(' disabled') : ''} aria-label="${L(ctx, ['W dół', 'Down'])}">↓</button></span>
  </li>`)}</ol>
  <p class="pe-muted pe-small">${L(ctx, ['Nowy zbiór dodany w DSpace pojawi się sam, na końcu.', 'A collection added in DSpace shows by itself, at the end.'])}</p>
</fieldset>`;
}

function field(ctx, f, path, value, data) {
  const label = f.label ? L(ctx, f.label) : '';
  switch (f.type) {
    case 'note':
      return f.id === 'home-news' && data.homeNews
        ? html`<p class="pe-note">${L(ctx, ['Administrator wpisał tekst strony głównej („Teksty strony”: aktualności). Zastępuje on nadtytuł, tytuł i opis poniżej.', 'An administrator wrote the home page news (Site texts). It replaces the eyebrow, title and lead below.'])} <a href="/admin/edit-cms-metadata">${L(ctx, ['Teksty strony', 'Site texts'])}</a></p>`
        : '';
    case 'text':
    case 'area':
      return html`<div class="pe-field"><span class="pe-label">${label}</span>${textField(ctx, f, path, value, { area: f.type === 'area', rows: f.rows })}</div>`;
    case 'plain':
      return html`<label class="pe-field"><span class="pe-label">${label}</span><input type="text" name="v:${path}" value="${value ?? ''}"></label>`;
    case 'bool': {
      const on = value === undefined ? f.def : Boolean(value);
      return html`<label class="pe-field pe-check"><input type="hidden" name="b:${path}" value="1"><input type="checkbox" name="v:${path}" value="1"${on ? raw(' checked') : ''}> ${label}</label>`;
    }
    case 'choice': {
      const v = value ?? f.def ?? '';
      return html`<label class="pe-field"><span class="pe-label">${label}</span><select name="v:${path}">
  ${f.def === undefined ? html`<option value=""${v ? '' : raw(' selected')}>${L(ctx, ['domyślnie', 'default'])}</option>` : ''}
  ${f.options.map(([o, l]) => html`<option value="${o}"${v === o ? raw(' selected') : ''}>${L(ctx, l)}</option>`)}
</select></label>`;
    }
    case 'number':
      return html`<label class="pe-field pe-inline"><span class="pe-label">${label}</span><input type="hidden" name="t:${path}" value="number"><input type="number" name="v:${path}" value="${value ?? ''}" min="${f.min}" max="${f.max}" placeholder="${f.def ?? ''}"></label>`;
    case 'link':
      return html`<fieldset class="pe-field"><legend class="pe-label">${label}</legend>${linkField(ctx, path, value)}</fieldset>`;
    case 'list':
      return listField(ctx, f, path, value, data);
    case 'words':
      return html`<label class="pe-field"><span class="pe-label">${label}</span><textarea name="w:${path}" rows="3">${(Array.isArray(value) ? value : []).join('\n')}</textarea></label>`;
    case 'ordered': {
      const options = f.options === 'browses' ? data.browses : f.options;
      return html`<fieldset class="pe-field"><legend class="pe-label">${label}</legend>${orderedField(ctx, path, Array.isArray(value) ? value : f.def, options, (o) => {
        const own = ctx.t(`portal.browse.${o}`);
        return own === `portal.browse.${o}` ? ctx.t(`browse.by.${o}`) : own;
      })}</fieldset>`;
    }
    case 'widths': {
      const selected = Array.isArray(value) ? value.map(Number) : [];
      return html`<fieldset class="pe-field"><legend class="pe-label">${label}</legend><input type="hidden" name="t:${path}" value="numbers">
  <div class="pe-widths">${f.options.map((w) => html`<label class="pe-check"><input type="checkbox" name="m:${path}" value="${w}"${selected.includes(w) ? raw(' checked') : ''}> ${w}</label><input type="hidden" name="mo:${path}" value="${w}">`)}</div>
  <p class="pe-muted pe-small">${L(ctx, ['Pierwsza zaznaczona: szerokość zwykła; kolejne: od tak szerokiego okna. Nic: szerokość motywu.', 'The first checked: the usual width; the next ones: from a window that wide. None: the theme\'s width.'])}</p></fieldset>`;
    }
    case 'counters':
      return countersField(ctx, path, value, data);
    case 'cards':
      return cardsField(ctx, data);
    default:
      return '';
  }
}

function messagesHtml(state) {
  return state.messages.length
    ? html`<div class="pe-messages">${state.messages.map((m) => html`<p class="pe-msg pe-msg-${m.kind}" role="status">${m.text}</p>`)}</div>`
    : '';
}

function historyHtml(ctx, data) {
  const { history, historyError } = data;
  const when = (iso) => (iso ? new Date(iso).toLocaleString(ctx.lang) : '');
  return html`<h2>${L(ctx, ['Historia i plik', 'History and file'])}</h2>
<section class="pe-box"><h3>${L(ctx, ['Opublikowane wcześniej', 'Published before'])}</h3>
  ${historyError ? html`<p class="pe-error">${historyError}</p>` : ''}
  ${history.length ? html`<ol class="pe-history">${history.map((h, i) => html`<li><span>${when(h.savedAt) || L(ctx, ['(bez daty)', '(no date)'])}${h.savedBy ? html` · ${h.savedBy}` : ''}${h.note ? html` · „${h.note}”` : ''}</span>
    <button class="button secondary" name="do" value="restore:${i}">${L(ctx, ['Wczytaj do szkicu', 'Load into the draft'])}</button></li>`)}</ol>` : html`<p class="pe-muted">${L(ctx, ['Brak wcześniejszych wersji.', 'No earlier versions.'])}</p>`}
</section>
<section class="pe-box"><h3>${L(ctx, ['Plik na serwerze', 'The file on the server'])}</h3>
  <p class="pe-small pe-muted">${data.fileName}${data.fileExists ? '' : html` (${L(ctx, ['nie ma go', 'not there'])})`}. ${L(ctx, ['Pokazywany, dopóki w DSpace nie opublikowano ustawień.', 'Shown while nothing is published in DSpace.'])}</p>
  <p class="pe-row">${data.fileExists ? html`<button class="button secondary" name="do" value="file">${L(ctx, ['Wczytaj plik do szkicu', 'Load the file into the draft'])}</button>` : ''}
  ${data.published ? html`<button class="button secondary" name="do" value="remove">${L(ctx, ['Usuń ustawienia z DSpace (wróć do pliku)', 'Remove the settings from DSpace (back to the file)'])}</button>` : ''}</p>
</section>
<section class="pe-box"><h3>JSON</h3>
  <p class="pe-small pe-muted">${L(ctx, ['Szkic jako JSON (format pliku portal.json, docs/portal.md). Zmiana tutaj zastępuje szkic.', 'The draft as JSON (the format of portal.json, docs/portal.md). A change here replaces the draft.'])}</p>
  ${data.mode === 'content' ? html`<p class="pe-small pe-muted">${L(ctx, ['Tryb „tylko treść”: wygląd (szerokość, krój i wielkość belki i menu, kolory) ustawia się w pliku na serwerze.', 'Content-only mode: the look (width, style and size of the bars, colours) is set in the file on the server.'])}</p>
  <p class="pe-row">` : html`<textarea name="json" rows="16" class="pe-mono" spellcheck="false">${JSON.stringify(data.draft, null, 2)}</textarea>
  <p class="pe-row"><button class="button secondary" name="do" value="json">${L(ctx, ['Wczytaj JSON do szkicu', 'Load the JSON into the draft'])}</button>`}
  <a class="button secondary" href="${PATH}/export">${L(ctx, ['Pobierz szkic (plik)', 'Download the draft (file)'])}</a></p>
</section>`;
}

/**
 * The editor page. data: { state, section (schema section or {id:'history'}),
 * device, draft, errors, dirty, published, cards, counters, browses, homeNews,
 * history, historyError, fileName, fileExists, token }.
 */
export function editorPage(ctx, data) {
  const { state, section, device, draft, errors } = data;
  const isHistory = section.id === 'history';
  const on = !isHistory && isOn(draft, section.id);
  const q = (changes) => {
    const p = new URLSearchParams({ s: section.id, device, ...changes });
    if (p.get('device') === 'desktop') p.delete('device');
    return `${PATH}?${p}`;
  };
  return html`<div class="pe">
<form class="pe-form" method="post" action="${q({})}">
<input type="hidden" name="_token" value="${data.token}">
<input type="hidden" name="s" value="${section.id}">
<button class="pe-default" name="do" value="apply" tabindex="-1" aria-hidden="true">${L(ctx, ['Zastosuj', 'Apply'])}</button>
<div class="pe-top">
  <h1>${L(ctx, ['Strona główna', 'Home page'])}</h1>
  <span class="pe-status">${data.dirty ? L(ctx, ['Szkic różni się od opublikowanej wersji', 'The draft differs from the published version']) : L(ctx, ['Szkic = wersja opublikowana', 'Draft = the published version'])}${data.published ? '' : html` · ${L(ctx, ['w DSpace nic nie opublikowano, strona pokazuje plik', 'nothing published in DSpace, the site shows the file'])}`}</span>
  <span class="pe-top-actions">
    <label class="pe-sr" for="pe-note">${L(ctx, ['Notatka do wersji', 'Note for this version'])}</label>
    <input id="pe-note" type="text" name="publishNote" maxlength="200" placeholder="${L(ctx, ['notatka (opcjonalnie)', 'note (optional)'])}">
    <button class="button" name="do" value="publish"${errors.length ? raw(' data-has-errors') : ''}>${L(ctx, ['Opublikuj', 'Publish'])}</button>
    <button class="button secondary" name="do" value="discard"${data.dirty ? '' : raw(' disabled')}>${L(ctx, ['Odrzuć szkic', 'Discard the draft'])}</button>
  </span>
</div>
${messagesHtml(state)}
${errors.length ? html`<div class="pe-errors" role="alert"><p>${L(ctx, ['Do poprawienia (te ustawienia zostaną pominięte):', 'To fix (these settings are left out):'])}</p><ul>${errors.map((e) => html`<li>${e}</li>`)}</ul></div>` : ''}
<div class="pe-body">
  <nav class="pe-nav" aria-label="${L(ctx, ['Części strony', 'Parts of the page'])}"><ul>
    ${sectionsOf(data.mode).map((s) => html`<li><a href="${q({ s: s.id })}"${s.id === section.id ? raw(' aria-current="page"') : ''}><span class="pe-dot${isOn(draft, s.id) ? ' on' : ''}" aria-hidden="true"></span>${L(ctx, s.label)}${isOn(draft, s.id) ? '' : html`<span class="pe-sr"> (${L(ctx, ['wyłączone', 'off'])})</span>`}</a></li>`)}
    <li class="pe-nav-sep"><a href="${q({ s: 'history' })}"${isHistory ? raw(' aria-current="page"') : ''}>${L(ctx, ['Historia, plik, JSON', 'History, file, JSON'])}</a></li>
  </ul></nav>
  <div class="pe-panel">
  ${isHistory ? historyHtml(ctx, data) : html`<h2>${L(ctx, section.label)}</h2>
    ${section.hint ? html`<p class="pe-muted">${L(ctx, section.hint)}</p>` : ''}
    <label class="pe-check pe-switch"><input type="checkbox" name="on" value="1"${on ? raw(' checked') : ''} data-pe-submit> ${L(ctx, ['Pokazuj tę część', 'Show this part'])}</label>
    ${on ? fieldsOf(section, data.mode).map((f) => field(ctx, f, `${section.id}.${f.key}`, getPath(draft, `${section.id}.${f.key}`), data)) : html`<p class="pe-muted">${L(ctx, ['Wyłączona: strona pokazuje standardowy wygląd tej części. Ustawienia zostają zapamiętane.', 'Off: the page shows the standard look of this part. The settings are kept.'])}</p>`}
    <p class="pe-row pe-apply"><button class="button" name="do" value="apply">${L(ctx, ['Zastosuj w podglądzie', 'Apply to the preview'])}</button></p>`}
  </div>
  <div class="pe-preview">
    <p class="pe-row pe-devices">${Object.keys(DEVICES).map((d) => html`<a class="button secondary${d === device ? ' active' : ''}" href="${q({ device: d })}"${d === device ? raw(' aria-current="true"') : ''}>${L(ctx, { desktop: ['Komputer', 'Desktop'], tablet: ['Tablet', 'Tablet'], phone: ['Telefon', 'Phone'] }[d])}</a>`)}
      <a class="pe-small" href="/?_pe_frame=1" target="_blank" rel="noopener">${L(ctx, ['Podgląd w nowej karcie', 'Preview in a new tab'])}<span aria-hidden="true"> ↗</span></a></p>
    <iframe class="pe-frame pe-frame-${device}" src="/?_pe_frame=1" title="${L(ctx, ['Podgląd strony głównej ze szkicem', 'Preview of the home page with the draft'])}"></iframe>
  </div>
</div>
</form>
</div>`;
}
