// Example: an administrator page with a sortable table and a form.
//
// A complete small logged-in plugin, the companion of
// docs/writing-authenticated-plugins.md. It shows:
//
//   - a menu entry in the admin sidebar, shown only with administratorOf;
//   - a page that requires a feature (ctx.requireFeature);
//   - a sortable, paged table of REST data (uiTable + listParams);
//   - a form with validation and the session's _token (uiForm, validate);
//   - a JSON POST to DSpace with the error shown in the form;
//   - a file upload streamed from the browser to DSpace (readMultipart + api.upload);
//   - a destructive action with confirmation (uiDangerButton + confirmed + uiConfirm);
//   - POST-redirect-GET with flash messages.
//
// To keep it harmless it only changes communities whose name starts with
// "plain-frontend tests". Enable it with PLUGINS=example-admin-page.

import { html } from '../../../src/core/html.mjs';
import { confirmed, listParams, validate } from '../../../src/ui/forms.mjs';

const PREFIX = 'plain-frontend tests';

const messages = {
  en: {
    'example.title': 'Test communities',
    'example.intro': 'Communities whose name starts with "{prefix}". Only these can be changed here.',
    'example.name': 'Name',
    'example.create': 'Create community',
    'example.created': 'Community "{name}" created.',
    'example.logo': 'Logo',
    'example.logo.none': 'No logo yet.',
    'example.logo.upload': 'Upload logo',
    'example.logo.uploaded': 'Logo uploaded ({size} bytes).',
    'example.logo.delete': 'Delete logo',
    'example.logo.deleted': 'Logo deleted.',
    'example.logo.confirm': 'Delete the logo of "{name}"?',
    'example.delete': 'Delete community',
    'example.delete.confirm': 'Delete the community "{name}" and everything in it?',
    'example.deleted': 'Community deleted.',
    'example.error.prefix': 'The name must start with "{prefix}".',
    'example.error.file': 'Choose a file.',
  },
  pl: {
    'example.title': 'Zbiory testowe',
    'example.intro': 'Zbiory, których nazwa zaczyna się od „{prefix}”. Tylko je można tu zmieniać.',
    'example.name': 'Nazwa',
    'example.create': 'Utwórz zbiór',
    'example.created': 'Utworzono zbiór „{name}”.',
    'example.logo': 'Logo',
    'example.logo.none': 'Brak logo.',
    'example.logo.upload': 'Prześlij logo',
    'example.logo.uploaded': 'Przesłano logo ({size} bajtów).',
    'example.logo.delete': 'Usuń logo',
    'example.logo.deleted': 'Usunięto logo.',
    'example.logo.confirm': 'Usunąć logo zbioru „{name}”?',
    'example.delete': 'Usuń zbiór',
    'example.delete.confirm': 'Usunąć zbiór „{name}” razem z całą zawartością?',
    'example.deleted': 'Usunięto zbiór.',
    'example.error.prefix': 'Nazwa musi zaczynać się od „{prefix}”.',
    'example.error.file': 'Wybierz plik.',
  },
};

/** A test community by UUID (404 for anything else). */
async function testCommunity(ctx) {
  const r = await ctx.api.get(`/api/core/communities/${encodeURIComponent(ctx.params.uuid)}?embed=logo`);
  if (!r.ok || !String(r.body?.name ?? '').startsWith(PREFIX)) {
    ctx.fail(404);
  }
  return r.body;
}

