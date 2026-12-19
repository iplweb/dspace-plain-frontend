// Item pages: simple view, full metadata view, files, versions, citation meta
// tags, Signposting (with the COAR Notify inbox link when it is on), handle
// and id lookups.
//
// What an item page shows depends on its entity type, and follows the item
// page templates of dspace-angular 10.1 (same fields, same order, same labels).
// The registry lives on the app, so any plugin can add or change a type:
//
//   app.entityType('Person', {
//     prefix: 'ng:person.page.titleprefix',       // "Person: " before the title
//     title: (item) => …,                          // heading (default dc.title)
//     side: [{ label: 'ng:person.page.email', fields: ['person.email'] }, …],   // left column
//     main: [{ label: 'ng:item.page.abstract', fields: [...], long: true }, …],  // right column
//     bottom: [{ kind: 'extended-files' }],        // full width, under both columns
//     tabs: [{ label: 'isAuthorOfPublication', filter: 'isAuthorOfPublication',
//              configuration: 'default-relationships' }],   // related-items search below
//   });
//
// Section kinds: field (default; label + fields, link: 'author'|'subject'|'date'|fn,
// long: paragraphs; markdown: rendered as Markdown when markdown.enabled, as
// Angular's enableMarkdown), thumbnail, files, date, authors, related (relation, label),
// collections, uri (fields shown as links), license, orcid, full-link,
// extended-files (Angular's paginated "Bitstreams" table of the Dataset page),
// slot (ctx.slot(name, data): a place other plugins fill, e.g. item.places),
// alternative-titles (dc.title.alternative labelled by language: "English title").
//
// Fields show the values in the visitor's language when the item has any,
// with the untagged ones and vocabulary terms (valuesIn, src/core/languages.mjs):
// the English page shows the English abstract and keywords. The title stays
// the original one (dc.title) in every language; the full record shows every
// value with its language.
//
// Related items are read from the item's relation.<name> metadata and fetched
// with one search request for all relations of the page.

import { list, meta, metaAll } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import {
  handleOf, handlesInternal, signpostingWithoutHandles, visibleMetadata,
} from '../../src/core/handles.mjs';
import {
  itemValueLanguage, metaAllIn, metaIn, otherLanguage, valueLanguage, valuesIn,
} from '../../src/core/languages.mjs';
import { cardPeople, dsoUrl, formatSize, hierarchyLeaf, isUuid, itemTitle, searchObjects, siteOrigin } from '../../src/layout/util.mjs';
import { inboxLinks, joinLinks } from '../common/coar.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { isSafeUrl } from '../common/sanitize.mjs';
import { markdownEnabled, renderMarkdown } from '../common/markdown.mjs';
import { findByUuid, localContent } from '../common/rest.mjs';
import { authorLinks } from './author-links.mjs';
import messages from './messages.mjs';

const RELATION_PAGE = 5;
const AUTHOR_LINKS = 50;
// Angular's item.bitstream.pageSize: rows per page of the extended file section
const FILE_PAGE = 5;
// the pagination id of Angular's extended file section (query efs.page, efs.rpp)
const EFS = 'efs';
const ENTITY_PREFIX = {
  Person: 'ng:person.page.titleprefix', OrgUnit: 'ng:orgunit.page.titleprefix',
  Project: 'ng:project.page.titleprefix', Journal: 'ng:journal.page.titleprefix',
  JournalVolume: 'ng:journalvolume.page.titleprefix', JournalIssue: 'ng:journalissue.page.titleprefix',
  Dataset: 'ng:dataset.page.titleprefix',
};
export const LINKS = {
  author: (v) => `/browse/author?startsWith=${encodeURIComponent(v)}`,
  subject: (v) => `/search?f.subject=${encodeURIComponent(v)},equals`,
  // a year shows that year's items only (plugins/browse: ?from=…&to=…)
  date: (v) => {
    const year = /^\d{4}/.exec(v)?.[0];
    return year ? `/browse/dateissued?from=${year}&to=${year}` : `/browse/dateissued?startsWith=${encodeURIComponent(v)}`;
  },
};

/** Angular's geospatial "Related places" field (plugins/geospatial; empty unless it is on). */
export const PLACES = { kind: 'slot', name: 'item.places' };

