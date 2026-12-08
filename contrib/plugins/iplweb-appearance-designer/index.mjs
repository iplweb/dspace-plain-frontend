// The appearance designer for site administrators (/admin/appearance); loaded
// by the iplweb theme.
//
// dspace-iplweb's appearance designer for dspace-plain-frontend:
// /admin/appearance (site administrators). Ready-made sets, page layouts,
// palettes, fonts, single colours of both modes, admin sidebar, custom CSS,
// "imitate a site", history, export and import — with a live preview of the
// real pages in a frame, and publishing to the Site object (dspace.cms.theme)
// with the previous version kept on the Administrator group
// (dspace.cms.theme-history), all exactly as dspace-iplweb does it, so both
// front ends can edit and show the same look.
//
// Loaded by contrib/themes/iplweb (it needs that theme's renderer). The draft lives
// in the server session (one per logged-in browser), so the page works
// without JavaScript: each button posts the form, the preview frame shows
// the draft (frames of the designer's session ask with Sec-Fetch-Dest:
// iframe). designer.js (a page script) posts in the background and restyles
// the frame without reloading it.
//
// Endpoint for other clients, as in dspace-iplweb:
//   POST /appearance-api/imitate  {"url": "…"}  header X-Requested-With: dspace-appearance

import { html } from '../../../src/core/html.mjs';
import { confirmed } from '../../../src/ui/forms.mjs';
import { validateTheme } from '../../themes/iplweb/engine/validate.mjs';
import { applyFields, isDirty, loadJson, newState, replaceDraft, runAction, stepById } from './edit.mjs';
import { createRateLimiter, imitateRequest } from './imitate/index.mjs';
import messages from './messages.mjs';
import ownMessages from './own-messages.mjs';
import { StoreError, loadHistory, loadSite, publish, publishedOf } from './store.mjs';
import { DEVICES, designerPage } from './view.mjs';

const ADMIN = 'administratorOf';
const PATH = '/admin/appearance';
const FRAMES = ['home', 'search', 'browse', 'item'];
const IMPORT_MAX = 512 * 1024;

/** Does this request come from the preview frame of a designer session? */
export function previewRequest(ctx) {
  const state = ctx.session?.appearance;
  if (!state) {
    return null;
  }
  const frame = ctx.req.headers['sec-fetch-dest'] === 'iframe' || ctx.query.get('_ap_frame') === '1';
  if (!frame) {
    return null;
  }
  return { theme: state.draft, mode: state.previewMode, admin: state.step === 'admin' };
}

