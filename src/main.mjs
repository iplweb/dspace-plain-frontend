// Entry point: node src/main.mjs  (CONFIG=path/to/config.mjs, relative to the project root, for another config)
// Settings: environment variables, then local/plain.env (ENV_FILE=… for another
// file; written by `make configure`), then the defaults in plain.config.mjs.

import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createApp } from './core/app.mjs';
import { ROOT, loadEnvFile, resolveModule } from './core/catalog.mjs';
import { createServer } from './core/server.mjs';

/** A plugin reference: a name (local/, contrib/, core), a path from the project root, or a package. */
const resolve = (ref) => resolveModule(ref, 'plugin');

export async function buildApp(config) {
  const app = createApp(config);
  await app.use(resolve('./src/layout/index.mjs'));
  await app.use(resolve('./src/ui/index.mjs')); // forms kit for logged-in pages
  for (const plugin of config.plugins) {
    await app.use(resolve(plugin));
  }
  if (config.theme) {
    await app.use(resolveModule(config.theme, 'theme'));
  }
  return app;
}

export async function loadConfig() {
  loadEnvFile();
  const file = path.resolve(ROOT, process.env.CONFIG || 'plain.config.mjs');
  return (await import(pathToFileURL(file).href)).default;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = await loadConfig();
  const app = await buildApp(config);
  const server = createServer(app);
  server.listen(config.port, config.host, () => {
    console.log(`dspace-plain-frontend http://localhost:${config.port}  REST ${config.rest}`
      + `  plugins: ${app.plugins.join(', ')}`);
  });
}