/** dspace-angular's untyped item page (also used for Publication, with its relations). */
export const DEFAULT_TYPE = {
  prefix: null,
  title: (item) => meta(item, 'dc.title') || item.name,
  side: [
    { kind: 'thumbnail' },
    { kind: 'files' },
    { kind: 'date' },
    { kind: 'authors' },
    // the editors of an edited volume, under the authors (in their place when there are none)
    { kind: 'authors', label: 'item.editors', fields: ['dc.contributor.editor'], relation: null },
    { label: 'ng:item.page.journal-title', fields: ['journal.title'] },
    { label: 'ng:item.page.journal-issn', fields: ['journal.identifier.issn'] },
    { label: 'ng:item.page.volume-title', fields: ['journalvolume.identifier.name'] },
    { label: 'ng:item.page.publisher', fields: ['dc.publisher'] },
  ],
  main: [
    { kind: 'alternative-titles' },
    // Angular's ds-item-page-abstract-field: Markdown when markdown.enabled
    { label: 'ng:item.page.abstract', fields: ['dc.description.abstract'], long: true, markdown: true },
    // the DOI in the wide column (Angular has it in the narrow one, where a long DOI broke over several lines),
    // right under the abstract, before the keywords
    { label: 'ng:item.page.doi', fields: ['dc.identifier.doi', 'dc.relation.hasversion'] },
    { label: 'ng:item.page.description', fields: ['dc.description'], long: true },
    { label: 'ng:item.page.subject', fields: ['dc.subject'], link: 'subject' },
    // the National Library of Poland's descriptors (dspace-iplweb SUBJECT_DBN), a search by subject like the keywords
    { label: 'item.dbn', fields: ['dc.subject.dbn'], link: 'subject' },
    { label: 'ng:item.page.citation', fields: ['dc.identifier.citation'] },
    PLACES,
    { kind: 'uri', label: 'ng:item.page.uri', fields: ['dc.identifier.uri'] },
    // the record of the publication in BPP (the bibliography of the institution's output), a link when it is http(s)
    { label: 'item.bpp', fields: ['dc.identifier.bpp'] },
    { kind: 'collections' },
    { kind: 'uri', label: 'ng:item.page.endorsement', fields: ['coar.notify.endorsedBy'] },
    { kind: 'uri', label: 'ng:item.page.review', fields: ['datacite.relation.isReviewedBy'] },
    { kind: 'uri', label: 'ng:item.page.supplemented', fields: ['datacite.relation.isSupplementedBy'] },
    { kind: 'uri', label: 'ng:item.page.referenced', fields: ['datacite.relation.isReferencedBy'] },
    { kind: 'license' },
    { kind: 'full-link' },
  ],
  bottom: [],
  tabs: [],
};

/** Google Scholar meta tags (https://scholar.google.com/intl/en/scholar/inclusion.html). */
function citationTags(ctx, item, files) {
  const tags = [];
  const add = (name, values) => {
    for (const v of values) {
      if (v) {
        tags.push(html`<meta name="${name}" content="${v}">`);
      }
    }
  };
  const origin = siteOrigin(ctx);
  add('citation_title', [meta(item, 'dc.title')]);
  add('citation_author', [...metaAll(item, 'dc.contributor.author'), ...metaAll(item, 'dc.creator')]);
  add('citation_publication_date', [meta(item, 'dc.date.issued')]);
  add('citation_publisher', metaAll(item, 'dc.publisher'));
  add('citation_doi', metaAll(item, 'dc.identifier.doi'));
  add('citation_issn', metaAll(item, 'dc.identifier.issn'));
  add('citation_isbn', metaAll(item, 'dc.identifier.isbn'));
  add('citation_journal_title', metaAll(item, 'dc.relation.ispartof'));
  add('citation_volume', metaAll(item, 'oaire.citation.volume'));
  add('citation_issue', metaAll(item, 'oaire.citation.issue'));
  add('citation_keywords', [[...metaAll(item, 'dc.subject'), ...metaAll(item, 'dc.subject.dbn')].map(hierarchyLeaf).join('; ')]);
  add('citation_language', metaAll(item, 'dc.language.iso'));
  // Only a PDF anyone can download: Scholar treats a citation_pdf_url that
  // answers 403 (a hidden file, a file under embargo) as a broken full text.
  const pdf = files.find((f) => f.mimetype === 'application/pdf' && f.access === 'open.access');
  if (pdf) {
    add('citation_pdf_url', [`${origin}/bitstreams/${pdf.uuid}/download`]);
  }
  add('citation_abstract_html_url', [`${origin}${dsoUrl(item)}`]);
  const abstract = metaIn(item, 'dc.description.abstract', ctx.lang);
  if (abstract) {
    tags.push(html`<meta name="description" content="${abstract.slice(0, 300)}">`);
  }
  return tags;
}

function signposting(links) {
  if (!Array.isArray(links) || !links.length) {
    return { head: '', header: null };
  }
  const header = links.map((l) => `<${l.href}> ; rel="${l.rel}"${l.type ? ` ; type="${l.type}"` : ''}`).join(', ');
  return {
    head: links.map((l) => html`<link href="${l.href}" rel="${l.rel}"${l.type ? html` type="${l.type}"` : ''}>`),
    header,
  };
}

