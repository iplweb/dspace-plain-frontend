// Page cache: LRU in process memory, with stale-while-revalidate and
// coalescing of concurrent renders of the same page.
//
//   fresh  (age < ttl)            served from cache
//   stale  (ttl <= age < stale)   served from cache, re-rendered in background
//   expired                       rendered while the visitor waits

export function createPageCache({ max = 1000, ttlMs = 60000, staleMs = 600000 } = {}) {
  const entries = new Map();
  const inflight = new Map();

  function store(key, value) {
    entries.delete(key);
    entries.set(key, { value, at: Date.now() });
    while (entries.size > max) {
      entries.delete(entries.keys().next().value);
    }
  }

  function render(key, produce) {
    if (inflight.has(key)) {
      return inflight.get(key);
    }
    const promise = produce().then((value) => {
      if (value.cacheable) {
        store(key, value);
      }
      return value;
    }).finally(() => inflight.delete(key));
    inflight.set(key, promise);
    return promise;
  }

  /**
   * @param {string} key
   * @param {() => Promise<{cacheable: boolean}>} produce
   * @returns {Promise<{value: any, state: 'hit'|'stale'|'miss'|'off'}>}
   */
  async function get(key, produce) {
    if (max <= 0) {
      return { value: await produce(), state: 'off' };
    }
    const entry = entries.get(key);
    const age = entry ? Date.now() - entry.at : Infinity;
    if (entry && age < staleMs) {
      entries.delete(key);
      entries.set(key, entry);
      if (age >= ttlMs) {
        render(key, produce).catch((error) => console.error('background render', key, error));
        return { value: entry.value, state: 'stale' };
      }
      return { value: entry.value, state: 'hit' };
    }
    return { value: await render(key, produce), state: 'miss' };
  }

  /** Forgets the pages whose key matches (e.g. after an edit, the item's pages). */
  function purge(match) {
    for (const key of [...entries.keys()]) {
      if (match(key)) {
        entries.delete(key);
      }
    }
  }

  return { get, purge, clear: () => entries.clear(), size: () => entries.size };
}
