# What dspace-angular offers after login — and what is done here

Effort: **S** a day or less, **M** a few days, **L** a week or more (one
person who knows DSpace REST). ✅ done, ◐ partly, ↗ links to dspace-angular,
— not done. Every plugin named below is on by default (`plain.config.mjs`)
unless marked opt-in. Details per package: [status/](status/).

## Account

| Feature | Effort | State |
|---|---|---|
| Password login (page and header menu), logout, token refresh | S | ✅ (`plugins/auth`) |
| Other login methods: Shibboleth, ORCID, OIDC, SAML (redirect flows, cookie on the backend domain) | M | ✅ (`plugins/auth/external.mjs`; the cookie is exchanged for the token in the browser, as in Angular: plain and REST on one site, JavaScript; [authentication.md](authentication.md#external-login-methods-shibboleth-orcid-oidc-saml); not tested against a real provider). ORCID registration of users without an account (`/external-login/<token>`, `/email-confirmation`, `/review-account/<token>`): ✅ (`plugins/auth/registration.mjs`; [authentication.md](authentication.md#orcid-users-without-an-account); fake DSpace only) |
| Forgotten password / registration: request the e-mail | S | ✅ (`plugins/auth`) |
| Forgotten password / registration: page from the e-mail link (`/forgot/<token>`, `/register/<token>`: set name and password) | S | ✅ (`plugins/account`) |
| Profile: name, phone, language, password change with the current password | M | ✅ (`/profile`) |
| Profile: the user's groups | S | ✅ plain extra: a group DSpace made for a collection or community (`COLLECTION_<uuid>_WORKFLOW_ROLE_editor`, `COMMUNITY_<uuid>_ADMIN`…) is shown as its role and the collection's or community's name, linked ("Redaktorzy (akceptacja, odrzucenie, poprawa metadanych) — kolekcja Monografie"); Angular shows the raw name. One `GET /api/core/collections/<uuid>` (or communities) per collection; one the user cannot read, and every other group, keeps its name (`plugins/account/groups.mjs`) |
| Researcher profile: create (or claim a suggested person item first), public/private, view, delete | M | ✅ (card on `/profile` when `researcher-profile.entity-type` is set; `/profile/researcher/claim`) |
| ORCID: connect (OAuth `?code=` back to the page), authorizations, disconnect, synchronisation settings, queue (send, discard) | M | ✅ (`/items/:id/orcid`, "ORCID" in the item menu, feature `canSynchronizeWithORCID`; unit tests only) |
| Subscriptions: list, change frequency, delete | M | ✅ (`/subscriptions`) |
| Subscribing from a community/collection page | S | ✅ opt-in: `contrib/plugins/iplweb-follow` (`/communities/:id/follow`, `/collections/:id/follow`) |
| End user agreement acceptance on first login | S | ✅ |
| Cookie consent kept with the account (EPerson `dspace.agreements.cookies`: read at login, PATCHed on change; the anonymous choice copied on the first page when there is none) | S | ✅ (`plugins/cookies`; not stored while impersonating) |
| Impersonate a user (admins) | S | ✅ (button on the e-person page, banner with "Stop impersonating") |

## MyDSpace

| Feature | Effort | State |
|---|---|---|
| Workspace items: list, filters, search, continue/delete | M | ✅ (`plugins/mydspace`, `/mydspace`) |
| Workflow tasks: pooled and claimed tasks, claim/return/approve/reject, edit in workflow | M | ✅ (`plugins/workflow`) |
| Advanced workflow (select reviewer, score/rating) | M | ✅ (`/workflowitems/:id/advanced`; unit tests only, the test backend has no advanced workflow) |
| Supervised items, supervision orders | S | ✅ (`/admin/workflow/supervision/:uuid`) |
| Import entry points: upload (`/mydspace/upload`), external sources (`/import-external`) | S | ✅ |
| Exported items/searches (CSV) | S | — (Angular does not show the export in MyDSpace either) |

## Submission

| Feature | Effort | State |
|---|---|---|
| New submission: choose collection (and entity type) | S | ✅ (`/submit`, `/submit/select`, `/mydspace/new-submission`); unlike Angular, `/submit?collection=` asks before it creates the submission (a link from another site creates nothing) |
| Submission form from `submissionforms` config: input types (onebox, textarea, date, dropdown, list, name, lookup, tag, series, qualdrop, relation), repeatable fields, type-bind, required/validation | L | ✅ (`plugins/submission`: 15 of 15 input types; `group` and `inline-group` both edited as rows in place, a cell with a vocabulary has its lookup or tree page as in Angular's group dialog; unlike Angular, a group that holds relationship (virtual) values is read-only: DSpace skips virtual values when the lists are written again, so the related values, aligned by place, would shift to other rows; see [status/subm.md](status/subm.md)) |
| Form labels, hints and "required" messages in the UI language (Angular: the configuration's text is the translation key) | S | ✅ (`ng:<text>` for the UI language from the catalogues and the site's `i18n/<lang>.json`, else the REST text; also value-pair display values, which Angular leaves as they are; see [status/subm.md](status/subm.md)) |
| Polish texts that dspace-angular's `pl.json5` leaves in English ("The submission is invalid, check missing fields", "Save and return", import dialogs…) | S | ✅ plain extra: `plugins/common/angular-messages-pl.mjs`, registered after both sets of dspace-angular texts; `test/angular-pl.test.mjs` says when upstream translates one |
| Authority/vocabulary lookups (controlled vocabularies, ORCID, SHERPA, external sources, live import from PubMed/arXiv/CrossRef…) | L | ✅ (`…/edit/vocabulary`, `…/edit/lookup`, `/import-external`; importing into a relation offers the local matches or a new entity, as Angular's import modal) |
| Upload step: upload, file metadata, access conditions/embargo, primary file | M | ✅ (`…/edit/files/<uuid>`) |
| License, Creative Commons, SHERPA/RoMEO, identifiers, COAR notify, access (item-level) steps | M | ✅ (all 12 section types; only license checked against a backend, the others unit-tested) |
| Save, discard, deposit; autosave; duplicate detection | M | ✅ (autosave with JavaScript: `SUBMISSION_AUTOSAVE_METADATA`, `SUBMISSION_AUTOSAVE_TIMER_MS`, off by default as in Angular, see [status/subm.md](status/subm.md); duplicates are displayed, as in Angular) |

## Editing items

| Feature | Effort | State |
|---|---|---|
| Edit menu on the item page by authorization features | S | ✅ |
| **Metadata tab**: change/add/remove/reorder values, language | M | ✅ |
| Metadata tab: authority/confidence editing, virtual (relationship) values shown read-only | S | ✅ |
| Metadata tab: security level | S | ✅ (the level switch from `core/securitysettings/<entityType>`; also in the submission form) |
| Licence (`dc.rights` + `dc.rights.uri`): Angular has only the raw values (and the CC licence step, off in the stock submission) | S | ✅ plain's own: one choice from a list sets both, in its own edit tab (radio buttons) and in a submission form with both fields (README, *Licence list*) |
| Abstract (`dc.description.abstract`) with `markdown.enabled`: Angular renders it as Markdown on the item page, edits it in a textarea | S | ✅ the Markdown editor (toolbar, shortcuts, Preview tab rendered by the server) in the metadata tab and the submission form, only with `MARKDOWN_ENABLED=1` ([editors.md](editors.md)) |
| Status tab: withdraw/reinstate, make private/public, move to another collection, delete, register DOI, identifiers | M | ✅ (`plugins/edit-item`) |
| Bitstreams tab: bundles, upload, reorder, delete, edit bitstream (name, description, format, primary, embargo) | L | ✅ (`plugins/edit-item`, `plugins/edit-bitstream`) |
| Relationships tab (entities): add/remove relationships with lookups | M | ✅ (10 per type with a pager; name variants of a Person or OrgUnit, chosen or typed, sent as `leftwardValue`/`rightwardValue` and optionally saved in `dc.title.alternative`, also in the submission's relation lookup) |
| Version history: create version (summary), list, delete, edit summary | M | ✅ |
| Collection mapper: map/unmap to other collections | M | ✅ |
| Curate tab: run curation tasks | S | ✅ |
| Access control (bulk policies for item and its files), resource policies, embargo | M | ✅ (`plugins/edit-item`, `plugins/resource-policies`) |
| Item template of a collection | M | ✅ (`/collections/:id/itemtemplate`) |
| Claim an item for a researcher profile | S | ✅ (`/items/:id/claim`) |
| Status tab: "Unlink ORCID" for administrators | S | — (Angular 10.1 links to `…/unlink-orcid`, a route it does not have, reported as [dspace-angular#6648](https://github.com/DSpace/dspace-angular/issues/6648); the ORCID page disconnects) |
| Request-a-copy: approve/deny the request from the e-mail link | S | ✅ (`/request-a-copy/:token`; unit tests only) |

## Communities and collections

| Feature | Effort | State |
|---|---|---|
| Create, edit metadata (incl. logo upload), delete | M | ✅ (`plugins/edit-community`, `plugins/edit-collection`) |
| Roles: administrators, submitters, workflow steps, default read | M | ✅ |
| Curate, access control, content source (OAI harvesting) | M | ✅ |
| Collection: item template, entity type, submission definition, item mapper | M | ✅ |
| Introductory text, copyright, news (Angular: textareas, labelled "(HTML)", shown as HTML) | S | ✅ the shared HTML editor (visual + source); short description and licence stay textareas; saved as posted, as Angular ([editors.md](editors.md)) |

## Administration

All admin plugins are loaded by `plugins/admin-all`.

| Feature | Effort | State |
|---|---|---|
| Admin sidebar/menu (by features administratorOf, isCommunityAdmin…) | S | ✅ (`plugins/admin-menu`; every entry has a local page) |
| Registries: metadata schemas and fields, bitstream formats | M | ✅ (`plugins/admin-registries`; with JavaScript a selection survives paging, as in Angular: also processes, mappers, bulk access) |
| Access control: e-people (search, create, edit, delete, reset password), groups (members, subgroups), bulk access | M | ✅ (`plugins/admin-access`) |
| Processes: list, start a script with parameters, logs, output files, delete | L | ✅ (`plugins/admin-processes`) |
| Batch import/export: metadata CSV (with preview), SAF zip | M | ✅ (`plugins/admin-processes`) |
| Export search results as CSV (button on search results) | S | ✅ (`plugins/search/export-csv.mjs`: `/search` and the related-items tabs, administrators with the `metadata-export-search` script; unit tests only) |
| Workflow administration: search workflow items, delete/send back | M | ✅ (`/admin/workflow`, `plugins/workflow`) |
| Curation tasks (site-wide) | S | ✅ (`/admin/curation-tasks`) |
| Health page, system-wide alerts, edit end user agreement / CMS texts (home news, footer) | S | ✅ (`plugins/admin-site`; CMS texts and the agreement: the Markdown editor with `MARKDOWN_ENABLED=1`, else the HTML editor, as Angular renders them; the alert message: the HTML editor; [editors.md](editors.md)) |
| Admin search with item actions | S | ✅ (`/admin/search`, `plugins/admin-search`) |
| Content reports (filtered collections/items), audit log (DSpace 10) | M | ✅ (`plugins/admin-reports`) |
| Notifications: Quality Assurance events (OpenAIRE), suggestions, LDN/COAR notify services | L | ✅ (`plugins/admin-notifications`, `plugins/admin-ldn`) |
| Statistics: admin views, Solr usage reports for restricted objects | S | ✅ (`plugins/statistics`: the pages and the menu entry ask `canViewUsageStatistics` with the user's session; the menu on the object of the page, as Angular) |

## Summary

Done: everything dspace-angular offers after login — MyDSpace and
workflow, submission, all item, bitstream, community and collection editing
tabs, and the whole admin sidebar. Nothing from the lists above is left
undone.

Several parts are only unit-tested, because the test backend does not have
them configured: advanced workflow, most submission sections, request-a-copy,
DOI registration, claim, ORCID, external login and ORCID registration,
the search results CSV export, autosave (see [status/](status/)). Links to
dspace-angular (`ANGULAR_URL`) remain for the ↗ rows and for pages whose
plugin is switched off.