function bitstreams(bundle) {
  return (bundle?._embedded?.bitstreams?._embedded?.bitstreams ?? []).map((b) => ({
    uuid: b.uuid,
    name: b.name,
    description: meta(b, 'dc.description'),
    size: b.sizeBytes,
    mimetype: b._embedded?.format?.mimetype ?? '',
    format: b._embedded?.format?.shortDescription ?? '',
    access: b._embedded?.accessStatus?.status ?? '',
    embargo: b._embedded?.accessStatus?.embargoDate ?? null,
    content: localContent(b._links.content.href),
  }));
}

const sectionsOf = (type) => [...type.side, ...type.main, ...(type.bottom ?? [])];

/** The relation names an entity type shows: related lists and author links (authors). */
function wantedRelations(type) {
  const related = [];
  const authors = [];
  for (const s of sectionsOf(type)) {
    if (s.kind === 'related') {
      related.push(s.relation);
    }
    if (s.kind === 'authors' && s.relation !== null) {
      authors.push(s.relation ?? 'isAuthorOfPublication');
    }
  }
  return { names: [...new Set([...related, ...authors])], authors: new Set(authors) };
}

/** A positive integer query parameter, else the fallback. */
function positiveParam(ctx, name, fallback) {
  const n = Number.parseInt(ctx.query.get(name) ?? '', 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * One page of the ORIGINAL bundle for the extended file section, as
 * Angular's ExtendedFileSectionComponent (BitstreamDataService
 * .findAllByItemAndBundleName with format and accessStatus followed). The
 * bundle is found in the item's bundles plain has already loaded (Angular
 * asks /items/<uuid>/bundles?size=9999 for it).
 */
async function extendedFilePage(ctx, bundle) {
  const page = positiveParam(ctx, `${EFS}.page`, 1) - 1;
  const size = positiveParam(ctx, `${EFS}.rpp`, FILE_PAGE);
  if (!bundle) {
    // no ORIGINAL bundle: Angular shows an empty list
    return { files: [], page, totalPages: 0 };
  }
  // GET /api/core/bundles/<uuid>/bitstreams?page=N&size=5&embed=format&embed=accessStatus
  const found = await ctx.api.get(`/api/core/bundles/${bundle.uuid}/bitstreams?page=${page}&size=${size}&embed=format&embed=accessStatus`);
  if (!found.ok) {
    // Angular shows the headings without rows when the request fails
    return { files: [], page, totalPages: 0 };
  }
  const files = bitstreams({ _embedded: { bitstreams: found.body } });
  return { files, page, totalPages: found.body?.page?.totalPages ?? 0 };
}

/** Loads everything an item page needs (full: the full item page), in two parallel waves. */
export async function loadItem(ctx, id, { full = false } = {}) {
  if (!isUuid(id)) {
    ctx.fail(404);
  }
  const embeds = 'embed=owningCollection%2FparentCommunity%2FparentCommunity&embed=thumbnail';
  const [found, bundles, mapped, links, version] = await Promise.all([
    ctx.api.get(`/api/core/items/${id}?${embeds}`),
    ctx.api.get(`/api/core/items/${id}/bundles?size=50&embed=bitstreams%2Fformat`
      + '&embed=bitstreams%2FaccessStatus&embed.size=bitstreams=100'),
    ctx.api.get(`/api/core/items/${id}/mappedCollections?size=20`),
    ctx.api.get(`/signposting/links/${id}`),
    ctx.api.get(`/api/core/items/${id}/version?embed=versionhistory`),
  ]);
  if (found.status === 401 || found.status === 403) {
    ctx.fail(403);
  }
  if (!found.ok || !found.body) {
    ctx.fail(404);
  }
  const item = found.body;
  const type = ctx.app.entityTypeConfig(item.entityType);
  const bundleList = list(bundles.body, 'bundles');
  const byBundle = Object.fromEntries(bundleList.map((b) => [b.name, bitstreams(b)]));

  // related items: one search request for the first few objects of every relation
  const related = new Map();
  const wanted = [];
  const relations = wantedRelations(type);
  for (const relation of relations.names) {
    const ids = metaAll(item, `relation.${relation}`);
    const take = relations.authors.has(relation) ? AUTHOR_LINKS : RELATION_PAGE;
    related.set(relation, { ids, total: ids.length, take, items: [] });
    wanted.push(...ids.slice(0, take));
  }
  const unique = [...new Set(wanted)];
  const history = version.ok ? version.body?._embedded?.versionhistory : null;
  const extended = !full && sectionsOf(type).some((s) => s.kind === 'extended-files');
  const [relatedFound, versions, extendedFiles] = await Promise.all([
    unique.length
      ? ctx.api.get(`/api/discover/search/objects?query=${encodeURIComponent(`search.resourceid:(${unique.join(' OR ')})`)}`
        + `&size=${unique.length}&embed=thumbnail`)
      : null,
    history ? ctx.api.get(`/api/versioning/versionhistories/${history.id}/versions?size=20&sort=version,DESC&embed=item`) : null,
    extended ? extendedFilePage(ctx, bundleList.find((b) => b.name === 'ORIGINAL')) : null,
  ]);
  if (relatedFound) {
    const byId = new Map(searchObjects(relatedFound.body).map((o) => [o.uuid, o]));
    for (const entry of related.values()) {
      entry.items = entry.ids.slice(0, entry.take).map((uuid) => byId.get(uuid)).filter(Boolean);
    }
  }
  return {
    item,
    type,
    files: byBundle.ORIGINAL ?? [],
    extendedFiles,
    bundles: byBundle,
    collections: [item._embedded?.owningCollection, ...list(mapped.body, 'mappedCollections')]
      .filter(Boolean).filter((c, i, all) => all.findIndex((x) => x.uuid === c.uuid) === i),
    related,
    signposting: links.ok ? links.body : [],
    version: version.ok ? version.body : null,
    versions: versions?.ok ? list(versions.body, 'versions') : [],
  };
}

