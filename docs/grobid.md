# Metadata from PDFs (GROBID): `iplweb-grobid`

An optional plugin (`contrib/plugins/iplweb-grobid`, an iplweb extra, not
part of dspace-angular): a logged-in submitter uploads the PDF of a paper and
gets a submission whose form is already filled with what
[GROBID](https://github.com/kermitt2/grobid) (Apache 2.0) read from the file —
title, authors, date, DOI, journal, publisher, volume/issue/pages, abstract,
keywords, language. The user then checks the form and deposits as usual.

DSpace 10.1 cannot do this itself: when a file is dropped on MyDSpace
("Upload", Angular's `ds-my-dspace-new-submission`), the backend reads
metadata only from bibliographic files (its live import "file sources":
BibTeX, RIS, EndNote, CSV/TSV, PubMed XML, SciELO); a PDF gives a submission
with the file and an empty form. (DSpace's development branch after 10.1 adds
a GROBID extraction of its own, configured in `grobid.cfg` with an
`extractionstep` in `item-submission.xml`; once your backend has it, you may
not need this plugin.)

## What the user sees

- **MyDSpace** → **New submission from a PDF** (next to "New submission",
  "Import metadata from external source" and "Upload"). Choose the
  collection (the same chooser as "New submission"), choose the PDF, **Read
  the PDF**. plain then does what dspace-angular does for a new submission,
  and opens the submission form with a summary: which fields were filled,
  which values had no field in this collection's form (shown with the value,
  so they can be copied by hand), which did not fit a field.
  "Create the submission with the file even if its data cannot be read"
  (ticked by default) decides what happens when GROBID is down, busy or finds
  nothing: a submission with just the file, or the form again with the error.
- **Fill from PDF** in the head of an existing submission form (workspace
  items): the button saves the form first, then asks for the PDF. Only empty
  fields are filled; nothing the user typed changes. "Also add the PDF to the
  files of this submission" is ticked when the submission has an upload step.

Everything works without JavaScript (plain forms and redirects).

## REST calls (as dspace-angular 10.1)

1. `POST /api/submission/workspaceitems?embed=item,sections,collection&owningCollection=<uuid>[&entityType=…]`
   with `{}` — `SubmissionService.createSubmission` (plugins/submission `createWorkspaceItem`);
2. `POST /api/submission/workspaceitems/<id>` multipart `file` — the upload
   section's uploader (plugins/submission `uploadFile`);
3. `GET /api/submission/workspaceitems/<id>?embed=…` and the form
   definitions (`/api/config/submissionforms/<form>`, vocabularies) — as the
   submission form loads them (plugins/submission `loadEnv`);
4. one `PATCH /api/submission/workspaceitems/<id>?embed=…` with
   `add /sections/<form section>/<metadata>` operations built by the
   submission plugin's `metadataOps` / `groupOps` — the operations Angular
   sends when the user types the same values.

GROBID is called by the server only (the browser never talks to it, so the
Content-Security-Policy needs nothing):
`POST {GROBID_URL}/api/processHeaderDocument`, multipart `input` (the bytes,
always named `document.pdf`) and `consolidateHeader`, `Accept:
application/xml`. 200 is read, 204 means "no header found", 503 "every GROBID
thread is busy".

## Field mapping

For each value the first metadata field that the collection's submission
form has (visible in this scope, not read-only, not hidden by type-bind)
gets it:

| Key (`GROBID_FIELDS`) | From the TEI header | Fields, in order of preference |
|---|---|---|
| `title` | `titleStmt/title[@type=main]` | `dc.title` |
| `authors` | `analytic/author/persName` → "Surname, Forenames" | `dc.contributor.author` |
| `date` | `publicationStmt/date[@type=published]/@when` (or the imprint's) | `dc.date.issued` |
| `doi` | `biblStruct//idno[@type=DOI]` | `dc.identifier.doi`, `dc.identifier.uri` (as `https://doi.org/…`) |
| `issn` | `idno[@type=ISSN]`, `idno[@type=eISSN]` | `dc.identifier.issn` |
| `isbn` | `idno[@type=ISBN]` | `dc.identifier.isbn` |
| `journal` | `monogr/title` (not the abbreviation) | `oaire.citation.title`, `dc.relation.ispartof`, `dc.relation.ispartofseries` |
| `publisher` | `imprint/publisher`, `publicationStmt/publisher` | `dc.publisher` |
| `volume`, `issue` | `biblScope[@unit=volume / issue]` | `oaire.citation.volume`, `oaire.citation.issue` |
| `startPage`, `endPage` | `biblScope[@unit=page]/@from, @to` (or "33-47") | `oaire.citation.startPage`, `oaire.citation.endPage` |
| `abstract` | `abstract//p` (paragraphs separated by an empty line) | `dc.description.abstract` |
| `keywords` | `keywords/term` (or one text split at `;` `,`) | `dc.subject` |
| `language` | `text/@xml:lang` (else `teiHeader/@xml:lang`) | `dc.language.iso` (only a value of its list: `en` matches `en` or `en_US`) |
| `affiliations` | `author/affiliation/orgName`, joined | none by default |

DSpace 10.1's stock `traditional` form has no `dc.identifier.doi`, so the
DOI goes into its "Identifiers" field as a `dc.identifier.uri`; the
OpenAIRE forms get `oaire.citation.*`. An author **group** field (e.g.
`dc.contributor.author` with `oairecerif.author.affiliation` in
`inline-group` rows) gets one row per author with the first affiliation and,
if the group has an ORCID field, the ORCID. ORCIDs are not linked to
authorities (no authority lookup is made).

Not filled: fields that already have a value, closed vocabularies other than
drop-downs/lists, values that fail the field's regex or are not a date for a
date field. The type (`dc.type`) is never set (GROBID does not know it), so
fields bound to a type (type-bind) stay empty until the user chooses it.

Change the mapping with `GROBID_FIELDS`: `key=field|field;key=field`, an empty
list switches a key off, e.g.

```
GROBID_FIELDS=doi=dc.identifier.doi|dc.identifier.other;journal=dc.source;keywords=
```

## Settings

| Variable | Default | |
|---|---|---|
| `PLUGINS` | | add `iplweb-grobid` |
| `GROBID_URL` | empty | base URL of your GROBID (`http://localhost:8070`, `http://grobid:8070` in Compose). Empty: the plugin shows nothing and logs a hint at start |
| `GROBID_TIMEOUT_MS` | `60000` | how long plain waits for GROBID (the first file after GROBID starts takes ~15 s: models load) |
| `GROBID_CONSOLIDATE` | `0` | GROBID's `consolidateHeader`: `0` nothing leaves GROBID; `1`–`3` let GROBID look the header up in CrossRef (or biblio-glutton) — it then sends the extracted title/authors/DOI (never the PDF) to that service |
| `GROBID_MAX_BYTES` | `52428800` (50 MB) | the largest PDF; never more than `UPLOAD_LIMIT_BYTES` (over it: 413). The file is held in memory while GROBID reads it |
| `GROBID_FIELDS` | | changes of the field mapping (above) |

`make configure` asks for `GROBID_URL` when `iplweb-grobid` is ticked. At
start plain asks `GET {GROBID_URL}/api/isalive` once (without waiting for
it) and logs a warning when GROBID does not answer; pages still work and
tell the user the service is unavailable.

## Privacy and security

The PDF goes only to **your own** GROBID (with `GROBID_CONSOLIDATE=0`
nothing leaves it). Do not point `GROBID_URL` at a public GROBID demo
server: the submitter's unpublished paper would go there. Do not publish
GROBID's port: only plain needs to reach it.

plain accepts only files starting with `%PDF-` (within the first KB), at most
`GROBID_MAX_BYTES`; the file name is never sent to GROBID. The TEI answer is
treated as untrusted: it is read by a small parser of the plugin that decodes
only the five XML entities and numeric references (DOCTYPEs and entity
declarations are ignored, so nothing expands), with limits on size, depth and
element count; every value is escaped when shown. The forms carry plain's
CSRF token.

## Running GROBID

GROBID keeps its models in memory: it **needs ~3.5 GB of RAM all the
time**, whether it reads a file or not; give the container a hard limit of
4 GB. CPU hardly matters: the first file after start takes ~15 s, then ~1 s
each.

| | Needs |
|---|---|
| Free RAM | **at least 4 GB** on top of DSpace, PostgreSQL, Solr and plain |
| Typical server with DSpace in Docker | 16 GB or more in total |
| Disk | the image, ~1.7 GB unpacked (`grobid/grobid:0.9.1-crf`) |

Use the `-crf` image. The `-full` variant (deep-learning models) is more
accurate but ~15 GB and slow without a GPU; not worth it for headers.

The plugin's `docker/grobid.yaml` is the image's default configuration with
three changes, which keep it at ~3.4 GB instead of running out of memory at
4 GB: `modelPreload: false` (only the header models used by
`processHeaderDocument` are ever loaded), `concurrency: 1` (one processing
thread) and `poolMaxWait: 30` (further requests wait in a queue for 30 s
instead of getting 503 at once). When you upgrade the image, compare it with
the new default and carry over only these three changes.

### Docker Compose

`docker-compose.example.yml` has a `grobid` service in the `grobid` profile:

```bash
docker compose --profile grobid up -d
```

and in the `plain` service's environment: `PLUGINS: iplweb-grobid`,
`GROBID_URL: http://grobid:8070`. For a compose file of your own, the plugin
has an override with both:
`docker compose -f docker-compose.yml -f contrib/plugins/iplweb-grobid/docker/docker-compose.grobid.yml up -d`.

### Docker without Compose

```bash
docker run -d --name grobid --restart unless-stopped -m 4g \
  -e JAVA_OPTS="-Xmx512m -XX:MaxMetaspaceSize=256m -XX:+UseSerialGC" \
  -v /opt/dspace-plain-frontend/contrib/plugins/iplweb-grobid/docker/grobid.yaml:/opt/grobid/grobid-home/config/grobid.yaml:ro \
  -p 127.0.0.1:8070:8070 grobid/grobid:0.9.1-crf
curl -s http://127.0.0.1:8070/api/isalive     # true
```

and in `local/plain.env`: `PLUGINS=…,iplweb-grobid` and
`GROBID_URL=http://127.0.0.1:8070`. Port bound to 127.0.0.1 only.

### systemd (plain installed without Docker)

A unit that runs the container, so it starts with the machine and is
restarted like the rest (`/etc/systemd/system/grobid.service`):

```ini
[Unit]
Description=GROBID (PDF metadata for dspace-plain-frontend)
After=docker.service
Requires=docker.service

[Service]
ExecStartPre=-/usr/bin/docker rm -f grobid
ExecStart=/usr/bin/docker run --rm --name grobid -m 4g \
  -e JAVA_OPTS="-Xmx512m -XX:MaxMetaspaceSize=256m -XX:+UseSerialGC" \
  -v /opt/dspace-plain-frontend/contrib/plugins/iplweb-grobid/docker/grobid.yaml:/opt/grobid/grobid-home/config/grobid.yaml:ro \
  -p 127.0.0.1:8070:8070 grobid/grobid:0.9.1-crf
ExecStop=/usr/bin/docker stop grobid
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now grobid
```

(Podman: the same with `/usr/bin/podman`; or `podman generate systemd`.)
GROBID can also run without containers, from its sources (see GROBID's
documentation); point `GROBID_URL` at it the same way and use the same three
changes in its `grobid-home/config/grobid.yaml`.

## Switching it off

Remove `iplweb-grobid` from `PLUGINS` (or empty `GROBID_URL`) and restart
plain; stop the container. Submissions made with it are ordinary submissions.
