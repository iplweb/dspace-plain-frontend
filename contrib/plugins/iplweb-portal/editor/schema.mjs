// The fields of the home page editor, one list per part of portal.json
// (docs/portal.md). Labels are [Polish, English]; the editor shows the first
// for Polish, the second otherwise.
//
// Field types:
//   text, area     a text in every UI language (one line / several lines)
//   plain          one text for all languages (a path, an address)
//   bool           a checkbox (def: the plugin's default)
//   choice         a select of options ([value, label] pairs)
//   number         a whole number (min, max)
//   link           { label (text), href, external }
//   list           a list of items, each `item` (fields) or, with itemText, a text
//   words          plain words, one per line (stored as a list)
//   ordered        a subset of `options` in an order (checkbox + ↑↓)
//   widths         a subset of the allowed page widths
//   counters       stats: the counters in their order, each with label and minimum
//   cards          communities: the cards of the repository (icon, order)
//   note           a remark (no value)
//
// `look: true` (a field or a whole section): a setting of the look, not of
// the content; PORTAL_EDITOR=content leaves these out of the editor and keeps
// them as they are.

import { BROWSE_DEFAULT, CARD_KINDS, COUNTERS, WIDTH_STEPS } from '../config.mjs';
import { ICONS } from '../icons.mjs';

const COLORS = [['primary', ['kolor główny motywu', "the theme's primary colour"]], ['banner', ['kolor baneru', "the banner's colour"]]];
const LINK_ITEM = [{ type: 'link', key: '' }];

