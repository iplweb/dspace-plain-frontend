# Rich-text fields: which editor, how they are rendered

Every place where a logged-in user edits text that a page later shows as
markup gets the editor that matches how dspace-angular 10.1 **renders** that
text: HTML → the HTML editor (`plugins/common/html-editor`), Markdown → the
Markdown editor (`plugins/common/markdown-editor`), plain text → a textarea.
Angular itself edits all of them in plain textareas.

## Markdown in dspace-angular 10.1

Angular renders Markdown with `markdown-it` (14.3.1 in its lockfile) through
`MarkdownDirective` (`[dsMarkdown]`, `ds-markdown-viewer`): options
`{ html: true, linkify: true }`, `linkify.fuzzyLink = false` (only full URLs
become links), then its DomSanitizer. Only when `markdown.enabled` is on —
**off by default** (`default-app-config.ts`, `config.example.yml`); off, the
directive skips Markdown and shows the value as sanitized HTML. With
`markdown.mathjax` it renders TeX with MathJax first.

Plain: `MARKDOWN_ENABLED=1` (`config.markdown.enabled`, default off, as
Angular). The renderer is `plugins/common/markdown.mjs`: the same markdown-it
build, vendored and pinned (`plugins/common/vendor/markdown-it/`, MIT; npm
integrity identical to Angular's lockfile; loaded on the server only), with
the same options, followed by plain's allow-list sanitizer
(`plugins/common/sanitize.mjs`): inline HTML is kept, scripts, event
handlers, `style` attributes and `javascript:`/`data:` URLs are removed.
MathJax is not supported (Angular's `markdown.mathjax`, off by default).

Why vendor markdown-it rather than write a small CommonMark subset: the same
parser gives the same HTML as Angular for every edge case (tables,
strikethrough, autolinks, inline HTML blocks, entity handling); one file, no
runtime dependency, never sent to browsers.

## Inventory

"Angular render" is the public page (or wherever the text appears), "Angular
edit" the form. MD = Markdown when `markdown.enabled`, else sanitized HTML.

| Text | Field | Angular render | Angular edit | Plain before | Plain now |
|---|---|---|---|---|---|
| Community/collection introductory text | `dc.description` | HTML (`ds-comcol-page-content [hasInnerHtml]`; label "Introductory text (HTML)") | textarea | sanitized HTML; textarea | sanitized HTML; **HTML editor** |
| Community/collection news | `dc.description.tableofcontents` | HTML (same; "News (HTML)") | textarea | sanitized HTML; textarea | sanitized HTML; **HTML editor** |
| Community/collection copyright | `dc.rights` | HTML (same; "Copyright text (HTML)") | textarea | sanitized HTML; textarea | sanitized HTML; **HTML editor** |
| Short description | `dc.description.abstract` (comcol) | text in the community list (`{{ }}`); sanitized HTML in search results (`[dsMetadata]`) | textarea | text; textarea | unchanged (see below) |
| Collection licence | `dc.rights.license` | submission licence step: HTML with line breaks (`preserve-line-breaks [innerHTML]`); also the item's licence file (text) | textarea | **escaped text** in the licence step; textarea | sanitized HTML with line breaks (parity fix); textarea (the text is also the licence file) |
| Home header | Site `dspace.cms.home-header` | MD (`ds-markdown-viewer`) | textarea per language ("Edit CMS metadata"; notice "supports Markdown") | sanitized HTML always; textarea | MD; **Markdown editor** when enabled, else **HTML editor** |
| Home news | Site `dspace.cms.home-news` | MD | as above | as above | as above |
| Footer | Site `dspace.cms.footer` | MD | as above | as above | as above |
| End user agreement | Site `dc.rights` per language | MD (`ds-markdown-viewer`) | textarea per language ("supports Markdown") | sanitized HTML; textarea | MD; **Markdown editor** when enabled, else **HTML editor** |
| Privacy statement | Site `dspace.cms.privacy-statement` (dspace-iplweb field) | Angular: static page | — | sanitized HTML | unchanged (HTML; edited by `iplweb-site-texts`) |
| Item abstract | `dc.description.abstract` (untyped, Publication, Dataset pages) | MD only when `markdown.enabled` (`enableMarkdown`), else text | submission textarea, metadata editor textarea | text paragraphs | MD when enabled; **Markdown editor** in the submission form and the item metadata editor when enabled (JS Preview tab; no no-JS preview button inside those big forms), else unchanged |
| Other item metadata | e.g. `dc.description` | text | textarea | text | unchanged |
| System-wide alert | alert `message` | HTML (`[innerHTML]` in the banner and the form preview) | textarea | **escaped text** | sanitized HTML (parity fix); **HTML editor** |
| Bitstream description | `dc.description` (bitstream) | sanitized HTML on the full item page (`[dsMetadata]`) | textarea | text; textarea | unchanged (see below) |
| Group description | `dc.description` (group) | text | textarea | text | unchanged |
| LDN service description, COAR Notify texts | service `description` | text | textarea | text | unchanged |
| E-mail templates | — | not editable in Angular | — | — | — |
| News (dspace-iplweb) | Site `dspace.cms.news`, hidden items `dspace.cms.news-hidden` | HTML (dspace-iplweb) | dspace-iplweb's HTML editor | HTML editor, sanitized on save | unchanged |
| Site texts (dspace-iplweb) | `dspace.cms.*`, Site `dc.rights` | HTML (dspace-iplweb) | dspace-iplweb's HTML editor | HTML editor, sanitized on save | unchanged (HTML, as dspace-iplweb, also with `MARKDOWN_ENABLED`) |

Angular 10.1 also puts many metadata values into pages as sanitized HTML
through its `[dsMetadata]` directive: titles, authors, dates and abstracts in
search results and MyDSpace, bitstream descriptions on the full item page.
That is how search hit highlighting (`<em>`) reaches the page, not an
editing format (Angular edits them all as text), so these fields keep a
textarea; whether plain should render them as HTML too is a question for the
search and item pages, not for the editors.

## Saving

DSpace stores what it is sent, and Angular sends the textarea's value. Plain
does the same for the stock fields (community/collection texts, CMS texts,
the agreement, the alert): nothing is sanitized or converted on save, pages
sanitize what they render. Two details keep it lossless:

- the HTML editor rewrites its textarea only after an edit in the visual
  mode, so opening a page and saving it does not change the stored HTML
  (the browser's serialisation would, e.g. `&` → `&amp;`);
- browsers post textarea line breaks as CRLF, Angular (JSON) sends LF: the
  comcol form, the CMS texts, the agreement, the alert and the item metadata
  editor convert CRLF back to LF (otherwise every save would rewrite
  multi-line values). The submission form does not yet.

The dspace-iplweb plugins (`iplweb-news`, `iplweb-site-texts`) keep
sanitizing on save, as dspace-iplweb does.

## The Markdown editor

The `<textarea>` stays the form field. With JavaScript: Write / Preview tabs,
a toolbar (heading, bold, italic, link, image, bulleted and numbered list,
quote, code, horizontal rule; edits go through the browser's undo history),
Ctrl/⌘+B, I, K. The Preview tab posts the text to `/_plain/markdown-preview`
(logged-in users, same-origin, with the session's form token) and shows the
server's sanitized HTML: the same renderer as the public pages. Without
JavaScript: a "Preview" submit button (`_markdown_preview=<field>`) shows the
page again with the posted texts and the rendered preview under that field;
nothing is saved. The page script initialises on load and on the
`plain:load` document event, and skips fields it has set up.

Use in a plugin: `useMarkdownEditor(app)` in `setup`, then
`markdownEditor(ctx, { name, value, label })` in the form; handle
`markdownPreviewOf(form)` in the POST (re-render, do not save) or pass
`previewButton: false`.
