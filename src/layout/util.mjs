// Helpers shared by the layout and plugins.

import { meta, metaAll } from '../core/api.mjs';
import { hierarchyLeaf, hierarchyPath } from '../core/hierarchy.mjs';
import { html } from '../core/html.mjs';

export { HIERARCHY_DELIMITER, hierarchyLeaf, hierarchyPath, hierarchySegments } from '../core/hierarchy.mjs';

/** URL of a DSpace object's page in this frontend. */
export function dsoUrl(dso) {
  if (!dso) {
    return '/';
  }
  switch (dso.type) {
    case 'community':
      return `/communities/${dso.uuid}`;
    case 'collection':
      return `/collections/${dso.uuid}`;
    case 'bitstream':
      return `/bitstreams/${dso.uuid}/download`;
    default: {
      const type = dso.entityType || meta(dso, 'dspace.entity.type');
      return type && type !== 'none'
        ? `/entities/${encodeURIComponent(type.toLowerCase())}/${dso.uuid}`
        : `/items/${dso.uuid}`;
    }
  }
}

/** Value of a metadata field in the visitor's language (projection=allLanguages). */
export function metaLang(dso, field, lang) {
  const values = dso?.metadata?.[field] ?? [];
  return (values.find((v) => v.language === lang)
    ?? values.find((v) => !v.language)
    ?? values[0])?.value ?? '';
}

export function formatSize(bytes, lang) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString(lang, { maximumFractionDigits: unit ? 2 : 0 })} ${units[unit]}`;
}

/** Builds a URL from the current one with some query parameters changed (null removes). */
export function withQuery(url, changes) {
  const next = new URLSearchParams(url.searchParams);
  for (const [key, value] of Object.entries(changes)) {
    next.delete(key);
    for (const v of Array.isArray(value) ? value : [value]) {
      if (v !== null && v !== undefined && v !== '') {
        next.append(key, v);
      }
    }
  }
  const text = next.toString();
  return `${url.pathname}${text ? `?${text}` : ''}`;
}

/** Page number (0-based) from ?page=N (1-based in URLs). */
export function pageParam(query) {
  const n = Number.parseInt(query.get('page') ?? '1', 10);
  return Number.isFinite(n) && n > 0 ? n - 1 : 0;
}

/** First item of a search result list as DSpace objects. */
export function searchObjects(body) {
  return (body?._embedded?.searchResult?._embedded?.objects ?? [])
    .map((o) => ({ ...o._embedded?.indexableObject, hitHighlights: o.hitHighlights }))
    .filter((o) => o.uuid);
}

export function searchPage(body) {
  return body?._embedded?.searchResult?.page ?? { number: 0, totalPages: 0, totalElements: 0 };
}

/** Is it a UUID? */
export function isUuid(text) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text ?? '');
}

/** Title of an item for lists, whatever its entity type. */
export function itemTitle(item) {
  const person = [meta(item, 'person.familyName'), meta(item, 'person.givenName')].filter(Boolean).join(', ');
  return meta(item, 'dc.title') || meta(item, 'organization.legalName') || person || item?.name || '';
}

/**
 * The people a result card names: the authors (dc.contributor.author,
 * dc.creator) or, when there are none, the editors (dc.contributor.editor) of
 * an edited volume, marked "(ed.)" / "(red.)" after the names. max: how
 * many names before " …".
 */
export function cardPeople(ctx, item, { max = Infinity, separator = '; ' } = {}) {
  const authors = [...metaAll(item, 'dc.contributor.author'), ...metaAll(item, 'dc.creator')];
  const names = authors.length ? authors : metaAll(item, 'dc.contributor.editor');
  if (!names.length) {
    return '';
  }
  const text = names.slice(0, max).join(separator) + (names.length > max ? ' …' : '');
  return authors.length ? text : `${text} ${ctx.t(names.length > 1 ? 'people.editors' : 'people.editor')}`;
}

/**
 * Absolute address of this frontend as the visitor sees it: config.publicUrl,
 * else the request (X-Forwarded-Proto/-Host from a proxy, then Host). A page
 * that took it from the request is not cached for others (ctx.originFromRequest):
 * a forged Host must not end up in the pages other visitors get.
 */
export function siteOrigin(ctx) {
  if (ctx.config.publicUrl) {
    return String(ctx.config.publicUrl).replace(/\/+$/, '');
  }
  ctx.originFromRequest = true;
  const headers = ctx.req?.headers ?? {};
  const proto = String(headers['x-forwarded-proto'] ?? '').split(',')[0].trim()
    || (ctx.config.secureCookies ? 'https' : 'http');
  const host = String(headers['x-forwarded-host'] ?? '').split(',')[0].trim() || headers.host || 'localhost';
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

/**
 * A value for display: a hierarchical one as its last segment with the
 * whole path as the tooltip, any other as escaped text. Links and filters
 * keep using the stored value.
 */
export function hierarchyLabel(value) {
  const path = hierarchyPath(value);
  return path ? html`<span class="hierarchy" title="${path}">${hierarchyLeaf(value)}</span>` : html`${value}`;
}
