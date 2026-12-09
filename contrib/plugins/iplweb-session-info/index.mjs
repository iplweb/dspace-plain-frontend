// Who is logged in, for another service of the same site: dspace-iplweb's
// login bridge of the Cronicle panel (cron-auth) asks it whether the visitor
// who opens <site>/cronicle/ is logged in here as a DSpace site
// administrator. The DSpace token never leaves this server: the answer is the
// user's e-mail, name and whether DSpace grants administratorOf on the Site,
// checked fresh with the session's token.
//
//   GET /_iplweb/session-info        (Cookie: plain_session=…)
//   200 {"authenticated": false}
//   200 {"authenticated": true, "email": "…", "name": "…", "siteAdmin": true|false, "impersonating": false}
//   503 {"error": "dspace"}           DSpace did not answer
//   404                               asked through a proxy (see below)
//
// For callers inside the server's network only. A request that came through
// a trusted proxy (it carries X-Forwarded-For / Forwarded, which the ops
// plugin keeps only from TRUST_PROXY peers) gets 404, so the public site does
// not answer it even when the proxy in front does not block the path. The
// answer would only tell visitors about themselves; the rule keeps the
// endpoint off the public surface anyway.
//
// While an administrator impersonates somebody, siteAdmin is false: the
// panel is not opened in somebody else's name.
//
// Documented in docs/parity-iplweb.md (X1) and dspace-iplweb's docs/cronicle.md.

import { DSpaceError } from '../../../src/core/api.mjs';
import { isSiteAdmin } from '../../../plugins/common/site-admin.mjs';

export const ENDPOINT = '/_iplweb/session-info';

/** Did the request come through a proxy (headers the ops plugin keeps from trusted peers only)? */
export function viaProxy(headers) {
  return Boolean(headers['x-forwarded-for'] || headers.forwarded || headers['x-real-ip']);
}

/** DSpace answered with an error, could not be reached (fetch failed) or timed out. */
function dspaceUnavailable(error) {
  return error instanceof DSpaceError
    || (error instanceof TypeError && error.message === 'fetch failed')
    || error?.name === 'TimeoutError';
}

function send(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

/** The answer for a request context: { status, body }. */
export async function sessionInfo(ctx) {
  if (!ctx.realUser) {
    return { status: 200, body: { authenticated: false } };
  }
  const impersonating = Boolean(ctx.user?.impersonatedBy);
  let siteAdmin = false;
  if (!impersonating) {
    try {
      siteAdmin = await isSiteAdmin(ctx);
    } catch (error) {
      if (!dspaceUnavailable(error)) {
        throw error;
      }
      console.error(`session-info: DSpace did not answer the administrator check: ${error.message}`);
      return { status: 503, body: { error: 'dspace' } };
    }
  }
  const user = ctx.realUser;
  return {
    status: 200,
    body: { authenticated: true, email: user.email, name: user.name, siteAdmin, impersonating },
  };
}

export default {
  name: 'iplweb-session-info',
  setup(app) {
    app.endpoint('GET', ENDPOINT, async (req, res, ctx) => {
      if (viaProxy(req.headers)) {
        send(res, 404, { error: 'not found' });
        return;
      }
      const { status, body } = await sessionInfo(ctx);
      send(res, status, body);
    });
  },
};
