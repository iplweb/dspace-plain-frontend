# Status: submission (plugins/submission)

The submission flow of dspace-angular 10.1 for logged-in users, rendered
on the server. Every page works without JavaScript. `submission.js`
(scope `user`, so it is never sent to anonymous visitors) adds type-bind
toggling, vocabulary suggestions, drag and drop, automatic upload and date
fields for access conditions; `autosave.js` (same scope) the note about
unsaved changes and autosave.

## Routes

| Route | Angular counterpart | REST |
|---|---|---|
| `/submit?collection=&entityType=` | SubmissionSubmitComponent | `POST /api/submission/workspaceitems?owningCollection=&entityType=`, then a redirect to the edit page |
| `/submit/select?entityType=` | CreateItemParentSelector (the fallback chooser; with MyDSpace, `/submit` without a collection goes to `/mydspace/new-submission`) | `collections/search/findSubmitAuthorized[ByEntityType]` |
| `/workspaceitems/<id>/edit`, `/workflowitems/<id>/edit` | SubmissionEditComponent / SubmissionFormComponent | `GET …?embed=item,sections,collection`; one `PATCH` per post; `POST workflowitems` (uri-list) to deposit; `DELETE` to discard |
| `…/edit/files/<uuid>?section=` | SubmissionSectionUploadFileEditComponent (a page here, a modal there) | `PATCH` with `files/<i>/metadata/<md>`, `files/<i>/accessConditions`, `primary` |
| `…/edit/collection` | SubmissionFormCollectionComponent | `replace /sections/collection` |
| `…/edit/vocabulary?section=&field=` | VocabularyTreeview modal and authority lookup | `vocabularyEntryDetails/search/top`, `/<id>/children`, `/<id>/parent`; `vocabularies/<name>/entries?filter=` |
| `…/edit/lookup?section=&field=&tab=` | DsDynamicLookupRelationModalComponent | discover search with the field's `searchConfiguration`; `POST core/relationships?relationshipType=` (uri-list) |
| `…/edit/lookup?…&tab=<source>&entry=` | ExternalSourceEntryImportModalComponent | local matches: discover search with the entry's value (`size=5`, the field's configuration and filter), related as they are; or a new entity: `POST core/items?owningCollection=` (uri-list), then the relationship |
| `/import-external?entity=&sourceId=&query=&entry=` | SubmissionImportExternalComponent | `externalsources/search/findByEntityType`, `/<src>/entries`, `/<src>/entryValues/<id>`; `POST workspaceitems?owningCollection=` (uri-list) |
| `/_subm/files/<uuid>` | the bitstream download link | streamed with the user's token (and `X-On-Behalf-Of` when impersonating) |
| `/_subm/vocab?name=&filter=` | the typeahead | JSON for `submission.js`: `{ entries: [{ display, value, authority, detail }], status, keep }` |
| `POST /_subm/save/<workspaceitems\|workflowitems>/<id>` | autosave: SubmissionService.startAutoSave (timer) and dispatchSave from SectionFormComponent.onChange | the same `PATCH …/<id>` as a save (every section's operations, none when nothing changed); JSON for `autosave.js` |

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

**Form input types: 15 of 15**
- Supported: onebox, textarea, date (year / month / day), dropdown,
  list (checkboxes or radio buttons), name, series, lookup, lookup-name,
  tag, qualdrop, relation (virtual values as chips, plus the lookup page),
  onebox with a vocabulary (Browse / Lookup), and **group / inline-group**
  (nested fields, `plugins/submission/group.mjs`).
- Suggestions while typing in a field with a vocabulary or an authority
  (Angular's typeahead), e.g. authors from BPP and ORCID (dspace-iplweb's
  `AUTHOR_SUGGEST`): a list under the field from `/_subm/vocab` (REST
  `vocabularies/<name>/entries?filter=`, 10 entries), each entry's value with
  the rest of its display (unit, ORCID iD) smaller under it, and in an open
  vocabulary a last option that keeps what was typed. ARIA combobox (the
  field `role="combobox"` with `aria-expanded`, `aria-controls`,
  `aria-activedescendant`; the list a listbox; a status region with the
  number found); ↓/↑ move, Enter takes the highlighted option (with none it
  only closes the list instead of saving the form), Escape closes. Choosing
  fills the row's authority (`.a`), its value (`.o`) and confidence 600
  (`.c`); the save keeps the key only while the text is still that value, so
  editing the name afterwards stores it without a key. Drawn like
  `iplweb-name-suggest`'s list, in the theme's colours. Tests:
  `test/submission-suggest.test.mjs`.
- Group fields: one row per value of the group's own (mandatory) metadata,
  the related metadata beside it (e.g. author + affiliation). Rows are
  added (an empty row; "Add" with JavaScript), changed, removed and moved
  up/down (buttons that post the form, so no JavaScript is needed). A row
  with related values but no main value is not saved (warning). Saving
  sends what Angular's `dispatchOperationsFromMap` sends: every metadata of
  the group again as a whole list (`add /sections/<s>/<metadata>`), with
  `#PLACEHOLDER_PARENT_METADATA_VALUE#` where a row has no value, so the
  lists stay aligned by place; `remove` of every metadata of the group when
  the last row goes (DSpace clears a field without values without error). The row's language and security level are the main value's, as in
  `getRowValue` / `buildChipItem`.
- **Metadata security** (DSpace 10): with a configuration for the
  collection's entity type (`GET core/securitysettings/<entityType>`, as
  SubmissionEditComponent), a field allowing more than one level gets the
  level switch per value (in a group: on the main value). Values carry
  `securityLevel` in the patch; a change of the level alone is
  `replace /sections/<s>/<metadata>/<i>` (`changeSecurityLevel`). New values
  start at the most restricted level, stored ones without a level at the
  first (`initSecurityValue`).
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
- Access condition names shown by labels in the page's language
  (`openaccess` → "Open access" / "Dostęp otwarty", also `lease`, `embargo`,
  `administrator`, `restricted`; `plugins/common/access-conditions.mjs`),
  also on the item access control and bulk access pages; Angular shows the
  bare names. A site's own name stays as it is unless the site adds
  `access.condition.<name>` with `app.messages`.

