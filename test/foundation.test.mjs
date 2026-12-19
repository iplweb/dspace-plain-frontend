// The logged-in foundation: streamed multipart both ways, the REST write
// layer (bodies, CSRF rotation, uploads, impersonation header), body parsing
// and its limits in the server, authorization-driven menus, the forms kit.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { DSpaceError, createApi, encodeBody } from '../src/core/api.mjs';
import { createApp } from '../src/core/app.mjs';
import { html } from '../src/core/html.mjs';
import { MultipartError, boundaryOf, encodeMultipart, parseMultipart } from '../src/core/multipart.mjs';
import { createServer } from '../src/core/server.mjs';
import { confirmed, listParams, validate } from '../src/ui/forms.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
before(async () => {
  dspace = await fakeDSpace();
});
after(() => dspace.close());

const BOUNDARY = 'XyZ';
function multipartBody(parts) {
  let out = '';
  for (const p of parts) {
    out += `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${p.name}"`;
    if (p.filename !== undefined) {
      out += `; filename="${p.filename}"\r\nContent-Type: ${p.type ?? 'application/octet-stream'}`;
    }
    out += `\r\n\r\n${p.value}\r\n`;
  }
  return Buffer.from(`preamble\r\n${out}--${BOUNDARY}--\r\nepilogue`);
}

async function* chunked(buffer, size) {
  for (let i = 0; i < buffer.length; i += size) {
    yield buffer.subarray(i, i + size);
  }
}

async function collect(parts, { read = true } = {}) {
  const out = [];
  for await (const part of parts) {
    if (part.filename !== undefined) {
      if (!read) {
        out.push({ name: part.name, filename: part.filename, skipped: true });
        continue;
      }
      const chunks = [];
      for await (const c of part.stream) {
        chunks.push(c);
      }
      out.push({ name: part.name, filename: part.filename, type: part.type, value: Buffer.concat(chunks).toString('latin1') });
    } else {
      out.push({ name: part.name, value: part.value });
    }
  }
  return out;
}

test('multipart: fields and files survive any chunking, unread files are skipped', async () => {
  // almost a delimiter, twice (a real one never occurs inside a part)
  const fileData = `${'a'.repeat(300)}\r\n-XyZ\r\n--Xy\r\n${'b'.repeat(50)}`;
  const body = multipartBody([
    { name: '_token', value: 'tok' },
    { name: 'title', value: 'Zażółć gęślą jaźń' },
    { name: 'file', filename: 'C:\\Users\\x\\report.pdf', type: 'application/pdf', value: fileData },
    { name: 'after', value: 'yes' },
  ]);
  const type = `multipart/form-data; boundary=${BOUNDARY}`;
  for (const size of [1, 2, 3, 7, 64, 100000]) {
    const parts = await collect(parseMultipart(chunked(body, size), type));
    assert.deepEqual(parts, [
      { name: '_token', value: 'tok' },
      { name: 'title', value: 'Zażółć gęślą jaźń' },
      { name: 'file', filename: 'report.pdf', type: 'application/pdf', value: Buffer.from(fileData).toString('latin1') },
      { name: 'after', value: 'yes' },
    ], `chunk size ${size}`);
  }
  const skipped = await collect(parseMultipart(chunked(body, 5), type), { read: false });
  assert.deepEqual(skipped.map((p) => p.name), ['_token', 'title', 'file', 'after']);
  assert.equal(skipped[3].value, 'yes');
});

test('multipart: limits and malformed bodies', async () => {
  const type = `multipart/form-data; boundary=${BOUNDARY}`;
  const big = multipartBody([{ name: 'f', filename: 'x.bin', value: 'x'.repeat(5000) }]);
  await assert.rejects(collect(parseMultipart(chunked(big, 100), type, { fileBytes: 4000 })),
    (e) => e instanceof MultipartError && e.status === 413);
  await assert.rejects(collect(parseMultipart(chunked(big, 100), type, { fileBytes: 4000 }), { read: false }),
    (e) => e instanceof MultipartError && e.status === 413);
  const fields = multipartBody([{ name: 'a', value: 'x'.repeat(3000) }]);
  await assert.rejects(collect(parseMultipart(chunked(fields, 100), type, { fieldBytes: 1000 })), (e) => e.status === 413);
  const cut = multipartBody([{ name: 'a', value: 'x' }]).subarray(0, 40);
  await assert.rejects(collect(parseMultipart(chunked(cut, 10), type)), (e) => e.status === 400);
  await assert.rejects(collect(parseMultipart(chunked(cut, 10), 'text/plain')), (e) => e.status === 400);
  // a body whose boundary never comes is not read without end
  const endless = Buffer.from('x'.repeat(100000));
  await assert.rejects(collect(parseMultipart(chunked(endless, 1000), type, { preambleBytes: 5000 })),
    (e) => e instanceof MultipartError && e.status === 400);
  assert.equal(boundaryOf(`multipart/form-data; boundary=${'b'.repeat(70)}`), 'b'.repeat(70));
  assert.equal(boundaryOf(`multipart/form-data; boundary=${'b'.repeat(71)}`), null, 'RFC 2046: at most 70 characters');
});

