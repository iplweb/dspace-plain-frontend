"""The browser half of the accessibility audit (docs/accessibility-audit.md).

Run by tools/a11y/audit.mjs, which starts the site, collects the pages and
writes the report; not meant to be run alone. Reads one job as JSON from stdin:

    {"base": "http://127.0.0.1:1234", "profile": "iplweb", "cookie": "...",
     "pages": [{"url": "/", "kind": "/", "auth": "anonymous"}, ...],
     "variants": ["light", "dark", "contrast", "mobile"],
     "out": "local/a11y/2026-12-19-1200"}

and writes one JSON line per page and variant to stdout:

    {"url": "/", "kind": "/", "auth": "anonymous", "profile": "iplweb",
     "variant": "light", "error": null, "axe": [...], "incomplete": [...],
     "checks": [...], "headings": [...], "aria": "aria/iplweb/anonymous/home.yaml",
     "reader": "reader/iplweb/anonymous/home.txt"}

Variants: light and dark (desktop 1280 px, the site's colour scheme), contrast
(the accessibility panel's high contrast), mobile (320 px wide, i.e. 1280 px
at 400 %: WCAG 1.4.10 reflow). axe-core runs in every variant; the keyboard
walk, text spacing, headings, the accessibility tree and the virtual screen
reader are taken once, in light; reflow in mobile.

The virtual screen reader (@guidepup/virtual-screen-reader, the job's
"reader": the path of its browser bundle, which audit.mjs fetches) reads the
page from top to bottom, as a screen reader's "read all" or arrow down in
browse mode, and writes what it says, one phrase a line.

    uv run --no-project --with playwright --with axe-playwright-python \
        python -I tools/a11y/browser.py < job.json
"""
import json
import pathlib
import re
import sys

import axe_playwright_python
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

AXE = (pathlib.Path(axe_playwright_python.__file__).parent / "axe.min.js").read_text()
AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]
TAB_LIMIT = 80
DESKTOP = {"width": 1280, "height": 900}
MOBILE = {"width": 320, "height": 720}

# What each variant sets before the page's own scripts: the keys
# plugins/accessibility and src/layout read (localStorage "plain-a11y",
# "plain-scheme").
STORAGE = {
    "light": {"plain-scheme": "light"},
    "dark": {"plain-scheme": "dark"},
    "contrast": {"plain-scheme": "light", "plain-a11y": json.dumps({"contrast": "high"})},
    "mobile": {"plain-scheme": "light"},
}

# Describes an element for the report: tag, role, accessible-ish name, a path.
DESCRIBE = """
(el) => {
  if (!el || el === document.body || el === document.documentElement) return null;
  const path = [];
  for (let e = el; e && e.nodeType === 1 && path.length < 4; e = e.parentElement) {
    let s = e.localName;
    if (e.id) { s += '#' + e.id; path.unshift(s); break; }
    const cls = [...e.classList].slice(0, 2).join('.');
    if (cls) s += '.' + cls;
    path.unshift(s);
  }
  const name = (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('title')
    || el.getAttribute('alt') || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
  const r = el.getBoundingClientRect();
  return { tag: el.localName, role: el.getAttribute('role'), name, path: path.join(' > '),
    href: el.getAttribute('href'), visible: r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden',
    inViewport: r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth };
}
"""

# The computed styles that can show focus, of the element and of its three
# nearest ancestors (a card that outlines itself with :focus-within when the
# link in it has the focus), compared focused / not focused.
FOCUS_STYLE = """
(el) => {
  const pick = (e) => {
    const s = getComputedStyle(e);
    return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor,
      s.color, s.textDecorationLine, getComputedStyle(e, '::after').content, getComputedStyle(e, '::before').content].join('|');
  };
  const chain = () => {
    const out = [];
    for (let e = el, i = 0; e && e !== document.body && i < 4; e = e.parentElement, i += 1) out.push(pick(e));
    return out.join('/');
  };
  const focused = chain();
  el.blur();
  const unfocused = chain();
  el.focus({ focusVisible: true });
  return focused !== unfocused;
}
"""

