// Submission autosave settings and triggers, as dspace-angular 10.1's
// environment.submission.autosave:
//
//   metadata  fields whose change saves the submission at once
//             (SectionFormComponent.onChange → SubmissionService.dispatchSave,
//             when the new value is not empty)
//   timer     interval of the timed save in milliseconds, 0: off
//             (SubmissionService.startAutoSave)
//
// Angular's defaults are [] and 0: no autosave unless configured. A field with
// an error of a custom server validation also saves on change, whatever the
// settings (SectionFormComponent.hasRelatedCustomError).
//
// The page script (autosave.js) does the saving; the post is answered by
// handleAutosavePost (edit.mjs).

/** Angular's form.validatorMap: errors of these validators are checked in the browser. */
const CLIENT_VALIDATORS = ['required', 'regex'];

/** The settings from the configuration (plain.config.mjs submission.autosave). */
export function autosaveSettings(config) {
  const autosave = config?.submission?.autosave ?? {};
  const timer = Number(autosave.timer);
  return {
    metadata: Array.isArray(autosave.metadata) ? autosave.metadata : [],
    timer: Number.isFinite(timer) && timer > 0 ? timer : 0,
  };
}

/** Is a server error message one of a custom validation (not of a client validator)? */
export function isCustomError(message) {
  return !CLIENT_VALIDATORS.includes(String(message).replace('error.validation.', ''));
}

/**
 * The autosave trigger of every field of a form section, for its
 * data-autosave attribute: "always" (a custom error is shown for it), "value"
 * (one of its metadata is configured: saves when the new value is not empty).
 * @param {{ metadata: string[] }} settings
 * @param {object} s           a submission-form section (parsed, errors)
 * @param {boolean} showErrors are the section's errors shown (Angular's errorsToShow)
 * @returns {Map<string, 'always'|'value'>} field key -> trigger
 */
export function fieldTriggers(settings, s, showErrors) {
  const custom = new Set();
  if (showErrors) {
    for (const [path, messages] of s.errors.byPath) {
      if (messages.some(isCustomError)) {
        custom.add(path.split('/')[0]);
      }
    }
  }
  const out = new Map();
  for (const field of s.parsed.fields) {
    if (field.metadata.some((m) => custom.has(m))) {
      out.set(field.key, 'always');
    } else if (field.metadata.some((m) => settings.metadata.includes(m))) {
      out.set(field.key, 'value');
    }
  }
  return out;
}
