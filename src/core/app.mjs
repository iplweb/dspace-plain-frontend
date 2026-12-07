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
  const userStyles = [];
  const userScripts = [];
  const guards = [];
  const menus = new Map();
  const siteFeatureNames = new Set();
  const endpoints = [];
  const plugins = [];
  const hooks = new Map();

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

    /** Registers a callback for a named hook (see app.runHooks). */
    hook(name, fn) {
      hooks.set(name, [...(hooks.get(name) ?? []), fn]);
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
     * Runs before every page handler: guard(ctx, route). It may throw
     * ctx.redirect(…) or ctx.fail(…). Keep it cheap: it runs for anonymous
     * visitors too (return at once when it does not apply).
     */
    guard(fn) {
      guards.push(fn);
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

    translator(lang) {
      const own = messages[lang] ?? {};
      const fallback = messages[config.languages[0]] ?? {};
      return (key, vars) => {
        let text = own[key] ?? fallback[key] ?? key;
        if (vars) {
          text = text.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
        }
        return text;
      };
    },

    bundle() {
      return {
        css: styles.join('\n'),
        js: scripts.join('\n;\n'),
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