### Missing or different (and why)

- **`group` fields** are edited as rows in place, like `inline-group`
  (Angular: chips and a modal per value). The values and patches are the
  same. Inside a group every nested field holds one value per row (a nested
  `list` is a drop-down, `tag`/`qualdrop` a onebox); the vocabulary
  Browse/Lookup page is not offered for nested fields (suggestions while
  typing are). A group whose metadata hold relationship (virtual) values is
  shown read-only, because rewriting its lists would touch them. The local
  backend configures no group field: checked with unit tests only.
- **Name variants** of relationships (`nameVariants=true`) are not offered:
  the local configuration has them off.
- **Importing from an external source in the relation lookup**: the import
  choice is a page (Angular: a modal). "Import as new local authority" is
  not offered (Angular has it disabled: `authorityEnabled = false`). The
  entry's value, display and URI come with the link from the entry list
  (Angular has the entry object), so no extra REST call is made.
- **Autosave** (`SUBMISSION_AUTOSAVE_METADATA`, `SUBMISSION_AUTOSAVE_TIMER_MS`
  = Angular's `submission.autosave.metadata` / `.timer`; defaults as in
  Angular: none and 0, so only a field with a custom server error saves on
  change). With JavaScript, `autosave.js` posts the form in the background
  (no files, no button) to `/_subm/save/…`; the server builds the JSON Patch
  as for a save (`saveForm` in edit.mjs) and answers with JSON. Differences:
  - Angular PATCHes its queue on every tick; here a tick without changes
    on the page sends nothing (Angular sends no request for an empty queue
    either, but plain cannot know without posting).
  - A field triggers when any of its metadata is configured (for a qualdrop
    Angular looks at the chosen qualifier); text inputs trigger on `change`
    (when leaving the field).
  - After an autosave the page is not rendered again: section status icons
    and error messages change at the next save with a button. Removing
    previous custom URLs (by index) waits for a button save too.
  - Like Angular, a successful autosave shows no notification; failures
    show `save_error_notice` / `invalid_state_error` in the footer, plain's
    warnings (an invalid date not saved) as well.
  - A button pressed while an autosave runs waits for it; after that no
    autosave is sent and late answers are ignored.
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
  - **Texts of the form configuration** (labels, hints, "required"
    messages, qualdrop type labels, series placeholders; also the file
    metadata form and `/workflowitems/<id>/edit`) are translated as Angular
    does it: the text from REST is itself the key (`model.label | translate`
    in `ds-dynamic-form-control-container.component.html`), here `ng:<text>`
    for the UI language (`plugins/submission/form-texts.mjs`). Sources: the
    catalogues (dspace-angular's, with dspace-iplweb's `pl.overrides.json5`
    entries such as "Journal or book" → "Czasopismo lub książka", which
    `tools/angular-i18n.py --overrides` now keeps), with a site's
    `i18n/<lang>.json` (`iplweb-site`, e.g. `"Author": "Autor"`) over them.
    Without a key the REST text stays; there is no fallback to the default
    language (`t.lookup`), since the REST text is the source text. Unlike
    Angular, the display values of value-pair dropdowns and lists go through
    the same lookup (Angular shows them as they come). Upstream's
    `traditional` form has no Polish texts in dspace-angular's `pl.json5`;
    dspace-iplweb's overrides translate all of it (labels, hints and
    messages of `traditionalpageone`, `traditionalpagetwo` and
    `bitstream-metadata`, the series placeholders "Series" and "Report
    No.", and the display values of `common_types`, `common_iso_languages`,
    `common_identifiers` and `audio_video_media_type`), so the catalogue
    has them. A multi-line hint is its own key with the line breaks and
    indentation REST keeps; `tools/angular-i18n.py` decodes the keys'
    escapes for that.
    Plain sends no `Accept-Language` to REST, so localized
    `submission-forms_<lang>.xml` files of the backend are not used.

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
