# Name suggestions (`iplweb-name-suggest`)

While someone types an author, editor or advisor in the submission form (or
in the item metadata editor), a list under the field offers the names that are
already in the repository, each with its number of items, and as the last
option **Add new: “…”**, which keeps the text as typed. Choosing a name puts
it into the field as if it had been typed; nothing else changes.

It is meant for repositories where these fields are plain text boxes
(`onebox`) or name pairs (`name`: last name, first name) without an
authority, as in DSpace's stock `submission-forms.xml`. dspace-angular 10.1
suggests only for fields with an authority or a controlled vocabulary, so
there people type names freely and the same person ends up written in several
ways ("Nowak, J.", "Nowak, Jan", "Nowak Jan"). This plugin is an iplweb extra,
not part of dspace-angular, and needs no change in DSpace: no authority, no
new index.

```sh
PLUGINS=iplweb-name-suggest    # with your other plugins, comma separated
```

## What users see

- Typing at least 2 characters waits ~250 ms, then shows up to 10 names
  (`NAME_SUGGEST_LIMIT`) under the field: the name typed exactly first, then
  names starting with it, then names with a word starting with it ("jan"
  finds "Nowak, Jan"); by number of items within each. The last option is
  "Add new: “what you typed”".
- Keyboard: ↓/↑ move through the options (and ↓ opens the list again), Enter
  takes the highlighted option (with none highlighted it only closes the
  list and keeps the text, instead of saving the form), Escape closes the
  list, Tab leaves the field. Mouse and touch: click or tap an option.
- Screen readers: the field is an ARIA combobox (`role="combobox"`,
  `aria-autocomplete="list"`, `aria-expanded`, `aria-controls`), the list a
  listbox, the highlighted option the field's `aria-activedescendant`; a
  status region says how many names were found.
- A `name` field (last name / first name boxes) gets both boxes from the
  chosen "Last, First". In the last-name box the search is the last name; in
  the first-name box it is "Last, First" as typed so far.
- The submission's autosave and the "unsaved changes" note see a chosen name
  as an edit (the script fires the `input` and `change` events the form
  listens to).
- **Without JavaScript**, each row of such a field has a **Find** button. It
  saves the form (as every button of the form does), then opens a page with
  the names for the value in that row, each with **Use**, plus **Add as new**
  and a search box. Use puts the name in place of that value (or adds it,
  for the empty row) with the same PATCH as the form's save, and goes back to
  the form.
- In the **item metadata editor** (Edit item → Metadata) the values of the
  configured fields, and new values whose field is one of them, get the same
  list (JavaScript only; the editor posts everything with its own Save).

Fields that already have their own suggestions are left alone: those with a
controlled vocabulary or authority (`lookup`, `lookup-name`, a `onebox` with a
vocabulary) and relationship lookups. (With dspace-iplweb's `AUTHOR_SUGGEST`, authors
and editors have an authority, so they get the form's own suggestions, from
BPP and ORCID, instead of these.) In a group (`inline-group`) of authors,
the author cell gets suggestions with JavaScript; without it there is no Find
button there.

## Where the names come from

The browser never talks to REST. It asks plain
(`GET /_iplweb/name-suggest?field=<metadata>&q=<text>`, logged-in users only),
and plain asks REST **as that user** (so a user sees the names discovery
shows them), in parallel, every source configured for the field:

