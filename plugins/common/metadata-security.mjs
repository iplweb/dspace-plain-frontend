// Metadata security levels (DSpace 10: every metadata value has a
// "securityLevel"; who may see it depends on the level). dspace-angular 10.1
// shows a level switch next to a value in the submission form and in the
// item's "Metadata" tab when the backend's configuration for the item's entity
// type allows more than one level for the field:
//
//   GET /api/core/securitysettings/<entityType>     (MetadataSecurityConfigurationService.findById)
//     { metadataSecurityDefault: [0, 1, 2], metadataCustomSecurity: { "<field>": [1, 2] } }
//
// The chosen level travels in the metadata value of the JSON Patch
// ({ value, …, securityLevel }). Pure helpers plus the switch's HTML.

import { html, raw } from '../../src/core/html.mjs';

/** Angular's environment.item.edit.security.levels (default-app-config.ts): value, icon, colour. */
export const SECURITY_LEVELS = [
  { value: 0, icon: '🌐', color: 'green' },
  { value: 1, icon: '🔑', color: 'orange' },
  { value: 2, icon: '🔒', color: 'red' },
];

/**
 * The security configuration for an entity type, or null (no type, refused, none configured).
 * Angular asks with the entity type as it has it, also when there is none
 * (findById(undefined) requests ".../securitysettings/undefined"; DSpace then
 * answers with its global fallback).
 */
export async function securitySettings(api, entityType) {
  // MetadataSecurityConfigurationService.findById(entityType)
  const r = await api.get(`/api/core/securitysettings/${encodeURIComponent(String(entityType))}`);
  if (!r.ok || !r.body || typeof r.body !== 'object') {
    return null;
  }
  return r.body;
}

/**
 * Levels allowed for a metadata field (FieldParser.mapBetweenMetadataRowAndSecurityMetadataLevels
 * and DsoEditMetadataValueComponent.initSecurityLevel): the field's own entry, else the default.
 * @returns {number[]} empty when the field has no security
 */
export function securityLevelsFor(settings, metadata) {
  if (!settings || !metadata) {
    return [];
  }
  const custom = settings.metadataCustomSecurity?.[metadata];
  const levels = custom ?? settings.metadataSecurityDefault ?? [];
  return Array.isArray(levels) ? levels.filter((l) => Number.isInteger(l)) : [];
}

/** Is there a choice to show (EditMetadataSecurityComponent is shown for more than one level)? */
export function hasSecurityChoice(levels) {
  return (levels?.length ?? 0) > 1;
}

/**
 * The level a value starts with (FieldParser.initSecurityValue): its own when
 * allowed, else the first level for a value and the last (most restricted) for an empty field.
 * @returns {number|null}
 */
export function initialSecurityLevel(levels, value) {
  if (!levels?.length) {
    return value?.securityLevel ?? null;
  }
  const own = value?.securityLevel;
  if (Number.isInteger(own) && levels.includes(own)) {
    return own;
  }
  return value?.value ? levels[0] : levels[levels.length - 1];
}

/**
 * A posted level, or null. With levels configured it must be one of the
 * switch's; without, a value keeps the level it had (a hidden input carries it).
 */
export function postedSecurityLevel(levels, text) {
  if (text === undefined || text === null || text === '') {
    return null;
  }
  const n = Number(text);
  if (!Number.isInteger(n) || n < 0) {
    return null;
  }
  return !levels?.length || switchOptions(levels).some((o) => o.value === n) ? n : null;
}

/**
 * Options of the switch (EditMetadataSecurityComponent.filterSecurityLevelsMap):
 * the first configured level of the environment is always there, the others when allowed.
 */
export function switchOptions(levels) {
  return SECURITY_LEVELS.filter((l, index) => index === 0 || levels.includes(l.value));
}

/**
 * The switch as a select (one per value; rows repeat the same name, so it is read by position).
 * @param {object} ctx
 * @param {string} name     input name
 * @param {number[]} levels allowed levels (more than one)
 * @param {number|null} current
 * @param {{ label: string, readOnly?: boolean }} opts
 */
export function securitySelect(ctx, name, levels, current, { label, readOnly = false } = {}) {
  return html`<select name="${name}" class="md-security" aria-label="${label}" title="${label}"${readOnly ? raw(' disabled') : ''}>
${switchOptions(levels).map((l) => html`<option value="${l.value}"${l.value === current ? raw(' selected') : ''}>${l.icon} ${ctx.t('ng:metadata.security.level.title', { level: l.value })}</option>`)}
</select>`;
}
