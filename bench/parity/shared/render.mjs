// HTML rendering shared by the server (SSR) and the browser (CSR): plain
// functions returning strings, no framework.

import { meta, metaAll } from './api.mjs';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapes text for HTML content and attribute values. */
export function e(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function size(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function itemUrl(item) {
  const type = meta(item, 'dspace.entity.type');
  return type ? `/entities/${e(type.toLowerCase())}/${e(item.uuid)}` : `/items/${e(item.uuid)}`;
}

function header(app) {
  const browses = app.browses.map((b) =>
    `<li><a href="/browse/${e(b.id)}">${e(b.id)}</a></li>`).join('');
  return `<header class="top">
  <a class="logo" href="/home">DSpace <small>lite</small></a>
  <nav>
    <a href="/community-list">Communities &amp; Collections</a>
    <details><summary>All of DSpace</summary><ul>${browses}</ul></details>
    ${app.can.canViewUsageStatistics ? '<a href="/statistics">Statistics</a>' : ''}
  </nav>
  <a class="login" href="/login">Log In</a>
</header>`;
}

/** The whole page around a body: { title, html } (the contents of #app). */
export function page(app, title, body) {
  return {
    title: title ? `${title} · DSpace` : 'DSpace',
    html: `${header(app)}<main>${body}</main>
<footer>${e(meta(app.site, 'dc.title') || 'DSpace')} · dspace-ungular-frontend</footer>`,
  };
}

export function homePage(data) {
  const recent = data.recent.map((item) => {
    const thumb = item._embedded?.thumbnail?._links?.content?.href;
    return `<li>${thumb ? `<img src="${e(thumb)}" alt="" width="60" loading="lazy">` : ''}
      <a href="${itemUrl(item)}">${e(meta(item, 'dc.title'))}</a>
      <span class="sub">${e(metaAll(item, 'dc.contributor.author').slice(0, 3).join('; '))}</span></li>`;
  }).join('');
  const communities = data.communities.map((c) =>
    `<li><a href="/communities/${e(c.uuid)}">${e(c.name)}</a></li>`).join('');
  return page(data.app, 'Home', `
  <form class="search" action="/search"><input name="query" placeholder="Search the repository"><button>Search</button></form>
  <h2>Communities in DSpace</h2><ul>${communities}</ul>
  <h2>Recent Submissions</h2><ul class="recent">${recent}</ul>`);
}

export function itemPage(data) {
  if (data.status !== 200) {
    return page(data.app, 'Not found', `<h1>Item not found (${e(data.status)})</h1>`);
  }
  const { item, files } = data;
  const thumb = item._embedded?.thumbnail?._links?.content?.href;
  const collection = item._embedded?.owningCollection;
  const crumbs = [];
  for (let c = collection?._embedded?.parentCommunity; c; c = c._embedded?.parentCommunity) {
    crumbs.unshift(`<a href="/communities/${e(c.uuid)}">${e(c.name)}</a>`);
  }
  if (collection) {
    crumbs.push(`<a href="/collections/${e(collection.uuid)}">${e(collection.name)}</a>`);
  }
  const field = (label, values, link) => values.length
    ? `<h3>${label}</h3>${values.map((v) => `<div>${link ? `<a href="${link(v)}">${e(v)}</a>` : e(v)}</div>`).join('')}`
    : '';
  const fileList = files.map((f) =>
    `<div><a href="${e(f._links.content.href)}">${e(f.name)}</a> (${size(f.sizeBytes)})</div>`).join('');
  return page(data.app, meta(item, 'dc.title'), `
  <nav class="crumbs"><a href="/home">Home</a> › ${crumbs.join(' › ')}</nav>
  <h1>${e(meta(item, 'dc.title'))}</h1>
  <div class="cols">
    <aside>
      ${thumb ? `<img src="${e(thumb)}" alt="" width="125">` : ''}
      ${fileList ? `<h3>Files</h3>${fileList}` : ''}
      ${field('Date', metaAll(item, 'dc.date.issued'))}
      ${field('Authors', metaAll(item, 'dc.contributor.author'),
        (v) => `/browse/author?value=${encodeURIComponent(v)}`)}
      ${field('Publisher', metaAll(item, 'dc.publisher'))}
      ${field('DOI', metaAll(item, 'dc.identifier.doi'))}
    </aside>
    <section>
      ${field('Abstract', metaAll(item, 'dc.description.abstract'))}
      ${field('Keywords', metaAll(item, 'dc.subject'))}
      ${field('Citation', metaAll(item, 'dc.identifier.citation'))}
      ${field('URI', metaAll(item, 'dc.identifier.uri'), (v) => e(v))}
      ${field('Collections', collection ? [collection.name] : [])}
    </section>
  </div>`);
}