# WCAG 1.4.12: line height 1.5, paragraphs 2, letters .12, words .16 (em).
TEXT_SPACING_CSS = """
* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; }
p { margin-bottom: 2em !important; }
"""

# Elements whose text is cut off: content taller or wider than the box while
# the box hides overflow. Run before and after the text-spacing CSS; only
# elements that are cut off after it, and were not before, are reported.
CLIPPED = """
() => {
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!el.innerText || !el.innerText.trim() || el.children.length > 8) continue;
    const s = getComputedStyle(el);
    const hides = (v) => v === 'hidden' || v === 'clip';
    if (!(hides(s.overflowX) || hides(s.overflowY) || s.textOverflow === 'ellipsis')) continue;
    if (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) out.push(el);
  }
  return out;
}
"""

REFLOW = """
() => {
  const doc = document.scrollingElement || document.documentElement;
  const width = doc.clientWidth;
  if (doc.scrollWidth <= width + 1) return { overflow: 0, culprits: [] };
  const culprits = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    // what a person sees sticking out (a closed menu laid out off the page is
    // not named; it can still cause the scrolling: then no element is named)
    const seen = el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    if (r.right > width + 1 && r.width > 0 && seen && getComputedStyle(el).position !== 'fixed') {
      // the outermost element that sticks out, not each of its children
      if (!culprits.some((c) => c.contains(el))) culprits.push(el);
    }
  }
  return { overflow: doc.scrollWidth - width, culprits: culprits.slice(0, 5) };
}
"""

HEADINGS = """
() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')]
  .filter((h) => h.getBoundingClientRect().height > 0 || h.closest('.sr-only, .visually-hidden, .show-for-sr'))
  .map((h) => ({ level: Number(h.getAttribute('aria-level') || h.localName.slice(1)) || 2,
    text: h.innerText.trim().replace(/\\s+/g, ' ').slice(0, 80) }))
"""

DOCUMENT = """
() => ({ lang: document.documentElement.lang, title: document.title,
  skip: [...document.querySelectorAll('a[href^="#"]')].slice(0, 3).map((a) => a.getAttribute('href')) })
"""


# The virtual screen reader: loaded into the page from its bundle (a module,
# through a blob URL: the site's CSP is bypassed for the audit), read from the
# start to the end of the document; next() goes back to the start after the
# last item, so the reading stops when the first phrase comes again.
READER = """
async ([src, limit]) => {
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  const { virtual } = await import(url);
  URL.revokeObjectURL(url);
  await virtual.start({ container: document.body, displayCursor: false });
  const first = await virtual.lastSpokenPhrase();
  for (let i = 0; i < limit; i++) {
    await virtual.next();
    if (await virtual.lastSpokenPhrase() === first) break;
  }
  const log = (await virtual.spokenPhraseLog()).slice(0, -1);
  await virtual.stop();
  return log;
}
"""
READER_LIMIT = 5000
# roles a screen reader announces before the name: alone, the control has none
NAMED_ROLES = {"link", "button", "textbox", "searchbox", "combobox", "checkbox", "radio",
               "switch", "slider", "spinbutton", "tab", "menuitem", "option", "listbox", "img"}


def check(sc, rule, message, **detail):
    return {"sc": sc, "rule": rule, "message": message, **detail}


def describe(page, handle):
    return page.evaluate(DESCRIBE, handle)


def run_axe(page):
    page.evaluate(AXE)
    result = page.evaluate(
        """(tags) => axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations', 'incomplete'] })""",
        AXE_TAGS,
    )

    def slim(items):
        return [
            {
                "id": v["id"], "impact": v.get("impact"), "tags": v["tags"], "help": v["help"],
                "helpUrl": v["helpUrl"],
                "nodes": [
                    {"target": " ".join(map(str, n["target"])), "html": n["html"][:300],
                     "summary": (n.get("failureSummary") or "")[:400]}
                    for n in v["nodes"][:20]
                ],
                "count": len(v["nodes"]),
            }
            for v in items
        ]

    return slim(result["violations"]), slim(result["incomplete"])


