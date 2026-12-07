// Writes to the DSpace Site object for administrator plugins (news, site
// texts, appearance…): who may write, reading the Site fresh, building the
// JSON Patch the way dspace-angular does, sending it with the user's token
// and forgetting the cached copies afterwards.
//
//   import { isSiteAdmin, loadSite, patchSite, replaceSiteField, siteFieldOperations } from '../common/site-admin.mjs';
//
//   if (!(await isSiteAdmin(ctx))) ctx.fail(403);
//   const site = await loadSite(ctx);                          // all languages, not from a cache
//   const r = await patchSite(ctx, siteFieldOperations(site, 'dspace.cms.footer', values), { site });
//   if (!r.ok) ctx.flash(r.message, 'error');                  // r.missingFields: fields this DSpace lacks
//
// Documented in docs/writing-authenticated-plugins.md ("Writing to the Site object").

import { list } from '../../src/core/api.mjs';
import { objectFeatures, siteUuid } from '../../src/core/authz.mjs';

const ADMIN = 'administratorOf';

/**
 * Call in setup(app): adds administratorOf to the one per-page authorization
 * request (so isSiteAdmin costs nothing extra) and the texts patchSite uses.
 */
export function useSiteAdmin(app) {
  app.siteFeatures(ADMIN);
  app.messages(siteAdminMessages);
}

/**
 * Whether the visitor is a site administrator (DSpace feature administratorOf
 * on the Site, as dspace-angular's isAuthorized(FeatureID.AdministratorOf)).
 * Anonymous: false, without a request.
 */
export async function isSiteAdmin(ctx) {
  if (!ctx.user) {
    return false;
  }
  if (ctx.app.siteFeatureNames().includes(ADMIN)) {
    return ctx.can(ADMIN); // part of the page's single features request
  }
  const uuid = await siteUuid(ctx.publicApi, ctx.shared);
  return uuid ? (await objectFeatures(ctx.api, 'core.sites', uuid, [ADMIN])).has(ADMIN) : false;
}

/** As ctx.requireFeature('administratorOf'): login page for anonymous visitors, 403 for others. */
export async function requireSiteAdmin(ctx) {
  ctx.requireLogin();
  if (!(await isSiteAdmin(ctx))) {
    ctx.fail(403);
  }
}

/**
 * The Site object with the values of every language, read as the user and
 * not from the shared cache (dspace-angular's editors do the same:
 * findByHref(site.self + '?projection=allLanguages', useCachedVersion false)).
 * Throws the DSpaceError when DSpace does not answer it.
 */
export async function loadSite(ctx) {
  const uuid = await siteUuid(ctx.publicApi, ctx.shared);
  if (!uuid) {
    const r = await ctx.api.get('/api/core/sites?projection=allLanguages');
    const site = list(r.body, 'sites')[0];
    if (!site) {
      ctx.fail(503, 'DSpace has no Site object');
    }
    return site;
  }
  const r = await ctx.api.get(`/api/core/sites/${uuid}?projection=allLanguages`);
  if (!r.ok) {
    ctx.fail(r.status === 401 || r.status === 403 ? 403 : 502, `Site object: HTTP ${r.status}`);
  }
  return r.body;
}

/**
 * JSON Patch that replaces every value of a Site field, as dspace-angular's
 * CMS and news editors send it: remove the field (when it has values), then
 * add each value. values: [{ value, language }] (language null = none).
 */
export function siteFieldOperations(site, field, values) {
  const ops = [];
  if (site?.metadata?.[field]?.length) {
    ops.push({ op: 'remove', path: `/metadata/${field}` });
  }
  for (const { value, language = null } of values) {
    ops.push({ op: 'add', path: `/metadata/${field}/-`, value: { value, language: language || null } });
  }
  return ops;
}

/** Fields (schema.element.qualifier) the patch adds or removes. */
function fieldsOf(operations) {
  return [...new Set(operations.map((op) => /^\/metadata\/([^/]+)/.exec(op.path ?? '')?.[1]).filter(Boolean))];
}

