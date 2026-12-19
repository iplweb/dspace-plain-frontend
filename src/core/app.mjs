// The application registry. Everything — core pages, themes, plugins — is
// added through the same small API in a setup(app) function:
//
//   export default {
//     name: 'my-plugin',
//     setup(app) {
//       app.route('/hello/:name', async (ctx) => ({ title: 'Hi', body: html`Hi ${ctx.params.name}` }));
//       app.slot('footer', (ctx) => html`<p>Powered by my plugin</p>`);
//       app.component('itemCard', (ctx, item, next) => html`<div class="mine">${next(ctx, item)}</div>`);
//       app.messages({ en: { 'hello': 'Hello' }, pl: { 'hello': 'Cześć' } });
//       app.style(new URL('./my.css', import.meta.url));
//     },
//   };

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { clearSharedCache, purgeSharedCache } from './api.mjs';
import { createStaticAssets } from './assets.mjs';
import { html } from './html.mjs';

function compileRoute(pattern) {
  if (pattern instanceof RegExp) {
    return { regex: pattern, names: null };
  }
  const names = [];
  const source = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\/:(\w+)(\\\*)?/g, (_, name, rest) => {
      names.push(name);
      return rest ? '/(.+)' : '/([^/]+)';
    });
  return { regex: new RegExp(`^${source}/?$`), names };
}

