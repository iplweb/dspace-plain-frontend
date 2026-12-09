// Walks a running plain site (GET only) and runs the XSS detector on every
// HTML answer: links found on pages (<a>, <area>, <link rel=next|prev|alternate>,
// <iframe>, any quoting), live-search fragments, and every GET form on a page
// again with a payload in each field in turn, the others as the page fills
// them in, then in all at once (reflected XSS). Addresses are grouped by
// pattern (/items/<uuid> -> /items/:id, the names of the query parameters)
// and only a few of each are visited, so a big repository is sampled, not
// read whole: a clean run means "nothing found on the pages visited", and
// what runs only in a browser (scripts changing the page) is not seen here.

import { findXss, payload, tokenize } from './xss.mjs';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// never visited: files, logout, and anything that looks like it changes data
const SKIP = /\/(logout|download|content)(\/|$|\?)|\.(css|js|mjs|png|jpe?g|gif|ico|woff2?|pdf|json|txt|map)(\?|$)|\/(delete|withdraw|reinstate|private|public|toggle|reset|claim|register-doi)(\/|$|\?)/i;
// reflected payloads: numbers from here up, so they do not clash with the proxy's
export const REFLECTED_BASE = 900000;
// fields of one form tried one by one (more are rare: admin filters)
const MAX_FORM_FIELDS = 40;

