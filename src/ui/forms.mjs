// Helpers for forms and lists of logged-in pages (no HTML here; the
// components are in src/ui/index.mjs).

/**
 * Validates posted values.
 *
 *   const { values, errors } = validate(form, {
 *     firstname: { required: true },
 *     email: { required: true, email: true },
 *     password: { minLength: 6 },
 *     passwordrepeat: { equals: 'password', message: 'ng:profile.security.form.error.matching-passwords' },
 *     subject: { multiple: true },              // form.getAll(); empty values dropped
 *   }, ctx.t);
 *   if (Object.keys(errors).length) { …show the form again with errors… }
 *
 * Rules: required, email, minLength, maxLength, pattern (RegExp), equals
 * (another field's name), check(value, values) -> message key or null,
 * message (key used for any failure), trim (default true), multiple.
 * @param {URLSearchParams} form
 * @param {Record<string, object>} rules
 * @param {(key: string, vars?: object) => string} t
 * @returns {{ values: Record<string, string|string[]>, errors: Record<string, string> }}
 */
export function validate(form, rules, t) {
  const values = {};
  const errors = {};
  for (const [name, rule] of Object.entries(rules)) {
    const clean = (v) => (rule.trim === false ? v : v.trim());
    values[name] = rule.multiple
      ? form.getAll(name).map(clean).filter((v) => v !== '')
      : clean(form.get(name) ?? '');
  }
  for (const [name, rule] of Object.entries(rules)) {
    const value = values[name];
    const empty = rule.multiple ? value.length === 0 : value === '';
    let key = null;
    let vars = {};
    if (empty) {
      key = rule.required ? 'ui.error.required' : null;
    } else {
      for (const v of rule.multiple ? value : [value]) {
        if (rule.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
          key = 'ui.error.email';
        } else if (rule.minLength && v.length < rule.minLength) {
          key = 'ui.error.minLength';
          vars = { n: rule.minLength };
        } else if (rule.maxLength && v.length > rule.maxLength) {
          key = 'ui.error.maxLength';
          vars = { n: rule.maxLength };
        } else if (rule.pattern && !rule.pattern.test(v)) {
          key = 'ui.error.pattern';
        }
        if (key) {
          break;
        }
      }
    }
    if (!key && rule.equals && value !== values[rule.equals]) {
      key = 'ui.error.equals';
    }
    if (!key && rule.check) {
      key = rule.check(value, values) ?? null;
    }
    if (key) {
      errors[name] = t(rule.message ?? key, vars);
    }
  }
  return { values, errors };
}

/** Has the form any errors? */
export function hasErrors(errors) {
  return Object.keys(errors ?? {}).length > 0;
}

/**
 * Paging and sorting of an admin list from the query string, as REST
 * parameters. ?page=N is 1-based (like the public pages), ?sort=field,ASC.
 *
 *   const p = listParams(ctx.query, { size: 20, sortable: ['dc.title'], sort: 'dc.title,ASC' });
 *   ctx.api.get(`/api/eperson/epersons/search/byMetadata?query=x&${p.rest}`)
 *
 * @returns {{ page: number, size: number, sort: string|null, rest: string }}
 */
export function listParams(query, { size = 20, maxSize = 100, sortable = [], sort = null } = {}) {
  const page = Math.max(0, (Number.parseInt(query.get('page') ?? '1', 10) || 1) - 1);
  const asked = Number.parseInt(query.get('size') ?? '', 10);
  const pageSize = asked > 0 ? Math.min(asked, maxSize) : size;
  let chosen = sort;
  const wanted = query.get('sort');
  if (wanted) {
    const [field, dir = 'ASC'] = wanted.split(',');
    if (sortable.includes(field) && /^(ASC|DESC)$/i.test(dir)) {
      chosen = `${field},${dir.toUpperCase()}`;
    }
  }
  const params = new URLSearchParams({ page: String(page), size: String(pageSize) });
  if (chosen) {
    params.set('sort', chosen);
  }
  return { page, size: pageSize, sort: chosen, rest: params.toString() };
}

/**
 * Was the destructive action confirmed? A form without JavaScript posts
 * without `_confirm`; the handler then shows ctx.c.uiConfirm(…) which posts
 * the same fields again with `_confirm=1`. With JavaScript, buttons with
 * data-confirm ask in the browser and add `_confirm=1` themselves.
 */
export function confirmed(form) {
  return form.get('_confirm') === '1';
}