function breadcrumbs(ctx, item, extra = []) {
  const collection = item._embedded?.owningCollection;
  const crumbs = [];
  for (let c = collection?._embedded?.parentCommunity; c; c = c._embedded?.parentCommunity) {
    crumbs.unshift({ href: dsoUrl({ ...c, type: 'community' }), label: c.name });
  }
  if (collection) {
    crumbs.push({ href: dsoUrl({ ...collection, type: 'collection' }), label: collection.name });
  }
  return ctx.c.breadcrumbs([...crumbs, ...extra]);
}

function fileList(ctx, files) {
  if (!files.length) {
    return '';
  }
  const { t } = ctx;
  return html`<div class="field files"><h3>${t('ng:item.page.files')}</h3>${files.map((f) => html`<div class="file">
<a href="/bitstreams/${f.uuid}/download">${f.name}</a> <span class="muted">(${formatSize(f.size, ctx.lang)})</span>
${f.access && !['open.access', 'metadata.only'].includes(f.access) ? html`<span class="badge">${t(`access.${f.access}`)}${f.embargo ? ` ${f.embargo}` : ''}</span>` : ''}
</div>`)}</div>`;
}

/** Angular's extended file section: name, format, size and a download link per file, paginated. */
function extendedFileSection(ctx, efs) {
  const { t } = ctx;
  return html`<section class="field extended-files"><h3>${t('ng:item.page.extended-file-section')}</h3>
<table class="meta extended-files-table"><thead><tr><th scope="col">${t('ng:file.section.name')}</th><th scope="col">${t('ng:file.section.type')}</th>
<th scope="col">${t('ng:file.section.size')}</th><td></td></tr></thead>
<tbody>${efs.files.map((f) => html`<tr><td>${f.name}</td><td>${f.format}</td><td>${formatSize(f.size, ctx.lang)}</td>
<td><a href="/bitstreams/${f.uuid}/download" title="${t('ng:file-download-link.download')}${f.name}" aria-label="${t('ng:file-download-link.download')}${f.name}"><span aria-hidden="true">⤓</span></a></td></tr>`)}</tbody></table>
${ctx.c.pagination({ page: efs.page, totalPages: efs.totalPages, param: `${EFS}.page` })}</section>`;
}

/** The values of fields a visitor in lang sees (all of them without lang). */
function valuesOf(item, fields, lang) {
  return fields.flatMap((f) => (lang ? metaAllIn(item, f, lang) : metaAll(item, f)));
}

/**
 * dc.title.alternative labelled by its language: "English title" for a
 * translation tagged en, "Alternative title" for an untagged one. Shown in
 * every interface language (the title itself stays the original one).
 */
function alternativeTitles(ctx, item) {
  const { t } = ctx;
  const groups = new Map();
  for (const v of item.metadata?.['dc.title.alternative'] ?? []) {
    if (v.value) {
      const lang = valueLanguage(v);
      groups.set(lang, [...(groups.get(lang) ?? []), v.value]);
    }
  }
  const label = (lang) => {
    if (!lang) {
      return t('item.title.alternative');
    }
    const key = `item.title.${lang}`;
    if (t(key) !== key) {
      return t(key);
    }
    let name = lang;
    try {
      name = new Intl.DisplayNames([ctx.lang], { type: 'language' }).of(lang) ?? lang;
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
      // not a language code: shown as it is
    }
    return t('item.title.in', { language: name });
  };
  return [...groups].map(([lang, values]) => html`<div class="field alternative-title"><h3>${label(lang)}</h3>${values
    .map((v) => html`<div class="value"${lang ? html` lang="${lang}"` : ''}>${v}</div>`)}</div>`);
}

