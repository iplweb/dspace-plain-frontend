// The home page editor for site administrators (/admin/home-page): every part
// of the portal (docs/portal.md) as a form, texts in every UI language, a
// live preview of the draft in a frame, and publishing to the Site object
// (dspace.cms.portal, one JSON value) with the previous versions kept on the
// "Administrator" group (dspace.cms.portal-history), as the appearance
// designer does with the theme. The published configuration shows on the next
// page without a restart (iplweb-portal reads it with the Site object).
//
// The draft lives in the server session (one per logged-in browser), so the
// page works without JavaScript: each button posts the form; frames of the
// editor's session (Sec-Fetch-Dest: iframe, or ?_pe_frame=1) show the draft.
//
// Loaded by iplweb-portal; off with PORTAL_EDITOR=false. Needs the
// dspace.cms.portal and dspace.cms.portal-history fields in the metadata
// registry (dspace-iplweb registers them); without them publishing reports
// the missing field.

import { readFileSync } from 'node:fs';

import { list, metaAll } from '../../../../src/core/api.mjs';
import { loadChrome } from '../../../../src/layout/index.mjs';
import { confirmed } from '../../../../src/ui/forms.mjs';
import { COUNTERS, SOLR_COUNTERS } from '../config.mjs';
import { cardCollections } from '../index.mjs';
import { PORTAL_FIELD, PORTAL_HISTORY_FIELD, parsePortalJson, publishedPortalJson } from '../source.mjs';
import { applyForm, getPath, isDirty, newState, normalize, runAction, setPath } from './model.mjs';
import { lookPaths, sectionsOf } from './schema.mjs';
import { DEVICES, L, PATH, editorPage } from './view.mjs';

const ADMIN = 'administratorOf';
const HISTORY_SIZE = 20;

export class StoreError extends Error {}

function fail(r, what) {
  const missing = r.status === 422 || /metadata field|MetadataField/i.test(r.error?.message ?? '');
  throw new StoreError(`${what}: ${r.status} ${r.error?.message ?? ''}${missing ? ` (${PORTAL_FIELD} / ${PORTAL_HISTORY_FIELD} in the metadata registry?)` : ''}`.trim());
}

async function loadSite(api) {
  const r = await api.get('/api/core/sites');
  if (!r.ok) {
    fail(r, 'reading the site');
  }
  const site = r.body?._embedded?.sites?.[0];
  if (!site) {
    throw new StoreError('the repository has no Site object');
  }
  return site;
}

async function adminGroup(api) {
  const r = await api.get('/api/eperson/groups/search/byMetadata?query=Administrator&size=20');
  if (!r.ok) {
    fail(r, 'reading the Administrator group');
  }
  const group = (r.body?._embedded?.groups ?? []).find((g) => g.name === 'Administrator');
  if (!group) {
    throw new StoreError('the "Administrator" group was not found');
  }
  return group;
}

/** Operations replacing all values of a field. */
export function replaceField(dso, field, values) {
  const ops = [];
  if (dso.metadata?.[field]?.length) {
    ops.push({ op: 'remove', path: `/metadata/${field}` });
  }
  for (const value of values) {
    ops.push({ op: 'add', path: `/metadata/${field}/-`, value: { value, language: null } });
  }
  return ops;
}

/** One history value as listed. */
export function historyEntry(json) {
  try {
    const meta = JSON.parse(json)?.$meta ?? {};
    return { json, savedAt: meta.savedAt, savedBy: meta.savedBy, note: meta.note };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { json };
    }
    throw error;
  }
}

