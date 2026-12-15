// dspace-iplweb citation export: formatting, a port of
// images/frontend/overlay/src/app/iplweb-citation/citation-render.ts. Runs on
// the server: citation-js (the version dspace-iplweb bundles, installed in
// this plugin's own node_modules: `npm ci` in contrib/plugins/iplweb-citation) is
// imported on the first citation, never by the core; the CSL styles and the
// Polish locale are read from assets/ (the same files dspace-iplweb serves).

import { readFile } from 'node:fs/promises';

import { cslJson } from './model.mjs';

const ASSETS = new URL('./assets/', import.meta.url);

/** Reads a bundled file, relative to assets/ ("styles/apa.csl", "locales/locales-pl-PL.xml"). */
export const readAsset = (path) => readFile(new URL(path, ASSETS), 'utf8');

/** Locales citation-js has built in; others come from locales/locales-<name>.xml. */
const BUILT_IN_LOCALES = new Set(['en-US']);

/** Template names: ours carry a prefix, so a bundled style never replaces one of citation-js's own. */
export const templateName = (style) => `iplweb-${style.key}`;

let loading = null;

/** citation-js with the plugins the formats need (@citation-js/core + plugin-csl, -bibtex, -ris). */
export function loadCitationJs() {
  loading ??= Promise.all([
    import('@citation-js/core'),
    import('@citation-js/plugin-csl'),
    import('@citation-js/plugin-bibtex'),
    import('@citation-js/plugin-ris'),
  ]).then(([core]) => core.default?.Cite ? core.default : core, (error) => {
    loading = null; // try again next time (e.g. after `npm ci`)
    throw error;
  });
  return loading;
}

/** A CSL name as RIS writes it: "Family, Given" (or the literal name). */
function risName(name) {
  return name.literal ?? [[name['non-dropping-particle'], name.family].filter(Boolean).join(' '), name.given, name.suffix]
    .filter(Boolean).join(', ');
}

/**
 * RIS with the editors as ED. citation-js follows the RIS type tables and puts
 * them in A2 or A3, which reference managers read as a series editor for a
 * book (Zotero: A3 is always the series editor); ED is the editor everywhere.
 */
function risWithEditors(lib, csl) {
  const { editor, ...rest } = csl;
  const lines = new lib.Cite(editor?.length ? rest : csl).format('ris', { format: 'text' }).trim().split('\n');
  if (editor?.length) {
    const end = lines.findIndex((l) => l.startsWith('ER  -'));
    lines.splice(end < 0 ? lines.length : end, 0, ...editor.map((n) => `ED  - ${risName(n)}`));
  }
  return lines.join('\n') + '\n';
}

async function ensureStyle(cjs, style, read) {
  const config = cjs.plugins.config.get('@csl');
  const name = templateName(style);
  if (!config.styles.has(name)) {
    config.styles.add(name, await read(`styles/${style.file}`));
  }
  return name;
}

async function ensureLocale(cjs, locale, read) {
  const config = cjs.plugins.config.get('@csl');
  if (!BUILT_IN_LOCALES.has(locale) && !config.locales.has(locale)) {
    config.locales.add(locale, await read(`locales/locales-${locale}.xml`));
  }
}

/**
 * One item in one format: { text } (plain text: preview of the files,
 * clipboard text, downloaded file) and, for CSL styles, { html } (formatted
 * reference). locale: CSL locale of the terms ("pl-PL", "en-US"). CSL-JSON
 * needs no library.
 */
export async function renderCitation(csl, style, locale, { cjs, read = readAsset } = {}) {
  if (style.kind === 'csl-json') {
    return { text: cslJson(csl) };
  }
  const lib = cjs ?? await loadCitationJs();
  switch (style.kind) {
    case 'bibtex':
      return { text: new lib.Cite(csl).format('bibtex', { format: 'text' }).trim() + '\n' };
    case 'ris':
      return { text: risWithEditors(lib, csl) };
    case 'csl': {
      const [template] = await Promise.all([ensureStyle(lib, style, read), ensureLocale(lib, locale, read)]);
      // the abstract and keywords belong in the files, not in a reference
      // (ISO 690 styles would print the whole abstract)
      // eslint-disable-next-line no-unused-vars
      const { abstract, keyword, ...reference } = csl;
      const cite = new lib.Cite(reference);
      const options = { template, lang: locale };
      return {
        text: cite.format('bibliography', { ...options, format: 'text' }).trim(),
        html: cite.format('bibliography', { ...options, format: 'html' }).trim(),
      };
    }
    default:
      throw new Error(`unknown citation format kind: ${style.kind}`);
  }
}
