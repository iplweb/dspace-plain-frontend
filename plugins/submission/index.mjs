// Submission: dspace-angular's whole submission flow for logged-in users.
//
//   /submit, /submit/select                  start a submission (collection)
//   /workspaceitems/<id>/edit                 the submission form (all section types)
//   /workflowitems/<id>/edit                  the same form in the workflow scope
//   …/edit/files/<uuid>                       file metadata, primary, access conditions
//   …/edit/collection                         change the collection
//   …/edit/vocabulary                         controlled vocabulary (tree / search)
//   …/edit/lookup                             relationships (local entities, external sources)
//
// MyDSpace (plugins/mydspace, plugins/workflow) owns the lists, /…/view,
// /workspaceitems/<id>/delete and the "New submission" chooser
// (/mydspace/new-submission), which link here.
//   /import-external                          import metadata from an external source
//   /_subm/files/<uuid>                       download an uploaded file (as the user)
//   /_subm/vocab                              suggestions while typing (JSON, for the script)
//   POST /_subm/save/<kind>/<id>              autosave: the form saved in the background (JSON, autosave.js)
//
// REST calls are dspace-angular's (see rest.mjs). Pages work without
// JavaScript; submission.js adds type-bind, suggestions and drag-and-drop
// upload, autosave.js the unsaved-changes note and autosave (autosave.mjs).

import { objectFeatures } from '../../src/core/authz.mjs';
import { html } from '../../src/core/html.mjs';
import { useAccessConditionMessages } from '../common/access-conditions.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { useMarkdownEditor } from '../common/markdown-editor/index.mjs';
import { proxy } from '../common/rest.mjs';
import angular from './angular-messages.mjs';
import angularPl from '../common/angular-messages-pl.mjs';
import messages from './messages.mjs';
import { useNameVariants } from '../common/name-variants.mjs';
import { useLicenseMessages } from '../common/licenses.mjs';
import {
  AUTOSAVE_PATH, KINDS_PATTERN, editPage, handleAutosavePost, handleEditPost, loadEnv,
} from './edit.mjs';
import { fileEditPage, fileEditPost } from './file-edit.mjs';
import { registerStart } from './start.mjs';
import { registerVocabulary } from './vocabulary.mjs';
import { registerLookup } from './lookup.mjs';
import { registerImport } from './import-external.mjs';

export default {
  name: 'submission',
  setup(app) {
    useAngularMessages(app);
    useMarkdownEditor(app);
    app.messages(angular);
    app.messages(angularPl); // what dspace-angular's pl.json5 leaves in English
    app.messages(messages);
    useAccessConditionMessages(app);
    useNameVariants(app);
    useLicenseMessages(app);
    app.style(new URL('./submission.css', import.meta.url), { scope: 'user' });
    app.script(new URL('./submission.js', import.meta.url), { scope: 'user' });
    app.script(new URL('./autosave.js', import.meta.url), { scope: 'user' });
    app.siteFeatures('canSubmit');

    // "New → Item" of the admin sidebar opens the submission (Angular: /submit?collection=…)
    app.selector?.('new-item', { target: (ctx, dso) => `/submit?collection=${dso.uuid}` });

    registerStart(app);
    registerVocabulary(app);
    registerLookup(app);
    registerImport(app);

    for (const kind of ['workspaceitems', 'workflowitems']) {
      app.route(`/${kind}/:id/edit`, async (ctx) => {
        ctx.requireLogin();
        if (ctx.req.method === 'POST') {
          return handleEditPost(ctx, kind, ctx.params.id);
        }
        const env = await loadEnv(ctx, kind, ctx.params.id);
        env.showErrors = !ctx.query.has('new');
        return editPage(ctx, env);
      }, { methods: ['POST'], cache: false });

      app.route(`/${kind}/:id/edit/files/:uuid`, async (ctx) => (ctx.req.method === 'POST'
        ? fileEditPost(ctx, kind)
        : fileEditPage(ctx, kind)), { methods: ['POST'], cache: false });
    }

    // autosave: /_subm/save/<workspaceitems|workflowitems>/<id>
    app.endpoint('POST', `${AUTOSAVE_PATH}*`, async (req, res, ctx) => {
      const m = KINDS_PATTERN.exec(ctx.url.pathname.slice(AUTOSAVE_PATH.length));
      if (!m) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
        return;
      }
      await handleAutosavePost(ctx, res, m[1], m[2]);
    });

    // a collection page: "New submission" into this collection, for those who
    // may submit there (the feature is asked before the page renders: slots are synchronous)
    app.prefetch((ctx) => { // started with the page; the guard below gets the same request
      const m = ctx.user ? /^\/collections\/([0-9a-f-]{36})(?:\/|$)/i.exec(ctx.url.pathname) : null;
      return m ? objectFeatures(ctx.api, 'core.collections', m[1], ['canSubmit']) : null;
    });
    app.guard(async (ctx) => {
      if (!ctx.user) {
        return;
      }
      const m = /^\/collections\/([0-9a-f-]{36})(?:\/|$)/i.exec(ctx.url.pathname);
      if (m) {
        ctx.submCanSubmit = (await objectFeatures(ctx.api, 'core.collections', m[1], ['canSubmit'])).has('canSubmit');
      }
    });
    app.slot('collection.sidebar', (ctx, collection) => (ctx.submCanSubmit && collection?.uuid
      ? ctx.c.submissionCollectionButton(collection) : ''));
    app.component('submissionCollectionButton', (ctx, collection) => html`<p class="subm-collection-submit"><a class="button" href="/submit?collection=${collection.uuid}">＋ ${ctx.t('ng:mydspace.new-submission')}</a></p>`);

    // uploaded files of a submission are not public: stream them with the user's token
    app.endpoint('GET', '/_subm/files/*', async (req, res, ctx) => {
      const id = ctx.url.pathname.slice('/_subm/files/'.length);
      if (!ctx.session || !/^[0-9a-f-]{36}$/i.test(id)) {
        res.writeHead(ctx.session ? 404 : 403).end();
        return;
      }
      const headers = { Authorization: `Bearer ${ctx.session.jwt}` };
      if (ctx.session.impersonating?.uuid) {
        headers['X-On-Behalf-Of'] = ctx.session.impersonating.uuid;
      }
      await proxy(req, res, `${app.config.rest}/api/core/bitstreams/${id}/content`, {
        headers,
        intercept: [401, 403, 404],
        onError: (status) => {
          res.writeHead(status === 404 ? 404 : 403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(status === 404 ? 'Not found' : 'Forbidden');
        },
      });
    });
  },
};