def keyboard_walk(page):
    """Tab through the page: order, visible focus, focus on hidden things, traps."""
    found = []
    order = []
    # called right after the page loaded: nothing has the focus yet, so the
    # first Tab goes to the first focusable element of the document
    repeats = 0
    no_ring = set()
    for step in range(TAB_LIMIT):
        page.keyboard.press("Tab")
        # the same element as before the Tab, or as at the first stop: compared
        # as elements, not by description (checkboxes in a row look alike)
        moved = page.evaluate("""() => {
          const el = document.activeElement, same = el === window.__a11yPrev, first = el === window.__a11yFirst;
          window.__a11yPrev = el; window.__a11yFirst = window.__a11yFirst || el;
          return { same, first };
        }""")
        handle = page.evaluate_handle("() => document.activeElement")
        info = describe(page, handle)
        if info is None:
            break  # back at the body: the end of the page
        if moved["first"] and step > 3:
            break  # went round
        if moved["same"]:
            repeats += 1
            if repeats >= 2:
                found.append(check("2.1.2", "focus-trap", "Tab does not move the focus on", element=info))
                break
            continue
        repeats = 0
        order.append(info)
        if not info["visible"]:
            found.append(check("2.4.7", "focus-invisible-element",
                               "the focus lands on an element that cannot be seen", element=info))
            continue
        if not page.evaluate(FOCUS_STYLE, handle) and info["path"] not in no_ring:
            no_ring.add(info["path"])
            found.append(check("2.4.7", "focus-not-visible",
                               "nothing in the style of the element or around it changes when it has the focus",
                               element=info))
    if order:
        first = order[0]
        if not (first["tag"] == "a" and (first.get("href") or "").startswith("#")):
            found.append(check("2.4.1", "no-skip-link-first",
                               "the first Tab stop is not a link to the main content", element=first))
    return found, [{k: v for k, v in o.items() if k in ("tag", "role", "name", "path")} for o in order]


def text_spacing(page):
    before = set()
    for h in page.evaluate_handle(CLIPPED).get_properties().values():
        info = describe(page, h)
        if info:
            before.add(info["path"])
    page.add_style_tag(content=TEXT_SPACING_CSS)
    page.wait_for_timeout(100)
    found = []
    for h in page.evaluate_handle(CLIPPED).get_properties().values():
        info = describe(page, h)
        if info and info["path"] not in before:
            found.append(check("1.4.12", "text-spacing-clipped",
                               "text is cut off with WCAG 1.4.12 text spacing", element=info))
    return found[:10]


def reflow(page):
    result = page.evaluate_handle(REFLOW)
    overflow = result.get_property("overflow").json_value()
    if not overflow:
        return []
    culprits = [describe(page, h) for h in result.get_property("culprits").get_properties().values()]
    return [check("1.4.10", "reflow-horizontal-scroll",
                  f"the page scrolls sideways by {overflow} px at 320 px",
                  elements=[c for c in culprits if c])]


def document_checks(page, headings):
    found = []
    doc = page.evaluate(DOCUMENT)
    if not headings:
        found.append(check("1.3.1", "no-headings", "the page has no headings"))
    else:
        if not any(h["level"] == 1 for h in headings):
            found.append(check("1.3.1", "no-h1", "the page has no level-1 heading"))
        for a, b in zip(headings, headings[1:]):
            if b["level"] > a["level"] + 1:
                found.append(check("1.3.1", "heading-level-skipped",
                                   f"heading level jumps from {a['level']} to {b['level']}",
                                   element={"name": b["text"], "after": a["text"]}))
                break
    if not doc["title"].strip():
        found.append(check("2.4.2", "no-title", "the page has no title"))
    return found, doc


