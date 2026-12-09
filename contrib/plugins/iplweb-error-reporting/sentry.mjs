// A minimal Sentry/GlitchTip client without the SDK: settings from the
// environment, DSN parsing, events from Error objects and browser reports,
// and one HTTP request per event to the envelope endpoint
// (POST <origin>/api/<project>/envelope/, https://develop.sentry.dev/sdk/envelopes/).

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';

import { envFlag } from '../../../src/core/settings.mjs';

const PACKAGE = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
export const SDK = { name: 'dspace-plain-frontend.error-reporting', version: PACKAGE.version };

function firstNonBlank(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

/** A number 0 <= rate <= 1 (fallback when the value is not a number). */
export function rate(value, fallback) {
  const number = Number.parseFloat(String(value ?? '').trim());
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(Math.max(number, 0), 1);
}

/** { origin, publicKey, projectId, envelopeUrl } of a DSN, or null when it is not one. */
export function parseDsn(value) {
  let url;
  try {
    url = new URL(value);
  } catch (error) {
    if (error instanceof TypeError) {
      return null; // not a URL at all
    }
    throw error;
  }
  const match = /^(\/(?:.*\/)?)(\d+)\/?$/.exec(url.pathname);
  if (!(url.protocol === 'https:' || url.protocol === 'http:') || !url.username || !url.hostname || !match) {
    return null;
  }
  const prefix = match[1].replace(/\/$/, '');
  return {
    publicKey: decodeURIComponent(url.username),
    projectId: match[2],
    origin: url.origin,
    envelopeUrl: `${url.origin}${prefix}/api/${match[2]}/envelope/`,
  };
}

/**
 * Error reporting settings from the environment (same variables as
 * dspace-iplweb, docs/error-reporting.md there):
 *   SENTRY_DSN_FRONTEND, else SENTRY_DSN   ("off"/"none": off)
 *   SENTRY_ENVIRONMENT (production), SENTRY_RELEASE (dspace-plain-frontend@<version>),
 *   SENTRY_SERVER_NAME (host name of PUBLIC_URL, else of the machine)
 * plain only:
 *   SENTRY_BROWSER (1)                     report browser errors (through this server)
 *   SENTRY_BROWSER_SAMPLE_RATE (1)         share of browser reports forwarded
 *   SENTRY_BROWSER_RATE_LIMIT (10)         browser reports per minute and visitor (IP)
 *   SENTRY_BROWSER_GLOBAL_LIMIT (60)       browser reports per minute and process
 */
export function errorReportingSettings(env) {
  let dsn = firstNonBlank(env.SENTRY_DSN_FRONTEND, env.SENTRY_DSN);
  const problems = [];
  if (/^(off|none)$/i.test(dsn)) {
    dsn = '';
  }
  if (dsn && !parseDsn(dsn)) {
    problems.push('SENTRY_DSN_FRONTEND/SENTRY_DSN is not a Sentry DSN (https://<key>@<host>/<project id>): '
      + 'error reporting stays off');
    dsn = '';
  }
  let serverName = firstNonBlank(env.SENTRY_SERVER_NAME);
  if (!serverName && env.PUBLIC_URL) {
    try {
      serverName = new URL(env.PUBLIC_URL).hostname;
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
    }
  }
  const release = firstNonBlank(env.SENTRY_RELEASE,
    `dspace-plain-frontend@${PACKAGE.version}${env.SOURCE_COMMIT ? `+${env.SOURCE_COMMIT.slice(0, 12)}` : ''}`);
  return {
    dsn,
    environment: firstNonBlank(env.SENTRY_ENVIRONMENT, 'production'),
    release,
    serverName: serverName || os.hostname(),
    browser: envFlag(true, env.SENTRY_BROWSER),
    browserSampleRate: rate(env.SENTRY_BROWSER_SAMPLE_RATE, 1),
    browserRateLimit: Math.max(0, Number.parseInt(env.SENTRY_BROWSER_RATE_LIMIT ?? '10', 10) || 0),
    browserGlobalLimit: Math.max(0, Number.parseInt(env.SENTRY_BROWSER_GLOBAL_LIMIT ?? '60', 10) || 0),
    problems,
  };
}

const V8_FRAME = /^\s*at (?:(.+?) \()?(?:(.+?):(\d+):(\d+)|([^)]+))\)?\s*$/;
const GECKO_FRAME = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/;

/**
 * Sentry frames (oldest call first) from a V8 ("    at fn (file:1:2)") or
 * Firefox/Safari ("fn@file:1:2") stack trace; at most `limit` newest frames.
 */