/** Publishes (null removes); the previous value goes to the history. Returns a warning or null. */
async function publish(api, json) {
  const site = await loadSite(api);
  const previous = publishedPortalJson(site) || null;
  const ops = replaceField(site, PORTAL_FIELD, json ? [json] : []);
  if (ops.length) {
    const r = await api.patch(`/api/core/sites/${site.uuid}`, ops);
    if (!r.ok) {
      fail(r, 'publishing');
    }
  }
  if (!previous || previous === json) {
    return null;
  }
  try {
    const group = await adminGroup(api);
    const old = (group.metadata?.[PORTAL_HISTORY_FIELD] ?? []).map((v) => v.value).filter((v) => v !== previous);
    const r = await api.patch(`/api/eperson/groups/${group.id ?? group.uuid}`,
      replaceField(group, PORTAL_HISTORY_FIELD, [previous, ...old].slice(0, HISTORY_SIZE)));
    if (!r.ok) {
      fail(r, 'saving the history');
    }
    return null;
  } catch (error) {
    // published at this point: say why the history was not kept
    if (error instanceof StoreError) {
      return error.message;
    }
    throw error;
  }
}

async function loadHistory(api) {
  const group = await adminGroup(api);
  return (group.metadata?.[PORTAL_HISTORY_FIELD] ?? []).map((v) => historyEntry(v.value));
}

