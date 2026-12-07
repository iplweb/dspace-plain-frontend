// URL -> (load data, render) — shared by the server and the browser.

import { loadHome, loadItem } from './pages.mjs';
import { homePage, itemPage } from './render.mjs';

const UUID = '([0-9a-fA-F-]{36})';
const ROUTES = [
  { pattern: /^\/(?:home)?\/?$/, load: (api) => loadHome(api), render: homePage },
  {
    pattern: new RegExp(`^/(?:items|entities/[^/]+)/${UUID}/?$`),
    load: (api, uuid) => loadItem(api, uuid),
    render: itemPage,
  },
];

/** @returns {{load: Function, render: Function, args: string[]} | null} */
export function route(pathname) {
  for (const r of ROUTES) {
    const m = pathname.match(r.pattern);
    if (m) {
      return { load: r.load, render: r.render, args: m.slice(1) };
    }
  }
  return null;
}