export function setupDesigner(app) {
  app.messages({ en: { ...messages.en, ...ownMessages.en }, pl: { ...messages.pl, ...ownMessages.pl } });
  app.pageStyle('iplweb-appearance-designer', new URL('./designer.css', import.meta.url));
  app.pageScript('iplweb-appearance-designer', new URL('./designer.js', import.meta.url));
  app.menu('admin', { id: 'appearance', label: 'menu.section.appearance', href: PATH, feature: ADMIN, icon: '◐', order: 405 });
  app.appearancePreview = previewRequest;
  const limited = createRateLimiter();

  /** The session's editing state (made from the published theme the first time). */
  function stateOf(ctx, published) {
    ctx.session.appearance ??= newState(published, app.iplwebAppearance.seedJson);
    return ctx.session.appearance;
  }

  /** An item to preview the item page with (cached in the session, as findItem in the designer). */
  async function itemPath(ctx) {
    const state = ctx.session.appearance;
    if (state.itemPath === undefined) {
      const r = await ctx.api.get('/api/discover/search/objects?dsoType=ITEM&size=1');
      const uuid = r.body?._embedded?.searchResult?._embedded?.objects?.[0]?._embedded?.indexableObject?.uuid;
      state.itemPath = r.ok && uuid ? `/items/${uuid}` : null;
    }
    return state.itemPath;
  }

  function params(ctx) {
    const step = stepById(ctx.query.get('step'));
    const device = ctx.query.get('device') in DEVICES ? ctx.query.get('device') : 'desktop';
    const frame = FRAMES.includes(ctx.query.get('frame')) ? ctx.query.get('frame') : (step.preview ?? 'home');
    return { step, device, frame };
  }

  /** URL of the designer with some parameters changed (null: left out). */
  function linker(current) {
    return ({ action, ...changes }) => {
      const values = { step: current.step.id, device: current.device, frame: current.frameParam, ...changes };
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(values)) {
        if (v && !(k === 'device' && v === 'desktop') && !(k === 'step' && v === 'style')) {
          q.set(k, v);
        }
      }
      const query = q.toString();
      return `${PATH}${action ? `/${action}` : ''}${query ? `?${query}` : ''}`;
    };
  }

  async function render(ctx, { published }) {
    const p = params(ctx);
    const state = stateOf(ctx, published);
    state.step = p.step.id;
    const link = linker({ ...p, frameParam: ctx.query.get('frame') });
    let history = [];
    let historyError = '';
    if (p.step.id === 'history') {
      try {
        history = await loadHistory(ctx.api);
      } catch (error) {
        if (!(error instanceof StoreError)) {
          throw error;
        }
        historyError = error.message;
      }
      state.history = history;
    }
    const rendered = app.iplwebAppearance.render(state.draft);
    const body = designerPage(ctx, {
      state, step: p.step, device: p.device, frame: p.frame, itemPath: await itemPath(ctx), published,
      dirty: isDirty(state, published), rendered, history, historyError, token: ctx.session.formToken, link,
    });
    state.messages = [];
    state.importErrors = [];
    return {
      title: ctx.t('admin.appearance.title'),
      body,
      head: html`<style>${app.iplwebAppearance.allFontFaces()}</style>`,
      bodyClass: 'apd-page',
      plainLook: true,
      styles: ['iplweb-appearance-designer'],
      scripts: ['iplweb-appearance-designer'],
    };
  }

  const say = (state, text, kind = 'info') => state.messages.push({ text, kind });

  async function doPublish(ctx, state, json) {
    const { t } = ctx;
    let warning;
    try {
      warning = await publish(ctx.api, json);
    } catch (error) {
      if (!(error instanceof StoreError)) {
        throw error;
      }
      say(state, t('appearance.publish.error', { error: error.message }), 'error');
      return;
    }
    app.invalidate({ site: true });
    say(state, t(json ? 'appearance.publish.success' : 'appearance.history.remove.success'), 'success');
    if (warning) {
      say(state, t('appearance.publish.history-failed', { error: warning }), 'warning');
    }
  }

  app.route(PATH, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    if (!app.iplwebAppearance) {
      return { title: ctx.t('admin.appearance.title'), status: 503, body: html`<p>${ctx.t('appearance.unavailable')}</p>` };
    }
    const site = await loadSite(ctx.api);
    const published = publishedOf(site);
    if (ctx.req.method !== 'POST') {
      return render(ctx, { published });
    }
    const form = await ctx.readForm();
    const state = stateOf(ctx, published);
    const action = form.get('do') ?? 'apply';
    const [name, arg] = action.split(':');
    // fields first (what the user changed before pressing a button), then the button
    applyFields(state, form);
    if (name === 'publish') {
      const theme = validateTheme(state.draft).theme;
      const note = (form.get('publishNote') ?? '').trim().slice(0, 200);
      theme.meta = { savedAt: new Date().toISOString(), savedBy: ctx.realUser?.email ?? undefined, note: note || undefined };
      const json = JSON.stringify(theme);
      await doPublish(ctx, state, json);
      state.draft = theme;
    } else if (name === 'remove') {
      if (!confirmed(form)) {
        return ctx.c.uiConfirm({
          title: ctx.t('appearance.history.remove'), message: ctx.t('appearance.history.remove.confirm'),
          fields: form, cancel: `${PATH}?step=history`,
        });
      }
      await doPublish(ctx, state, null);
    } else if (name === 'discard') {
      ctx.session.appearance = newState(published, app.iplwebAppearance.seedJson);
      say(ctx.session.appearance, ctx.t('appearance.discarded'));
    } else if (name === 'restore') {
      const entry = (state.history ?? [])[Number(arg)];
      if (entry) {
        state.importErrors = loadJson(state, entry.json);
        say(state, ctx.t('appearance.restore.loaded'), 'success');
      }
    } else if (name === 'imitate') {
      state.imitateUrl = (form.get('imitateUrl') ?? '').trim();
      const r = await imitateRequest(state.imitateUrl, { limited, key: `${ctx.realUser?.uuid}|${ctx.req.socket.remoteAddress}` });
      state.imitate = r.body;
    } else if (!runAction(state, action)) {
      ctx.fail(400, 'Unknown action');
    }
    if (ctx.req.headers['x-requested-with'] === 'dspace-appearance') {
      return render(ctx, { published: name === 'publish' || name === 'remove' ? publishedOf(await loadSite(ctx.api)) : published });
    }
    ctx.redirect(ctx.url.pathname + ctx.url.search);
  }, { methods: ['POST'], cache: false });

  // import of a theme file (the history step's "Import")
  app.route(`${PATH}/import`, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    const site = await loadSite(ctx.api);
    const state = stateOf(ctx, publishedOf(site));
    let text = null;
    for await (const part of ctx.readMultipart({ fileBytes: IMPORT_MAX })) {
      if (part.filename) {
        const chunks = [];
        for await (const chunk of part.stream) {
          chunks.push(chunk);
        }
        text = Buffer.concat(chunks).toString('utf8');
      }
    }
    if (!text) {
      say(state, ctx.t('appearance.import.none'), 'warning');
    } else {
      state.importErrors = loadJson(state, text);
      if (state.importErrors.length && !text.trim().startsWith('{')) {
        say(state, state.importErrors.join(' '), 'error');
      } else {
        say(state, ctx.t('appearance.import.loaded'), 'success');
      }
    }
    ctx.redirect(`${PATH}?${new URLSearchParams({ ...Object.fromEntries(ctx.query), step: 'history' })}`);
  }, { methods: ['POST'], cache: false });

  // the draft as a file
  app.endpoint('GET', `${PATH}/export`, async (req, res, ctx) => {
    if (!ctx.session || !(await ctx.can(ADMIN))) {
      res.writeHead(ctx.session ? 403 : 401, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Only site administrators can export the appearance.');
      return;
    }
    const state = stateOf(ctx, publishedOf(await loadSite(ctx.api)));
    const name = (state.draft.name || 'dspace').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="theme-${name}.json"`,
      'Cache-Control': 'no-store',
    });
    res.end(`${JSON.stringify(state.draft, null, 2)}\n`);
  });

  // "imitate a site" for other clients, as dspace-iplweb's /appearance-api/imitate
  app.endpoint('POST', '/appearance-api/imitate', async (req, res, ctx) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    // a custom header cannot be sent cross-site without CORS approval: blocks forged requests
    if (req.headers['x-requested-with'] !== 'dspace-appearance') {
      send(400, { ok: false, error: 'missing X-Requested-With header' });
      return;
    }
    const origin = req.headers.origin;
    if (origin) {
      let host = '';
      try {
        host = new URL(origin).host;
      } catch (error) {
        if (!(error instanceof TypeError)) {
          throw error;
        }
      }
      if (host !== req.headers.host) {
        send(403, { ok: false, error: 'cross-origin request refused' });
        return;
      }
    }
    if (!ctx.session) {
      send(401, { ok: false, error: 'log in as an administrator' });
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 8192) {
        send(413, { ok: false, error: 'request too large' });
        return;
      }
      chunks.push(chunk);
    }
    let url = '';
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      url = typeof body?.url === 'string' ? body.url : '';
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
    if (!(await ctx.can(ADMIN))) {
      send(403, { ok: false, error: 'only site administrators can do this' });
      return;
    }
    const r = await imitateRequest(url, { limited, key: `${ctx.realUser?.uuid}|${req.socket.remoteAddress}` });
    send(r.status, r.body);
  });
}

export default {
  name: 'iplweb-appearance-designer',
  setup: setupDesigner,
};
