// "Online now" of contrib/plugins/iplweb-portal: the number of distinct
// visitors who loaded a page in the last few minutes, counted by this process
// in memory. A visitor is a salted hash of the client address and User-Agent
// (sha256, truncated); the salt is random and replaced every day (UTC), so a
// key cannot be traced back to an address and does not link one day to the
// next. No cookie is set, nothing is written to disk, a restart starts from
// zero. Robots (by User-Agent) are not counted. In cluster mode (WORKERS > 1)
// every worker counts the visitors it served.

import { createHash, randomBytes } from 'node:crypto';

/** onlineMinutes: the window of the counter, in minutes. */
export const ONLINE_MINUTES = { min: 5, max: 60, default: 15 };
/** Keys kept at most; the oldest go first. */
export const ONLINE_CAP = 50_000;

/**
 * User-Agents of robots and scripts. Plain has no robot detection of its own;
 * this list is conservative (a missing User-Agent is a robot too).
 */
const BOT_UA = /bot\b|bot\/|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|preview|curl|wget|python-|python\/|httpclient|http-client|okhttp|java\/|libwww|go-http|scrapy|axios|node-fetch|undici|headless|lighthouse|pingdom|uptime|monitor|feedfetcher|archiver/i;

export function isBotAgent(ua) {
  return !ua || BOT_UA.test(ua);
}

/**
 * A tracker: record(ip, userAgent) for each page a visitor loads,
 * count(minutes) for the number of distinct visitors in that window.
 * now (ms) and random (bytes) are injectable for tests.
 */
export function createOnlineTracker({
  now = Date.now, random = () => randomBytes(32), cap = ONLINE_CAP, maxMinutes = ONLINE_MINUTES.max,
} = {}) {
  // key -> time last seen; a key seen again moves to the end, so the map is ordered by time
  const seen = new Map();
  const maxAge = maxMinutes * 60_000;
  let salt = null;
  let saltDay = null;

  function currentSalt(t) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day !== saltDay) {
      // the old keys stay until they leave the window: a visitor active at
      // midnight may count twice for a few minutes
      salt = random();
      saltDay = day;
    }
    return salt;
  }

  function prune(t) {
    for (const [key, last] of seen) {
      if (t - last <= maxAge && seen.size <= cap) {
        break;
      }
      seen.delete(key);
    }
  }

  return {
    /** Counts a page view of a visitor; false for a robot (not counted). */
    record(ip, userAgent) {
      if (isBotAgent(userAgent)) {
        return false;
      }
      const t = now();
      const key = createHash('sha256').update(currentSalt(t)).update(`\0${ip ?? ''}\0${userAgent}`)
        .digest('base64url').slice(0, 16);
      seen.delete(key);
      seen.set(key, t);
      prune(t);
      return true;
    },
    /** Distinct visitors seen in the last `minutes` minutes. */
    count(minutes = ONLINE_MINUTES.default) {
      const t = now();
      prune(t);
      const from = t - minutes * 60_000;
      let older = 0;
      for (const last of seen.values()) {
        if (last >= from) {
          break;
        }
        older += 1;
      }
      return seen.size - older;
    },
    /** Keys held (for tests). */
    get size() {
      return seen.size;
    },
  };
}
