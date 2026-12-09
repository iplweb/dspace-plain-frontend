// A proxy in front of a DSpace REST API that "poisons" its answers: every
// piece of data a user or administrator can type in (metadata values, names
// of items, collections, communities, files, people and groups, file
// descriptions, browse and facet values, search highlights, labels, alert
// messages) is replaced with an XSS payload from ./xss.mjs, numbered so a
// finding says where the data came from. Identifiers, links, types, dates,
// numbers and fixed names (bundles, facets, browse indexes, configuration)
// stay as they are, so pages still work. It only reads: requests go to
// DSpace unchanged, apart from addresses.
//
//   const proxy = await poisonProxy('http://localhost:8080/server');
//   ... use proxy.rest as the frontend's REST address ...
//   proxy.registry.get(n) -> { where, original }

import http from 'node:http';

import { Registry } from './xss.mjs';

// objects whose "name" is data (DSpace's "type" values)
const NAMED_TYPES = new Set(['item', 'community', 'collection', 'bitstream', 'eperson', 'group', 'workspaceitem',
  'workflowitem', 'person', 'orgunit', 'project', 'publication', 'journal', 'journalissue', 'journalvolume',
  'version', 'researcherprofile', 'subscription', 'process', 'ldnmessage', 'qualityassurancetopic', 'qualityassuranceevent',
  'suggestiontarget', 'suggestion']);
// keys that are always data
const DATA_KEYS = new Set(['label', 'display', 'leftwardValue', 'rightwardValue', 'message', 'shortDescription',
  'summary', 'title', 'firstname', 'lastname']);
// metadata fields that steer the program, not text people read
const FIXED_FIELDS = /^(dspace\.entity\.type|relationship\.type|dspace\.iiif\.enabled|iiif\.|dc\.date\.|dc\.identifier\.other$|cris\.)/;
const NOT_TEXT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+([./]\d+)*|\d{4}(-\d\d(-\d\d)?)?(T[\d:.]+Z?)?|true|false|virtual::\d+|will be (generated|referenced)::.*)$/i;
const SKIP_UNDER = new Set(['_links', 'authorizations', 'features', 'sortOptions', 'sidebarFacets', 'searchFilters',
  'browses', 'submissiondefinitions', 'submissionforms', 'submissionuploads', 'submissionsections', 'metadatafields',
  'metadataschemas', 'bitstreamformats', 'format', 'externalsources', 'authentications', 'properties', 'vocabularies',
  'workflowactions', 'workflowdefinitions', 'workflowsteps', 'scripts', 'relationshiptypes', 'entitytypes', 'accessConditionOptions']);

/** Poisons the data in one REST answer (in place); "where" names its endpoint. */
export function poisonJson(body, registry, where, rewrite = (s) => s) {
  const walk = (node, path, parent, key, ctx) => {
    if (typeof node === 'string') {
      return rewrite(node);
    }
    if (Array.isArray(node)) {
      return node.map((v, i) => walk(v, path, node, i, ctx));
    }
    if (!node || typeof node !== 'object') {
      return node;
    }
    const type = typeof node.type === 'string' ? node.type.toLowerCase() : ctx.type;
    for (const [k, v] of Object.entries(node)) {
      if (SKIP_UNDER.has(k)) {
        if (k !== '_links') {
          registry.skip(`${where} ${k}`);
        }
        node[k] = k === '_links' ? walk(v, `${path}.${k}`, node, k, { ...ctx, skip: true }) : v;
        continue;
      }
      const here = `${path}.${k}`;
      if (k === 'metadata' && v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [field, values] of Object.entries(v)) {
          if (!Array.isArray(values)) {
            continue;
          }
          for (const entry of values) {
            if (FIXED_FIELDS.test(field)) {
              registry.skip(`${where} metadata ${field}`);
            } else if (typeof entry?.value === 'string' && !ctx.skip && !NOT_TEXT.test(entry.value.trim()) && entry.value) {
              entry.value = registry.poison(`${where} ${type ?? ''} metadata ${field}`, entry.value);
            }
          }
        }
        continue;
      }
      if (typeof v === 'string') {
        let poison = false;
        if (!ctx.skip && v && !NOT_TEXT.test(v.trim())) {
          poison = DATA_KEYS.has(k)
            || (k === 'name' && NAMED_TYPES.has(type))
            || (k === 'description' && type === 'bitstream')
            || (k === 'value' && (type === 'browseentry' || type === 'discover' || ctx.highlight))
            || ctx.highlight;
        }
        node[k] = poison ? registry.poison(`${where} ${type ?? ''} ${k}`, v) : rewrite(v);
        continue;
      }
      if (ctx.highlight && Array.isArray(v)) {
        node[k] = v.map((s) => (typeof s === 'string' && s ? registry.poison(`${where} highlight ${k}`, s) : s));
        continue;
      }
      node[k] = walk(v, here, node, k, k === 'hitHighlights' ? { ...ctx, type, highlight: true } : { ...ctx, type });
    }
    return node;
  };
  return walk(body, '', null, null, {});
}