export function parseStack(stack, { limit = 50, inApp = () => true } = {}) {
  const frames = [];
  for (const line of String(stack ?? '').split('\n')) {
    let m = V8_FRAME.exec(line);
    let frame = null;
    if (m && line.trim().startsWith('at ')) {
      frame = m[2]
        ? { function: m[1] || '?', abs_path: m[2], lineno: Number(m[3]), colno: Number(m[4]) }
        : { function: m[1] || m[5] || '?', abs_path: m[1] ? m[5] : undefined };
    } else if ((m = GECKO_FRAME.exec(line))) {
      frame = { function: m[1] || '?', abs_path: m[2], lineno: Number(m[3]), colno: Number(m[4]) };
    }
    if (frame) {
      if (frame.abs_path) {
        frame.filename = frame.abs_path.replace(/^file:\/\//, '');
        frame.in_app = inApp(frame.abs_path);
      }
      frames.push(frame);
    }
  }
  return frames.slice(0, limit).reverse();
}

const ROOT = new URL('../../../', import.meta.url).pathname;
const serverInApp = (file) => !/node_modules|^node:|^internal\//.test(file) && file.replace(/^file:\/\//, '').startsWith(ROOT);

/** Exception values of an error and its causes (the error itself last, as Sentry expects). */
export function exceptionValues(error) {
  const values = [];
  let current = error;
  for (let depth = 0; current !== undefined && current !== null && depth < 5; depth += 1) {
    if (current instanceof Error) {
      values.unshift({
        type: current.name || 'Error',
        value: String(current.message ?? ''),
        stacktrace: { frames: parseStack(current.stack, { inApp: serverInApp }) },
      });
      current = current.cause;
    } else {
      values.unshift({ type: 'Error', value: typeof current === 'string' ? current : safeJson(current) });
      break;
    }
  }
  return values;
}

function safeJson(value) {
  try {
    return JSON.stringify(value)?.slice(0, 1000) ?? String(value);
  } catch (error) {
    if (error instanceof TypeError) {
      return String(value); // circular or BigInt
    }
    throw error;
  }
}

/** A Sentry event with the fields every report carries. */
export function baseEvent(settings, { platform = 'node', level = 'error', tags = {} } = {}) {
  return {
    event_id: randomUUID().replaceAll('-', ''),
    timestamp: Date.now() / 1000,
    platform,
    level,
    logger: 'dspace-plain-frontend',
    server_name: settings.serverName,
    release: settings.release,
    environment: settings.environment,
    sdk: SDK,
    tags: { ...tags },
    contexts: { runtime: { name: 'node', version: process.version } },
  };
}

/** The Sentry envelope (newline-separated JSON) carrying one event. */
export function envelope(event, dsn) {
  const payload = JSON.stringify(event);
  return `${JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString(), dsn })}\n`
    + `${JSON.stringify({ type: 'event', length: Buffer.byteLength(payload) })}\n${payload}\n`;
}

/**
 * Sends events in the background: at most `concurrency` requests at a time,
 * at most `maxQueue` waiting (more are dropped), a timeout per request, and a
 * pause when the server answers 429 (Retry-After / X-Sentry-Rate-Limits).
 */
export function createTransport(dsn, { concurrency = 4, maxQueue = 100, timeoutMs = 5000, fetchImpl = fetch } = {}) {
  const parsed = parseDsn(dsn);
  if (!parsed) {
    throw new Error('not a Sentry DSN');
  }
  const queue = [];
  const running = new Set();
  let pausedUntil = 0;
  const stats = { sent: 0, failed: 0, dropped: 0 };
  const auth = `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=${SDK.name}/${SDK.version}`;

  async function send(event) {
    if (Date.now() < pausedUntil) {
      stats.dropped += 1;
      return;
    }
    try {
      const response = await fetchImpl(parsed.envelopeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-sentry-envelope', 'X-Sentry-Auth': auth },
        body: envelope(event, dsn),
        signal: AbortSignal.timeout(timeoutMs),
      });
      await response.arrayBuffer();
      if (response.status === 429) {
        const limits = response.headers.get('x-sentry-rate-limits');
        const seconds = Number.parseInt(limits?.split(':')[0] ?? response.headers.get('retry-after') ?? '60', 10);
        pausedUntil = Date.now() + (Number.isFinite(seconds) ? seconds : 60) * 1000;
        stats.dropped += 1;
        return;
      }
      if (!response.ok) {
        stats.failed += 1;
        console.error(`error reporting: ${parsed.origin} answered HTTP ${response.status}`);
        return;
      }
      stats.sent += 1;
    } catch (error) {
      if (!(error instanceof TypeError || error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw error;
      }
      stats.failed += 1;
      console.error(`error reporting: sending to ${parsed.origin} failed:`, error.cause?.code ?? error.message);
    }
  }

  function pump() {
    while (running.size < concurrency && queue.length) {
      const event = queue.shift();
      const task = send(event)
        .catch((error) => console.error('error reporting: unexpected failure while sending', error))
        .finally(() => {
          running.delete(task);
          pump();
        });
      running.add(task);
    }
  }

  return {
    stats,
    /** Queues an event; returns its id, or null when it was dropped. */
    capture(event) {
      if (queue.length >= maxQueue) {
        stats.dropped += 1;
        return null;
      }
      queue.push(event);
      pump();
      return event.event_id;
    },
    /** Waits until everything queued is sent (or timeoutMs passed); true when done. */
    async flush(waitMs = 5000) {
      const deadline = Date.now() + waitMs;
      while ((queue.length || running.size) && Date.now() < deadline) {
        await Promise.race([Promise.allSettled([...running]), new Promise((r) => setTimeout(r, 50))]);
      }
      return !queue.length && !running.size;
    },
  };
}