/**
 * Authors: plain values link to the author index, related Person entities to their pages;
 * a BPP/ORCID authority key adds links after the name (author-links.mjs).
 */
function authors(ctx, data, s) {
  const { item } = data;
  const fields = s.fields ?? ['dc.contributor.author', 'dc.creator'];
  const people = data.related.get(s.relation ?? 'isAuthorOfPublication')?.items ?? [];
  const byName = new Map(people.map((p) => [itemTitle(p), p]));
  const shown = [];
  for (const field of fields) {
    for (const value of item.metadata?.[field] ?? []) {
      const person = value.authority?.startsWith('virtual::') ? byName.get(value.value) : null;
      // after the name: "in BPP" and the ORCID iD from a bpp:/orcid: authority key (author-links.mjs)
      shown.push(person ? { href: dsoUrl(person), label: value.value }
        : { href: LINKS.author(value.value), label: value.value, after: authorLinks(ctx, value) });
    }
  }
  return ctx.c.field(ctx.t(s.label ?? 'ng:item.page.authors'), shown, { field: fields[0] });
}

/** The second line Angular shows under a related object, by entity type. */
function relatedSubtitle(ctx, o) {
  switch (o.entityType) {
    case 'Person':
      return meta(o, 'person.jobTitle');
    case 'Journal':
      return meta(o, 'creativeworkseries.issn');
    case 'JournalVolume':
      return meta(o, 'creativework.datePublished') ? `(${meta(o, 'creativework.datePublished')})` : '';
    case 'JournalIssue':
      return [meta(o, 'publicationvolume.volumeNumber'), meta(o, 'publicationissue.issueNumber')].filter(Boolean).join(' - ');
    case 'OrgUnit':
    case 'Project':
      return meta(o, 'dc.description').slice(0, 200);
    default: {
      const pubDate = [meta(o, 'dc.publisher'), meta(o, 'dc.date.issued')].filter(Boolean).join(', ');
      const people = cardPeople(ctx, o, { max: 5 });
      return [pubDate ? `(${pubDate})` : '', people].filter(Boolean).join(' ');
    }
  }
}

function relatedList(ctx, data, s) {
  const entry = data.related.get(s.relation);
  if (!entry || !entry.items.length) {
    return '';
  }
  const more = entry.total > entry.items.length
    ? html`<p class="muted">${ctx.t('item.and-more', { n: entry.total - entry.items.length })}</p>` : '';
  return html`<div class="field related"><h3>${ctx.t(s.label)}</h3>
<ul class="related-list">${entry.items.map((o) => html`<li>${ctx.c.typeBadge ? ctx.c.typeBadge(o) : ''} <a href="${dsoUrl(o)}">${itemTitle(o)}</a>${relatedSubtitle(ctx, o) ? html`<br><span class="muted">${relatedSubtitle(ctx, o)}</span>` : ''}</li>`)}</ul>${more}</div>`;
}

/** A Creative Commons licence address: the host itself, not a mention of it in another site's address. */
function isCreativeCommons(uri) {
  let url;
  try {
    url = new URL(uri);
  } catch (error) {
    if (error instanceof TypeError) {
      return false; // not an absolute address
    }
    throw error;
  }
  return (url.protocol === 'https:' || url.protocol === 'http:') && /^(www\.)?creativecommons\.org$/i.test(url.hostname)
    && /^\/(licenses|publicdomain)\//.test(url.pathname);
}

function license(ctx, item) {
  const { t } = ctx;
  const fields = Object.keys(item.metadata ?? {})
    .filter((k) => k !== 'dc.rights.uri' && (k === 'dc.rights' || k.startsWith('dc.rights.')));
  const licenses = valuesOf(item, fields, ctx.lang).filter(Boolean);
  const uris = metaAll(item, 'dc.rights.uri').filter(Boolean);
  if (!licenses.length && !uris.length) {
    return '';
  }
  // a value from metadata becomes a link only with a safe scheme (not javascript:); otherwise text
  const link = (href, label) => (isSafeUrl(href, 'link') ? html`<a href="${href}" target="_blank" rel="noopener">${label}</a>` : label);
  const cc = uris.find(isCreativeCommons);
  if (cc && licenses.length) {
    return html`<div class="field license cc"><h3>${t('ng:item.page.cc.license.title')}</h3>
<p>${t('ng:item.page.cc.license.disclaimer')} <a href="${cc}" rel="license noopener" target="_blank">${licenses[0]}</a></p></div>`;
  }
  const links = licenses.length === uris.length
    ? licenses.map((l, i) => link(uris[i], l))
    : [...licenses, ...uris.map((u) => link(u, u))];
  return html`<div class="field license"><h3>${t('ng:item.page.license.title')}</h3><p>${links.map((l, i) => html`${i ? ', ' : ''}${l}`)}</p></div>`;
}