/** An endpoint as a pattern: /api/core/items/<uuid> -> /api/core/items/:id */
export const endpointPattern = (pathname) => pathname
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
  .replace(/\/\d+(?=\/|$)/g, '/:n');

// with readOnly, the only writes let through (logging in and out change nothing in the repository)
const ALLOWED_WRITES = /^(POST|DELETE) \/api\/authn\/(login|logout)$|^POST \/api\/security\/csrf$/;

export async function poisonProxy(target, { registry = new Registry(), readOnly = true } = {}) {
  const upstream = new URL(target.replace(/\/$/, ''));
  let base = '';
  const rewrite = (s) => (s.startsWith(upstream.href) ? base + s.slice(upstream.href.length) : s);
  const stats = { requests: 0, poisoned: 0, errors: 0, refused: [] };
  const server = http.createServer(async (req, res) => {
    stats.requests += 1;
    const chunks = [];
    for await (const c of req) {
      chunks.push(c);
    }
    const url = new URL(req.url, upstream.origin);
    const route = `${req.method} ${url.pathname.slice(upstream.pathname.length)}`;
    if (readOnly && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !ALLOWED_WRITES.test(route)) {
      stats.refused.push(route);
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 403, message: 'poison proxy: read only' }));
      return;
    }
    const headers = { ...req.headers, host: upstream.host, 'accept-encoding': 'identity' };
    delete headers.connection;
    let answer;
    try {
      answer = await fetch(new URL(url.pathname + url.search, upstream.origin), {
        method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, redirect: 'manual',
      });
    } catch (error) {
      stats.errors += 1;
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end(`poison proxy: ${error.message}`);
      return;
    }
    const out = {};
    for (const [k, v] of answer.headers) {
      if (!['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'set-cookie'].includes(k)) {
        out[k] = k === 'location' || k === 'link' ? v.replaceAll(upstream.href, base) : v;
      }
    }
    const cookies = answer.headers.getSetCookie?.() ?? [];
    if (cookies.length) {
      out['set-cookie'] = cookies;
    }
    const type = answer.headers.get('content-type') ?? '';
    const body = Buffer.from(await answer.arrayBuffer());
    if (/json/.test(type) && body.length) {
      let data;
      try {
        data = JSON.parse(body.toString('utf8'));
      } catch (error) {
        if (!(error instanceof SyntaxError)) {
          throw error;
        }
        data = undefined; // not JSON after all: pass it on as it is
      }
      if (data !== undefined) {
        stats.poisoned += 1;
        const text = JSON.stringify(poisonJson(data, registry, `${req.method} ${endpointPattern(url.pathname)}`, rewrite));
        res.writeHead(answer.status, out);
        res.end(text);
        return;
      }
    }
    res.writeHead(answer.status, out);
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}${upstream.pathname}`;
  return {
    rest: base,
    registry,
    stats,
    close: () => new Promise((r) => {
      server.closeAllConnections?.();
      server.close(r);
    }),
  };
}
