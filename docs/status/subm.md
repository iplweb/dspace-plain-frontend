# Status: submission (plugins/submission)

The submission flow of dspace-angular 10.1 for logged-in users, rendered
on the server. Every page works without JavaScript. `submission.js`
(scope `user`, so it is never sent to anonymous visitors) adds type-bind
toggling, vocabulary suggestions, drag and drop, automatic upload, date
fields for access conditions and a note about unsaved changes.

## Routes

| Route | Angular counterpart | REST |
|---|---|---|
| `/submit?collection=&entityType=` | SubmissionSubmitComponent | `POST /api/submission/workspaceitems?owningCollection=&entityType=`, then a redirect to the edit page |
| `/submit/select?entityType=` | CreateItemParentSelector (the fallback chooser; with MyDSpace, `/submit` without a collection goes to `/mydspace/new-submission`) | `collections/search/findSubmitAuthorized[ByEntityType]` |
| `/workspaceitems/<id>/edit`, `/workflowitems/<id>/edit` | SubmissionEditComponent / SubmissionFormComponent | `GET …?embed=item,sections,collection`; one `PATCH` per post; `POST workflowitems` (uri-list) to deposit; `DELETE` to discard |
| `…/edit/files/<uuid>?section=` | SubmissionSectionUploadFileEditComponent (a page here, a modal there) | `PATCH` with `files/<i>/metadata/<md>`, `files/<i>/accessConditions`, `primary` |
| `…/edit/collection` | SubmissionFormCollectionComponent | `replace /sections/collection` |
| `…/edit/vocabulary?section=&field=` | VocabularyTreeview modal and authority lookup | `vocabularyEntryDetails/search/top`, `/<id>/children`, `/<id>/parent`; `vocabularies/<name>/entries?filter=` |
| `…/edit/lookup?section=&field=&tab=` | DsDynamicLookupRelationModalComponent | discover search with the field's `searchConfiguration`; `POST core/relationships?relationshipType=` (uri-list); import of an external entry: `POST core/items?owningCollection=` (uri-list), then the relationship |
| `/import-external?entity=&sourceId=&query=&entry=` | SubmissionImportExternalComponent | `externalsources/search/findByEntityType`, `/<src>/entries`, `/<src>/entryValues/<id>`; `POST workspaceitems?owningCollection=` (uri-list) |
| `/_subm/files/<uuid>` | the bitstream download link | streamed with the user's token (and `X-On-Behalf-Of` when impersonating) |
| `/_subm/vocab?name=&filter=` | the typeahead | JSON for `submission.js` |

### Done (counts against dspace-angular 10.1)

**Section types: 12 of 12**
- Fully working against the local backend: collection, submission-form,
  upload, license.
- Implemented from the Angular code and checked only with unit tests,
  because the local backend configures none of them: cclicense, accessCondition (item
  access), identifiers, coarnotify, duplicates, sherpaPolicy (Jisc), opfPolicy
  and custom-url.
- Optional sections can be added and removed, as in Angular's "Add more"
  menu (`remove /sections/<id>`).

**Form input types: 13 of 15**
- Supported: onebox, textarea, date (year / month / day), dropdown,
  list (checkboxes or radio buttons), name, series, lookup, lookup-name,
  tag, qualdrop, relation (virtual values as chips, plus the lookup page), and
  onebox with a vocabulary (Browse / Lookup).
- Across all types: repeatable fields, a language per value,
  type-bind (server side, plus JS live), regex patterns, mandatory messages,
  field visibility (`read-only` / `hidden` per scope), and section visibility
  (`main` / `other`).

**Actions:**
- Save, save for later, deposit and discard work like Angular: deposit is
  refused (`cannot_deposit`) while DSpace reports errors.
- Errors from DSpace are shown at the fields (not right after the item is
  created: `?new=1`).

**Files:**
- Multipart upload, streamed to DSpace (no temp files).
- Several files at once and drag and drop onto the drop zone.
- Primary file, delete with confirmation.
- File metadata (the `bitstream-metadata` form, with Angular's `neither`
  handling for media types).
- Access conditions (embargo / lease / …), with date limits and
  clamping to the maximum dates.

### Missing or different (and why)

- **`group` / `inline-group` fields** (DynamicRelationGroup) are shown
  read-only. No configured form uses them; they need a nested sub-form
  editor, which is a separate piece of work.
- **Name variants** of relationships (`nameVariants=true`) are not offered:
  the local configuration has them off.
- **Importing from an external source in the relation lookup** always creates
  a new entity. Angular's "Select a local match" / "import as new local
  authority" choice is missing.
- **Autosave**: Angular saves on a timer (`submission.autosave.timer`). Here
  every button saves, and the script only warns about unsaved changes before
  leaving the page.
- **Drag and drop** works on the drop zone, not on the whole page.
- **The upload section's group list** ("accessible … with the following
  group(s)") shows Angular's text without the group names. That would need
  an extra resource-policy lookup per page.
- **Duplicate detection, SHERPA and identifiers** are displayed only (as in
  Angular), and untested against a backend that has them on.

## Integration notes

- **`plain.config.mjs`**: `./plugins/submission/index.mjs` goes after
  `workflow`.
- **Owned elsewhere (`plugins/mydspace`, `plugins/workflow`)**: MyDSpace,
  the workspace and workflow lists, `/workspaceitems/<id>/view`,
  `/workflowitems/<id>/view`, `/workspaceitems/<id>/delete` and the "New
  submission" chooser. This plugin registers none of these.
  - After save for later, deposit or discard it redirects to `/mydspace`
    when that route exists, else to `/`.
  - MyDSpace links to `/submit`, `/workspaceitems/<id>/edit`,
    `/workflowitems/<id>/edit` and `/import-external`, which are local now.
- **`app.selector('new-item')`**: the admin sidebar's "New → Item" target
  is changed to the local `/submit?collection=`.
- **Collection pages** get a "New submission" button through the
  `collection.sidebar` slot.
  - A guard asks `canSubmit` for the collection, for logged-in users only,
    so anonymous pages are unchanged (covered by a unit test).
- **`/workflowitems/<id>/edit`** is the same form in the `workflow` scope,
  without deposit or discard. The workflow plugin's "Edit" of a claimed task
  links here. It was not tried on a live claimed task (unit tests cover the
  workspace scope only).
- **Messages**: `angular-messages.mjs` (generated by `angular-i18n.py` from
  Angular's en/pl) and `messages.mjs` (`subm.*`) live in the plugin.
  - Some Angular keys have no Polish text in Angular either (e.g.
    `submission.general.info.invalid`) and show in English, as in Angular.

## Tests

- **Unit tests**: `node --test test/submission.test.mjs` (15 tests).
  They cover the model, the JSON Patch builders, the relationship type
  choice, and the pages against `test/helpers/fake-dspace.mjs`: save,
  upload, discard, file delete, deposit, `/submit`, file edit, and anonymous
  pages without submission assets.
- **E2E**: `test/e2e/subm_submission.py` (the env variables are in the
  docstring; `SUBM_COMMUNITY` is the test community). It creates three
  collections in the community and covers two flows:
  - simple: describe, upload, embargo, license, deposit, verified through
    REST (archived item, metadata, file, the READ policy from 2027-01-01).
  - complex (Publication): a relationship to a person, deposit refused
    without a file, save for later, discard.
  - Afterwards it deletes the collections.
