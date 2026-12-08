# Edit — editing outside submission (status)

Branch `edit`. Parity target: dspace-angular 10.1 (item, bitstream, community,
collection editing and resource policies). Plugins: `plugins/edit-item`,
`plugins/edit-bitstream`, `plugins/resource-policies`, `plugins/edit-community`,
`plugins/edit-collection`. Unit tests: `test/edit.test.mjs` (fake DSpace).
End-to-end: `test/e2e/edit_item.py`, `edit_comcol.py`, `edit_relationships.py`
(shared helper `edit_common.py`), run with
`PLAIN_URL=http://localhost:4433 uv run python -I test/e2e/<name>.py`; each one
works inside the test community and removes what it created.

All pages are server-rendered forms that work without JavaScript; the page
scripts (`edit-metadata`, `edit-bitstreams`, `edit-access`, `edit-bitstream`)
only add drag and drop, row adding and confirmation dialogs. Anonymous pages
make no extra REST calls (the edit menus are fetched in an `app.guard` only for
logged-in users).

## Done

| Angular | Here | REST (as Angular) |
|---|---|---|
| Item: Status tab (identifiers, handle, last modified, buttons gated by features) | `/items/:id/edit/status` | `authz/authorizations/search/object` (one call), `items/:id/identifiers` |
| withdraw / reinstate, make private / public | `/items/:id/edit/{withdraw,reinstate,private,public}` | PATCH `/withdrawn`, `/discoverable` |
| move (inherit policies) | `/items/:id/edit/move` | PUT `owningCollection?inheritPolicies=` (uri-list) |
| delete (with relationship types: keep virtual metadata) | `/items/:id/edit/delete` | DELETE `items/:id?copyVirtualMetadata=` |
| register DOI | `/items/:id/edit/register-doi` | POST `pid/identifiers?type=doi` (shown only when DOI is configured) |
| Bitstreams tab: bundles, paging, move up/down (+ drag), remove, upload, create bundle | `/items/:id/edit/bitstreams`, `/items/:id/bitstreams/new` | PATCH bundle `move`, PATCH `core/bitstreams` remove ops, POST `items/:id/bundles`, streamed multipart to `bundles/:id/bitstreams` |
| Edit bitstream: name, description, format (+ other format), primary, IIIF fields, embargo link, replace file | `/bitstreams/:id/edit`, `/bitstreams/:id/replace` | PATCH metadata, PUT `bitstreams/:id/format` (uri-list), POST/PUT/DELETE `bundles/:id/primaryBitstream` |
| Metadata tab: add / edit / remove / reorder, language, authority + confidence, virtual (relationship) values read-only | `/items/:id/edit/metadata` | one JSON Patch |
| Metadata tab: security level switch (DSpace 10 metadata security), for fields the entity type's configuration gives more than one level | `/items/:id/edit/metadata` | `GET core/securitysettings/<item.entityType>`; a changed level is its own `replace /metadata/<f>/<place>` with `securityLevel` (after the value's replace, which keeps the original level), a new value carries `securityLevel` in the `add` only when the switch was changed (it starts at the most restricted level, which Angular shows but does not send); a hidden field with the level first shown tells a change without JavaScript |
| Relationships tab: list per type, remove (copy virtual metadata left/right), add from local search or external sources (import) | `/items/:id/edit/relationships[/add]` | `relationships/search/byLabel`, POST `relationships?relationshipType=` (uri-list), DELETE `?copyVirtualMetadata=`, `integration/externalsources/*` |
| Version history tab, create version (summary), edit summary, delete version | `/items/:id/edit/versionhistory`, `/items/:id/version/create` | POST `versioning/versions?summary=`, PATCH summary, DELETE item |
| Collection mapper tab | `/items/:id/edit/mapper` | search collections, POST/DELETE `mappedCollections` |
| Curate tab | `/items/:id/edit/curate`, comcol `/edit/curate` | script `curate` |
| Access control tab (bulk, item + bitstreams) | `/items/:id/edit/access-control`, comcol `/edit/access-control` | script `bulk-access-control` with `data.json` |
| Authorizations: list (item, bundles, bitstreams), create, edit, delete, ePerson/group picker | `/{items,communities,collections}/:id/edit/authorizations[/create,/edit]`, `/bitstreams/:id/authorizations` | `authz/resourcepolicies` (`search/resource?uuid=`), PATCH ops, PUT `eperson`/`group` |
| Claim item for a researcher profile | `/items/:id/claim` | POST `eperson/profiles` (uri-list) |
| ORCID page of a researcher profile | `/items/:id/orcid` | PATCH `eperson/profiles/<id>` (`/orcid`, `/orcid/*`), GET `eperson/orcidqueues/search/findByProfileItem`, POST `eperson/orcidhistories` (uri-list), DELETE `eperson/orcidqueues/<id>` |
| Request-a-copy grant / deny from the e-mail link | `/request-a-copy/:token[/grant,/deny]` | GET/PUT `tools/itemrequests/:token` |
| Item page "Edit" menu | `page.top` slot | one authorization request |
| Community/collection create (also New → Community/Collection selectors) | `/communities/create[?parent=]`, `/collections/create?parent=` | POST `communities[?parent=]`, `collections?parent=`, then logo |
| Edit metadata + logo upload / delete | `/<kind>/:id/edit/metadata`, `/edit/logo/delete` | PATCH `replace /metadata/<f>`, POST `<kind>/:id/logo`, DELETE logo bitstream |
| Collection: entity type (fixed once set), submission definition, shared workspace | collection form | `core/entitytypes`, `config/submissiondefinitions` (without `-edit`) |
| Delete community / collection | `/<kind>/:id/delete` | script `object-deletion` |
| Roles tab: administrators; collection: submitters, default item/bitstream read, workflow groups; create / restrict / delete; group link | `/<kind>/:id/edit/roles` | POST/DELETE the role link; group page `/access-control/groups/<id>/edit` (admin package) |
| Content source: OAI settings, test, import, reset and reimport, harvest status | `/collections/:id/edit/source` | GET/PUT `collections/:id/harvester`, script `harvest` (-g / -r / -o) |
| Item template: add, edit (metadata editor), delete | `/collections/:id/itemtemplate[/create,/delete]` | POST `collections/:id/itemtemplate`, PATCH/DELETE `itemtemplates/:id` |
| Collection item mapper | `/collections/:id/edit/mapper` | `mappedItems`, search with `-location.coll:"<id>"`, POST/DELETE `mappedCollections` |
| Community / collection page "Edit" menu (+ item mapper) | `page.top` slot | one authorization request |

