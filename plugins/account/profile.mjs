// The JSON Patch dspace-angular sends for profile changes, as pure functions
// (tested in test/account.test.mjs).

import { END_USER_AGREEMENT_FIELD } from '../../src/core/auth.mjs';

/** The profile fields of Angular's profile-page-metadata-form, in its order. */
export const PROFILE_FIELDS = ['eperson.firstname', 'eperson.lastname', 'eperson.phone', 'eperson.language'];

/**
 * Operations for the profile metadata form, exactly as Angular computes them:
 * it changes the first value of each field in a copy of the metadata and
 * sends fast-json-patch's compare() of old and new (DSOChangeAnalyzer), with
 * "/metadata" in front of each path:
 *   - changed value:  replace /metadata/<field>/0/value
 *   - emptied field:  remove  /metadata/<field>/<i> (every value, last first)
 *   - new field:      add     /metadata/<field>  [{ value, language: null }]
 * @param {Record<string, Array<{value: string}>>} metadata the EPerson's metadata
 * @param {Record<string, string>} values posted values by field name ('' = empty)
 */
export function profileOperations(metadata, values) {
  const ops = [];
  for (const field of PROFILE_FIELDS) {
    if (!(field in values)) {
      continue;
    }
    const value = values[field];
    const current = metadata?.[field] ?? [];
    if (current.length) {
      if (value) {
        if (current[0].value !== value) {
          ops.push({ op: 'replace', path: `/metadata/${field}/0/value`, value });
        }
      } else {
        for (let i = current.length - 1; i >= 0; i -= 1) {
          ops.push({ op: 'remove', path: `/metadata/${field}/${i}` });
        }
      }
    } else if (value) {
      ops.push({ op: 'add', path: `/metadata/${field}`, value: [{ value, language: null }] });
    }
  }
  return ops;
}

/** Angular's password change (profile page): add /password with the current password. */
export function passwordOperations(password, currentPassword) {
  const value = { new_password: password };
  if (currentPassword !== undefined) {
    value.current_password = currentPassword;
  }
  return [{ op: 'add', path: '/password', value }];
}

/** Angular's end user agreement acceptance (EndUserAgreementService.setUserAcceptedAgreement). */
export function agreementOperations(metadata, accepted = true) {
  const value = { value: String(accepted) };
  return metadata?.[END_USER_AGREEMENT_FIELD]?.length
    ? [{ op: 'replace', path: `/metadata/${END_USER_AGREEMENT_FIELD}/0`, value }]
    : [{ op: 'add', path: `/metadata/${END_USER_AGREEMENT_FIELD}`, value: [value] }];
}

/**
 * Angular's security form checks (profile-page-security-form): passwords
 * equal; on the profile page a current password without a new one is an
 * error; for registration and "forgot password" the password is required.
 * @returns {string|null} message key (with the form's prefix) or null
 */
export function passwordProblem({ password = '', repeat = '', current, required = false, prefix }) {
  if (required && !password) {
    return `${prefix}error.empty-password`;
  }
  if (password !== repeat) {
    return `${prefix}error.matching-passwords`;
  }
  if (current !== undefined && current && !password) {
    return 'profile.security.form.notifications.error.general';
  }
  return null;
}
