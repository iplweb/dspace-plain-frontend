// Menus driven by authorization, like dspace-angular's menu providers
// (src/app/shared/menu/providers): plugins register entries with
// app.menu(menuId, entry); a logged-in page resolves every menu at once with
// one request for the site features (ctx.loadMenus(), called by the layout).
//
// Entry fields:
//   id          unique within the menu; registering the same id again merges
//   label       message key (e.g. 'ng:menu.section.processes')
//   href        local link, a string or (ctx) => string
//   angular     path in dspace-angular, used while there is no local page
//               (shown with ↗; hidden when config.angularUrl is empty).
//               A later app.menu(…, { id, href }) replaces it.
//   feature     site feature(s) that must all be granted ('administratorOf' or [..])
//   anyFeature  site features of which one is enough
//   when        (ctx, can) => boolean, for anything else; can(feature) is sync
//   config      DSpace configuration property that must be "true"
//               (e.g. 'contentreport.enable'; GET /api/config/properties/<name>)
//   script      DSpace script that must exist and be executable by the user
//               (GET /api/system/scripts/<name>, e.g. 'metadata-import')
//   parent      id of the group the entry belongs to
//   order       sort key (default 0)
//   icon        a short text shown before the label in the admin sidebar
//
// An entry without href and angular is a group: it is shown only when one of
// its children is (Angular hides an expandable section without visible
// subsections).

const SCRIPT_TTL_MS = 10 * 60 * 1000;

function featureOk(entry, can) {
  const all = entry.feature === undefined ? [] : [entry.feature].flat();
  if (!all.every((f) => can(f))) {
    return false;
  }
  if (entry.anyFeature && !entry.anyFeature.some((f) => can(f))) {
    return false;
  }
  return true;
}

/** Is a configuration property "true"? (shared cache: same for everybody) */
async function configTrue(ctx, name) {
  const r = await ctx.publicApi.get(`/api/config/properties/${encodeURIComponent(name)}`, ctx.shared);
  return r.ok && r.body?.values?.[0] === 'true';
}

/**
 * Does a script exist that this user may run? (Angular's
 * ScriptDataService.scriptWithNameExistsAndCanExecute: GET /api/system/scripts/<name>.)
 * Cached in the session.
 */
export async function scriptOk(ctx, name) {
  const cache = ctx.session ? (ctx.session.scriptCache ??= {}) : {};
  const key = `${ctx.session?.impersonating?.uuid ?? ''}|${name}`;
  const hit = cache[key];
  if (hit && hit.until > Date.now()) {
    return hit.ok;
  }
  const r = await ctx.api.get(`/api/system/scripts/${encodeURIComponent(name)}`);
  cache[key] = { ok: r.ok, until: Date.now() + SCRIPT_TTL_MS };
  return r.ok;
}

/** A path in dspace-angular (config.angularUrl), or null when there is none. */
export function angularHref(config, path) {
  const base = config.angularUrl;
  return base ? `${base.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}` : null;
}

/**
 * Resolves every registered menu for the current visitor.
 * @returns {Promise<Record<string, Array<object>>>} menuId -> visible top entries,
 *   each { id, label, href, external, current, icon, children: [...] }
 */
export async function resolveMenus(ctx) {
  const { app, config } = ctx;
  const granted = ctx.user ? await ctx.features() : new Set();
  const can = (f) => granted.has(f);
  const candidates = new Map();
  const configs = new Set();
  const scripts = new Set();
  for (const menuId of app.menuIds()) {
    const entries = app.menuEntries(menuId).filter((e) => featureOk(e, can) && (!e.when || e.when(ctx, can)));
    for (const e of entries) {
      if (e.config) {
        configs.add(e.config);
      }
      if (e.script) {
        scripts.add(e.script);
      }
    }
    candidates.set(menuId, entries);
  }
  const [configValues, scriptValues] = await Promise.all([
    Promise.all([...configs].map(async (name) => [name, await configTrue(ctx, name)])),
    Promise.all([...scripts].map(async (name) => [name, await scriptOk(ctx, name)])),
  ]);
  const configOk = new Map(configValues);
  const scriptsOk = new Map(scriptValues);
  const here = ctx.url.pathname;
  const out = {};
  for (const [menuId, entries] of candidates) {
    const shown = [];
    for (const e of entries) {
      if ((e.config && !configOk.get(e.config)) || (e.script && !scriptsOk.get(e.script))) {
        continue;
      }
      let href = typeof e.href === 'function' ? e.href(ctx) : e.href;
      let external = false;
      if (!href && e.angular) {
        href = angularHref(config, e.angular);
        external = true;
        if (!href) {
          continue; // no dspace-angular to send the visitor to
        }
      }
      shown.push({
        id: e.id,
        label: e.label,
        icon: e.icon ?? '',
        order: e.order ?? 0,
        parent: e.parent ?? null,
        href: href ?? null,
        external,
        current: Boolean(href && !external && (here === href.split('?')[0])),
      });
    }
    shown.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    const byId = new Map(shown.map((e) => [e.id, { ...e, children: [] }]));
    const top = [];
    for (const e of byId.values()) {
      if (e.parent && byId.has(e.parent)) {
        byId.get(e.parent).children.push(e);
      } else if (!e.parent) {
        top.push(e);
      }
    }
    const visible = (e) => e.href || e.children.some(visible);
    for (const e of byId.values()) {
      e.children = e.children.filter(visible);
      e.current ||= e.children.some((c) => c.current);
    }
    out[menuId] = top.filter(visible);
  }
  return out;
}