test('multipart: encodeMultipart output parses back, streams included', async () => {
  const { body, contentType } = encodeMultipart([
    { name: 'properties', value: '{"name":"x"}', type: 'application/json' },
    { name: 'file', filename: 'a "b".txt', type: 'text/plain', stream: chunked(Buffer.from('hello world'), 3) },
  ]);
  const parts = await collect(parseMultipart(body, contentType));
  assert.deepEqual(parts, [
    { name: 'properties', value: '{"name":"x"}' },
    { name: 'file', filename: 'a %22b%22.txt', type: 'text/plain', value: 'hello world' },
  ]);
});

test('api: body kinds and their content types', () => {
  assert.deepEqual(encodeBody({ json: { a: 1 } }), { body: '{"a":1}', contentType: 'application/json', replayable: true });
  assert.equal(encodeBody({ patch: [] }).contentType, 'application/json-patch+json');
  assert.deepEqual(encodeBody({ uriList: ['http://x/1', 'http://x/2'] }).body, 'http://x/1\nhttp://x/2');
  assert.equal(encodeBody({ uriList: 'http://x/1' }).contentType, 'text/uri-list');
  assert.equal(encodeBody({ form: { a: 'b c' } }).body, 'a=b+c');
  assert.equal(encodeBody({ multipart: [] }).replayable, false);
});

test('api: writes carry the CSRF pair, follow its rotation and retry once', async () => {
  dspace.state.csrf = 'C1';
  const seen = [];
  dspace.on('PATCH /api/core/items/i1', (req, r) => {
    seen.push({ type: req.headers['content-type'], csrfOk: r.csrfOk, body: r.json(), behalf: req.headers['x-on-behalf-of'] });
    if (!r.csrfOk) {
      return { status: 403, json: { message: 'Invalid CSRF token' }, headers: { 'DSPACE-XSRF-TOKEN': dspace.state.csrf } };
    }
    return { json: { uuid: 'i1' }, headers: { 'DSPACE-XSRF-TOKEN': 'C2' } };
  });
  const csrf = { token: 'old', cookie: 'old' }; // as in a session whose token DSpace replaced
  const api = createApi({ rest: dspace.rest, csrf, onBehalfOf: 'u-2' });
  const r = await api.patch('/api/core/items/i1', [{ op: 'remove', path: '/metadata/dc.title/0' }]);
  assert.equal(r.ok, true);
  assert.deepEqual(seen.map((s) => s.csrfOk), [false, true]); // refused, rotated, sent again
  assert.equal(seen[1].type, 'application/json-patch+json');
  assert.equal(seen[1].behalf, 'u-2');
  assert.deepEqual(csrf, { token: 'C2', cookie: 'C2' }); // the holder follows DSpace
  assert.equal(api.log.length, 2);

  dspace.on('POST /api/core/collections/c1/mappedItems', (req, r) => ({
    status: 422, json: { status: 422, message: r.text.split('\n').length === 2 ? 'two uris' : 'bad' },
  }));
  dspace.state.csrf = 'C2';
  const bad = await api.uriList('POST', '/api/core/collections/c1/mappedItems', ['http://x/1', 'http://x/2']);
  assert.equal(bad.ok, false);
  assert.ok(bad.error instanceof DSpaceError);
  assert.equal(bad.error.message, 'two uris');
  assert.equal(bad.error.formMessage((k) => k), 'two uris');
  const generic = new DSpaceError(500, 'An exception has occurred', { message: 'An exception has occurred' });
  assert.equal(generic.formMessage((k) => (k === 'api.error.500' ? 'internal' : k)), 'internal');
  await assert.rejects(api.sendOrThrow('POST', '/api/core/collections/c1/mappedItems', { uriList: 'x' }), (e) => e.status === 422);
});