function section(ctx, data, s) {
  const { item } = data;
  const { t } = ctx;
  switch (s.kind) {
    case 'thumbnail':
      return ctx.c.thumbnail(item, { width: 200, placeholder: false });
    case 'files':
      return item.withdrawn ? '' : fileList(ctx, data.files);
    case 'date':
      return ctx.c.field(t(s.label ?? 'ng:item.page.date'), metaAll(item, 'dc.date.issued')
        .map((v) => ({ href: LINKS.date(v), label: v })), { field: 'dc.date.issued' });
    case 'authors':
      return authors(ctx, data, s);
    case 'related':
      return relatedList(ctx, data, s);
    case 'collections':
      return data.collections.length
        ? ctx.c.field(t('ng:item.page.collections'), data.collections.map((c) => ({ href: `/collections/${c.uuid}`, label: c.name })))
        : '';
    case 'uri': {
      // HANDLE_INTERNAL_ONLY: the item's handle addresses are not shown (src/core/handles.mjs)
      const hide = handlesInternal(ctx.config) && s.fields.includes('dc.identifier.uri');
      const values = valuesOf(item, s.fields, ctx.lang).filter((v) => !(hide && handleOf(v)));
      return values.length
        ? ctx.c.field(t(s.label), values.map((v) => (/^https?:\/\//.test(v) ? { href: v, label: v } : v)), { field: s.fields[0] })
        : '';
    }
    case 'license':
      return license(ctx, item);
    case 'alternative-titles':
      return alternativeTitles(ctx, item);
    case 'orcid': {
      const orcid = meta(item, 'person.identifier.orcid');
      return orcid
        ? ctx.c.field(t('ng:person.page.orcid'), [{ href: `https://orcid.org/${orcid.replace(/^https?:\/\/orcid\.org\//, '')}`, label: orcid }])
        : '';
    }
    case 'slot':
      return ctx.slot(s.name, data);
    case 'extended-files':
      return data.extendedFiles ? extendedFileSection(ctx, data.extendedFiles) : '';
    case 'full-link':
      return html`<p><a class="button secondary" href="${dsoUrl(item)}/full">${t('ng:item.page.link.full')}</a></p>`;
    default: {
      const values = valuesOf(item, s.fields, ctx.lang);
      if (!values.length) {
        return '';
      }
      if (s.long) {
        // long texts (abstracts) in their own language when it is not the page's (WCAG 3.1.2)
        const shown = s.fields.flatMap((f) => valuesIn(item.metadata?.[f], ctx.lang)
          .filter((v) => v.value).map((v) => ({ text: v.value, lang: otherLanguage(itemValueLanguage(item, f, v), ctx.lang) })));
        const langAttr = (v) => (v.lang ? html` lang="${v.lang}"` : '');
        if (s.markdown && markdownEnabled(ctx.config)) {
          return html`<div class="field long"><h3>${t(s.label)}</h3>${shown.map((v) => html`<div class="markdown cms"${langAttr(v)}>${raw(renderMarkdown(v.text))}</div>`)}</div>`;
        }
        return html`<div class="field long"><h3>${t(s.label)}</h3>${shown.map((v) => html`<p${langAttr(v)}>${v.text}</p>`)}</div>`;
      }
      const link = typeof s.link === 'function' ? s.link : LINKS[s.link];
      return ctx.c.field(t(s.label), link ? values.map((v) => ({ href: link(v), label: v })) : values, { field: s.fields[0] });
    }
  }
}

function titlePrefix(ctx, data) {
  const key = data.type.prefix ?? ENTITY_PREFIX[data.item.entityType];
  return key ? ctx.t(key) : '';
}

function heading(ctx, data) {
  const prefix = titlePrefix(ctx, data);
  // a space after the prefix, as Angular's inline block ("Dataset" has no trailing space)
  // the original title in its own language when that is not the page's (WCAG 3.1.2)
  const lang = otherLanguage(itemValueLanguage(data.item, 'dc.title', data.item.metadata?.['dc.title']?.[0]), ctx.lang);
  const title = data.type.title(data.item);
  return html`<h1>${prefix ? html`<span class="title-prefix">${prefix}</span> ` : ''}${lang ? html`<span lang="${lang}">${title}</span>` : title}</h1>`;
}

function alerts(ctx, data) {
  const { item } = data;
  const { t } = ctx;
  const out = [];
  if (item.withdrawn) {
    out.push(html`<p class="notice">${t('ng:item.alerts.withdrawn')}</p>`);
  } else if (item.discoverable === false) {
    out.push(html`<p class="notice">${t('ng:item.alerts.private')}</p>`);
  }
  const latest = data.versions[0]?._embedded?.item;
  if (data.version && latest && latest.uuid !== item.uuid) {
    const text = t('ng:item.version.notice', { destination: '__LATEST__' });
    out.push(html`<p class="notice">${raw(String(html`${text}`).replace(/&lt;a href=&#39;__LATEST__&#39;&gt;(.*?)&lt;\/a&gt;/,
      (_, label) => `<a href="${dsoUrl(latest)}">${label}</a>`))}</p>`);
  }
  return out;
}

function versionHistory(ctx, data) {
  if (data.versions.length < 2) {
    return '';
  }
  const { t } = ctx;
  return html`<section class="versions"><h2>${t('ng:item.version.history.head')}</h2>
<table class="meta"><thead><tr><th>${t('ng:item.version.history.table.version')}</th><th>${t('ng:item.version.history.table.item')}</th>
<th>${t('ng:item.version.history.table.date')}</th><th>${t('ng:item.version.history.table.summary')}</th></tr></thead>
<tbody>${data.versions.map((v) => {
    const it = v._embedded?.item;
    const current = it?.uuid === data.item.uuid;
    return html`<tr${current ? html` class="current"` : ''}><td>${v.version}${current ? ' *' : ''}</td>
<td>${it ? html`<a href="${dsoUrl(it)}">${meta(it, 'dc.title') || it.name}</a>` : ''}</td>
<td>${(v.created ?? '').slice(0, 10)}</td><td>${v.summary ?? ''}</td></tr>`;
  })}</tbody></table></section>`;
}

export default {
  name: 'item',
  setup(app) {
    useAngularMessages(app);
    app.messages(messages);
    app.style(new URL('./item.css', import.meta.url));

    const types = new Map();
    /** Defines or extends (merges) the configuration of an entity type. */
    app.entityType = (label, config) => {
      types.set(label, { ...(types.get(label) ?? DEFAULT_TYPE), ...config });
    };
    app.entityTypeConfig = (label) => types.get(label) ?? DEFAULT_TYPE;

    app.component('itemPage', (ctx, data) => {
      const { item, type } = data;
      const entity = item.entityType && item.entityType !== 'none' ? item.entityType : null;
      return html`${breadcrumbs(ctx, item, [{ label: type.title(item) }])}
<article class="item-page${entity ? ` entity-${entity.toLowerCase()}` : ''}">
${alerts(ctx, data)}
${ctx.slot('item.top', data)}
${ctx.c.titleRow(heading(ctx, data), 'item.actions', data)}
<div class="side-main">
  <aside>
    ${type.side.map((s) => section(ctx, data, s))}
    ${ctx.slot('item.sidebar', data)}
  </aside>
  <div>
    ${type.main.map((s) => section(ctx, data, s))}
    ${ctx.slot('item.main', data)}
  </div>
</div>
${(type.bottom ?? []).map((s) => section(ctx, data, s))}
${versionHistory(ctx, data)}
${data.tabs ?? ''}
${ctx.slot('item.after', data)}
</article>`;
    });

    app.component('itemFullPage', (ctx, data) => {
      const { item, type } = data;
      const { t } = ctx;
      const shown = handlesInternal(ctx.config) ? visibleMetadata(item) : item.metadata;
      const rows = Object.entries(shown).flatMap(([field, values]) => values.map((v) => html`<tr>
<td class="field-name">${field}</td><td>${ctx.c.metadataValue(field, v.value)}</td><td>${v.language ?? ''}</td></tr>`));
      const bundles = Object.entries(data.bundles).filter(([name, files]) => files.length && name !== 'THUMBNAIL' && name !== 'TEXT');
      const bundleLabel = (name) => (name === 'ORIGINAL' ? t('ng:item.page.filesection.original.bundle')
        : name === 'LICENSE' ? t('ng:item.page.filesection.license.bundle') : name);
      return html`${breadcrumbs(ctx, item, [{ href: dsoUrl(item), label: type.title(item) }])}
<article class="item-page full">
${alerts(ctx, data)}
${ctx.c.titleRow(heading(ctx, data), 'item.actions', data)}
<p><a class="button secondary" href="${dsoUrl(item)}">${t('ng:item.page.link.simple')}</a></p>
<table class="meta full-meta"><tbody>${rows}</tbody></table>
${item.withdrawn ? '' : bundles.map(([name, files]) => html`<section class="bundle"><h2>${bundleLabel(name)}</h2>
${files.map((f) => html`<div class="file-row">
  <dl><dt>${t('ng:item.page.filesection.name')}</dt><dd>${f.name}</dd>
  <dt>${t('ng:item.page.filesection.size')}</dt><dd>${formatSize(f.size, ctx.lang)}</dd>
  <dt>${t('ng:item.page.filesection.format')}</dt><dd>${f.format || f.mimetype}</dd>
  ${f.description ? html`<dt>${t('ng:item.page.filesection.description')}</dt><dd>${f.description}</dd>` : ''}</dl>
  <a class="button secondary" href="/bitstreams/${f.uuid}/download">${t('ng:item.page.filesection.download')}</a>
</div>`)}</section>`)}
${data.collections.length ? ctx.c.field(t('ng:item.page.collections'), data.collections.map((c) => ({ href: `/collections/${c.uuid}`, label: c.name }))) : ''}
${versionHistory(ctx, data)}
${ctx.slot('item.full', data)}
</article>`;
    });

    async function itemRoute(ctx, full) {
      // the COAR Notify inbox links go with the signposting links (ItemPageComponent.initPageLinks)
      const [data, inbox] = await Promise.all([loadItem(ctx, ctx.params.id, { full }), inboxLinks(ctx)]);
      const { item } = data;
      // canonical URL: entity items live under /entities/<type>/
      const canonical = dsoUrl(item) + (full ? '/full' : '');
      if (ctx.url.pathname.replace(/\/$/, '') !== canonical) {
        return { redirect: canonical + ctx.url.search, status: 301 };
      }
      if (!full && data.type.tabs?.length && ctx.app.relatedSearch) {
        data.tabs = await ctx.app.relatedSearch(ctx, item, data.type.tabs);
      }
      const sp = signposting(handlesInternal(ctx.config)
        ? signpostingWithoutHandles(data.signposting, item, `${siteOrigin(ctx)}${dsoUrl(item)}`)
        : data.signposting);
      const link = joinLinks(sp.header, inbox.header);
      await ctx.app.runHooks('item.loaded', ctx, data);
      return {
        title: data.type.title(item),
        head: html`${citationTags(ctx, item, data.files)}${sp.head}${inbox.head}`,
        headers: link ? { Link: link } : {},
        body: full ? ctx.c.itemFullPage(data) : ctx.c.itemPage(data),
        bodyClass: 'page-item',
        item,
      };
    }

    app.route('/items/:id', (ctx) => itemRoute(ctx, false));
    app.route('/items/:id/full', (ctx) => itemRoute(ctx, true));
    app.route('/entities/:type/:id', (ctx) => itemRoute(ctx, false));
    app.route('/entities/:type/:id/full', (ctx) => itemRoute(ctx, true));

    // /items/version/<version id>: the item of that version
    app.route('/items/version/:id', async (ctx) => {
      const found = await ctx.api.get(`/api/versioning/versions/${encodeURIComponent(ctx.params.id)}?embed=item`);
      const it = found.ok ? found.body?._embedded?.item : null;
      if (!it) {
        ctx.fail(404);
      }
      return { redirect: dsoUrl(it), status: 302 };
    });

    // lookups: /handle/<prefix>/<suffix>, /id/handle/<prefix>/<suffix>,
    // /id/uuid/<uuid>, /id/<prefix>/<suffix> (legacy handle)
    const lookup = async (ctx, kind, id) => {
      let dso = null;
      if (kind === 'uuid') {
        dso = await findByUuid(ctx, id);
      } else {
        const r = await ctx.api.get(`/api/pid/find?id=${encodeURIComponent(id)}`);
        dso = r.ok ? r.body : null;
      }
      if (!dso?.uuid) {
        return {
          status: 404, cacheable: false, title: ctx.t('ng:error.identifier'),
          body: html`<div class="error-page"><h1>${ctx.t('ng:error.identifier')}</h1>
${handlesInternal(ctx.config) && kind === 'handle' ? '' : html`<h2><small><em>${kind}: ${id}</em></small></h2>`}<p><a class="button" href="/">${ctx.t('ng:404.link.home-page')}</a></p></div>`,
        };
      }
      return { redirect: dsoUrl(dso), status: 301 };
    };
    app.route(/^\/handle\/([^/]+)\/(.+?)\/?$/, (ctx) => lookup(ctx, 'handle', `${ctx.params[0]}/${ctx.params[1]}`));
    app.route(/^\/id\/(.+?)\/?$/, (ctx) => {
      const [first, ...rest] = ctx.params[0].split('/');
      if (first === 'uuid') {
        return lookup(ctx, 'uuid', rest.join('/'));
      }
      return lookup(ctx, 'handle', first === 'handle' ? rest.join('/') : ctx.params[0]);
    });
  },
};
