// Reports server and browser errors to Sentry or GlitchTip once SENTRY_DSN is
// set.
//
// Error reporting to Sentry / GlitchTip (dspace-iplweb O1, docs/error-reporting.md
// in dspace-iplweb), without the Sentry SDK. Off until SENTRY_DSN_FRONTEND or
// SENTRY_DSN is set (see sentry.mjs for every setting).
//
// - Server: pages and endpoints that fail (core hook render.error: HTTP 500,
//   and 503 when the REST API does not answer), uncaught exceptions and
//   unhandled rejections of the process (reported, then the process exits
//   as Node would). Tag component=ssr.
// - Browser: a small script in the bundle posts uncaught errors to
//   POST /_plain/errors; this server checks the origin, rate-limits per
//   visitor and per process, samples, scrubs and forwards them. Tag
//   component=browser. The DSN stays on the server.
// Every event is scrubbed (scrub.mjs: no cookies, auth headers, e-mails, IPs,
// tokens) and the same error is sent at most once a minute per process.
//
// Other plugins may report too: app.errorReporter?.captureException(error, { tags }).

import { HttpError } from '../../../src/core/server.mjs';
import { createRepeatFilter, isIgnored, scrubEvent } from './scrub.mjs';
import {
  baseEvent, createTransport, errorReportingSettings, exceptionValues, parseStack,
} from './sentry.mjs';

const BROWSER_BODY_LIMIT = 16 * 1024;
const REQUEST_HEADERS = ['user-agent', 'accept-language', 'host'];
let processHandlersInstalled = false;

/** Request data of an event: method, URL and a few harmless headers. */
function requestData(req, url) {
  const proto = req.headers['x-forwarded-proto'] === 'https' || req.socket?.encrypted ? 'https' : 'http';
  const headers = {};
  for (const name of REQUEST_HEADERS) {
    if (req.headers[name]) {
      headers[name] = String(req.headers[name]);
    }
  }
  return {
    method: req.method,
    url: `${proto}://${req.headers.host ?? 'localhost'}${url.pathname}`,
    query_string: url.search.slice(1),
    headers,
  };
}

/** Per-key fixed-window counter: at most `limit` hits per `windowMs` (0 = unlimited). */
export function createLimiter(limit, windowMs = 60000, maxKeys = 10000, now = Date.now) {
  const counts = new Map();
  return (key) => {
    if (!limit) {
      return true;
    }
    const time = now();
    let entry = counts.get(key);
    if (!entry || time - entry.start >= windowMs) {
      counts.delete(key);
      entry = { start: time, count: 0 };
      counts.set(key, entry);
      if (counts.size > maxKeys) {
        counts.delete(counts.keys().next().value);
      }
    }
    entry.count += 1;
    return entry.count <= limit;
  };
}

async function readJson(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      return { tooLarge: true };
    }
    chunks.push(chunk);
  }
  try {
    return { body: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { body: null };
    }
    throw error;
  }
}

/** The name an error report is grouped under: route pattern, endpoint path, else the URL path. */
export function transactionName(ctx, url) {
  if (ctx?.route?.pattern) {
    return String(ctx.route.pattern);
  }
  if (ctx?.endpoint?.path) {
    return String(ctx.endpoint.path);
  }
  return url.pathname;
}

const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

/**
 * The reporter: { settings, transport, captureException(error, extra), captureEvent(event, hint) }.
 * options: settings (else from process.env), fetchImpl, random, now.
 */
export function createReporter(options = {}) {
  const settings = options.settings ?? errorReportingSettings(process.env);
  if (!settings.dsn) {
    return null;
  }
  const transport = createTransport(settings.dsn, { fetchImpl: options.fetchImpl });
  const isNew = createRepeatFilter(60000, 200, options.now);
  const reporter = {
    settings,
    transport,
    /** Scrubs, filters and queues an event; its id, or null when it is not sent. */
    captureEvent(event, hint) {
      if (isIgnored(event)) {
        return null;
      }
      const scrubbed = scrubEvent(event, hint);
      if (!scrubbed || !isNew(scrubbed)) {
        return null;
      }
      return transport.capture(scrubbed);
    },
    /** extra: { tags, request, transaction, level, extra } */
    captureException(error, extra = {}) {
      const event = baseEvent(settings, { level: extra.level, tags: { component: 'ssr', ...extra.tags } });
      event.exception = { values: exceptionValues(error) };
      if (extra.request) {
        event.request = extra.request;
      }
      if (extra.transaction) {
        event.transaction = extra.transaction;
      }
      if (extra.extra) {
        event.extra = extra.extra;
      }
      return reporter.captureEvent(event, { originalException: error });
    },
    flush: (ms) => transport.flush(ms),
  };
  return reporter;
}

