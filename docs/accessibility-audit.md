# Accessibility audit: method

How we check that dspace-plain-frontend meets WCAG 2.1 level AA, the level
Polish law requires of public bodies' websites (Act of 4 April 2019 on the
digital accessibility of public bodies' websites and mobile applications,
which points to EN 301 549, i.e. WCAG 2.1 AA). The audit is run by hand, when
we want it (before a release with changes to the look, before a tender, after
a client's complaint), not on every commit. One audit has three steps:

1. **Run**: the automatic part, `make a11y` (an hour at most, unattended).
2. **Findings**: a person (or Claude) reads the report, adds the checks no
   tool can make, and writes `findings.md`.
3. **Fix or describe**: each finding is fixed, with a test that keeps it
   fixed, or described as a known problem.

Tools can find about a third to a half of the real problems; the rest is
judgement (is this alt text useful, is this error message clear). The report
is where to look first, not the verdict.

## Scope

- **What**: the public pages (home, communities and collections, search and
  its live suggestions, browse, items, people, projects, organisations,
  statistics, information pages, login, 404) and the pages of a logged-in
  user (MyDSpace, profile, subscriptions, starting a submission). The
  administration and editing pages are staff tools: not in the default
  audit (the law covers them too; audit them apart when asked).
- **Profiles** (one site per profile, the same data): `dspace` (the stock
  look, the default theme), `plain`, and `iplweb` (the iplweb theme with the
  portal home page and the iplweb-* plugins our installations run).
- **Variants** of every page: `light` and `dark` (1280 px, the colour scheme),
  `contrast` (the accessibility panel's high contrast), `mobile` (320 px
  wide, which is 1280 px at 400 % zoom: WCAG 1.4.10).
- **Data**: the official DSpace demo data set (DSpace-Labs/AIP-Files
  "demo-entities-data": communities, collections, items with files, people,
  projects, organisations, journals) in a DSpace 10 run in Docker. Every
  audit sees the same content, and nothing of a client's.
- **Language**: Polish first (our users), English pages are the same
  templates.
- **Not in scope**: the content people upload (PDFs and other files, the
  text of abstracts, images in descriptions): that is the institution's to
  make accessible and is listed as such in its accessibility statement.

## Step 1: run

```sh
make a11y-demo        # first time: images and demo data, ~10 minutes; later ~1 minute
make a11y             # the audit; report in local/a11y/<date-time>/
make a11y-demo-down   # when done: removes the containers and their data
```

`make a11y` against another backend: `REST=https://repo.example.org/server
make a11y` (only GET requests; log in with `A11Y_USER` / `A11Y_PASSWORD` of an
ordinary account, `A11Y_USER=-` for anonymous only). Other settings are at
the top of `tools/a11y/audit.mjs`: `A11Y_PROFILES`, `A11Y_VARIANTS`,
`A11Y_PAGES` (pages per profile and account, default 60), `A11Y_PER_KIND`
(pages of one kind, default 2), `A11Y_LANGUAGE`, `A11Y_OUT`.

Needs Docker (the demo backend), Node 20+ and `uv`; the browser once:
`uv run --no-project --with playwright==1.66.1 playwright install chromium`.

### What it does

| Part | Tool | Where |
|---|---|---|
| Demo backend | DSpace 10 images (`dspace/dspace`, `dspace-solr`, `dspace-postgres-loadsql`, `dspace-cli`, tag `dspace-10_x`), the demo SQL and file store, `index-discovery`, an ordinary account (not an administrator) with a password made on this machine (`local/a11y/demo.env`) | `tools/a11y/demo-dspace.yml`, `tools/a11y/demo.sh` |
| Sites | the site built in each profile in the same process, on a free port, page cache off | `tools/a11y/audit.mjs` |
| Pages | the crawler of the XSS tests (`test/helpers/xss-crawl.mjs`, GET only) from a list of start pages; pages grouped by kind (`/items/:id`, `/search?query`…), `A11Y_PER_KIND` of each | `tools/a11y/audit.mjs` |
| Browser | Playwright 1.66 (Python, `uv run --with`), Chromium, Polish locale, reduced motion | `tools/a11y/browser.py` |
| Rules | axe-core 4.14 (inside `axe-playwright-python` 0.1.10), tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`, `best-practice`, in every variant | `tools/a11y/browser.py` |
| Keyboard | Tab through the page (80 stops at most): the order, focus on an element that cannot be seen, an element whose style does not change with the focus, a trap, the first stop a skip link | `browser.py` `keyboard_walk` |
| Reflow | at 320 px: does the page scroll sideways, and which elements stick out | `browser.py` `reflow` |
| Text spacing | WCAG 1.4.12 spacing forced with CSS: text that gets cut off | `browser.py` `text_spacing` |
| Structure | headings (a level-1 heading, skipped levels), `lang`, the title | `browser.py` `document_checks` |
| What a screen reader gets | the page's accessibility tree (roles, names, states, in order), Playwright `aria_snapshot()`, one YAML file per page | `aria/<profile>/<account>/<page>.yaml` |
| What a screen reader says | `@guidepup/virtual-screen-reader` 0.33 (MIT; its browser bundle, fetched with `npm pack` into `~/.cache/dspace-plain-frontend/a11y/` once, checksum pinned) reads each page from top to bottom, as "read all" or arrow down in a screen reader's browse mode; one phrase a line (`link, Statystyki`, `heading, Zbiory w repozytorium, level 2`, `end of navigation`). A control announced with no name is a finding (`reader-unnamed`). `A11Y_READER=0` leaves it out | `reader/<profile>/<account>/<page>.txt`, `browser.py` `read_aloud` |
| Tasks with the keyboard | journeys done only with keys (Tab, Enter, Escape, arrows, typing) and heard through the virtual reader, in every profile. Anonymous: search → results → an item → its file; sorting; a filter; the header's Browse menu; the accessibility panel; logging in. Logged in: search, the Browse menu. A target is found by pressing Tab, as a person would, and the presses are counted. Findings: `journey-unreachable` (2.1.1, Tab never gets to a target that is there), `journey-silent` (4.1.3, a change in place the reader does not say: no live region, no focus moved), `journey-focus-lost` (2.4.3, Escape closes a menu or a panel and the focus is not back on its button). The transcript has every key and what the reader said after it | `journeys/<profile>/<account>/<task>.txt`, `tools/a11y/journeys.py` |
| Report | `report.json` (everything), `summary.md` (by rule, the journeys) | `tools/a11y/summary.mjs` |

The accessibility tree is the text a screen reader works from, so reading it
is a cheap stand-in for listening to NVDA: missing names (`button` with no
text), unlabelled form fields, the order of the page, landmarks
(`banner`, `navigation`, `main`, `contentinfo`), headings.

The virtual reader's text is that tree as speech, in reading order: read it
for what a person hears one after another (a heading followed by the right
content, a label before its field, nothing said twice, no stray text). It is
a simulation, not NVDA: it says the English role names, and it does not
announce some things a real reader does. A password field is read as its
label alone (NVDA: "Hasło, edycja, chroniony"), and a menu's `<summary>` as
a group with its text (NVDA: "Przeglądaj, przycisk, zwinięty"). It also does
not show how NVDA shortens or orders a phrase. Check a doubt with NVDA
(below).

## Step 2: findings

### Reading the report

`summary.md` has one section per rule, not per page: one faulty component
(the header, a search result) shows up once, with how many elements, in
which profiles and variants, on which kinds of page, and up to five distinct
elements with a page to see each on.

- **Overview**: the WCAG rules broken anywhere. Start here.
- **axe-core: WCAG violations**: by level (A, then AA, then 2.2 AA), then
  impact. The element (`target`, a CSS selector), its HTML, and axe's
  explanation.
- **Own checks**: keyboard, reflow, text spacing, headings.
- **Best practice**: not WCAG; fix when it is cheap.
- **Needs a person**: what axe could not decide (mostly colour contrast over
  images or gradients): look.
- **Pages audited**: the sample, with the accessibility tree of each.

Reading a rule:

1. Where does it show? Only in one profile: that theme's CSS. Only in
   `dark` or `contrast`: the colours of that variant. Everywhere: the
   component itself (`src/layout`, a plugin's markup).
2. Open the example page (`make run` against the demo backend, the same
   profile) and look at the element. Is it real? axe is rarely wrong, our
   own checks more often (an element with a focus style axe cannot see,
   text cut off on purpose with an ellipsis and a full title on hover).
3. Same component, same cause: one finding, however many pages.

### Checks no tool makes

Go through these on the demo site, in the `iplweb` profile and one stock one,
with the keyboard only, then with the accessibility tree (or NVDA, below):

- **Alt texts and link names** (1.1.1, 2.4.4): do they say what the image
  or the link is (not "image", not "more" with nothing around it)?
- **Headings and labels** (2.4.6): do they describe what follows?
- **Order** (1.3.2, 2.4.3): does the accessibility tree read in the order
  the page means? Does Tab go where the eye goes (the tab order is in
  `report.json`, `tabOrder`)?
- **Keyboard operation** (2.1.1): the journeys cover search, sorting, one
  filter, the Browse menu, the accessibility panel and logging in. By hand:
  the other menus, the live search suggestions, pagination, the share and
  citation boxes, the maps: open, use and close each with the keyboard.
  Escape closes what opened and the focus comes back. Read the journeys'
  transcripts too: is what the reader says after each key what a person
  needs to go on?
- **Content on hover or focus** (1.4.13): tooltips and suggestions can be
  dismissed (Escape), hovered over, and stay until dismissed.
- **Non-text contrast** (1.4.11): borders of fields and buttons, the focus
  ring, icons that mean something: 3:1 against what is next to them
  (`test/accessibility.test.mjs` checks the high-contrast colours; the other
  colour sets only through axe's text contrast).
- **Resize text** (1.4.4): browser zoom 200 %, text-only zoom (Firefox) 200 %.
- **Errors** (3.3.1, 3.3.3): the login form with a wrong password, an empty
  required field in the feedback form: is the error said in text, next to
  the field, and announced?
- **Status messages** (4.1.3): the journeys check sorting and filtering
  (`polite: …` in the transcript is a live region). By hand: messages after
  other actions (saved, sent, an error).
- **Language of parts** (3.1.2): metadata in another language marked with
  `lang` (titles and abstracts with a language in DSpace).
- **Timing** (2.2.1): the session ending while a user is logged in: warned,
  with a way to extend it?
- **Consistency** (3.2.3, 3.2.4): the same navigation and the same names on
  every page.
- **Pointer** (2.5.1, 2.5.2): the maps and anything dragged also work with a
  single click or the keyboard.

### A screen reader (optional)

When the accessibility tree or the virtual reader leaves a doubt, listen: NVDA (free, Windows; a
virtual machine is enough) with Firefox or Chrome, **Tools → Speech viewer**
on, which shows as text what NVDA says. Three paths: search → results → an
item and its file; browse by author; log in. Copy the speech viewer's text
into `findings.md` as the evidence. On Linux, Orca is the nearest, but our
users mostly use NVDA or JAWS.

The same with a script: `make a11y-nvda` drives a real NVDA in a Windows
virtual machine ([Guidepup](https://www.guidepup.dev/) with Playwright and
Chromium) along eight paths, for the `dspace`, `plain` and `iplweb` profiles
(iplweb as in `make a11y`, with the header's quick search): the
home page, search and results, an item page, the header's search
suggestions while typing, a filter on the results, browsing by author, a
page that does not exist, logging in (wrong password, then the right one), and writes what NVDA said as text, not sound:
`local/a11y/<date-time>/nvda/<profile>-<path>.txt`. Each step lists the keys
pressed (`› H ×10 (headings)`) and below it every phrase NVDA spoke, usage
hints included. Nothing is asserted: read the transcripts as you would the
speech viewer, and quote them in `findings.md`. Start with `summary.md`
next to them (`tools/a11y/nvda/summary.mjs`): for each path the headings
NVDA reached with H (a skipped level marked), the landmarks, phrases worth
a look (a sign read aloud, a control without a name), how much text was in
a language the guest has no voice for, and what NVDA says differently since
the previous run, as a diff. To compare two runs by hand:
`node tools/a11y/nvda/summary.mjs <after>/nvda <before>/nvda`.

Next to each transcript is a screenshot of the page at the end of the path
(`<profile>-<path>.png`). `NVDA_GREP="iplweb: home"` runs only the paths
whose name matches (a few minutes). A full run takes about 25 minutes (three profiles); run it when the accessibility tree leaves a
doubt or after changes to names, landmarks, forms or live regions, not on
every audit.

What it needs (`tools/a11y/nvda/run.sh` has the settings):

- a libvirt VM with Windows 11 (`NVDA_VM`, default `win11-nvda`, on
  `qemu:///system`) with OpenSSH, an administrator who logs in by key from
  the SSH agent and PowerShell as the SSH shell; it needs the internet only
  for the setup;
- once, `make a11y-nvda-setup`: `tools/a11y/nvda/provision.ps1` creates an
  account `nvda` that logs on by itself (NVDA and the browser need a desktop
  session; its random password stays in the guest), installs Node.js,
  Playwright with Chromium and Guidepup's portable NVDA into `C:\nvda`, and
  the script saves the guest as the snapshot `nvda-ready`;
- every run starts the guest from that snapshot, the frontend on this
  machine (127.0.0.1, ports from 4481) and an `ssh -R` tunnel to it, so the
  host needs no firewall rule; the scenarios run as a scheduled task in the
  desktop session of `nvda` (an SSH session has no desktop); at the end the
  guest is shut down (`NVDA_KEEP=1` leaves it on, to look at it over VNC);
- the backend as for `make a11y` (`REST`, the account from
  `local/a11y/demo.env` or `A11Y_USER`/`A11Y_PASSWORD`).

The paths are in `tools/a11y/nvda/scenarios.spec.mjs`. NVDA's messages
are in the guest's language (Polish in ours) and the frontend runs in
Polish; NVDA uses its own eSpeak NG voice, which speaks both Polish and
English, so text marked `lang="en"` is switched to English as for a user
who has both voices (Windows' own voices would need a language pack).

### Coverage of WCAG 2.1 AA

**Auto**: the tool decides; **part**: the tool finds some failures, a person
decides the rest; **person**: only the checks above.

| Criterion | Level | How |
|---|---|---|
| 1.1.1 Non-text content | A | part: axe (missing alt, names of images, SVGs); the quality of alt texts: person |
| 1.2.1–1.2.5 Audio and video | A/AA | person; the site has no media of its own, files are content (not in scope) |
| 1.3.1 Info and relationships | A | part: axe (lists, tables, labels, ARIA), own headings check |
| 1.3.2 Meaningful sequence | A | person, from the accessibility tree |
| 1.3.3 Sensory characteristics | A | person |
| 1.3.4 Orientation | AA | part: the `mobile` variant renders; person |
| 1.3.5 Identify input purpose | AA | part: axe (`autocomplete` values) |
| 1.4.1 Use of colour | A | part: axe (links told from text by colour only) |
| 1.4.2 Audio control | A | person (nothing plays by itself) |
| 1.4.3 Contrast (minimum) | AA | auto: axe in every variant; "needs a person" for images and gradients |
| 1.4.4 Resize text | AA | part: reflow at 320 px; person: 200 % |
| 1.4.5 Images of text | AA | person |
| 1.4.10 Reflow | AA | auto: own reflow check |
| 1.4.11 Non-text contrast | AA | person (and `test/accessibility.test.mjs` for high contrast) |
| 1.4.12 Text spacing | AA | auto: own text spacing check (text cut off) |
| 1.4.13 Content on hover or focus | AA | person |
| 2.1.1 Keyboard | A | part: own keyboard walk (everything reachable); operating widgets: person |
| 2.1.2 No keyboard trap | A | auto: own keyboard walk; in widgets: person |
| 2.1.4 Character key shortcuts | A | person (the site has none) |
| 2.2.1 Timing adjustable | A | person (session end) |
| 2.2.2 Pause, stop, hide | A | person (nothing moves by itself) |
| 2.3.1 Three flashes | A | person |
| 2.4.1 Bypass blocks | A | auto: axe (`bypass`, landmarks), own skip link check |
| 2.4.2 Page titled | A | auto: presence (axe, own); whether it describes the page: person |
| 2.4.3 Focus order | A | part: the tab order is recorded; person judges it |
| 2.4.4 Link purpose | A | part: axe (links with no name); person |
| 2.4.5 Multiple ways | AA | person (search, browse, community list) |
| 2.4.6 Headings and labels | AA | part: present (axe); descriptive: person |
| 2.4.7 Focus visible | AA | auto: own keyboard walk (style unchanged with focus) |
| 2.5.1 Pointer gestures | A | person (maps) |
| 2.5.2 Pointer cancellation | A | person |
| 2.5.3 Label in name | A | part: axe; person |
| 2.5.4 Motion actuation | A | not applicable |
| 3.1.1 Language of page | A | auto: axe (`html-has-lang`, `html-lang-valid`) |
| 3.1.2 Language of parts | AA | part: axe (`valid-lang`); person |
| 3.2.1 On focus, 3.2.2 On input | A | person (no change of page on focus; sorting selects) |
| 3.2.3 Consistent navigation, 3.2.4 Consistent identification | AA | person |
| 3.3.1 Error identification | A | person |
| 3.3.2 Labels or instructions | A | part: axe (fields with no label) |
| 3.3.3 Error suggestion | AA | person |
| 3.3.4 Error prevention | AA | person (submission: review before deposit) |
| 4.1.1 Parsing | A | satisfied by definition (removed in WCAG 2.2) |
| 4.1.2 Name, role, value | A | auto: axe (ARIA, names of buttons and fields); custom widgets: person |
| 4.1.3 Status messages | AA | person, with the accessibility tree |

WCAG 2.2 AA adds 2.4.11 focus not obscured, 2.5.7 dragging movements, 2.5.8
target size (axe: `target-size`), 3.2.6 consistent help, 3.3.7 redundant
entry and 3.3.8 accessible authentication. Not required by the law yet; we
report them and fix them when cheap.

### Writing findings.md

`local/a11y/<date-time>/findings.md`, next to the report it comes from. One
entry per problem (a component and its cause, not a page):

```markdown
## A11Y-03 Live search suggestions are not announced

- Criterion: 4.1.3 Status messages (AA)
- Severity: serious
- Where: all profiles; header search on every page
- What: typing in the search box shows suggestions, but nothing tells a
  screen reader they appeared or how many there are.
- Evidence: aria/iplweb/anonymous/search-query-test.yaml (no live region);
  NVDA speech viewer: "edit, Szukaj" and nothing after typing.
- Decision: fix (PR #…) | known problem | not applicable | false alarm
- Reason (for anything but "fix"): …
```

Severity:

- **blocker**: someone cannot do a task at all with a keyboard or a screen
  reader (cannot log in, search, open an item or its file);
- **serious**: they can, with much trouble or guessing (no names on buttons,
  low contrast of body text, focus not visible);
- **minor**: an annoyance (a skipped heading level, a redundant title).

Rules for deciding: a blocker or serious problem in our code is fixed, not
described. "False alarm" needs a reason another person can check (what the
element is, why the rule does not apply). Number the entries `A11Y-nn` within
an audit.

## Step 3: fix or describe

- **Fix**: a pull request per few findings, with a test in the ordinary
  suite (`test/*.test.mjs`) that fails before the fix: the markup (a name,
  a role, `aria-live`), the colours (contrast pairs, like
  `test/accessibility.test.mjs`), or a browser test for behaviour (the
  focus coming back). Then run the audit again: the rule is gone from
  `summary.md`.
- **Describe**: a problem we do not fix (content uploaded by people, a
  limitation of DSpace's data, something waiting for a larger change) goes
  to **Known problems** in [status/a11y.md](status/a11y.md), with the
  criterion and the reason. Installations copy what applies to them into
  their accessibility statement (*deklaracja dostępności*), which must list
  the parts of the site that are not accessible and why.

## Keeping results

The report and `findings.md` stay in `local/a11y/` (not in git: they are big,
and dated). What is public: this method, the tools, and the list of known
problems in `docs/status/a11y.md` with the date of the last audit.
