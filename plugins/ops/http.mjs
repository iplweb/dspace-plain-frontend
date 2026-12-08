// The request layer around the core server (used by serve.mjs): which proxy
// to trust for X-Forwarded-*, security headers on every response, the CSP of
// error pages, a JSON access log, "Connection: close" while shutting down,
// and, in cluster mode, passing a logged-in visitor's request to the worker
// that holds the session.

import http from 'node:http';
import net from 'node:net';

import { SESSION_COOKIE } from '../../src/core/auth.mjs';
import { cspHeaderName } from './csp.mjs';

const LOOPBACK = [['127.0.0.0', 8, 'ipv4'], ['::1', 128, 'ipv6']];
const PRIVATE = [['10.0.0.0', 8, 'ipv4'], ['172.16.0.0', 12, 'ipv4'], ['192.168.0.0', 16, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'], ['fc00::', 7, 'ipv6'], ['fe80::', 10, 'ipv6']];

const plainIp = (address) => String(address ?? '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');

/**
 * Which peers may set X-Forwarded-For/-Proto/-Host: "all" (1, true), "none"
 * (0, false), or a comma-separated list of "loopback", "private", addresses
 * and CIDR ranges (e.g. "loopback,10.0.0.0/8"). Returns (address) => boolean.
 */
export function trustFilter(spec) {
  const value = String(spec ?? '').trim().toLowerCase();
  if (/^(all|1|true|yes)$/.test(value)) {
    return () => true;
  }
  if (!value || /^(none|0|false|no|off)$/.test(value)) {
    return () => false;
  }
  const list = new net.BlockList();
  for (const part of value.split(',').map((p) => p.trim()).filter(Boolean)) {
    if (part === 'loopback' || part === 'private') {
      for (const [address, prefix, family] of part === 'loopback' ? LOOPBACK : [...LOOPBACK, ...PRIVATE]) {
        list.addSubnet(address, prefix, family);
      }
      continue;
    }
    const [address, prefix] = part.split('/');
    const family = net.isIPv6(address) ? 'ipv6' : net.isIPv4(address) ? 'ipv4' : null;
    if (!family) {
      throw new Error(`TRUST_PROXY: not an address, range, "loopback" or "private": ${part}`);
    }
    if (prefix === undefined) {
      list.addAddress(address, family);
    } else {
      list.addSubnet(address, Number(prefix), family);
    }
  }
  return (address) => {
    const ip = plainIp(address);
    const family = net.isIPv6(ip) ? 'ipv6' : net.isIPv4(ip) ? 'ipv4' : null;
    return Boolean(family) && list.check(ip, family);
  };
}

const firstValue = (header) => String(header ?? '').split(',')[0].trim();

/**
 * Applies the proxy headers of a trusted peer (client address, protocol,
 * host) or removes them when the peer is not trusted, so the core (secure
 * cookies, same-origin checks) can rely on them. Sets req.clientIp.
 */
export function applyForwarded(req, trusted) {
  const peer = plainIp(req.socket.remoteAddress);
  if (!trusted(peer)) {
    for (const name of ['x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host', 'x-forwarded-port', 'forwarded',
      'x-real-ip']) {
      delete req.headers[name];
    }
    req.clientIp = peer;
    return;
  }
  // the client is the last address the trusted proxies did not add themselves
  const chain = String(req.headers['x-forwarded-for'] ?? '').split(',').map((a) => plainIp(a.trim())).filter(Boolean);
  let client = peer;
  while (chain.length) {
    client = chain.pop();
    if (!trusted(client)) {
      break;
    }
  }
  req.clientIp = client;
  const proto = firstValue(req.headers['x-forwarded-proto']).toLowerCase();
  if (proto === 'https' || proto === 'http') {
    req.headers['x-forwarded-proto'] = proto;
  } else {
    delete req.headers['x-forwarded-proto'];
  }
  const host = firstValue(req.headers['x-forwarded-host']);
  if (host) {
    req.headers.host = host;
  }
}

/** Query values that never go into the access log. */
const SECRET_PARAM = /token|password|secret|^code$|^state$|e-?mail|signature|key/i;

/**
 * Pages whose next path segment is a one-time token from an e-mail or an
 * external login, also inside a query value (?next=%2Freview-account%2F…).
 */
const TOKEN_PATH = /((?:\/|%2F)(?:forgot|register|external-login|review-account)(?:\/|%2F))[^/?&#%]+/gi;

export function logPath(raw) {
  const url = raw.replace(TOKEN_PATH, '$1[redacted]');
  const question = url.indexOf('?');
  if (question < 0) {
    return url;
  }
  const query = url.slice(question + 1).split('&').map((part) => {
    const eq = part.indexOf('=');
    return eq > 0 && SECRET_PARAM.test(part.slice(0, eq)) ? `${part.slice(0, eq)}=[redacted]` : part;
  }).join('&');
  return `${url.slice(0, question)}?${query}`;
}

const HEALTH = new Set(['/healthz', '/readyz']);

function contentTypeOf(res, args) {
  const headers = args.find((a) => a && typeof a === 'object');
  if (headers) {
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() === 'content-type') {
        return String(value);
      }
    }
  }
  return String(res.getHeader('content-type') ?? '');
}

function hasHeader(res, args, name) {
  const headers = args.find((a) => a && typeof a === 'object');
  return res.hasHeader(name) || Boolean(headers && Object.keys(headers).some((k) => k.toLowerCase() === name));
}

/** Session cookie value of a request (without parsing every cookie). */
function sessionId(req) {
  const match = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]*)`).exec(req.headers.cookie ?? '');
  return match ? match[1] : null;
}

/**
 * Forwards a request to another worker over its Unix socket; resolves false
 * when that worker does not answer (restarting), so it is handled here.
 */
function forward(req, res, socketPath) {
  return new Promise((resolve) => {
    const headers = { ...req.headers, 'x-plain-client-ip': req.clientIp ?? '' };
    const upstream = http.request({ socketPath, method: req.method, path: req.url, headers }, (answer) => {
      const answerHeaders = { ...answer.headers };
      for (const hop of ['connection', 'keep-alive', 'transfer-encoding']) {
        delete answerHeaders[hop];
      }
      res.writeHead(answer.statusCode, answerHeaders);
      answer.pipe(res);
      answer.on('end', () => resolve(true));
      answer.on('error', () => {
        res.destroy();
        resolve(true);
      });
    });
    upstream.on('error', (error) => {
      if (!res.headersSent && (error.code === 'ECONNREFUSED' || error.code === 'ENOENT')) {
        resolve(false);
        return;
      }
      console.error('cluster: forwarding to another worker failed:', error.message);
      res.destroy();
      resolve(true);
    });
    req.pipe(upstream);
  });
}

/**
 * Wraps the core request listener.
 *   app        the app (app.ops: settings, draining, cspFor)
 *   listener   the core's (req, res) handler
 *   cluster    { index, socketPathOf(index) } in cluster mode
 *   internal   true for the Unix socket other workers forward to
 *   log        (line) => void, default stdout
 */
export function wrapListener(app, listener, { cluster = null, internal = false, log } = {}) {
  const ops = app.ops;
  const { settings } = ops;
  const trusted = trustFilter(settings.trustProxy);
  const write = log ?? ((line) => process.stdout.write(`${line}\n`));
  const headerName = cspHeaderName(settings);
  const xfo = settings.frameAncestors === "'self'" ? 'SAMEORIGIN' : settings.frameAncestors === "'none'" ? 'DENY' : null;

  return (req, res) => {
    const start = process.hrtime.bigint();
    if (internal) {
      // from another worker of this installation, which already applied the proxy rules
      req.clientIp = String(req.headers['x-plain-client-ip'] ?? '');
      req.forwardedByWorker = true;
    } else {
      applyForwarded(req, trusted);
    }
    delete req.headers['x-plain-client-ip'];

    if (settings.securityHeaders) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', settings.referrerPolicy);
      if (xfo) {
        res.setHeader('X-Frame-Options', xfo);
      }
      if (settings.hstsMaxAge && req.headers['x-forwarded-proto'] === 'https') {
        res.setHeader('Strict-Transport-Security', `max-age=${settings.hstsMaxAge}`);
      }
    }
    const csp = settings.csp !== 'off';
    const writeHead = res.writeHead;
    res.writeHead = function patched(...args) {
      if (ops.draining) {
        res.setHeader('Connection', 'close'); // shutting down: no further requests on this connection
      }
      // pages carry their own policy (cached with them); error pages get it here
      if (csp && /^text\/html/i.test(contentTypeOf(res, args)) && !hasHeader(res, args, headerName.toLowerCase())) {
        res.setHeader(headerName, ops.cspFor(req));
      }
      return writeHead.apply(this, args);
    };
    if (settings.accessLog && (settings.accessLogHealth || !HEALTH.has(req.url.split('?')[0]))) {
      let logged = false;
      const done = () => {
        if (logged) {
          return;
        }
        logged = true;
        const length = res.getHeader('content-length');
        write(JSON.stringify({
          time: new Date().toISOString(),
          method: req.method,
          path: logPath(req.url),
          status: res.writableFinished ? res.statusCode : 499,
          bytes: length === undefined ? undefined : Number(length),
          ms: Number((Number(process.hrtime.bigint() - start) / 1e6).toFixed(1)),
          ip: req.clientIp,
          ua: req.headers['user-agent'],
          cache: res.getHeader('x-cache'),
          rest: res.getHeader('x-rest-calls') === undefined ? undefined : Number(res.getHeader('x-rest-calls')),
          worker: cluster ? cluster.index : undefined,
          via: req.forwardedByWorker ? 'worker' : undefined,
        }));
      };
      res.on('finish', done);
      res.on('close', done);
    }

    // cluster: a logged-in visitor's session lives in the worker that created it
    if (cluster && !internal) {
      const owner = /^w(\d+)\./.exec(sessionId(req) ?? '')?.[1];
      if (owner !== undefined && Number(owner) !== cluster.index) {
        forward(req, res, cluster.socketPathOf(Number(owner))).then((handled) => {
          if (handled) {
            return;
          }
          if (req.method === 'GET' || req.method === 'HEAD') {
            listener(req, res); // that worker is gone, its sessions too: the core ends this one
            return;
          }
          // a form whose body may already be partly read: let the visitor send it again
          res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '1' });
          res.end('The server is restarting, please try again.');
        });
        return;
      }
    }
    listener(req, res);
  };
}