function installProcessHandlers(reporter) {
  if (processHandlersInstalled) {
    return;
  }
  processHandlersInstalled = true;
  const fatal = (error, origin) => {
    reporter.captureException(error, { level: 'fatal', tags: { mechanism: origin } });
    console.error(`${origin}:`, error);
    // as Node does without a listener: the process ends (after the report left, at most 2 s)
    reporter.flush(2000).finally(() => process.exit(1));
  };
  process.on('uncaughtException', (error) => fatal(error, 'uncaughtException'));
  process.on('unhandledRejection', (reason) => fatal(reason, 'unhandledRejection'));
}

export default {
  name: 'iplweb-error-reporting',
  setup(app) {
    const options = app.config.errorReporting ?? {};
    const settings = options.settings ?? errorReportingSettings(process.env);
    for (const problem of settings.problems ?? []) {
      console.warn(`error reporting: ${problem}`);
    }
    const reporter = createReporter({ ...options, settings });
    if (!reporter) {
      return; // off: nothing registered, pages unchanged
    }
    app.errorReporter = reporter;
    if (options.processHandlers !== false) {
      installProcessHandlers(reporter);
    }

    app.hook('render.error', ({ error, status, ctx, req, url }) => {
      reporter.captureException(error, {
        level: status === 503 ? 'warning' : 'error',
        tags: { 'http.status': String(status), logged_in: ctx?.session ? 'yes' : 'no' },
        // the route or endpoint pattern (/items/:id, /bitstreams/*), not the URL:
        // GlitchTip groups by it, one issue per UUID would be one issue per file
        transaction: transactionName(ctx, url),
        request: requestData(req, url),
      });
    });

    if (!settings.browser) {
      return;
    }
    app.script(new URL('./browser.js', import.meta.url));
    const random = options.random ?? Math.random;
    const perVisitor = createLimiter(settings.browserRateLimit, 60000, 10000, options.now);
    const perProcess = createLimiter(settings.browserGlobalLimit, 60000, 1, options.now);

    app.endpoint('POST', '/_plain/errors', async (req, res, ctx) => {
      const done = (status) => {
        res.writeHead(status, { 'Cache-Control': 'no-store' });
        res.end();
      };
      try {
        ctx.checkOrigin();
      } catch (error) {
        if (error instanceof HttpError) {
          done(403); // another site posting here
          return;
        }
        throw error;
      }
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
        done(415);
        return;
      }
      const { body, tooLarge } = await readJson(req, BROWSER_BODY_LIMIT);
      if (tooLarge) {
        done(413);
        return;
      }
      if (!body || typeof body !== 'object' || !text(body.message, 1) && !text(body.stack, 1)) {
        done(400);
        return;
      }
      const ip = req.clientIp ?? req.socket.remoteAddress ?? '';
      if (!perVisitor(ip) || !perProcess('all')) {
        done(429);
        return;
      }
      if (random() >= settings.browserSampleRate) {
        done(204); // not sampled
        return;
      }
      const pageUrl = text(body.url, 2000);
      let origin = '';
      try {
        origin = new URL(pageUrl).origin;
      } catch (error) {
        if (!(error instanceof TypeError)) {
          throw error;
        }
      }
      const event = baseEvent(settings, {
        platform: 'javascript',
        tags: { component: 'browser', mechanism: body.kind === 'unhandledrejection' ? 'unhandledrejection' : 'onerror' },
      });
      delete event.contexts; // the server's Node version says nothing about the browser
      event.exception = {
        values: [{
          type: text(body.type, 200) || 'Error',
          value: text(body.message, 2000),
          stacktrace: {
            frames: parseStack(text(body.stack, 16000), { inApp: (file) => Boolean(origin) && file.startsWith(origin) }),
          },
        }],
      };
      event.request = { url: pageUrl, headers: { 'User-Agent': String(req.headers['user-agent'] ?? '') } };
      event.transaction = pageUrl ? (() => {
        try {
          return new URL(pageUrl).pathname;
        } catch (error) {
          if (error instanceof TypeError) {
            return undefined;
          }
          throw error;
        }
      })() : undefined;
      reporter.captureEvent(event);
      done(204);
    });
  },
};