/** "200: 12, 404: 1": how many answers had each status (Object.groupBy needs Node 21). */
export function statusCounts(pages) {
  const counts = new Map();
  for (const p of pages) {
    counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}: ${v}`).join(', ');
}

export function pattern(path) {
  const url = new URL(path, 'http://x');
  const names = [...new Set(url.searchParams.keys())].sort().join(',');
  const p = url.pathname.replace(UUID, ':id').replace(/\/\d+(\/\d+)?(?=\/|$)/g, '/:n');
  return names ? `${p}?${names}` : p;
}

/**
 * Addresses to follow (<a>, <area>, <link rel=next|prev|alternate>, <iframe>)
 * and GET forms with their fields and the values the page gives them, read
 * with the detector's tokenizer (any quoting, entities decoded).
 */
export function links(source) {
  const hrefs = [];
  const forms = [];
  let form = null;
  let select = null;
  const attr = (token, name) => token.attrs.find((a) => a.name === name)?.value;
  for (const token of tokenize(source)) {
    if (token.type === 'end') {
      if (token.name === 'form' && form) {
        forms.push(form);
        form = null;
      } else if (token.name === 'select') {
        select = null;
      }
      continue;
    }
    if (token.type === 'raw') {
      if (token.name === 'textarea' && form) {
        const name = attr(token, 'name');
        if (name && !form.fields.has(name)) {
          form.fields.set(name, token.text);
        }
      }
      continue;
    }
    const { name } = token;
    if ((name === 'a' || name === 'area') && attr(token, 'href') !== undefined) {
      hrefs.push(attr(token, 'href'));
    } else if (name === 'link' && /\b(next|prev|alternate)\b/i.test(attr(token, 'rel') ?? '') && attr(token, 'href')) {
      hrefs.push(attr(token, 'href'));
    } else if (name === 'iframe' && attr(token, 'src')) {
      hrefs.push(attr(token, 'src'));
    } else if (name === 'form') {
      if (form) {
        forms.push(form); // a form not closed before the next one
      }
      form = (attr(token, 'method') ?? 'get').toLowerCase() === 'post' ? null : { action: attr(token, 'action') ?? '', fields: new Map() };
    } else if (form && (name === 'input' || name === 'select' || name === 'button')) {
      const field = attr(token, 'name');
      const type = (attr(token, 'type') ?? '').toLowerCase();
      if (!field || ['submit', 'image', 'reset', 'file'].includes(type) || name === 'button') {
        continue;
      }
      if (name === 'select') {
        select = { field, first: true };
        if (!form.fields.has(field)) {
          form.fields.set(field, '');
        }
      } else if (!form.fields.has(field) && (!['checkbox', 'radio'].includes(type) || attr(token, 'checked') !== undefined)) {
        form.fields.set(field, attr(token, 'value') ?? (type === 'checkbox' ? 'on' : ''));
      } else if (!form.fields.has(field)) {
        form.fields.set(field, null); // an unchecked box: not sent unless changed
      }
    } else if (form && name === 'option' && select) {
      const value = attr(token, 'value') ?? '';
      if (select.first || attr(token, 'selected') !== undefined) {
        form.fields.set(select.field, value);
        select.first = false;
      }
    }
  }
  if (form) {
    forms.push(form);
  }
  return { hrefs, forms };
}

/**
 * crawl({ base, seeds, cookie, maxPages, perPattern, concurrency, reflect })
 * -> { pages: [{ url, status, type, findings }], reflected: Map(n -> { url, field }) }
 */
export async function crawl({
  base, seeds, cookie = '', maxPages = 200, perPattern = 3, concurrency = 4, reflect = true, headers = {},
}) {
  const origin = new URL(base).origin;
  const queue = [];
  const seen = new Set();
  const perPatternCount = new Map();
  const perPathCount = new Map();
  const perPath = perPattern * 4; // one path with many query variants (search) must not eat the budget
  const pages = [];
  const reflected = new Map();
  let nextReflected = REFLECTED_BASE;
  const reflectedForms = new Set();

  const enqueue = (href, from, extra = {}) => {
    let url;
    try {
      url = new URL(href, from ?? base);
    } catch (error) {
      if (error instanceof TypeError) {
        return; // not an address
      }
      throw error;
    }
    if (url.origin !== origin || SKIP.test(url.pathname + url.search)) {
      return;
    }
    url.hash = '';
    const path = url.pathname + url.search;
    const key = `${path}|${extra.fragment ?? ''}`;
    if (seen.has(key)) {
      return;
    }
    const p = `${pattern(path)}${extra.fragment ? ` [${extra.fragment.split(':')[0]}]` : ''}${extra.reflected ? ' [reflected]' : ''}`;
    const pathPattern = pattern(url.pathname);
    const count = perPatternCount.get(p) ?? 0;
    const pathCount = perPathCount.get(pathPattern) ?? 0;
    if (!extra.force && (count >= perPattern || pathCount >= perPath)) {
      return;
    }
    perPatternCount.set(p, count + 1);
    perPathCount.set(pathPattern, pathCount + 1);
    seen.add(key);
    // first reflected payloads and fragments (few, the page limit must not cut them off),
    // then kinds of page not seen yet, then more of the same
    const priority = extra.reflected || extra.fragment ? 0 : pathCount === 0 ? 1 : 2;
    queue.push({ path, priority, ...extra });
  };

  const reflectForm = (form, page) => {
    const action = new URL(form.action || page, base);
    const names = [...form.fields.keys()];
    // one form = its address and its fields (the same address can take different forms)
    const key = `${pattern(action.pathname)}|${[...names].sort().join(',')}`;
    if (!reflect || reflectedForms.has(key) || action.origin !== origin || !names.length) {
      return;
    }
    reflectedForms.add(key);
    // the form as the page fills it in: a payload in one field, the others valid
    // (a value that fails validation could hide a later field), then all at once
    const baseline = () => {
      const params = new URLSearchParams();
      for (const [name, value] of form.fields) {
        if (value !== null) {
          params.append(name, value);
        }
      }
      return params;
    };
    const fill = (params, name) => {
      const n = nextReflected++;
      reflected.set(n, { url: action.pathname, field: name });
      params.set(name, payload(n));
    };
    for (const name of names.slice(0, MAX_FORM_FIELDS)) {
      const params = baseline();
      fill(params, name);
      enqueue(`${action.pathname}?${params}`, base, { reflected: true, force: true });
    }
    const all = baseline();
    for (const name of names.slice(0, MAX_FORM_FIELDS)) {
      fill(all, name);
    }
    enqueue(`${action.pathname}?${all}`, base, { reflected: true, force: true });
  };

  for (const seed of seeds) {
    enqueue(seed, base, { force: true });
  }

  const visit = async (job) => {
    const response = await fetch(base + job.path, {
      redirect: 'manual',
      headers: {
        'Accept-Language': 'en', ...(cookie ? { Cookie: cookie } : {}),
        ...(job.fragment ? { 'X-Plain-Fragment': '1' } : {}), ...headers,
      },
      signal: AbortSignal.timeout(60000),
    });
    const type = response.headers.get('content-type') ?? '';
    const text = await response.text();
    const page = { url: job.path + (job.fragment ? ` [${job.fragment}]` : ''), status: response.status, type, findings: [] };
    pages.push(page);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location && !job.fragment) {
        enqueue(location, base + job.path);
      }
      return;
    }
    // only what a browser renders as a document: HTML, SVG, XML, or no type (it may sniff);
    // files sent as attachments are downloaded, not shown
    const attachment = /^\s*attachment/i.test(response.headers.get('content-disposition') ?? '');
    if (!attachment && (!type || /html|svg|xml/i.test(type))) {
      page.findings = findXss(text);
    }
    if (!/html/.test(type) || job.fragment) {
      return;
    }
    const { hrefs, forms } = links(text);
    for (const href of hrefs) {
      enqueue(href, base + job.path);
    }
    for (const form of forms) {
      reflectForm(form, job.path);
    }
    // the live search's fragments (docs/live-search.md)
    if (/data-live-facets/.test(text) && !job.reflected) {
      const sep = job.path.includes('?') ? '&' : '?';
      enqueue(`${job.path}${sep}_fragment=search`, base, { fragment: 'search' });
      const facets = /data-live-facets="([^"]*)"/.exec(text)?.[1] ?? '';
      for (const name of facets.split(/[\s,]+/).filter(Boolean).slice(0, 8)) {
        enqueue(`${job.path}${sep}_fragment=facet:${encodeURIComponent(name)}`, base, { fragment: `facet:${name}` });
      }
    }
  };

  let active = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while ((queue.length || active) && pages.length + active < maxPages) {
      if (!queue.length) {
        await new Promise((r) => setTimeout(r, 20)); // another worker may still add addresses
        continue;
      }
      let best = 0;
      for (let i = 1; i < queue.length; i += 1) {
        if (queue[i].priority < queue[best].priority) {
          best = i;
        }
      }
      const [job] = queue.splice(best, 1);
      active += 1;
      try {
        await visit(job);
      } catch (error) {
        if (!(error instanceof TypeError || error.name === 'TimeoutError')) {
          throw error;
        }
        pages.push({ url: job.path, status: 0, type: '', findings: [], error: error.message });
      } finally {
        active -= 1;
      }
    }
  });
  await Promise.all(workers);
  return { pages, reflected };
}