export default {
  name: 'example-admin-page',
  setup(app) {
    app.messages(messages);
    // 1. a menu entry: shown when DSpace grants administratorOf on the site
    app.menu('admin', {
      id: 'example', label: 'example.title', icon: '★', href: '/admin/example', feature: 'administratorOf', order: 1000,
    });

    // 2. the list page, with a form to create a community
    async function listPage(ctx, { values = {}, errors = {}, error = '', status } = {}) {
      const { t } = ctx;
      const p = listParams(ctx.query, { size: 10, sortable: ['dc.title'], sort: 'dc.title,ASC' });
      // discovery finds the test communities by name; dsoType keeps it to communities
      const query = encodeURIComponent(`"${PREFIX}"`);
      const r = await ctx.api.get(`/api/discover/search/objects?query=${query}&dsoType=COMMUNITY&${p.rest}`);
      const result = r.body?._embedded?.searchResult;
      const communities = (result?._embedded?.objects ?? [])
        .map((o) => o._embedded?.indexableObject)
        .filter((c) => c?.name?.startsWith(PREFIX));
      return {
        title: t('example.title'),
        status,
        body: html`${ctx.c.breadcrumbs([{ label: t('example.title') }])}
<h1>${t('example.title')}</h1>
<p>${t('example.intro', { prefix: PREFIX })}</p>
${ctx.c.uiTable({
    columns: [
      { key: 'name', label: t('example.name'), sort: 'dc.title', render: (c) => html`<a href="/admin/example/${c.uuid}">${c.name}</a>` },
      { key: 'handle', label: 'Handle', render: (c) => c.handle ?? '' },
    ],
    rows: communities,
    sort: p.sort,
    page: result?.page,
  })}
<h2>${t('example.create')}</h2>
${ctx.c.uiForm({
    action: '/admin/example',
    error,
    errors,
    submit: t('example.create'),
    body: ctx.c.uiText({ name: 'name', label: t('example.name'), value: values.name ?? `${PREFIX} ${new Date().toISOString().slice(0, 10)}`, required: true, error: errors.name }),
  })}`,
      };
    }

    app.route('/admin/example', async (ctx) => {
      await ctx.requireFeature('administratorOf'); // login first, then 403 without the feature
      if (ctx.req.method !== 'POST') {
        return listPage(ctx);
      }
      const { t } = ctx;
      const form = await ctx.readForm(); // checks Origin and the session's _token
      const { values, errors } = validate(form, {
        name: { required: true, check: (v) => (v.startsWith(PREFIX) ? null : 'example.error.prefix') },
      }, (key, vars) => t(key, { prefix: PREFIX, ...vars }));
      if (Object.keys(errors).length) {
        return listPage(ctx, { values, errors, status: 422 });
      }
      // a top-level community, as Angular's create-community page posts it
      const r = await ctx.api.post('/api/core/communities', { name: values.name, metadata: { 'dc.title': [{ value: values.name }] } });
      if (!r.ok) {
        return listPage(ctx, { values, error: r.error.formMessage(t), status: r.status >= 500 ? 502 : r.status });
      }
      ctx.flash(t('example.created', { name: values.name }), 'success');
      ctx.redirect(`/admin/example/${r.body.uuid}`); // POST-redirect-GET
      return null;
    }, { methods: ['POST'], cache: false });

    // 3. one community: logo upload (streamed), logo delete and community delete (confirmed)
    app.route('/admin/example/:uuid', async (ctx) => {
      await ctx.requireFeature('administratorOf');
      const community = await testCommunity(ctx);
      const { t } = ctx;
      const logo = community._embedded?.logo;
      const here = `/admin/example/${community.uuid}`;
      if (ctx.req.method !== 'POST') {
        return {
          title: community.name,
          body: html`${ctx.c.breadcrumbs([{ href: '/admin/example', label: t('example.title') }, { label: community.name }])}
<h1>${community.name}</h1>
<h2>${t('example.logo')}</h2>
${logo ? html`<p><img src="/bitstreams/${logo.uuid}/content" alt="" height="80"> ${logo.name} (${logo.sizeBytes} B)</p>
<form method="post" action="${here}?action=delete-logo"><input type="hidden" name="_token" value="${ctx.session.formToken}">
${ctx.c.uiDangerButton({ label: t('example.logo.delete'), confirm: t('example.logo.confirm', { name: community.name }) })}</form>`
    : html`<p class="muted">${t('example.logo.none')}</p>
${ctx.c.uiForm({
    action: `${here}?action=logo`,
    upload: true,
    submit: t('example.logo.upload'),
    body: ctx.c.uiFile({ name: 'file', label: t('example.logo'), accept: 'image/*', required: true, maxBytes: ctx.limits.fileBytes }),
  })}`}
<h2>${t('example.delete')}</h2>
<form method="post" action="${here}?action=delete"><input type="hidden" name="_token" value="${ctx.session.formToken}">
${ctx.c.uiDangerButton({ label: t('example.delete'), confirm: t('example.delete.confirm', { name: community.name }) })}</form>`,
        };
      }
      const action = ctx.query.get('action');
      if (action === 'logo') {
        // the file goes from the browser to DSpace chunk by chunk
        let uploaded = null;
        for await (const part of ctx.readMultipart()) {
          if (part.name === 'file' && part.filename) {
            uploaded = await ctx.api.upload(`/api/core/communities/${community.uuid}/logo`, [
              { name: 'file', filename: part.filename, type: part.type, stream: part.stream },
            ]);
            uploaded.size = part.size;
          }
        }
        if (!uploaded) {
          ctx.flash(t('example.error.file'), 'error');
        } else if (uploaded.ok) {
          ctx.flash(t('example.logo.uploaded', { size: uploaded.size }), 'success');
        } else {
          ctx.flash(uploaded.error.formMessage(t), 'error');
        }
        ctx.redirect(here);
      }
      const form = await ctx.readForm();
      if (action === 'delete-logo' && logo) {
        if (!confirmed(form)) {
          return ctx.c.uiConfirm({
            title: t('example.logo.delete'), message: t('example.logo.confirm', { name: community.name }), fields: form, cancel: here,
          });
        }
        const r = await ctx.api.del(`/api/core/bitstreams/${logo.uuid}`); // Angular: DELETE on the logo's self link
        ctx.flash(r.ok ? t('example.logo.deleted') : r.error.formMessage(t), r.ok ? 'success' : 'error');
        ctx.redirect(here);
      }
      if (action === 'delete') {
        if (!confirmed(form)) {
          return ctx.c.uiConfirm({
            title: t('example.delete'), message: t('example.delete.confirm', { name: community.name }), fields: form, cancel: here,
          });
        }
        const r = await ctx.api.del(`/api/core/communities/${community.uuid}`);
        if (!r.ok) {
          ctx.flash(r.error.formMessage(t), 'error');
          ctx.redirect(here);
        }
        ctx.flash(t('example.deleted'), 'success');
        ctx.redirect('/admin/example');
      }
      ctx.fail(400);
      return null;
    }, { methods: ['POST'], cache: false });

  },
};
