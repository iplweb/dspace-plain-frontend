// Operations settings, from the environment (or config.ops in plain.config.mjs,
// which wins). Every variable is documented in docs/deployment.md.

import os from 'node:os';

const flag = (value, fallback) => {
  if (value === undefined || value === '') {
    return fallback;
  }
  return !/^(0|off|false|no)$/i.test(String(value).trim());
};
const int = (value, fallback) => {
  const number = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
};

/** Number of worker processes: WORKERS=N, "auto" (one per CPU), default 1 (no cluster). */
export function workerCount(value) {
  if (String(value ?? '').trim() === 'auto') {
    return Math.max(1, os.availableParallelism?.() ?? os.cpus().length);
  }
  return Math.max(1, int(value, 1));
}

/** Defaults of the settings `make configure` asks about, as environment values. */
export const DEFAULTS = { WORKERS: '1', TRUST_PROXY: 'loopback', ACCESS_LOG: 'off' };

export function opsSettings(env = process.env, overrides = {}) {
  const csp = String(env.CSP ?? 'on').trim().toLowerCase();
  return {
    // which peers may set X-Forwarded-* (see http.mjs trustFilter)
    trustProxy: String(env.TRUST_PROXY ?? DEFAULTS.TRUST_PROXY),
    // "json": one JSON line per request on stdout; "off"
    accessLog: String(env.ACCESS_LOG ?? DEFAULTS.ACCESS_LOG).trim().toLowerCase() === 'json',
    // also log /healthz and /readyz (health checks every few seconds are noise)
    accessLogHealth: flag(env.ACCESS_LOG_HEALTH, false),
    securityHeaders: flag(env.SECURITY_HEADERS, true),
    // "on", "report-only" (Content-Security-Policy-Report-Only) or "off"
    csp: csp === 'report-only' ? 'report-only' : flag(csp, true) ? 'on' : 'off',
    // more sources, e.g. "img-src https://img.example.org; frame-src https://www.youtube.com"
    cspExtra: String(env.CSP_EXTRA ?? ''),
    frameAncestors: String(env.FRAME_ANCESTORS ?? "'self'"),
    referrerPolicy: String(env.REFERRER_POLICY ?? 'strict-origin-when-cross-origin'),
    // Strict-Transport-Security max-age in seconds; 0 = not sent (usually the proxy's job)
    hstsMaxAge: int(env.HSTS_MAX_AGE, 0),
    workers: workerCount(env.WORKERS),
    shutdownTimeoutMs: int(env.SHUTDOWN_TIMEOUT_MS, 10000),
    shutdownDelayMs: int(env.SHUTDOWN_DELAY_MS, 0),
    readyTimeoutMs: int(env.READY_TIMEOUT_MS, 2000),
    readyCacheMs: int(env.READY_CACHE_MS, 5000),
    ...overrides,
  };
}