test('api: anonymous writes fetch a CSRF token first; uploads stream and report their own errors', async () => {
  dspace.state.csrf = 'A1';
  let received = null;
  dspace.on('POST /api/core/communities/c1/logo', async (req, r) => {
    received = { csrfOk: r.csrfOk, length: r.body.length, type: req.headers['content-type'], chunked: req.headers['transfer-encoding'] };
    const parts = await collect(parseMultipart(chunked(r.body, 1000), req.headers['content-type']));
    received.file = parts.find((p) => p.name === 'file');
    return { status: 201, json: { uuid: 'logo-1' } };
  });
  const api = createApi({ rest: `${dspace.rest}` });
  api.csrf.token = null; // fresh holder for this REST base
  const payload = Buffer.alloc(3 * 1024 * 1024, 7);
  const r = await api.upload('/api/core/communities/c1/logo', [
    { name: 'file', filename: 'logo.png', type: 'image/png', stream: chunked(payload, 65536) },
  ]);
  assert.equal(r.status, 201);
  assert.equal(received.csrfOk, true);
  assert.equal(received.chunked, 'chunked'); // streamed: no Content-Length, nothing buffered here
  assert.equal(received.file.value.length, payload.length);
  assert.equal(received.file.filename, 'logo.png');

  async function* tooBig() {
    yield Buffer.alloc(1000);
    throw new MultipartError(413, 'File too large');
  }
  await assert.rejects(api.upload('/api/core/communities/c1/logo', [{ name: 'file', filename: 'x', stream: tooBig() }]),
    (e) => e instanceof MultipartError && e.status === 413);
});

// ---- the server: body parsing, menus, forms kit ------------------------------

async function startSite(extra = {}, setup = () => {}) {
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    angularUrl: 'http://ng.example', limits: { formBytes: 4096, fileBytes: 10000 }, ...extra,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/account/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  setup(app);
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { app, server, base, close: () => server.close() };
}