/**
 * Which of the fields the metadata registry of this DSpace lacks (e.g. the
 * dspace.cms.* fields of dspace-iplweb's iplweb-cms-types.xml on a stock
 * DSpace). One request per field, answers shared (the registry rarely changes).
 */
export async function missingSiteFields(ctx, fields) {
  const missing = [];
  await Promise.all(fields.map(async (field) => {
    const r = await ctx.publicApi.get(`/api/core/metadatafields/search/byFieldName?exactName=${encodeURIComponent(field)}`,
      ctx.shared);
    if (r.ok && !list(r.body, 'metadatafields').length) {
      missing.push(field);
    }
  }));
  return missing.sort();
}

/**
 * Sends a JSON Patch to the Site object with the user's token and, when it
 * succeeded, forgets the cached pages and shared Site answers of this process
 * (app.invalidate({ site: true })). Never throws on an HTTP error; returns
 * the write result ({ ok, status, body, error }) plus:
 *   message        a text for the user when it failed (translated with ctx.t)
 *   missingFields  fields the DSpace registry lacks, when that is the reason
 * options.site: the Site object, if already loaded (saves a request).
 */
export async function patchSite(ctx, operations, { site } = {}) {
  if (!operations.length) {
    return { ok: true, status: 204, skipped: true };
  }
  const uuid = site?.uuid ?? await siteUuid(ctx.publicApi, ctx.shared);
  const r = await ctx.api.patch(`/api/core/sites/${uuid}`, operations);
  if (r.ok) {
    ctx.app.invalidate({ site: true });
    return r;
  }
  if (r.status === 400 || r.status === 422) {
    const missing = await missingSiteFields(ctx, fieldsOf(operations));
    if (missing.length) {
      return { ...r, missingFields: missing, message: ctx.t('siteAdmin.missing-fields', { fields: missing.join(', ') }) };
    }
  }
  return { ...r, message: r.error ? r.error.formMessage(ctx.t) : `HTTP ${r.status}` };
}

/**
 * Reloads the Site and replaces all values of one field; returns the
 * patchSite result plus the Site it started from.
 */
export async function replaceSiteField(ctx, field, values) {
  const site = await loadSite(ctx);
  const result = await patchSite(ctx, siteFieldOperations(site, field, values), { site });
  return { ...result, site };
}

/** Texts used by patchSite (added by useSiteAdmin). */
export const siteAdminMessages = {
  en: {
    'siteAdmin.missing-fields': 'This DSpace has no metadata field {fields}: its registry lacks dspace-iplweb\'s '
      + 'iplweb-cms-types.xml, so the text cannot be saved.',
  },
  pl: {
    'siteAdmin.missing-fields': 'Ten DSpace nie ma pola metadanych {fields}: w jego rejestrze brakuje pliku '
      + 'iplweb-cms-types.xml z dspace-iplweb, więc nie można zapisać tekstu.',
  },
};

/** dspace-angular's language names (environment.languages), for language tabs and choices. */
export const LANGUAGE_LABELS = {
  en: 'English', ar: 'العربية', bn: 'বাংলা', ca: 'Català', cs: 'Čeština', de: 'Deutsch', el: 'Ελληνικά',
  es: 'Español', fa: 'فارسی', fi: 'Suomi', fr: 'Français', gd: 'Gàidhlig', gu: 'ગુજરાતી', hi: 'हिंदी', hu: 'Magyar',
  it: 'Italiano', kk: 'Қазақ', lv: 'Latviešu', ml: 'മലയാളം', mr: 'मराठी', nl: 'Nederlands', od: 'ଓଡିଆ', pl: 'Polski',
  'pt-PT': 'Português', 'pt-BR': 'Português do Brasil', ru: 'Русский', 'sr-lat': 'Srpski (lat)', 'sr-cyr': 'Српски',
  sv: 'Svenska', te: 'తెలుగు', ta: 'தமிழ்', tr: 'Türkçe', uk: 'Yкраї́нська', vi: 'Tiếng Việt', 'zh-TW': '繁体中文',
};

/** The name of a UI language ("Polski"), else its code. */
export function languageLabel(code) {
  return LANGUAGE_LABELS[code] ?? code;
}
