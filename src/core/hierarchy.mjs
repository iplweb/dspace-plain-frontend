// Values of hierarchical vocabularies (no dependencies: also for the browser and pure models).

/** DSpace's delimiter of hierarchical vocabularies (vocabulary.plugin.<name>.delimiter). */
export const HIERARCHY_DELIMITER = '::';

/**
 * The path of a value that a hierarchical vocabulary stored whole
 * (vocabulary.plugin.<name>.hierarchy.store, e.g. dc.subject
 * "Engineering and technology::Safety engineering"): its segments, or null
 * for any other value. Only one-line values whose every segment is text
 * with a letter and no spaces next to the delimiter: "a :: b", IPv6
 * addresses ("fe80::1") and the like stay as they are.
 */
export function hierarchySegments(value) {
  const text = String(value ?? '');
  if (!text.includes(HIERARCHY_DELIMITER) || /[\r\n]/.test(text) || (/^[\da-f:.]+$/i.test(text) && /\d/.test(text))) {
    return null;
  }
  const parts = text.split(HIERARCHY_DELIMITER);
  return parts.every((p) => p !== '' && p === p.trim() && !p.startsWith(':') && !p.endsWith(':') && /\p{L}/u.test(p))
    ? parts : null;
}

/** The last segment of a hierarchical value (the value itself otherwise): what lists and meta tags show. */
export function hierarchyLeaf(value) {
  return hierarchySegments(value)?.at(-1) ?? String(value ?? '');
}

/** The whole path of a hierarchical value for people ("Engineering › Safety engineering"), null otherwise. */
export function hierarchyPath(value) {
  return hierarchySegments(value)?.join(' › ') ?? null;
}
