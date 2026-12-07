// Test site for the dspace-iplweb object actions (iplweb-share,
// iplweb-citation, iplweb-follow) against the fake DSpace: the core plugins
// that draw item, community, collection and search pages, plus the given ones.

import { createApp } from '../../src/core/app.mjs';
import { createServer } from '../../src/core/server.mjs';
import { fakeDSpace } from './fake-dspace.mjs';

const CORE = ['../../src/layout/index.mjs', '../../src/ui/index.mjs', '../../plugins/item/index.mjs',
  '../../plugins/bitstreams/index.mjs', '../../plugins/search/index.mjs', '../../plugins/browse/index.mjs',
  '../../plugins/communities/index.mjs', '../../plugins/entities/index.mjs', '../../plugins/auth/index.mjs',
  '../../plugins/account/index.mjs'];

export async function actsSite(plugins, extraConfig = {}) {
  const dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: 'https://repo.example/server', siteName: 'T',
    languages: ['en', 'pl'], colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1,
    inlineCss: true, pageSize: 10, endUserAgreement: false, ...extraConfig,
  };
  const app = createApp(config);
  for (const p of [...CORE, ...plugins]) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app, server, base, dspace,
    get: (path, headers = {}) => fetch(`${base}${path}`, { redirect: 'manual', headers }),
    async close() {
      server.close();
      await dspace.close();
    },
  };
}

export const md = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).map((value) => ({ value }))]));