/** The file's JSON object (not validated), or null. */
function fileData(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

const withoutMeta = (data) => {
  const { $meta, ...rest } = data ?? {};
  return rest;
};

/** PORTAL_EDITOR=content: texts, lists, cards and counters only, the look stays as it is. */
export const editorMode = (value = process.env.PORTAL_EDITOR) => (String(value ?? '').trim().toLowerCase() === 'content' ? 'content' : 'full');

export function setupEditor(app, mode = editorMode()) {
  const portal = app.iplwebPortal;
  app.menu('admin', { id: 'home-page', label: 'portal.editor.menu', href: PATH, feature: ADMIN, icon: '⌂', order: 404 });
  app.messages({ pl: { 'portal.editor.menu': 'Strona główna' }, en: { 'portal.editor.menu': 'Home page' } });
  app.pageStyle('iplweb-portal-editor', new URL('./editor.css', import.meta.url));
  app.pageScript('iplweb-portal-editor', new URL('./editor.js', import.meta.url));

  /** The validated draft, for frames of an editor session (iplweb-portal asks per request). */
  const previews = new WeakMap(); // state -> { json, config }
  app.portalPreview = (ctx) => {
    const state = ctx.session?.portalEditor;
    if (!state) {
      return null;
    }
    const frame = ctx.req.headers['sec-fetch-dest'] === 'iframe' || ctx.query.get('_pe_frame') === '1';
    if (!frame) {
      return null;
    }
    const json = JSON.stringify(state.draft);
    let hit = previews.get(state);
    if (hit?.json !== json) {
      hit = { json, config: parsePortalJson(json, portal.server).config ?? {} };
      previews.set(state, hit);
    }
    return hit.config;
  };

  /** What the draft starts from: the Site's published configuration, else the file. */
  function startingData(site) {
    const json = publishedPortalJson(site);
    if (json) {
      const r = parsePortalJson(json, portal.server);
      if (r.data) {
        return withoutMeta(r.data);
      }
    }
    return fileData(portal.file) ?? {};
  }

  function stateOf(ctx, site) {
    ctx.session.portalEditor ??= newState(normalize(startingData(site)));
    return ctx.session.portalEditor;
  }

  /** The cards the draft shows (communities or collections), keyed as the draft names them. */
  async function cardsOf(ctx, draft) {
    const config = parsePortalJson(JSON.stringify({ communities: draft.communities ?? {} }), portal.server).config?.communities;
    if (!config) {
      return [];
    }
    const r = await ctx.api.get(`/api/core/communities/search/top?size=${config.size}&sort=dc.title,ASC`, ctx.shared);
    const top = r.ok ? list(r.body, 'communities') : [];
    const collections = await cardCollections(ctx, config, { communities: top, pageInfo: r.body?.page ?? {} });
    const cards = collections ?? top;
    const icons = draft.communities?.icons ?? {};
    const order = Array.isArray(draft.communities?.order) ? draft.communities.order : [];
    return cards.map((c) => {
      const names = [c.uuid, c.handle, c.name, ...metaAll(c, 'dc.title')].filter(Boolean);
      // the key the draft already uses for it (icons, order), else the uuid (does not change with a rename)
      const key = names.find((k) => k in icons) ?? names.find((k) => order.includes(k)) ?? c.uuid;
      return { key, uuid: c.uuid, name: c.name, kind: collections ? 'collections' : 'communities', icon: icons[key] ?? '' };
    });
  }

  async function render(ctx, site) {
    const state = stateOf(ctx, site);
    const sid = ctx.query.get('s');
    const section = sid === 'history' ? { id: 'history' } : sectionsOf(mode).find((s) => s.id === sid) ?? sectionsOf(mode)[0];
    const device = ctx.query.get('device') in DEVICES ? ctx.query.get('device') : 'desktop';
    const { errors } = parsePortalJson(JSON.stringify(state.draft), portal.server);
    let history = [];
    let historyError = '';
    if (section.id === 'history') {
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
    const chrome = await loadChrome(ctx);
    const body = editorPage(ctx, {
      state, section, device, draft: state.draft, errors, mode,
      dirty: isDirty(state), published: Boolean(publishedPortalJson(site)),
      cards: section.id === 'communities' ? await cardsOf(ctx, state.draft) : [],
      counters: COUNTERS, solrCounters: SOLR_COUNTERS, solr: Boolean(portal.server.solr),
      browses: (chrome.browses ?? []).map((b) => b.id),
      homeNews: metaAll(site, 'dspace.cms.home-news').some((v) => String(v).trim()),
      history, historyError,
      fileName: portal.file, fileExists: Boolean(fileData(portal.file)),
      token: ctx.session.formToken,
    });
    state.messages = [];
    return {
      title: L(ctx, ['Strona główna', 'Home page']),
      body,
      bodyClass: 'pe-page',
      plainLook: true,
      styles: ['iplweb-portal-editor'],
      scripts: ['iplweb-portal-editor'],
    };
  }

  const say = (state, text, kind = 'info') => state.messages.push({ text, kind });

  async function doPublish(ctx, state, json) {
    let warning;
    try {
      warning = await publish(ctx.api, json);
    } catch (error) {
      if (!(error instanceof StoreError)) {
        throw error;
      }
      say(state, `${L(ctx, ['Nie opublikowano', 'Not published'])}: ${error.message}`, 'error');
      return false;
    }
    app.invalidate({ site: true });
    say(state, json ? L(ctx, ['Opublikowano. Strona główna pokazuje nową wersję.', 'Published. The home page shows the new version.'])
      : L(ctx, ['Usunięto ustawienia z DSpace: strona pokazuje plik.', 'The settings were removed from DSpace: the site shows the file.']), 'success');
    if (warning) {
      say(state, `${L(ctx, ['Historia nie została zapisana', 'The history was not saved'])}: ${warning}`, 'warning');
    }
    return true;
  }

  app.route(PATH, async (ctx) => {
    await ctx.requireFeature(ADMIN);
    const site = await loadSite(ctx.api);
    if (ctx.req.method !== 'POST') {
      return render(ctx, site);
    }
    const form = await ctx.readForm();
    const state = stateOf(ctx, site);
    const sid = String(form.get('s') ?? '');
    const action = String(form.get('do') ?? 'apply');
    const [name, arg] = action.split(':');
    // the fields first (what was changed before pressing a button), then the button
    const posted = sectionsOf(mode).find((s) => s.id === sid);
    if (posted) {
      // content only: the look fields keep their values, whatever was posted
      const kept = mode === 'content' ? lookPaths(posted).map((p) => [p, structuredClone(getPath(state.draft, p))]) : [];
      applyForm(state, form, sid, ctx.config.languages);
      if (mode === 'content' && state.draft[posted.id] && typeof state.draft[posted.id] === 'object') {
        for (const [p, v] of kept) {
          setPath(state.draft, p, v);
        }
      }
    }
    const back = `${PATH}?${new URLSearchParams({ s: sid || sectionsOf(mode)[0].id, ...(ctx.query.get('device') ? { device: ctx.query.get('device') } : {}) })}`;
    if (name === 'publish') {
      const note = String(form.get('publishNote') ?? '').trim().slice(0, 200);
      const data = { $meta: { savedAt: new Date().toISOString(), savedBy: ctx.realUser?.email ?? undefined, note: note || undefined }, ...withoutMeta(state.draft) };
      if (await doPublish(ctx, state, JSON.stringify(data))) {
        state.base = JSON.stringify(state.draft);
      }
    } else if (name === 'remove') {
      if (!confirmed(form)) {
        return ctx.c.uiConfirm({
          title: L(ctx, ['Usunąć ustawienia strony głównej z DSpace?', 'Remove the home page settings from DSpace?']),
          message: L(ctx, ['Strona pokaże ustawienia z pliku na serwerze. Obecna wersja trafi do historii.', 'The site will show the settings of the file on the server. The current version goes to the history.']),
          fields: form, cancel: `${PATH}?s=history`,
        });
      }
      if (await doPublish(ctx, state, null)) {
        ctx.session.portalEditor = newState(normalize(fileData(portal.file) ?? {}));
        say(ctx.session.portalEditor, L(ctx, ['Szkic wczytany z pliku.', 'The draft was loaded from the file.']));
      }
    } else if (name === 'discard') {
      ctx.session.portalEditor = newState(normalize(startingData(site)));
      say(ctx.session.portalEditor, L(ctx, ['Szkic odrzucony.', 'The draft was discarded.']));
    } else if (name === 'restore') {
      const entry = (state.history ?? [])[Number(arg)];
      const r = entry ? parsePortalJson(entry.json, portal.server) : null;
      if (r?.data) {
        state.draft = normalize(withoutMeta(r.data));
        say(state, L(ctx, ['Wersja z historii wczytana do szkicu. Opublikuj, aby ją przywrócić.', 'The version from the history is in the draft. Publish to restore it.']), 'success');
      }
    } else if (name === 'file') {
      state.draft = normalize(fileData(portal.file) ?? {});
      say(state, L(ctx, ['Plik wczytany do szkicu.', 'The file was loaded into the draft.']), 'success');
    } else if (name === 'json' && mode === 'content') {
      ctx.fail(400, 'Not in the content-only mode');
    } else if (name === 'json') {
      const r = parsePortalJson(String(form.get('json') ?? ''), portal.server);
      if (r.data) {
        state.draft = normalize(withoutMeta(r.data));
        say(state, L(ctx, ['JSON wczytany do szkicu.', 'The JSON was loaded into the draft.']), 'success');
      } else {
        say(state, r.errors.join(' '), 'error');
      }
    } else {
      const cards = sid === 'communities' ? form.getAll('co').map(String) : [];
      if (!runAction(state, action, cards)) {
        ctx.fail(400, 'Unknown action');
      }
    }
    ctx.redirect(name === 'restore' || name === 'file' || name === 'json' || name === 'remove' ? `${PATH}?s=history` : back);
  }, { methods: ['POST'], cache: false });

  // the draft as a file (the format of portal.json)
  app.endpoint('GET', `${PATH}/export`, async (req, res, ctx) => {
    if (!ctx.session || !(await ctx.can(ADMIN))) {
      res.writeHead(ctx.session ? 403 : 401, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Only site administrators can export the home page settings.');
      return;
    }
    const state = stateOf(ctx, await loadSite(ctx.api));
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="portal.json"',
      'Cache-Control': 'no-store',
    });
    res.end(`${JSON.stringify(state.draft, null, 2)}\n`);
  });
}

