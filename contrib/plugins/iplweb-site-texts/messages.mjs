// dspace-angular's "Edit CMS metadata" texts with dspace-iplweb's wording
// (images/frontend/i18n/{en,pl}.overrides.json5: "Site texts"), and a few of
// this plugin. The iplweb.cms.* texts come from plugins/common/angular-messages.mjs.

export default {
  en: {
    'ng:menu.section.cms.edit.metadata.head': 'Site texts',
    'ng:admin.edit-cms-metadata.title': 'Site texts',
    'ng:admin.edit-cms-metadata.breadcrumbs': 'Site texts',
    'ng:admin.edit-cms-metadata.select-metadata': 'Choose a text to edit',
    'ng:admin.edit-cms-metadata.edit-button': 'Edit',
    'ng:admin.edit-cms-metadata.back-button': 'Back',
    'ng:admin.edit-cms-metadata.save-button': 'Save',
    'ng:admin.edit-cms-metadata.success': 'Text saved',
    'ng:admin.edit-cms-metadata.error': 'The text could not be saved',
    'siteTexts.languages': 'Languages',
    'siteTexts.missing': 'not available: this DSpace has no such field (iplweb-cms-types.xml)',
    'siteTexts.all-languages': 'all languages',
    'ng:iplweb.cms.field.dspace.cms.robots.label': 'robots.txt (rules for search engines)',
    'ng:iplweb.cms.field.dspace.cms.robots.hint': 'What search engine robots (Google, Google Scholar) may visit. Empty — the standard rules: everything except search and statistics. "Disallow: /" keeps every robot away, e.g. on a test or temporary server.',
    'siteTexts.robots.format': 'Plain text in robots.txt format, one text for all languages. {sitemap} is replaced by the address of the sitemap. Robots read the file again within a few minutes to a day.',
    'siteTexts.robots.standard': 'The standard rules (used while this text is empty)',
  },
  pl: {
    'ng:menu.section.cms.edit.metadata.head': 'Teksty strony',
    'ng:admin.edit-cms-metadata.title': 'Teksty strony',
    'ng:admin.edit-cms-metadata.breadcrumbs': 'Teksty strony',
    'ng:admin.edit-cms-metadata.select-metadata': 'Wybierz tekst do edycji',
    'ng:admin.edit-cms-metadata.edit-button': 'Edytuj',
    'ng:admin.edit-cms-metadata.back-button': 'Wróć',
    'ng:admin.edit-cms-metadata.save-button': 'Zapisz',
    'ng:admin.edit-cms-metadata.success': 'Zapisano tekst',
    'ng:admin.edit-cms-metadata.error': 'Nie udało się zapisać tekstu',
    'siteTexts.languages': 'Języki',
    'siteTexts.missing': 'niedostępny: ten DSpace nie ma takiego pola (iplweb-cms-types.xml)',
    'siteTexts.all-languages': 'wszystkie języki',
    'ng:iplweb.cms.field.dspace.cms.robots.label': 'robots.txt (reguły dla wyszukiwarek)',
    'ng:iplweb.cms.field.dspace.cms.robots.hint': 'Co mogą odwiedzać roboty wyszukiwarek (Google, Google Scholar). Puste — reguły standardowe: wszystko oprócz wyszukiwania i statystyk. „Disallow: /” zamyka repozytorium dla wszystkich robotów, np. na serwerze testowym lub tymczasowym.',
    'siteTexts.robots.format': 'Zwykły tekst w formacie robots.txt, jeden dla wszystkich języków. {sitemap} zostanie zastąpione adresem mapy strony. Roboty pobierają plik ponownie w ciągu kilku minut do doby.',
    'siteTexts.robots.standard': 'Reguły standardowe (obowiązują, gdy to pole jest puste)',
  },
};