export function createApp(config) {
  const routes = [];
  const slots = new Map();
  const components = new Map();
  const messages = {};
  const styles = [];
  const scripts = [];
  const headScripts = [];
  const userStyles = [];
  const userScripts = [];
  const guards = [];
  const prefetchers = [];
  const menus = new Map();
  const siteFeatureNames = new Set();
  const endpoints = [];
  const plugins = [];
  const hooks = new Map();
  const interceptors = [];
  const restHeaderFns = [];
  const staticAssets = createStaticAssets();

  const app = {
    config,
    plugins,

    /** Adds a page: handler(ctx) -> { title, body, status?, head?, headers?, cacheable? } or { redirect }. */
    route(pattern, handler, options = {}) {
      // later registrations win (sort is stable), so plugins can replace core pages
      routes.unshift({ ...compileRoute(pattern), handler, pattern, ...options });
      routes.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    },

    /** Adds a raw endpoint (not a page): handler(req, res, ctx). */
    endpoint(method, path, handler) {
      endpoints.push({ method, path, handler });
    },

    /** Adds content to a named place in the templates. */
    slot(name, render, { order = 0 } = {}) {
      const list = slots.get(name) ?? [];
      list.push({ render, order });
      list.sort((a, b) => a.order - b.order);
      slots.set(name, list);
    },

    /**
     * Defines or wraps a component. A later definition receives the previous one
     * as `next`, so a theme or plugin can replace it or decorate it.
     */
    component(name, render) {
      const previous = components.get(name);
      components.set(name, (ctx, ...args) => render(ctx, ...args, previous));
    },

    /**
     * Registers a callback for a named hook (see app.runHooks, app.emit).
     * Core hooks: 'render.error' ({ error, status, ctx, req, url }) after a
     * page or endpoint failed with an unexpected error (status 500) or the
     * REST API was unreachable (503); called without waiting for it.
     */
    hook(name, fn) {
      hooks.set(name, [...(hooks.get(name) ?? []), fn]);
    },

    /**
     * Adds headers to every REST request made while answering a request:
     * fn(req, session) -> { header: value } (synchronous; session is null for
     * anonymous visitors). E.g. plugins/cookies: X-CORRELATION-ID.
     */
    restHeaders(fn) {
      restHeaderFns.push(fn);
    },

    /** The headers app.restHeaders callbacks give for a request. */
    restHeadersFor(req, session) {
      return Object.assign({}, ...restHeaderFns.map((fn) => fn(req, session)));
    },

    /**
     * Serves static files of a plugin: a file or a whole directory (read once
     * at startup: files added later are not served) under urlPath, e.g.
     *   app.asset('/_plugin/my-theme/fonts', new URL('./fonts/', import.meta.url))
     * Text files are compressed (br, gzip) once, on the first request. Use
     * app.assetUrl(path) in pages: it adds ?v=<content hash>, and such URLs
     * are cached by browsers for a year (immutable); without it, for an hour.
     * Only files that exist under the directory are served (no path traversal).
     */
    asset(urlPath, fileOrDir, options) {
      staticAssets.add(urlPath, fileOrDir instanceof URL ? fileURLToPath(fileOrDir) : fileOrDir, options);
    },

    /** URL of a file served by app.asset, with a content hash (immutable caching). */
    assetUrl(urlPath) {
      return staticAssets.url(urlPath);
    },

    /**
     * A browser script only some pages load (an editor, a designer), not part
     * of the one bundle. Pages ask for it with the route option
     * { scripts: [id] }, page.scripts = [id] or ctx.useScript(id) while
     * rendering; it is served from a hashed, immutable URL, deferred.
     */
    pageScript(id, file) {
      staticAssets.addPageFile('js', id, file instanceof URL ? fileURLToPath(file) : file);
    },

    /** A stylesheet only some pages load: { styles: [id] }, page.styles, ctx.useStyle(id). */
    pageStyle(id, file) {
      staticAssets.addPageFile('css', id, file instanceof URL ? fileURLToPath(file) : file);
    },

    /** URL of a page script or style (throws for an unknown id). */
    pageFileUrl(kind, id) {
      return staticAssets.pageFileUrl(kind, id);
    },

    /**
     * Forgets cached data after a write, so the next visitors see the change:
     *   site: true   the Site object changed (dspace.cms.* texts, appearance):
     *                every cached page and the shared REST answers about the Site
     *   all: true    every cached page and every shared REST answer
     *   paths: ['/items/<uuid>', …]  cached pages of these paths (any query, any language)
     *   rest: ['/api/core/communities/<uuid>', …]  shared REST answers whose URL
     *                contains one of these strings
     * Both caches live in this process: other processes of the same
     * installation see the change after CACHE_TTL_MS (pages) / SHARED_TTL_MS
     * (shared REST data) at the latest.
     */
    invalidate({ site = false, all = false, paths = [], rest = [] } = {}) {
      const pages = app.pageCache;
      if (site || all) {
        pages?.clear();
        if (all) {
          clearSharedCache();
        } else {
          purgeSharedCache((url) => url.includes('/api/core/sites'));
        }
      } else if (paths.length && pages) {
        pages.purge((key) => {
          const path = key.slice(key.indexOf('|') + 1).split('?')[0].replace(/\/$/, '');
          return paths.some((p) => p.replace(/\/$/, '') === path);
        });
      }
      if (rest.length) {
        purgeSharedCache((url) => rest.some((part) => url.includes(part)));
      }
    },

    messages(byLanguage) {
      for (const [lang, entries] of Object.entries(byLanguage)) {
        messages[lang] = { ...messages[lang], ...entries };
      }
    },

    /**
     * Adds a CSS file (URL or path) to the page stylesheet. { scope: 'user' }
     * puts it into a second stylesheet that only pages of logged-in visitors
     * (and pages that ask for it with page.ui = true) load, so anonymous pages
     * stay as small as they are.
     */
    style(file, { scope = 'all' } = {}) {
      (scope === 'user' ? userStyles : styles).push(readFileSync(file instanceof URL ? fileURLToPath(file) : file, 'utf8'));
    },

    /** Adds a browser script (URL or path); bundled into one deferred file ({ scope: 'user' }: see style). */
    script(file, { scope = 'all' } = {}) {
      (scope === 'user' ? userScripts : scripts).push(readFileSync(file instanceof URL ? fileURLToPath(file) : file, 'utf8'));
    },

    /**
     * Adds a small browser script that must run before the first paint (it
     * sets attributes on <html> from localStorage and the like). Snippets go,
     * in registration order, into one file the layout loads as the last
     * element of <head>, blocking (no defer). Pages have no inline scripts
     * (the Content-Security-Policy allows none): a snippet that depends on
     * the page reads data attributes of <html> and does nothing without them.
     */
    headScript(file) {
      headScripts.push(readFileSync(file instanceof URL ? fileURLToPath(file) : file, 'utf8'));
    },

    /**
     * Runs before every page handler: guard(ctx, route). It may throw
     * ctx.redirect(…) or ctx.fail(…). Keep it cheap: it runs for anonymous
     * visitors too (return at once when it does not apply).
     */
    guard(fn) {
      guards.push(fn);
    },

    /**
     * Runs for every page request (GET/HEAD) of an anonymous visitor before
     * the page cache: intercept(req, url) -> a local path to redirect to, or
     * null. Must be cheap and synchronous (e.g. a cookie test); the auth
     * plugin uses it to finish an external login wherever DSpace sends the
     * browser back.
     */
    intercept(fn) {
      interceptors.push(fn);
    },

    /** The first interceptor's redirect for this request, or null. */
    interception(req, url) {
      for (const fn of interceptors) {
        const location = fn(req, url);
        if (location) {
          return location;
        }
      }
      return null;
    },

    /**
     * Adds or changes an entry of a menu ('admin', 'user', …). An entry with an
     * id that is already there is merged into it, so a later plugin can replace
     * the link of an entry that points to dspace-angular:
     *   app.menu('admin', { id: 'registries_metadata', href: '/admin/registries/metadata' })
     * See src/core/menu.mjs for the fields.
     */
    menu(menuId, entry) {
      if (!entry?.id) {
        throw new Error(`menu ${menuId}: entry needs an id`);
      }
      const entries = menus.get(menuId) ?? new Map();
      const merged = { order: 0, ...entries.get(entry.id), ...entry };
      if (entry.href !== undefined) {
        delete merged.angular; // a local page replaces the dspace-angular link
      }
      entries.set(entry.id, merged);
      menus.set(menuId, entries);
      for (const name of [merged.feature, merged.anyFeature, merged.features].flat()) {
        if (typeof name === 'string') {
          siteFeatureNames.add(name);
        }
      }
    },

    /** Registered entries of a menu (unresolved), by id. */
    menuEntries(menuId) {
      return [...(menus.get(menuId)?.values() ?? [])];
    },

    menuIds() {
      return [...menus.keys()];
    },

    /**
     * Site authorization features a logged-in page may need (ctx.can(…));
     * all of them are asked for in one request. Menu entries add theirs.
     */
    siteFeatures(...names) {
      for (const name of names.flat()) {
        siteFeatureNames.add(name);
      }
    },

    siteFeatureNames() {
      return [...siteFeatureNames].sort();
    },

    async use(plugin) {
      const mod = typeof plugin === 'string' ? (await import(plugin)).default : plugin;
      plugins.push(mod.name ?? '(anonymous)');
      await mod.setup(app);
    },

    // ---- used by the server and templates ---------------------------------

    match(pathname) {
      for (const route of routes) {
        const m = pathname.match(route.regex);
        if (m) {
          const params = {};
          if (route.names) {
            route.names.forEach((name, i) => {
              params[name] = decodeURIComponent(m[i + 1]);
            });
          } else {
            m.slice(1).forEach((value, i) => {
              params[i] = value;
            });
          }
          return { route, params };
        }
      }
      return null;
    },

    findEndpoint(method, pathname) {
      // a path ending with "*" matches every path that starts with the part before it
      return endpoints.find((e) => (e.method === method || e.method === '*')
        && (e.path === pathname || (e.path.endsWith('*') && pathname.startsWith(e.path.slice(0, -1)))));
    },

    /** Renders every contribution to a slot. */
    renderSlot(ctx, name, ...args) {
      return (slots.get(name) ?? []).map((s) => s.render(ctx, ...args));
    },

    hasSlot(name) {
      return (slots.get(name) ?? []).length > 0;
    },

    renderComponent(ctx, name, ...args) {
      const render = components.get(name);
      if (!render) {
        throw new Error(`Unknown component: ${name}`);
      }
      return render(ctx, ...args);
    },

    /**
     * Starts, for a logged-in visitor, a request the page will make anyway, at
     * the start of the request, so it runs alongside the guards and the
     * handler instead of after them. `fn(ctx)` must call the same client
     * with the same URL as the code that needs the answer: the client of a
     * request answers a repeated URL from the first call. Errors are logged
     * here and seen again by that code.
     * @param {(ctx: object) => Promise<unknown>|null} fn
     */
    prefetch(fn) {
      prefetchers.push(fn);
    },
    runPrefetch(ctx) {
      for (const fn of prefetchers) {
        // awaited again (and its error handled) by the code that needs it
        Promise.resolve().then(() => fn(ctx)).catch((error) => console.error('prefetch', error));
      }
    },

    async runGuards(ctx, route) {
      for (const fn of guards) {
        await fn(ctx, route);
      }
    },

    async runHooks(name, ...args) {
      for (const fn of hooks.get(name) ?? []) {
        await fn(...args);
      }
    },

    /** Calls a hook's callbacks without waiting; their failures are logged. */
    emit(name, ...args) {
      for (const fn of hooks.get(name) ?? []) {
        Promise.resolve()
          .then(() => fn(...args))
          .catch((error) => console.error(`hook ${name} failed:`, error));
      }
    },

    hasHook(name) {
      return (hooks.get(name) ?? []).length > 0;
    },

    staticAssets,

    /**
     * t(key, vars) for a language: its text, else the first language's, else
     * the key. t.lookup(key) is the text in this very language or undefined
     * (no fallback), for texts that have a source of their own, e.g. the
     * labels of a submission form (plugins/submission/form-texts.mjs).
     */
    translator(lang) {
      const own = messages[lang] ?? {};
      const fallback = messages[config.languages[0]] ?? {};
      const t = (key, vars) => {
        let text = own[key] ?? fallback[key] ?? key;
        if (vars) {
          text = text.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
        }
        return text;
      };
      t.lookup = (key) => (Object.hasOwn(own, key) ? own[key] : undefined);
      return t;
    },

    bundle() {
      return {
        css: styles.join('\n'),
        js: scripts.join('\n;\n'),
        headJs: headScripts.join('\n;\n'),
        userCss: userStyles.join('\n'),
        userJs: userScripts.join('\n;\n'),
      };
    },
  };

  /** Shorthands for templates: ctx.c.itemCard(item) instead of app.renderComponent(ctx, 'itemCard', item). */
  app.componentProxy = (ctx) => new Proxy({}, {
    get: (_, name) => (...args) => app.renderComponent(ctx, name, ...args),
  });

  app.html = html;
  return app;
}