| Source | REST request | Matches |
|---|---|---|
| `facet:<name>` | `GET /api/discover/facets/<name>?prefix=<text>&size=<n>` (dspace-angular's facet value search; iplweb's quick search) | the start of **any word** of a name, case-insensitive: "nowak" → "Nowak, Jan" and "Kowalska-Nowak, Ewa"; "jan" → "Nowak, Jan". Counts are items of that discovery filter |
| `browse:<index>` | `GET /api/discover/browses/<index>/entries?sort=default,ASC&startsWith=<text>&size=<n>` (dspace-angular's browse-by-author "jump to") | the start of the **whole value**, case-insensitive: "nowak" → "Nowak, Jan", "nowak, j" → "Nowak, Jan"; "jan" finds nothing |
| `browse` | as `browse:<index>`, with the value-list browse index whose metadata covers the field (from `/api/discover/browses`; `dc.contributor.*` covers `dc.contributor.editor`) | |

The names of all sources are merged (one entry per name, ignoring case and
diacritics, with the larger count) and ranked as above.

**The default for author, editor and advisor is both: `facet:author|browse:author`.**
Checked on demo.dspace.org (DSpace 10.2-SNAPSHOT): the `author` facet finds first names and
second parts of double surnames that the browse index misses, but holds only
`dc.contributor.author` and `dc.creator` (the stock `searchFilterAuthor` of
`discovery.xml`), while the `author` browse index holds every
`dc.contributor.*` (editors and advisors too) — a name that appears only as an
advisor is found only by the browse index. Neither folds diacritics ("lodz"
does not find "Łódź"), and neither matches words in another order ("jan
nowak" finds nothing; type "nowak" or "nowak, jan"). Both count only archived
items (not submissions in progress), like dspace-angular's browse pages.

A source the repository does not have (an unknown facet or browse index:
HTTP 400/404/422) gives no names, silently. A source that fails otherwise
leaves its names out of that answer, which is then not kept in the cache.

## Settings

Environment variables (or `local/plain.env`; `make configure` asks for the
fields when you choose the plugin), or `nameSuggest: { fields, sources, limit,
cacheMs, cacheMax, ratePerMinute }` in a `CONFIG` file, which wins.

| Setting | Default | |
|---|---|---|
| `NAME_SUGGEST_FIELDS` | `dc.contributor.author,dc.contributor.editor,dc.contributor.advisor` | the metadata fields that get suggestions, comma separated |
| `NAME_SUGGEST_SOURCES` | author, editor, advisor: `facet:author\|browse:author`; other fields: `browse` | per field, `field=source\|source;field=…` (see the table above); `field=` turns the field off. Example: `dc.creator=browse;dc.contributor.author=facet:author` |
| `NAME_SUGGEST_LIMIT` | 10 (1–50) | names shown; also the `size` of each REST request |
| `NAME_SUGGEST_CACHE_MS` | 60000 | how long an answer is kept, per user and query (0: not kept); identical requests running at the same time are sent once |
| `NAME_SUGGEST_CACHE_MAX` | 1000 | answers kept (least recently used dropped) |
| `NAME_SUGGEST_RATE` | 120 | requests a minute per session to `/_iplweb/name-suggest` (over it: HTTP 429 with `Retry-After`, the list shows only "Add new"); 0: no limit |

Problems in the settings (a field that is not `schema.element[.qualifier]`, a
source that is not one of the forms above) are logged at start and the entry
ignored. Caches and limits are per process (each worker of `WORKERS` has its
own).

Your own discovery or browse configuration: if, say, a facet `person` holds
all contributors, use `NAME_SUGGEST_SOURCES=dc.contributor.author=facet:person;dc.contributor.editor=facet:person`.

## For developers

- `contrib/plugins/iplweb-name-suggest/`: `index.mjs` (endpoint, slots, the
  page without JavaScript), `settings.mjs`, `model.mjs` (requests, merging,
  cache, rate limit), `ns-loader.js` (in the bundle of logged-in visitors:
  loads `ns.js` on pages that carry the settings element `[data-ns-config]`,
  also after a `plain:load` content swap), `ns.js` (the combobox; idempotent,
  everything delegated from the document), `ns.css`.
- Hooks in the core: the slot `submission.field.row` (each row of a
  submission form field), `item.edit.metadata` (inside the metadata editor's
  form) and the action `open:<name>:<query string>` of the submission form
  (save, then `/<kind>/<id>/edit/<name>?<query string>`); see
  [writing-plugins.md](writing-plugins.md).
- Tests: `test/name-suggest.test.mjs` (fake DSpace for the endpoint and the
  page; `ns.js` in `node:vm` on `test/helpers/mini-dom.mjs`).
