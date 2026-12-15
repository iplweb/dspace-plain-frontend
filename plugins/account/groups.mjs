// Readable names of the groups on /profile. DSpace names the groups it makes
// for a collection or community "COLLECTION_<uuid>_<role>" and
// "COMMUNITY_<uuid>_<role>" (e.g. COLLECTION_2a8d…_WORKFLOW_ROLE_editor);
// Angular shows that name as it is. Here the role is translated and the uuid
// becomes the collection's or community's name, linked to its page. Other
// groups (Administrator, groups an administrator named) keep their name.

import { dsoUrl } from '../../src/layout/util.mjs';

const COMCOL_GROUP = /^(COLLECTION|COMMUNITY)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_(.+)$/i;

/** Roles with a message (account.group.role.<role>); others are shown as DSpace names them. */
export const GROUP_ROLES = [
  'ADMIN', 'SUBMIT', 'DEFAULT_ITEM_READ', 'DEFAULT_BITSTREAM_READ',
  'WORKFLOW_ROLE_reviewer', 'WORKFLOW_ROLE_editor', 'WORKFLOW_ROLE_finaleditor', 'WORKFLOW_ROLE_scorereviewers',
  'WORKFLOW_STEP_1', 'WORKFLOW_STEP_2', 'WORKFLOW_STEP_3',
];

/**
 * @param {string} name a group's name
 * @returns {{ type: 'collection' | 'community', uuid: string, role: string } | null}
 *   null for a group that is not a collection's or community's
 */
export function parseGroupName(name) {
  const m = COMCOL_GROUP.exec(name ?? '');
  if (!m) {
    return null;
  }
  return { type: m[1].toLowerCase(), uuid: m[2].toLowerCase(), role: m[3] };
}

/**
 * The groups as { name, role, rawRole, object: { name, href, type } | null }
 * (role: a key of GROUP_ROLES, null for a role without a message): the
 * collections and communities are read once each (in parallel) with the
 * user's own rights; one that cannot be read keeps the group's raw name.
 * @param {object} ctx the request context
 * @param {Array<{ name: string }>} groups the EPerson's groups
 */
export async function describeGroups(ctx, groups) {
  const parsed = groups.map((g) => ({ group: g, parts: parseGroupName(g.name) }));
  const wanted = new Map();
  for (const { parts } of parsed) {
    if (parts) {
      wanted.set(parts.uuid, parts.type);
    }
  }
  const objects = new Map(await Promise.all([...wanted].map(async ([uuid, type]) => {
    const r = await ctx.api.get(`/api/core/${type === 'collection' ? 'collections' : 'communities'}/${uuid}`);
    return [uuid, r.ok && r.body?.name ? { name: r.body.name, href: dsoUrl({ type, uuid }), type } : null];
  })));
  return parsed.map(({ group, parts }) => {
    const object = parts ? objects.get(parts.uuid) : null;
    if (!object) {
      return { name: group.name, role: null, rawRole: null, object: null };
    }
    return { name: group.name, role: GROUP_ROLES.includes(parts.role) ? parts.role : null, rawRole: parts.role, object };
  });
}
