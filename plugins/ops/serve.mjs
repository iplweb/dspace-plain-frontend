// Production entry point: node plugins/ops/serve.mjs  (CONFIG=… as for src/main.mjs)
//
// - WORKERS=N|auto: node:cluster with N worker processes (default 1: no
//   cluster). Each worker has its own page cache and its own REST cache;
//   app.invalidate() in one worker is passed to all of them. Logged-in
//   sessions live in the worker that created them (session ids start with
//   "w<index>."); a request that reaches another worker is passed to the
//   owner over a Unix socket. A worker that dies is started again (with its
//   index; its sessions are lost, as on a restart).
// - SIGTERM / SIGINT: stop accepting connections, /readyz answers 503,
//   requests in progress finish (at most SHUTDOWN_TIMEOUT_MS), queued error
//   reports are sent, then the process exits 0.
// - Every request goes through http.mjs (proxy trust, security headers,
//   access log).
//
// The ops plugin (plugins/ops/index.mjs) must be among the plugins; it is
// added here when the configuration does not list it.

import cluster from 'node:cluster';
import { mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createSessionStore } from '../../src/core/auth.mjs';
import { createServer } from '../../src/core/server.mjs';
import { resolveModule } from '../../src/core/catalog.mjs';
import { buildApp, loadConfig } from '../../src/main.mjs';
import { wrapListener } from './http.mjs';
import { opsSettings } from './settings.mjs';

const OPS_PLUGIN = 'ops';

/** The core session store, with ids that name the worker: "w<index>.<random>". */
export function workerSessionStore(index, options) {
  const inner = createSessionStore(options);
  const prefix = `w${index}.`;
  const own = (id) => (typeof id === 'string' && id.startsWith(prefix) ? id.slice(prefix.length) : null);
  const outer = (session) => {
    if (session && !session.id.startsWith(prefix)) {
      session.id = prefix + session.id;
    }
    return session;
  };
  return {
    get: (id) => {
      const raw = own(id);
      return raw ? outer(inner.get(raw)) : null;
    },
    create: (data) => outer(inner.create(data)),
    delete: (id) => {
      const raw = own(id);
      if (raw) {
        inner.delete(raw);
      }
    },
    sweep: () => inner.sweep(),
    size: () => inner.size(),
  };
}

/**
 * Builds the app and the server and starts listening.
 * options: config, worker ({ index, socketDir } in cluster mode), log.
 * Returns { app, server, shutdown(reason) }.
 */
export async function startWorker({ config, worker = null, log } = {}) {
  const ops = resolveModule(OPS_PLUGIN);
  const plugins = config.plugins.some((p) => resolveModule(p) === ops) ? config.plugins
    : [...config.plugins, OPS_PLUGIN];
  const app = await buildApp({ ...config, plugins });
  const settings = app.ops.settings;
  const socketPathOf = (index) => path.join(worker.socketDir, `w${index}.sock`);
  const clusterInfo = worker ? { index: worker.index, socketPathOf } : null;
  if (worker) {
    // the inner store keeps raw ids; the store hands out prefixed ones
    app.sessions = workerSessionStore(worker.index, config.session);
    // the other workers forget the same pages / REST data
    const invalidate = app.invalidate;
    app.invalidate = (options = {}) => {
      invalidate(options);
      process.send?.({ type: 'plain:invalidate', options, from: worker.index });
    };
    process.on('message', (message) => {
      if (message?.type === 'plain:invalidate' && message.from !== worker.index) {
        invalidate(message.options);
      }
    });
  }
  const server = createServer(app);
  const core = server.listeners('request')[0];
  server.removeAllListeners('request');
  server.on('request', wrapListener(app, core, { cluster: clusterInfo, log }));

  let internal = null;
  if (worker) {
    internal = http.createServer(wrapListener(app, core, { cluster: clusterInfo, internal: true, log }));
    internal.keepAliveTimeout = 65000;
    rmSync(socketPathOf(worker.index), { force: true }); // left by a worker that died
    // exclusive: this worker's own socket, not shared through the cluster primary
    await new Promise((resolve) => internal.listen({ path: socketPathOf(worker.index), exclusive: true }, resolve));
  }
  await new Promise((resolve) => server.listen(config.port, config.host, resolve));

  let closing = null;
  function shutdown(reason) {
    closing ??= (async () => {
      app.ops.draining = true;
      console.log(`${reason}: shutting down${worker ? ` worker ${worker.index}` : ''} (pid ${process.pid})`);
      if (settings.shutdownDelayMs) {
        // let load balancers see /readyz fail before the port closes
        await new Promise((r) => setTimeout(r, settings.shutdownDelayMs));
      }
      const closed = Promise.all([server, internal].filter(Boolean).map((s) => new Promise((r) => {
        s.close(r);
        s.closeIdleConnections();
      })));
      const timer = setTimeout(() => {
        console.warn(`requests still running after ${settings.shutdownTimeoutMs} ms: closing their connections`);
        server.closeAllConnections();
        internal?.closeAllConnections();
      }, settings.shutdownTimeoutMs);
      timer.unref();
      await closed;
      clearTimeout(timer);
      if (app.errorReporter) {
        await app.errorReporter.flush(2000);
      }
    })();
    return closing;
  }
  return { app, server, internal, shutdown };
}

