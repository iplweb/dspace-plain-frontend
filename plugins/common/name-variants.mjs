// Name variants of related entities (dspace-angular's person/org-unit
// search-result-list-submission-element and NameVariantService): when a
// relationship to a Person (with nameVariants on) or an OrgUnit is added, the
// name to show for it can be chosen among the entity's name and its
// dc.title.alternative values, or typed. The chosen name goes to the new
// relationship as its directional value (POST /api/core/relationships
// ?leftwardValue= or ?rightwardValue=); a typed name may also be added to the
// entity's dc.title.alternative (Angular asks in a dialog: here a checkbox).

import { meta } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';

export const ALTERNATIVE_FIELD = 'dc.title.alternative';

const messages = {
  en: {
    'variants.label': 'Name in this relationship',
    'variants.save': 'Save new name variants in the related records ({field}), so they can be chosen later',
    'variants.save-failed': 'The name "{value}" was used, but it could not be saved in the record: {error}',
  },
  pl: {
    'variants.label': 'Nazwa w tej relacji',
    'variants.save': 'Zapisz nowe warianty nazw w powiązanych rekordach ({field}), aby można je było wybrać później',
    'variants.save-failed': 'Użyto nazwy „{value}”, ale nie udało się jej zapisać w rekordzie: {error}',
  },
};

export function useNameVariants(app) {
  app.messages(messages);
}

/**
 * Whether entities of this type get a name variant: Angular uses the variant
 * element for OrgUnit always, for Person when the lookup has nameVariants on
 * (the item's relationship editor always, a submission field when configured).
 */
export function usesNameVariants(entityType, nameVariants) {
  return entityType === 'OrgUnit' || (entityType === 'Person' && String(nameVariants) === 'true');
}

/** The default name (DSONameService) and the alternatives, without repeats. */
export function nameSuggestions(item) {
  const person = [meta(item, 'person.familyName'), meta(item, 'person.givenName')].filter(Boolean).join(', ');
  const name = meta(item, 'dspace.entity.type') === 'Person'
    ? person || meta(item, 'dc.title') || item?.name || ''
    : meta(item, 'organization.legalName') || meta(item, 'dc.title') || item?.name || '';
  const alternatives = (item?.metadata?.[ALTERNATIVE_FIELD] ?? []).map((v) => v.value).filter(Boolean);
  return [...new Set([name, ...alternatives].filter(Boolean))];
}

/** The name field of one entity in a lookup list: text with the suggestions. */
export function variantField(ctx, item) {
  const suggestions = nameSuggestions(item);
  const id = `variant-${item.uuid}`;
  return html`<span class="name-variant"><input type="text" name="variant.${item.uuid}" value="${suggestions[0] ?? ''}" list="${id}" aria-label="${ctx.t('variants.label')}: ${suggestions[0] ?? item.uuid}" title="${ctx.t('variants.label')}">
<datalist id="${id}">${suggestions.map((s) => html`<option value="${s}"></option>`)}</datalist></span>`;
}

/** The checkbox for saving typed names in the records (once per form). */
export function saveVariantsField(ctx) {
  return ctx.c.uiCheckbox({ name: 'saveVariants', label: ctx.t('variants.save', { field: ALTERNATIVE_FIELD }) });
}

/**
 * The posted name of one entity: null when it is the default name (nothing
 * to send), else { value, custom } (custom: not among the suggestions).
 */
export function postedVariant(form, item) {
  const value = String(form.get(`variant.${item.uuid}`) ?? '').trim();
  const suggestions = nameSuggestions(item);
  if (!value || value === suggestions[0]) {
    return null;
  }
  return { value, custom: !suggestions.includes(value) };
}

/** The query of POST /api/core/relationships: the name goes to the related side. */
export function relationshipQuery(typeId, variant, currentIsLeft) {
  const q = new URLSearchParams({ relationshipType: String(typeId) });
  if (variant) {
    q.set(currentIsLeft ? 'rightwardValue' : 'leftwardValue', variant.value);
  }
  return q.toString();
}

/** Adds a typed name to the entity's alternatives (Angular's "Save a new name variant"); a failure is flashed. */
export async function saveVariant(ctx, item, variant) {
  const r = await ctx.api.patch(`/api/core/items/${item.uuid}`, [
    { op: 'add', path: `/metadata/${ALTERNATIVE_FIELD}/-`, value: { value: variant.value, language: null } },
  ]);
  if (!r.ok) {
    ctx.flash(ctx.t('variants.save-failed', { value: variant.value, error: r.error.formMessage(ctx.t) }), 'warning');
  }
  return r.ok;
}
