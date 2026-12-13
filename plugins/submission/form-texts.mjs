// Texts of a submission form's configuration in the UI language.
//
// /api/config/submissionforms/<form> gives labels, hints, "required" messages
// and the labels of a qualdrop's types as written in the backend's
// submission-forms.xml (English upstream). dspace-angular 10.1 does not
// translate them in the parsers (src/app/shared/form/builder/parsers/
// field-parser.ts: label, hints and mandatoryMessage copied as they are) but
// in the templates, with the text itself as the translation key:
// ds-dynamic-form-control-container.component.html `model.label | translate`,
// `model.hint | translate`, `message | translate` (the required message).
// A catalogue entry "Journal": "Czasopismo" (dspace-iplweb's
// pl.overrides.json5, a site's i18n/pl.json) therefore translates the label
// "Journal". The same keys work here, as "ng:<text>" like every Angular key:
//
//   1. the text for the UI language from the catalogues (Angular's, merged
//      with dspace-iplweb's overrides by tools/angular-i18n.py, and the
//      plugins' own), with a site's i18n/<lang>.json over them (iplweb-site);
//   2. else the text from REST unchanged.
//
// No fallback to the default language: the REST text is already the
// source text (t.lookup, src/core/app.mjs). Display values of value pairs
// (dropdown and list entries, from /api/submission/vocabularies/<pairs>/entries)
// go through the same lookup here, so a catalogue can translate them too;
// Angular shows dropdown entries as they come (dynamic-scrollable-dropdown:
// inputFormatter, the entry's display), so with no such key nothing changes.

/**
 * A function text -> text in the UI language (or the text itself).
 * Lookups are in-memory (the message tables); no REST call.
 */
export function formTexts(ctx) {
  const lookup = ctx?.t?.lookup;
  if (typeof lookup !== 'function') {
    return (text) => text;
  }
  return (text) => {
    if (typeof text !== 'string' || !text) {
      return text;
    }
    const found = lookup(`ng:${text}`) ?? (text.trim() !== text ? lookup(`ng:${text.trim()}`) : undefined);
    return typeof found === 'string' && found ? found : text;
  };
}

/** Vocabulary entries with their display values translated (value pairs). */
export function translateEntries(entries, translate) {
  return (entries ?? []).map((e) => (e.display ? { ...e, display: translate(e.display) } : e));
}
