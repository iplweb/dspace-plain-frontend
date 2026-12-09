// Reading settings from the environment.

const TRUE = new Set(['1', 'true', 'yes', 'on']);
const FALSE = new Set(['0', 'false', 'no', 'off']);

/**
 * A boolean setting. The first of `values` that reads as a boolean wins:
 * 1/true/yes/on or 0/false/no/off, any case, spaces ignored; real booleans
 * too. Unset, empty and unknown values are skipped, so a variable that is
 * passed on empty (e.g. by docker compose) means the default, and a second
 * name (dspace-angular's, e.g. DSPACE_MARKDOWN_ENABLED) can follow the first.
 *
 *   envFlag(false, env.MARKDOWN_ENABLED, env.DSPACE_MARKDOWN_ENABLED)
 */
export function envFlag(fallback, ...values) {
  for (const value of values) {
    if (typeof value === 'boolean') {
      return value;
    }
    const text = String(value ?? '').trim().toLowerCase();
    if (TRUE.has(text)) {
      return true;
    }
    if (FALSE.has(text)) {
      return false;
    }
  }
  return fallback;
}
