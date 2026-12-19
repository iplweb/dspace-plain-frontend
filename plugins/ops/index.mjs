// Operations: health endpoints for load balancers and container runtimes,
// security headers and a Content-Security-Policy for every page. The process
// side (cluster, graceful shutdown, proxy trust, access log) is in serve.mjs,
// the production entry point. Settings: settings.mjs, docs/deployment.md.
//
//   GET /healthz  200 while the process runs (liveness)
//   GET /readyz   200 when the REST API answers, 503 when it does not or the
//                 process is shutting down (readiness)

import { raw } from '../../src/core/html.mjs';
import { cspHeaderName, inlineStyleHashes, pagePolicy } from './csp.mjs';
import { opsSettings } from './settings.mjs';

function originOf(url) {
  try {
    return url ? new URL(url).origin : null;
  } catch (error) {
    if (error instanceof TypeError) {
      return null;
    }
    throw error;
  }
}

function sendJson(req, res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(req.method === 'HEAD' ? undefined : text);
}

export default {
  name: 'ops',
  setup(app) {
    const settings = opsSettings(process.env, app.config.ops);
    const formAction = [...new Set([originOf(app.config.angularUrl), originOf(app.config.loginUrl)].filter(Boolean))];
    const headerName = cspHeaderName(settings);
    // the external login page (plugins/auth/external.mjs) fetches from the REST API in the browser
    const connectSrc = [originOf(app.config.publicRest)].filter(Boolean);
    const basePolicy = pagePolicy(settings, {}, { formAction, connectSrc });
    const policies = new WeakMap(); // request -> policy of the page rendered for it
    const started = Date.now();

    const ops = {
      settings,
      /** true while shutting down: /readyz answers 503, responses close their connection. */
      draining: false,
      /** The CSP of the page rendered for this request (error pages), else the policy without style hashes. */
      cspFor: (req) => policies.get(req) ?? basePolicy,
      ready: null,
    };
    app.ops = ops;

    // ---- health ------------------------------------------------------------
    let readyCheck = null; // { at, result } or { promise }
    async function checkRest() {
      const t0 = performance.now();
      try {
        const response = await fetch(`${app.config.rest}/api`, {
          headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(settings.readyTimeoutMs),
        });
        await response.arrayBuffer();
        return { ok: response.ok, status: response.status, ms: Math.round(performance.now() - t0) };
      } catch (error) {
        if (error instanceof TypeError || error.name === 'TimeoutError') {
          return { ok: false, error: error.name === 'TimeoutError' ? 'timeout' : error.cause?.code ?? error.message };
        }
        throw error;
      }
    }
    ops.ready = async () => {
      const now = Date.now();
      if (readyCheck?.result && now - readyCheck.at < settings.readyCacheMs) {
        return readyCheck.result;
      }
      if (!readyCheck?.promise) {
        const promise = checkRest().then((result) => {
          readyCheck = { at: Date.now(), result };
          return result;
        }, (error) => {
          readyCheck = null;
          throw error;
        });
        readyCheck = { ...readyCheck, promise };
      }
      return readyCheck.promise;
    };

    for (const method of ['GET', 'HEAD']) {
      app.endpoint(method, '/healthz', (req, res) => {
        sendJson(req, res, 200, { status: 'ok', uptimeS: Math.round((Date.now() - started) / 1000), pid: process.pid });
      });
      app.endpoint(method, '/readyz', async (req, res) => {
        if (ops.draining) {
          sendJson(req, res, 503, { status: 'shutting down' });
          return;
        }
        const rest = await ops.ready();
        sendJson(req, res, rest.ok ? 200 : 503, { status: rest.ok ? 'ok' : 'rest unavailable', rest });
      });
    }

    // ---- security headers and CSP of pages ---------------------------------
    // Kept in page.headers, so they are cached with the page. The document
    // is wrapped at app.renderComponent, so this sees the final HTML whatever
    // order plugins and the theme wrapped the document component in.
    const pageHeaders = {};
    if (settings.securityHeaders) {
      pageHeaders['X-Content-Type-Options'] = 'nosniff';
      pageHeaders['Referrer-Policy'] = settings.referrerPolicy;
    }
    if (settings.csp === 'off' && !settings.securityHeaders) {
      return;
    }
    const renderComponent = app.renderComponent;
    app.renderComponent = function renderWithPolicy(ctx, name, ...args) {
      const result = renderComponent.call(this, ctx, name, ...args);
      if (name !== 'document') {
        return result;
      }
      return Promise.resolve(result).then((document) => {
        const page = args[0];
        const headers = { ...pageHeaders };
        let out = document;
        if (settings.csp !== 'off') {
          out = String(document);
          const policy = pagePolicy(settings, inlineStyleHashes(out), { formAction, connectSrc, extra: ctx.cspSources });
          headers[headerName] = policy;
          if (ctx.req) {
            policies.set(ctx.req, policy);
          }
          out = raw(out);
        }
        if (page && typeof page === 'object') {
          page.headers = { ...headers, ...page.headers };
        }
        return out;
      });
    };
  },
};