function onSignals(fn) {
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => fn(signal));
  }
}

async function runPrimary(config, settings) {
  const socketDir = path.join(os.tmpdir(), `plain-${process.pid}`);
  mkdirSync(socketDir, { recursive: true, mode: 0o700 });
  const byIndex = new Map();
  const crashes = new Map(); // index -> recent crash times
  let stopping = false;

  function fork(index) {
    const worker = cluster.fork({ PLAIN_WORKER_INDEX: String(index), PLAIN_SOCKET_DIR: socketDir });
    byIndex.set(index, worker);
    worker.on('message', (message) => {
      if (message?.type === 'plain:invalidate') {
        for (const other of byIndex.values()) {
          if (other !== worker && other.isConnected()) {
            other.send(message);
          }
        }
      }
    });
    worker.on('exit', (code, signal) => {
      if (byIndex.get(index) === worker) {
        byIndex.delete(index);
      }
      if (stopping) {
        return;
      }
      const now = Date.now();
      const recent = (crashes.get(index) ?? []).filter((t) => now - t < 60000);
      recent.push(now);
      crashes.set(index, recent);
      const delay = Math.min(30000, 250 * 2 ** (recent.length - 1));
      console.error(`worker ${index} (pid ${worker.process.pid}) exited (${signal ?? code}); `
        + `starting it again in ${delay} ms`);
      setTimeout(() => {
        if (!stopping) {
          fork(index);
        }
      }, delay).unref();
    });
  }

  for (let index = 0; index < settings.workers; index += 1) {
    fork(index);
  }
  console.log(`dspace-plain-frontend http://localhost:${config.port}  REST ${config.rest}  `
    + `${settings.workers} workers (primary pid ${process.pid})`);

  onSignals((signal) => {
    stopping = true;
    console.log(`${signal}: stopping ${byIndex.size} workers`);
    const exits = [...byIndex.values()].map((worker) => new Promise((resolve) => {
      worker.once('exit', resolve);
      worker.process.kill('SIGTERM');
    }));
    const limit = setTimeout(() => {
      console.error('workers did not stop in time: killing them');
      for (const worker of byIndex.values()) {
        worker.process.kill('SIGKILL');
      }
    }, settings.shutdownDelayMs + settings.shutdownTimeoutMs + 5000);
    limit.unref();
    Promise.all(exits).then(() => {
      rmSync(socketDir, { recursive: true, force: true });
      process.exit(0);
    });
  });
}

async function runWorker(config) {
  const worker = cluster.isWorker
    ? { index: Number(process.env.PLAIN_WORKER_INDEX), socketDir: process.env.PLAIN_SOCKET_DIR }
    : null;
  const { app, shutdown } = await startWorker({ config, worker });
  if (!worker) {
    console.log(`dspace-plain-frontend http://localhost:${config.port}  REST ${config.rest}`
      + `  plugins: ${app.plugins.join(', ')}`);
  }
  onSignals((signal) => {
    shutdown(signal).then(() => process.exit(0));
  });
  if (worker) {
    // the primary went away without telling us (killed): stop too
    process.on('disconnect', () => {
      shutdown('primary gone').then(() => process.exit(0));
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const config = await loadConfig();
  const settings = opsSettings(process.env, config.ops);
  if (cluster.isPrimary && settings.workers > 1) {
    await runPrimary(config, settings);
  } else {
    await runWorker(config);
  }
}
