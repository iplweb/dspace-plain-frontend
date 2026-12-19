# Accessibility panel (`plugins/accessibility`)

A button with the universal-access sign in the header (with `iplweb-portal`:
in its utility bar, in place of the A+ and light/dark buttons, and in the
phone menu) opens a small panel of display settings. The footer's
"Accessibility settings" page (`/info/accessibility`) shows the same settings
open, in the page.

| Group | Setting | What it does |
|---|---|---|
| Colours | Light / Dark | the colour scheme (only with `COLOR_SCHEME=auto`, and with the iplweb theme only when its light/dark switch is on); kept where plain always kept it (`localStorage` `plain-scheme`) |
| | High contrast | AAA colours: 7:1 for text, 3:1 for borders and focus, in light and dark. The stock themes (`plain`, `dspace`) get fixed black/white/blue/yellow colours (`accessibility.css`); the iplweb theme renders its own high-contrast palette for the theme in use, keeping its layout and fonts (`contrib/themes/iplweb/render.mjs`, `highContrastTheme`) |
| Text size | 100 / 112.5 / 125 / 150 % | `zoom` on `<body>` (px and rem alike); iplweb-portal's former A+ button kept its choice in `plain-text-size`, which the panel reads |
| Reading | More space | line height 1.8, letter spacing .06 em, word spacing .16 em, 1.5 em after paragraphs (WCAG 1.4.12) |
| | Easy-to-read font | Verdana, Tahoma, DejaVu Sans… (the British Dyslexia Association's style guide; nothing to download), headings without capitals or small caps, italics shown as a dotted underline |
| | Left-aligned text | no justification or hyphenation in the page's text, paragraphs at most 68 characters wide |
| | Underline links | every link underlined, buttons excepted |
| Keyboard and motion | Clear keyboard focus | a two-tone focus ring (yellow inside, black outside) that shows on any background |
| | No animations | animations and transitions off, no smooth scrolling |

"Restore defaults" forgets everything. A link to the site's accessibility
statement closes the panel and is also in the footer (next section).

## Accessibility statement

Public bodies in Poland must publish an accessibility statement (*deklaracja
dostępności*, Act of 4 April 2019, art. 10) for each language version of a
site, linked so that it is easy to find, and review it by 31 March every year
(art. 11). plain builds one:

- Copy `local/accessibility-statement.example.json` to
  `<SITE_DIR>/accessibility-statement.json` (with `SITE_DIR=local/site`:
  `local/site/accessibility-statement.json`) and fill in the institution's
  facts: name, dates (`YYYY-MM-DD`), status (`full`, `partial` or `none`),
  contact, who takes complaints, the building, sign language, your own
  findings (`issues`), exemptions (`exemptions`, art. 3 of the Act), the basis
  of the assessment and plans. A text is plain text (a blank line starts a
  paragraph), one string or one per language (`{ "pl": …, "en": … }`).
- The page `/info/accessibility-statement` then shows the statement in the
  reader's language, and the footer and the panel link to it. Polish follows
  the Ministry of Digital Affairs' *Warunki techniczne publikacji i struktura
  dokumentu elektronicznego deklaracji dostępności*, version 2.0 (16 July 2024):
  its section order, headings and fixed sentences, the `a11y-*` ids (each
  once) and `<time datetime>` dates written as "5 lutego 2020 r.". English
  has the same structure with the wording of the EU model statement
  (Commission Implementing Decision (EU) 2018/1523); other languages get English.
- What the frontend itself still gets wrong is listed in the code
  (`SOFTWARE_ISSUES` in `plugins/accessibility/statement.mjs`), so each
  installation's statement follows the version it runs; files uploaded by
  authors are listed as a possible problem unless `"depositedFiles": false`.
- A file without `entity` or `contact.email`, with an unknown status or a bad
  date stops the start; facts the template requires but the file leaves out
  (dates, phone, complaints, building, communication) are named in a warning
  at start.
- Without the file, `ACCESSIBILITY_STATEMENT_URL` (a web address or a path on
  the site, e.g. `/news/deklaracja-dostepnosci`) links a statement published
  elsewhere; with neither, there is no link.

The status and the list of problems must match an actual assessment of the
site: the built-in list covers the software, not the site's content, colours
or custom CSS.

## How it works

- Every setting is an attribute on `<html>`: `data-scheme`, `data-contrast="high"`,
  `data-text-size`, `data-a11y-spacing`, `-font`, `-left`, `-links`, `-focus`,
  `-motion`. A head script (`plugins/accessibility/head.js`, in the head
  bundle that loads at the end of `<head>`) sets them from `localStorage`
  (`plain-a11y`: JSON) before the first paint, so cached pages stay the same
  for everybody and nothing reaches the server. No inline script: the
  Content-Security-Policy allows none.
- Until the visitor decides, high contrast and "no animations" follow the
  device (`prefers-contrast: more`, `prefers-reduced-motion: reduce`); turning
  one off stores "normal".
- The rules override the theme (`!important` where a theme rule would win),
  as a reader's preferences should. A site's custom CSS that paints fixed
  colours is not changed by high contrast.
- The panel is a disclosure: the button has `aria-expanded`, the panel is a
  labelled `<form>` of native radio buttons and checkboxes in `<fieldset>`s.
  Escape closes it and brings the focus back to the button; a click
  elsewhere or tabbing out of it closes it too. It opens towards the wider side of the
  window. No ids: iplweb-portal copies the utility bar into its phone menu,
  and each copy is a form of its own.
- Without JavaScript the button stays hidden: browsers and systems have their
  own zoom, contrast and font settings. `/info/accessibility` says so.
- Without the plugin (removed from `plugins` in your own configuration) the
  header has plain's light/dark switch again, and iplweb-portal its own A+ and
  light/dark buttons.

Tests: `test/accessibility.test.mjs` (the head script, the markup in each
place, the contrast of both sets of high-contrast colours: every iplweb
preset × layout in both modes).
