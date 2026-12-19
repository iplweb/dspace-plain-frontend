// The frontend for tools/a11y/nvda/run.sh: one server per profile on
// 127.0.0.1, as tools/a11y/audit.mjs starts them (theme dspace or plain,
// Polish first, no cache). Prints one line "<profile> <port>" per server,
// then "ready", and runs until it is stopped.
//
//   NVDA_PROFILES   profiles: dspace, plain, iplweb (default dspace,plain,iplweb)
//   NVDA_PORT       port of the first one; the next ones follow (default 4481)
//   REST            the DSpace REST API (default http://localhost:18080/server)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import config from '../../../plain.config.mjs';
import { presetById } from '../../../contrib/themes/iplweb/engine/presets.mjs';
import { createServer } from '../../../src/core/server.mjs';
import { buildApp } from '../../../src/main.mjs';

const env = process.env;
const REST = env.REST || 'http://localhost:18080/server';
const PROFILES = (env.NVDA_PROFILES || 'dspace,plain,iplweb').split(',').map((s) => s.trim()).filter(Boolean);
const PORT = Number(env.NVDA_PORT || 4481);
const LANGUAGE = 'pl';

// The iplweb profile as in tools/a11y/audit.mjs: the university preset, the
// portal home page, and the plugins iplweb's installations run (among them
// the header's quick search with suggestions).
const PORTAL = {
  brand: { title: { pl: 'Repozytorium', en: 'Repository' }, subtitle: { pl: 'Otwarte zasoby nauki', en: 'Open science' } },
  nav: { home: true },
  hero: { title: { pl: 'Wiedza\nw otwartym dostępie', en: 'Knowledge\nin open access' } },
  popular: { queries: ['test'] },
  stats: { counters: ['items', 'authors'] },
  communities: {},
  recent: {},
  browse: true,
};

const siteDirs = [];
// run.sh stops it with SIGTERM: remove the iplweb site files then
process.on('SIGTERM', () => {
  for (const dir of siteDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(0);
});

function profileConfig(name) {
  if (name === 'dspace' || name === 'plain') {
    return { theme: name, plugins: [] };
  }
  if (name === 'iplweb') {
    const dir = mkdtempSync(path.join(tmpdir(), 'plain-nvda-iplweb-'));
    siteDirs.push(dir);
    mkdirSync(path.join(dir, 'appearance'), { recursive: true });
    writeFileSync(path.join(dir, 'portal.json'), JSON.stringify(PORTAL));
    writeFileSync(path.join(dir, 'appearance/theme.json'), JSON.stringify(presetById('university').theme));
    return {
      theme: 'iplweb', siteDir: dir,
      plugins: ['iplweb-site', 'iplweb-portal', 'iplweb-quick-search', 'iplweb-share', 'iplweb-citation', 'iplweb-follow'],
    };
  }
  throw new Error(`unknown profile "${name}" (NVDA_PROFILES: dspace, plain, iplweb)`);
}

for (const [i, name] of PROFILES.entries()) {
  const profile = profileConfig(name);
  const languages = [LANGUAGE, ...config.languages.filter((l) => l !== LANGUAGE)];
  const app = await buildApp({
    ...config, ...profile, plugins: [...config.plugins, ...profile.plugins],
    rest: REST, publicRest: REST, languages, colorScheme: 'auto', cache: { max: 0 },
  });
  const server = createServer(app).listen(PORT + i, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  console.log(`${name} ${server.address().port}`);
}
console.log('ready');
