// Entry point: node src/main.mjs  (CONFIG=path/to/config.mjs to use another config)

import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createApp } from './core/app.mjs';
import { createServer } from './core/server.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

/** Resolves a plugin reference: relative paths against the project root, else a package name. */
function resolve(ref) {
  return ref.startsWith('.') || ref.startsWith('/') ? pathToFileURL(path.resolve(ROOT, ref)).href : ref;
}

export async function buildApp(config) {
  const app = createApp(config);
  await app.use(resolve('./src/layout/index.mjs'));
  await app.use(resolve('./src/ui/index.mjs')); // forms kit for logged-in pages
  for (const plugin of config.plugins) {
    await app.use(resolve(plugin));
  }
  if (config.theme) {
    await app.use(resolve(config.theme));
  }
  return app;
}

export async function loadConfig() {
  const file = process.env.CONFIG ? path.resolve(process.env.CONFIG) : path.join(ROOT, 'plain.config.mjs');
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