## Differences and notes

- Deleting a *draft* version: Angular sends DELETE `core/items/<uuid>`, which
  DSpace answers with 422 for a workspace item, so Angular fails. Here the page
  falls back to DELETE `submission/workspaceitems/<id>` (as discarding in the
  workspace does).
- The menus are rendered into `page.top` rather than the WP0 slots
  `item.actions` / `community.actions` / `collection.actions`, because
  contributing to those slots changes the anonymous HTML.
- `plugins/bitstreams` registers the endpoint `GET /bitstreams/*`, which is
  matched before routes; `plugins/edit-bitstream` wraps `app.findEndpoint` so
  that `/bitstreams/<uuid>/{edit,replace,authorizations}` reach the routes.
- Process and group links go to this frontend's pages when a plugin serves
  them (`app.match`), otherwise to dspace-angular.
- Not tested against the backend: request-a-copy (the backend's SMTP is not
  configured, so item requests cannot be created; unit tests only), DOI
  registration (DOI provider not configured), claim (no unclaimed Person
  item for the test account), the ORCID page and the researcher profile
  card (the test backend has no `researcher-profile.entity-type` and no
  ORCID application).
- Content source: DSpace checks the OAI URL from the backend container on
  save, so e2e uses `http://localhost:8080/server/oai/request`; "Import now"
  and "Reset and reimport" are not run in e2e (they would harvest the whole
  repository), only "Test configuration".

## Screenshots

`/tmp/claude-1000/s/701897751593/scratchpad/shots-edit/` (main pages light +
dark, desktop + mobile; the others light desktop).