def slug(url):
    s = re.sub(r"[^A-Za-z0-9]+", "-", url).strip("-")[:90]
    return s or "home"


def read_aloud(page, bundle):
    """What the virtual screen reader says, top to bottom, and the controls it
    announces without a name (WCAG 4.1.2, 2.4.4, 1.1.1)."""
    phrases = page.evaluate(READER, [bundle, READER_LIMIT])
    found = []
    for i, phrase in enumerate(phrases):
        role = phrase.strip().rstrip(",").strip()
        if role in NAMED_ROLES:
            found.append(check("4.1.2", "reader-unnamed",
                               f"the screen reader says only \"{role}\": no name",
                               # what comes around it, to find it on the page
                               element={"path": " | ".join(phrases[max(0, i - 2):i + 3])}))
    return phrases, found


def visit(page, base, url):
    page.goto(base + url, wait_until="load", timeout=60000)
    try:
        page.wait_for_load_state("networkidle", timeout=5000)
    except PlaywrightError:
        pass  # a page that keeps a connection open: what has loaded is enough


def main():
    job = json.load(sys.stdin)
    base, out = job["base"], pathlib.Path(job["out"])
    bundle = pathlib.Path(job["reader"]).read_text() if job.get("reader") else None
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for variant in job["variants"]:
            context = browser.new_context(
                viewport=MOBILE if variant == "mobile" else DESKTOP,
                color_scheme="dark" if variant == "dark" else "light",
                locale="pl-PL",
                reduced_motion="reduce",
                # the site's Content-Security-Policy would block axe and the
                # text-spacing CSS; the audit adds them, the site does not need them
                bypass_csp=True,
            )
            if job.get("cookie"):
                cookies = []
                for part in job["cookie"].split(";"):
                    key, _, value = part.strip().partition("=")
                    if key:
                        cookies.append({"name": key, "value": value, "url": base})
                context.add_cookies(cookies)
            context.add_init_script(
                "(() => { const s = %s; for (const k in s) localStorage.setItem(k, s[k]); })()"
                % json.dumps(STORAGE[variant])
            )
            page = context.new_page()
            page.on("dialog", lambda d: d.dismiss())
            for item in job["pages"]:
                result = {**item, "profile": job["profile"], "variant": variant, "error": None,
                          "axe": [], "incomplete": [], "checks": []}
                try:
                    visit(page, base, item["url"])
                    result["axe"], result["incomplete"] = run_axe(page)
                    if variant == "light":
                        headings = page.evaluate(HEADINGS)
                        found, doc = document_checks(page, headings)
                        result["headings"], result["document"] = headings, doc
                        aria = out / "aria" / job["profile"] / item["auth"] / f"{slug(item['url'])}.yaml"
                        aria.parent.mkdir(parents=True, exist_ok=True)
                        aria.write_text(page.locator("body").aria_snapshot())
                        result["aria"] = str(aria.relative_to(out))
                        heard = []
                        if bundle:
                            phrases, heard = read_aloud(page, bundle)
                            speech = out / "reader" / job["profile"] / item["auth"] / f"{slug(item['url'])}.txt"
                            speech.parent.mkdir(parents=True, exist_ok=True)
                            speech.write_text("\n".join(phrases) + "\n")
                            result["reader"] = str(speech.relative_to(out))
                            visit(page, base, item["url"])  # the keyboard from a page the reader has not touched
                        keys, tab_order = keyboard_walk(page)
                        result["tabOrder"] = tab_order
                        visit(page, base, item["url"])  # a clean page for the spacing CSS
                        result["checks"] = found + heard + keys + text_spacing(page)
                    elif variant == "mobile":
                        result["checks"] = reflow(page)
                except PlaywrightError as error:
                    result["error"] = str(error).splitlines()[0]
                    if page.is_closed():
                        page = context.new_page()
                print(json.dumps(result), flush=True)
            context.close()
        browser.close()


if __name__ == "__main__":
    main()