export const SECTIONS = [
  {
    id: 'hero',
    label: ['Baner z wyszukiwarką', 'Banner with search'],
    hint: ['Duży pas na górze strony głównej: nagłówek, opis i pole wyszukiwania.', 'The wide band at the top of the home page: heading, lead and search box.'],
    fields: [
      { type: 'note', id: 'home-news' },
      { type: 'text', key: 'eyebrow', label: ['Nadtytuł (mały napis nad tytułem)', 'Eyebrow (small text above the title)'] },
      { type: 'area', key: 'title', rows: 2, label: ['Tytuł (nowa linia = złamanie wiersza)', 'Title (a new line breaks the line)'] },
      { type: 'area', key: 'lead', rows: 3, label: ['Opis pod tytułem', 'Lead under the title'] },
      { type: 'text', key: 'placeholder', label: ['Podpowiedź w polu wyszukiwania', 'Placeholder of the search box'] },
      { type: 'bool', key: 'scope', def: true, label: ['Wybór zakresu „Szukaj w:” (zbiory)', 'Scope select "Search in:" (collections)'] },
      { look: true, type: 'choice', key: 'colors', options: COLORS, label: ['Kolor tła', 'Background colour'] },
    ],
  },
  {
    id: 'popular',
    label: ['Popularne hasła', 'Popular searches'],
    hint: ['Hasła pod polem wyszukiwania. „Automatycznie”: najczęstsze słowa kluczowe repozytorium (nigdy zapytania odwiedzających).', 'Chips under the search box. "Automatic": the most frequent keywords of the repository (never visitors\' queries).'],
    fields: [
      { type: 'choice', key: 'source', options: [['auto', ['automatycznie (słowa kluczowe)', 'automatic (keywords)']], ['manual', ['tylko poniższe hasła', 'only the searches below']]], def: 'auto', label: ['Skąd hasła', 'Where the chips come from'] },
      { type: 'list', key: 'queries', itemText: true, label: ['Hasła (gdy „tylko poniższe” albo brak danych)', 'Searches (with "only the searches below", or when there is no data)'], add: ['Dodaj hasło', 'Add a search'] },
      { type: 'words', key: 'exclude', label: ['Nigdy nie pokazuj (jedno w wierszu)', 'Never show (one per line)'] },
      { type: 'number', key: 'size', min: 1, max: 20, def: 6, label: ['Ile haseł', 'How many chips'] },
      { type: 'bool', key: 'advanced', def: true, label: ['Link „Wyszukiwanie zaawansowane”', '"Advanced search" link'] },
    ],
  },
  {
    id: 'stats',
    label: ['Liczniki', 'Counters'],
    hint: ['Pasek liczb pod banerem. Licznik poniżej progu jest ukryty.', 'The bar of numbers under the banner. A counter below its minimum is hidden.'],
    fields: [
      { type: 'text', key: 'title', label: ['Nazwa paska dla czytników ekranu', 'Name of the bar for screen readers'] },
      { type: 'counters', key: 'counters' },
      { type: 'number', key: 'onlineMinutes', min: 5, max: 60, def: 15, label: ['„Online”: okno w minutach', '"Online": window in minutes'] },
    ],
  },
  {
    id: 'communities',
    label: ['Zbiory', 'Collections'],
    hint: ['Kafle na stronie głównej. Nazwy i opisy zmienia się w edycji zbioru w DSpace.', 'The cards of the home page. Names and descriptions are edited in the collection\'s edit page.'],
    fields: [
      { type: 'text', key: 'title', label: ['Nagłówek bloku', 'Heading of the block'] },
      { type: 'choice', key: 'show', def: 'communities', label: ['Kafle', 'Cards'], options: [
        ['auto', ['automatycznie: zbiory, gdy jest jedna społeczność', 'automatic: the collections when there is one community']],
        ['collections', ['zbiory (kolekcje)', 'collections']],
        ['communities', ['społeczności', 'communities']],
      ].filter(([v]) => CARD_KINDS.includes(v)) },
      { type: 'cards', key: 'cards' },
      { type: 'bool', key: 'counts', def: true, label: ['Liczba pozycji na kaflu', 'Number of items on a card'] },
      { type: 'bool', key: 'descriptions', def: true, label: ['Opis na kaflu', 'Description on a card'] },
      { type: 'number', key: 'size', min: 1, max: 50, def: 6, label: ['Najwięcej kafli', 'At most this many cards'] },
    ],
  },
  {
    id: 'recent',
    label: ['Ostatnio dodane', 'Recent items'],
    fields: [
      { type: 'text', key: 'title', label: ['Nagłówek', 'Heading'] },
      { type: 'bool', key: 'typeBadge', def: true, label: ['Etykieta typu (np. „Książka”)', 'Type badge (e.g. "Book")'] },
      { type: 'bool', key: 'openAccess', def: true, label: ['Etykieta „Otwarty dostęp”', '"Open access" badge'] },
    ],
  },
  {
    id: 'browse',
    label: ['Przeglądaj', 'Browse'],
    fields: [
      { type: 'text', key: 'title', label: ['Nagłówek', 'Heading'] },
      { type: 'ordered', key: 'indexes', def: BROWSE_DEFAULT, label: ['Indeksy', 'Indexes'], options: 'browses' },
      { type: 'bool', key: 'counts', def: true, label: ['Liczby przy indeksach', 'Counts next to the indexes'] },
    ],
  },
  {
    id: 'authors',
    label: ['Ramka „Dla autorów”', '"For authors" box'],
    fields: [
      { type: 'text', key: 'title', label: ['Nagłówek', 'Heading'] },
      { type: 'area', key: 'text', rows: 3, label: ['Tekst', 'Text'] },
      { type: 'link', key: 'button', label: ['Przycisk', 'Button'] },
      { look: true, type: 'choice', key: 'colors', options: COLORS, label: ['Kolor tła', 'Background colour'] },
    ],
  },
  {
    id: 'topbar',
    label: ['Górna belka', 'Utility bar'],
    hint: ['Wąski pasek nad nagłówkiem, na każdej stronie.', 'The narrow bar above the header, on every page.'],
    fields: [
      { type: 'bool', key: 'languages', def: true, label: ['Wybór języka', 'Language switch'] },
      { look: true, type: 'choice', key: 'language', def: 'menu', options: [['menu', ['menu', 'menu']], ['flags', ['flagi', 'flags']]], label: ['Wybór języka jako', 'Language switch as'] },
      { type: 'bool', key: 'textSize', def: true, label: ['Przycisk „A+” (większy tekst)', '"A+" button (larger text)'] },
      { type: 'bool', key: 'scheme', def: true, label: ['Przełącznik jasny/ciemny', 'Light/dark switch'] },
      { type: 'list', key: 'links', item: LINK_ITEM, label: ['Linki po prawej', 'Links on the right'], add: ['Dodaj link', 'Add a link'] },
      { look: true, type: 'bool', key: 'linksOnPhone', def: false, label: ['Linki także na telefonie', 'Links on phones too'] },
      { look: true, type: 'choice', key: 'style', def: 'plain', options: [['plain', ['zwykły', 'plain']], ['smallcaps', ['kapitaliki', 'small capitals']]], label: ['Krój', 'Style'] },
      { look: true, type: 'choice', key: 'size', def: 'normal', options: [['normal', ['zwykła', 'normal']], ['large', ['duża', 'large']]], label: ['Wielkość', 'Size'] },
      { look: true, type: 'choice', key: 'colors', options: COLORS, label: ['Kolor tła', 'Background colour'] },
    ],
  },
  {
    id: 'brand',
    label: ['Nazwa przy logo', 'Name next to the logo'],
    fields: [
      { type: 'text', key: 'title', label: ['Pierwsza linia', 'First line'] },
      { type: 'text', key: 'subtitle', label: ['Druga linia', 'Second line'] },
    ],
  },
  {
    id: 'nav',
    label: ['Menu nagłówka', 'Header menu'],
    fields: [
      { type: 'bool', key: 'home', def: false, label: ['„Strona główna” jako pierwsza pozycja', '"Home" as the first entry'] },
      { type: 'list', key: 'links', item: LINK_ITEM, label: ['Dodatkowe pozycje', 'More entries'], add: ['Dodaj pozycję', 'Add an entry'] },
      { type: 'words', key: 'hide', label: ['Ukryj pozycje o adresach (np. /statistics, jeden w wierszu)', 'Hide the entries of these paths (e.g. /statistics, one per line)'] },
      { look: true, type: 'bool', key: 'search', def: true, label: ['Pole wyszukiwania w nagłówku', 'Search box in the header'] },
      { look: true, type: 'choice', key: 'login', def: 'link', options: [['link', ['link', 'link']], ['button', ['przycisk', 'button']]], label: ['„Zaloguj” jako', '"Log in" as'] },
      { look: true, type: 'choice', key: 'size', def: 'normal', options: [['normal', ['zwykłe', 'normal']], ['large', ['duże', 'large']]], label: ['Wielkość menu', 'Menu size'] },
      { look: true, type: 'choice', key: 'phone', def: 'stack', options: [['stack', ['pod sobą', 'stacked']], ['menu', ['przycisk menu ☰', 'menu button ☰']]], label: ['Nagłówek na telefonie', 'Header on a phone'] },
    ],
  },
  {
    id: 'footer',
    label: ['Stopka', 'Footer'],
    fields: [
      { type: 'list', key: 'columns', label: ['Kolumny', 'Columns'], add: ['Dodaj kolumnę', 'Add a column'], item: [
        { type: 'bool', key: 'logo', def: false, label: ['Logo', 'Logo'] },
        { type: 'text', key: 'title', label: ['Nagłówek', 'Heading'] },
        { type: 'list', key: 'lines', itemText: true, label: ['Wiersze (np. adres)', 'Lines (e.g. address)'], add: ['Dodaj wiersz', 'Add a line'] },
        { type: 'list', key: 'links', item: LINK_ITEM, label: ['Linki', 'Links'], add: ['Dodaj link', 'Add a link'] },
      ] },
      { type: 'text', key: 'copyright', label: ['Prawa autorskie ({year} = bieżący rok)', 'Copyright ({year} = the current year)'] },
    ],
  },
  {
    id: 'layout',
    look: true,
    label: ['Szerokość strony', 'Page width'],
    fields: [
      { type: 'widths', key: 'widths', options: WIDTH_STEPS, label: ['Szerokości kolumny strony (px)', 'Widths of the page column (px)'] },
      { type: 'number', key: 'measure', min: 45, max: 100, def: 75, label: ['Najdłuższy wiersz tekstu (znaki)', 'Longest line of text (characters)'] },
    ],
  },
];

export const ICON_NAMES = Object.keys(ICONS);
export { COUNTERS };

export const sectionById = (id) => SECTIONS.find((s) => s.id === id) ?? SECTIONS[0];

/** The sections of a mode ("content": without the look sections). */
export const sectionsOf = (mode) => SECTIONS.filter((s) => mode !== 'content' || !s.look);

/** The fields of a section in a mode ("content": without the look fields). */
export const fieldsOf = (section, mode) => section.fields.filter((f) => mode !== 'content' || !f.look);

/** Paths (from the root) of the look fields of a section. */
export const lookPaths = (section) => (section.look ? [section.id] : section.fields.filter((f) => f.look).map((f) => `${section.id}.${f.key}`));
