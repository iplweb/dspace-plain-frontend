// dspace-iplweb "Follow" button (dspace-iplweb docs/follow.md): the logic
// without the page, a port of images/frontend/overlay/src/app/iplweb-follow/
// follow.model.ts (settings, feed address, autodiscovery links, menu state,
// return path after logging in).

export const FOLLOW_DEFAULTS = Object.freeze({ enabled: true, rssIcon: false });

/** A boolean setting: booleans, or "true"/"false" strings from the environment. */
function flag(value, fallback) {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'true') {
      return true;
    }
    if (v === 'false') {
      return false;
    }
  }
  return fallback;
}

/** follow.* of the configuration ({ follow: { enabled, rssIcon } }), with defaults. */
export function followSettings(config) {
  const follow = config?.follow;
  return {
    enabled: flag(follow?.enabled, FOLLOW_DEFAULTS.enabled),
    rssIcon: flag(follow?.rssIcon, FOLLOW_DEFAULTS.rssIcon),
  };
}

/** The settings from DSPACE_FOLLOW_ENABLED / DSPACE_FOLLOW_RSSICON (dspace-iplweb's .env names). */
export function settingsFromEnv(env) {
  return followSettings({ follow: { enabled: env.DSPACE_FOLLOW_ENABLED, rssIcon: env.DSPACE_FOLLOW_RSSICON } });
}

/** Whether the OpenSearch service is on (websvc.opensearch.enable, a REST configuration property). */
export function serviceEnabled(values) {
  return (values?.[0] ?? '').trim().toLowerCase() === 'true';
}

/**
 * Address of the feed of a community or collection: its newest items first
 * (the order of "recent items"), e.g.
 * https://repo/server/opensearch/search?format=rss&scope=<uuid>&sort=dc.date.accessioned&sort_direction=DESC&query=*
 *
 * restBaseUrl: the public REST address, svcContext:
 * websvc.opensearch.svccontext ("opensearch/search"). Undefined when either is
 * missing.
 */
export function feedUrl(restBaseUrl, svcContext, scope, format = 'rss') {
  const base = (restBaseUrl ?? '').trim().replace(/\/+$/, '');
  const context = (svcContext ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (!base || !context) {
    return undefined;
  }
  const params = [`format=${format}`];
  if (scope) {
    params.push(`scope=${encodeURIComponent(scope)}`);
  }
  params.push('sort=dc.date.accessioned', 'sort_direction=DESC', 'query=*');
  return `${base}/${context}?${params.join('&')}`;
}

/**
 * The autodiscovery tags of a community or collection feed (rel, type,
 * title, href): feed readers and browser extensions find the feed in the page
 * head, also when the RSS icon is hidden.
 */
export function feedLinks(name, rssUrl, atomUrl) {
  const title = (name || '').trim();
  const links = [];
  if (rssUrl) {
    links.push({ rel: 'alternate', type: 'application/rss+xml', title: title ? `${title} (RSS)` : 'RSS', href: rssUrl });
  }
  if (atomUrl) {
    links.push({ rel: 'alternate', type: 'application/atom+xml', title: title ? `${title} (Atom)` : 'Atom', href: atomUrl });
  }
  return links;
}

/**
 * What the e-mail part of the menu offers: loading | anonymous | unavailable
 * | subscribe | manage.
 */
export function emailState(authenticated, canSubscribe, subscribed) {
  if (authenticated === undefined) {
    return 'loading';
  }
  if (!authenticated) {
    return 'anonymous';
  }
  if (canSubscribe === undefined || (canSubscribe && subscribed === undefined)) {
    return 'loading';
  }
  if (!canSubscribe) {
    return 'unavailable';
  }
  return subscribed ? 'manage' : 'subscribe';
}

/**
 * Where to come back after logging in: the current page, without a fragment.
 * Only a path of this site (no other origin, no protocol-relative "//host").
 */
export function returnPath(current) {
  const path = (current ?? '').split('#')[0];
  if (!path.startsWith('/') || path.startsWith('//')) {
    return '/';
  }
  return path;
}

/** Frequencies of DSpace's "content" subscriptions (daily, weekly, monthly), in Angular's order. */
export const FREQUENCIES = Object.freeze(['D', 'W', 'M']);

/**
 * The body Angular's subscription modal sends (createBody): the chosen
 * frequencies, in the order D, W, M; id null for a new subscription.
 */
export function subscriptionBody(id, chosen, type = 'content') {
  return {
    id: id ?? null,
    subscriptionType: type,
    subscriptionParameterList: FREQUENCIES.filter((f) => chosen.includes(f)).map((value) => ({ name: 'frequency', value })),
  };
}
