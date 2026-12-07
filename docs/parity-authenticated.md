# What dspace-angular offers after login — and what is done here

Effort: **S** a day or less, **M** a few days, **L** a week or more (one
person who knows DSpace REST). ✅ done, ◐ partly, ↗ links to dspace-angular.

## Account

| Feature | Effort | State |
|---|---|---|
| Password login (page and header menu), logout, token refresh | S | ✅ |
| Other login methods: Shibboleth, ORCID, OIDC, SAML (redirect flows, cookie on the backend domain) | M | ↗ listed on /login |
| Forgotten password / registration: request the e-mail | S | ✅ |
| Forgotten password / registration: page from the e-mail link (`/forgot/<token>`, `/register/<token>`: set name and password) | S | ✅ (`plugins/account`) |
| Profile: name, phone, language, password change with the current password | M | ✅ (`/profile`) |
| Researcher profile, ORCID linking and synchronisation queue | M | ↗ |
| Subscriptions: list, change frequency, delete | M | ✅ (`/subscriptions`); subscribing from a community/collection/item page: — |
| End user agreement acceptance on first login | S | ✅ |
| Impersonate a user (admins) | S | ✅ (endpoint, banner, `impersonateButton`; the button goes on the e-people page) |

## MyDSpace

| Feature | Effort | State |
|---|---|---|
| Workspace items: list, filters, search, continue/delete | M | ↗ (user menu) |
| Workflow tasks: pooled and claimed tasks, claim/return/approve/reject, edit in workflow | M | — |
| Advanced workflow (select reviewer, score/rating) | M | — |
| Supervised items, supervision orders | S | — |
| Exported items/searches (CSV), import (SAF/CSV) entry points | S | — |

## Submission

| Feature | Effort | State |
|---|---|---|
| New submission: choose collection (and entity type) | S | — |
| Submission form from `submissionforms` config: input types (onebox, textarea, date, dropdown, list, name, lookup, tag, series, qualdrop, relation), repeatable fields, type-bind, required/validation | L | — |
| Authority/vocabulary lookups (controlled vocabularies, ORCID, SHERPA, external sources, live import from PubMed/arXiv/CrossRef…) | L | — |
| Upload step: upload, file metadata, access conditions/embargo, primary file | M | — |
| License, Creative Commons, SHERPA/RoMEO, identifiers, COAR notify, access (item-level) steps | M | — |
| Save, discard, deposit; duplicate detection | M | — |

## Editing items

| Feature | Effort | State |
|---|---|---|
| Edit menu on the item page by authorization features | S | ✅ |
| **Metadata tab**: change/add/remove/reorder values, language | M | ✅ |
| Metadata tab: authority/confidence editing, security level, virtual (relationship) values shown read-only | S | — |
| Status tab: withdraw/reinstate, make private/public, move to another collection, delete, register DOI, identifiers | M | ↗ |
| Bitstreams tab: bundles, upload, reorder, delete, edit bitstream (name, description, format, primary, embargo) | L | ↗ |
| Relationships tab (entities): add/remove relationships with lookups | M | ↗ |
| Version history: create version (summary), list, delete, edit summary | M | ↗ |
| Collection mapper: map/unmap to other collections | M | ↗ |
| Curate tab: run curation tasks | S | ↗ |
| Access control (bulk policies for item and its files), resource policies, embargo | M | ↗ |
| Item template of a collection | M | — |
| Claim an item for a researcher profile | S | ↗ |
| Request-a-copy: approve/deny the request from the e-mail link | S | — |

## Communities and collections

| Feature | Effort | State |
|---|---|---|
| Create, edit metadata (incl. logo upload), delete | M | — |
| Roles: administrators, submitters, workflow steps, default read | M | — |
| Curate, access control, content source (OAI harvesting) | M | — |
| Collection: item template, default submission/workflow config | M | — |

## Administration

| Feature | Effort | State |
|---|---|---|
| Admin sidebar/menu (by features administratorOf, isCommunityAdmin…) | S | ✅ (`plugins/admin-menu`; entries ↗ until done) |
| Registries: metadata schemas and fields, bitstream formats | M | — |
| Access control: e-people (search, create, edit, delete, reset password), groups (members, subgroups) | M | — |
| Processes: list, start a script with parameters, logs, output files, delete | L | — |
| Batch import/export: metadata CSV (with preview), SAF zip | M | — |
| Workflow administration: search workflow items, delete/send back | M | — |
| Curation tasks (site-wide) | S | — |
| Health page, system-wide alerts, edit end user agreement / CMS texts (home news, footer) | S | — |
| Content reports (filtered collections/items), audit log (DSpace 10) | M | — |
| Notifications: Quality Assurance events (OpenAIRE), suggestions, LDN/COAR notify services | L | — |
| Statistics: admin views, Solr usage reports for restricted objects | S | ◐ (public reports exist, `plugins/statistics`) |

## Summary

Done: the login/logout foundation (sessions, refresh, CSRF, cache safety),
the foundation for logged-in plugins (REST writes, uploads, forms kit, menus
by authorization; [writing-authenticated-plugins.md](writing-authenticated-plugins.md)),
the account pages and the metadata tab — about **S+M** of a total of roughly **10 L + 30 M + 15 S**.
The largest single piece is the submission form (L+L), then processes, the
bitstreams tab and Quality Assurance. Everything that is not done can, in the
meantime, link to dspace-angular (`ANGULAR_URL`), as the user menu and the edit
menu already do.