async function login(base) {
  const r = await fetch(`${base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/x' }),
  });
  assert.equal(r.status, 303);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return cookie;
}

function tokenOf(page) {
  return /name="_token" value="([^"]+)"/.exec(page)?.[1];
}

test('server: forms and uploads are read with their limits, tokens and origin checks', async () => {
  dspace.state.person = structuredClone({ ...ANN, metadata: { ...ANN.metadata, 'dspace.agreements.end-user': [{ value: 'true' }] } });
  const site = await startSite({}, (app) => {
    app.route('/t/form', async (ctx) => {
      const form = await ctx.readForm();
      return { title: 'f', body: html`<p id="out">${[...form].map(([k, v]) => `${k}=${v}`).join('&')}</p>` };
    }, { methods: ['POST'] });
    app.route('/t/upload', async (ctx) => {
      const seen = [];
      for await (const part of ctx.readMultipart()) {
        if (part.filename) {
          let n = 0;
          for await (const c of part.stream) {
            n += c.length;
          }
          seen.push(`${part.name}:${part.filename}:${n}`);
        } else {
          seen.push(`${part.name}`);
        }
      }
      return { title: 'u', body: html`<p id="out">${seen.join(',')}</p>` };
    }, { methods: ['POST'] });
  });
  try {
    const cookie = await login(site.base);
    const page = await (await fetch(`${site.base}/profile`, { headers: { Cookie: cookie } })).text();
    const token = tokenOf(page);
    assert.ok(token);
    const post = (path, body, headers = {}) => fetch(`${site.base}${path}`, {
      method: 'POST', redirect: 'manual', headers: { Cookie: cookie, Origin: site.base, ...headers }, body,
    });
    const out = async (r) => /<p id="out">([^<]*)<\/p>/.exec(await r.text())?.[1];

    let r = await post('/t/form', new URLSearchParams({ _token: token, a: '1' }));
    assert.equal(await out(r), `_token=${token}&amp;a=1`);
    r = await post('/t/form', new URLSearchParams({ _token: 'wrong', a: '1' }));
    assert.equal(r.status, 403);
    // a GET of a form handler (prefetch, crawler, typed address) never reads a form
    r = await fetch(`${site.base}/t/form?_token=${token}&a=1`, { redirect: 'manual', headers: { Cookie: cookie } });
    assert.equal(r.status, 405);
    r = await fetch(`${site.base}/t/form`, { redirect: 'manual' });
    assert.equal(r.status, 405);
    r = await post('/t/form', new URLSearchParams({ _token: token }), { Origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    r = await post('/t/form', new URLSearchParams({ _token: token, a: 'x'.repeat(5000) }));
    assert.equal(r.status, 413);
    // a multipart form without files is a form too
    const fd = new FormData();
    fd.append('_token', token);
    fd.append('b', '2');
    r = await post('/t/form', fd);
    assert.equal(await out(r), `_token=${token}&amp;b=2`);

    const upload = (fields) => {
      const form = new FormData();
      for (const [k, v, name] of fields) {
        if (name) {
          form.append(k, new Blob([v]), name);
        } else {
          form.append(k, v);
        }
      }
      return post('/t/upload', form);
    };
    r = await upload([['_token', token], ['file', 'x'.repeat(2000), 'a.txt'], ['note', 'n']]);
    assert.equal(await out(r), '_token,file:a.txt:2000,note');
    r = await upload([['file', 'x', 'a.txt'], ['_token', token]]); // token after the file
    assert.equal(r.status, 403);
    r = await upload([['_token', token], ['file', 'x'.repeat(20000), 'big.bin']]);
    assert.equal(r.status, 413);
  } finally {
    site.close();
  }
});

test('menus: one feature request, Angular fallbacks, merging, groups, config and scripts', async () => {
  dspace.state.features = new Set(['administratorOf', 'canSubmit', 'isCommunityAdmin']);
  dspace.on('GET /api/config/properties/contentreport.enable', () => ({ json: { values: ['true'] } }));
  dspace.on('GET /api/config/properties/audit.enabled', () => ({ json: { values: ['false'] } }));
  dspace.on('GET /api/system/scripts/metadata-import', () => ({ json: { name: 'metadata-import' } }));
  dspace.on('GET /api/system/scripts/metadata-export', () => ({ status: 404, json: { message: 'nope' } }));
  const site = await startSite({}, (app) => {
    app.menu('admin', { id: 'processes', href: '/processes' }); // a later plugin implements it
    app.menu('admin', { id: 'mine', label: 'Mine', href: '/mine', feature: 'canManageGroups' });
  });
  try {
    const anonymous = await (await fetch(`${site.base}/login`)).text();
    assert.doesNotMatch(anonymous, /<details class="admin-sidebar"|\/_plain\/user\./); // anonymous pages: no sidebar, no user bundle
    const cookie = await login(site.base);
    const before = dspace.state.requests.length;
    const page = await (await fetch(`${site.base}/profile`, { headers: { Cookie: cookie } })).text();
    const authz = dspace.state.requests.slice(before).filter((q) => q.path.startsWith('/api/authz'));
    const siteRequests = authz.filter((q) => q.query.get('type') === 'core.sites');
    assert.equal(siteRequests.length, 1);
    assert.ok(siteRequests[0].query.getAll('feature').includes('canSeeQA'));
    const sidebar = page.slice(page.indexOf('<details class="admin-sidebar"'), page.indexOf('</nav></details>'));
    assert.match(sidebar, /href="\/select\/new-community"/);
    assert.match(sidebar, /href="\/select\/new-item"/);
    assert.doesNotMatch(sidebar, /edit_collection|\/select\/edit-collection/); // isCollectionAdmin not granted
    assert.match(sidebar, /href="\/processes"[^>]*><span class="icon"/); // replaced, not external
    assert.match(sidebar, /href="http:\/\/ng\.example\/admin\/registries\/metadata" class="external"/);
    assert.match(sidebar, /http:\/\/ng\.example\/admin\/reports\/collections/); // contentreport.enable = true
    assert.doesNotMatch(sidebar, /auditlogs/); // audit.enabled = false
    assert.match(sidebar, /admin\/metadata-import/); // script exists
    assert.doesNotMatch(sidebar, /Export/); // script missing: the group has no children and is hidden
    assert.doesNotMatch(sidebar, /href="\/mine"/);
    assert.match(sidebar, /admin\/notifications\/publication-claim/); // administratorOf
    assert.doesNotMatch(sidebar, /quality-assurance/); // canSeeQA not granted
    // the user menu: profile is local (plugins/account), MyDSpace still in Angular
    const menuAt = page.indexOf('<details class="menu user-menu"');
    const userMenu = page.slice(menuAt, page.indexOf('</details>', menuAt));
    assert.match(userMenu, /href="\/profile"/);
    assert.match(userMenu, /href="http:\/\/ng\.example\/mydspace">MyDSpace<span aria-hidden="true"> ↗<\/span>/);
  } finally {
    site.close();
  }
});

test('forms kit: validate, list parameters, confirmation, components', async () => {
  const t = (k, v) => (v?.n ? `${k}:${v.n}` : k);
  const form = new URLSearchParams([['name', '  '], ['email', 'x@'], ['p', 'abc'], ['r', 'abd'], ['tags', 'a'], ['tags', ''], ['tags', 'b']]);
  const { values, errors } = validate(form, {
    name: { required: true }, email: { email: true }, p: { minLength: 4 }, r: { equals: 'p' }, tags: { multiple: true, maxLength: 1 },
  }, t);
  assert.deepEqual(values.tags, ['a', 'b']);
  assert.deepEqual(errors, { name: 'ui.error.required', email: 'ui.error.email', p: 'ui.error.minLength:4', r: 'ui.error.equals' });
  const p = listParams(new URLSearchParams('page=3&size=500&sort=dc.title,desc'), { sortable: ['dc.title'] });
  assert.deepEqual(p, { page: 2, size: 100, sort: 'dc.title,DESC', rest: 'page=2&size=100&sort=dc.title%2CDESC' });
  assert.equal(listParams(new URLSearchParams('sort=evil,ASC'), { sortable: ['dc.title'], sort: 'x,ASC' }).sort, 'x,ASC');
  assert.equal(confirmed(new URLSearchParams('_confirm=1')), true);
  assert.equal(confirmed(new URLSearchParams('')), false);

  const site = await startSite({}, (app) => {
    app.route('/t/kit', (ctx) => ({
      title: 'kit',
      body: html`${ctx.c.uiForm({ upload: true, errors: { name: 'Bad' }, body: html`${ctx.c.uiText({ name: 'name', label: 'Name', value: 'a"b', error: 'Bad', required: true })}
${ctx.c.uiText({ name: 'pw', type: 'password', label: 'P', value: 'secret-value' })}
${ctx.c.uiSelect({ name: 's', label: 'S', value: 'b', options: [['a', 'A'], ['b', 'B']] })}
${ctx.c.uiRepeatable({ name: 'tag', label: 'Tags', values: ['x', 'y'] })}` })}
${ctx.c.uiTable({ columns: [{ key: 'n', label: 'N', sort: 'dc.title' }], rows: [{ n: 1 }], sort: 'dc.title,ASC', page: { number: 0, size: 1, totalElements: 3, totalPages: 3 } })}`,
    }));
    app.route('/t/confirm', async (ctx) => {
      const f = await ctx.readForm();
      return confirmed(f) ? { title: 'done', body: html`<p id="done">done</p>` }
        : ctx.c.uiConfirm({ title: 'Sure?', message: 'Really?', fields: f, cancel: '/' });
    }, { methods: ['POST'] });
  });
  try {
    const cookie = await login(site.base);
    const page = await (await fetch(`${site.base}/t/kit`, { headers: { Cookie: cookie } })).text();
    assert.match(page, /<form class="ui-form " method="post" enctype="multipart\/form-data">\n<input type="hidden" name="_token"/);
    assert.match(page, /<div class="ui-errors" role="alert">.*<a href="#f-name">Bad<\/a>/s);
    assert.match(page, /value="a&quot;b"/);
    assert.match(page, /aria-invalid="true" aria-describedby="f-name-note"/);
    assert.doesNotMatch(page, /secret-value/); // passwords are never sent back
    assert.match(page, /<option value="b" selected>B<\/option>/);
    assert.equal((page.match(/data-repeat-row/g) ?? []).length, 4); // 2 values + 1 empty + template
    assert.match(page, /href="\/t\/kit\?sort=dc.title%2CDESC"/);
    assert.match(page, /\/_plain\/user\.[\w-]+\.css/);
    const token = tokenOf(page);
    let r = await fetch(`${site.base}/t/confirm`, { method: 'POST', headers: { Cookie: cookie, Origin: site.base },
      body: new URLSearchParams({ _token: token, id: '42' }) });
    const confirmPage = await r.text();
    assert.match(confirmPage, /<input type="hidden" name="id" value="42">/);
    assert.match(confirmPage, /<input type="hidden" name="_confirm" value="1">/);
    r = await fetch(`${site.base}/t/confirm`, { method: 'POST', headers: { Cookie: cookie, Origin: site.base },
      body: new URLSearchParams({ _token: token, id: '42', _confirm: '1' }) });
    assert.match(await r.text(), /id="done"/);
  } finally {
    site.close();
  }
});
