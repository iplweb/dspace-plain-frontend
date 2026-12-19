"""Tasks done with the keyboard, heard through the virtual screen reader: the
accessibility audit's journeys (docs/accessibility-audit.md).

Run by tools/a11y/audit.mjs after the pages of a profile; not meant to be run
alone. Reads one job as JSON from stdin:

    {"base": "http://127.0.0.1:1234", "profile": "plain", "auth": "anonymous",
     "cookie": "", "out": "local/a11y/2026-12-19-1200",
     "reader": "~/.cache/.../virtual-screen-reader-0.33.0.js",
     "login": {"user": "...", "password": "..."}}

and writes one JSON line per journey to stdout, shaped as browser.py's page
results (url "journey:<name>", kind "journey"), with the transcript in
journeys/<profile>/<auth>/<name>.txt: every key pressed and what the reader
said after it, as a person with a screen reader would hear it.

A journey moves only with the keyboard (Tab, Enter, Escape, arrows, typing);
it finds its target by pressing Tab, as a person would, and counts the
presses. What it checks:

- journey-unreachable (2.1.1): the target is on the page, Tab never gets there;
- journey-silent (4.1.3): an action changes the page in place and the reader
  says nothing (no live region, no focus moved);
- journey-focus-lost (2.4.3): Escape closes a menu or a panel and the focus
  is not back on the control that opened it.

A target missing from a profile (a theme without that menu) skips the
journey, with a note in the transcript.
"""
import json
import pathlib
import sys

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

TAB_LIMIT = 60
SETTLE_MS = 1200  # what a live search needs to answer the demo backend
DESKTOP = {"width": 1280, "height": 900}

START = """
async (src) => {
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  const { virtual } = await import(url);
  URL.revokeObjectURL(url);
  window.__reader = virtual;
  await virtual.start({ container: document.body, displayCursor: false });
}
"""
SPOKEN = "async () => window.__reader ? await window.__reader.spokenPhraseLog() : []"

# Is a target on the page / is the focus on it: a CSS selector and a pattern
# for its name (aria-label, text or value), both optional.
TARGET = """
([selector, pattern, focused]) => {
  const re = pattern ? new RegExp(pattern, 'i') : null;
  const name = (el) => (el.getAttribute('aria-label') || el.innerText || el.value || '').trim();
  const fits = (el) => el && el.matches(selector) && (!re || re.test(name(el)));
  if (focused) return fits(document.activeElement);
  return [...document.querySelectorAll(selector)].some((el) => fits(el) && el.checkVisibility());
}
"""


def check(sc, rule, message, **detail):
    return {"sc": sc, "rule": rule, "message": message, **detail}


class Journey:
    """One journey: the page, the transcript, the findings."""

    def __init__(self, page, base, bundle, name):
        self.page, self.base, self.bundle, self.name = page, base, bundle, name
        self.lines, self.checks, self.heard = [], [], 0

    def say(self, text):
        self.lines.append(text)

    def listen(self, wait=SETTLE_MS):
        """What the reader said since the last time."""
        self.page.wait_for_timeout(wait)
        spoken = self.page.evaluate(SPOKEN)
        new, self.heard = spoken[self.heard:], len(spoken)
        for phrase in new:
            self.say(f"    {phrase}")
        return new

    def attach(self):
        """A new page: start the reader on it (a screen reader starts with the title)."""
        try:
            self.page.wait_for_load_state("networkidle", timeout=5000)
        except PlaywrightError:
            pass  # a page that keeps a connection open: what has loaded is enough
        self.page.evaluate(START, self.bundle)
        self.heard = len(self.page.evaluate(SPOKEN))
        self.say(f"    (page) {self.page.title()}")

    def open(self, url):
        self.say(f"> open {url}")
        self.page.goto(self.base + url, wait_until="load", timeout=60000)
        self.attach()

    def press(self, key, navigates=False):
        self.say(f"> {key}")
        if navigates:
            with self.page.expect_navigation(wait_until="load", timeout=60000):
                self.page.keyboard.press(key)
            self.attach()
            return []
        self.page.keyboard.press(key)
        return self.listen()

    def type(self, text, secret=False):
        self.say(f"> type {'(password)' if secret else repr(text)}")
        self.page.keyboard.type(text, delay=30)
        self.listen(300)

    def present(self, selector, pattern=None):
        return self.page.evaluate(TARGET, [selector, pattern, False])

    def focused(self, selector, pattern=None):
        return self.page.evaluate(TARGET, [selector, pattern, True])

    def tab_to(self, selector, pattern=None, what=""):
        """Tab until the focus is on the target; False (and a finding) if it never is."""
        for n in range(1, TAB_LIMIT + 1):
            self.page.keyboard.press("Tab")
            if self.focused(selector, pattern):
                self.say(f"> Tab ×{n} (to {what})")
                self.listen(150)
                return True
        self.say(f"> Tab ×{TAB_LIMIT}: never on {what}")
        self.listen(150)
        self.checks.append(check("2.1.1", "journey-unreachable", f"{self.name}: Tab never reaches {what}",
                                 element={"path": f"{selector} {pattern or ''}".strip()}))
        return False

    def expect_heard(self, phrases, what):
        """An action that changes the page in place must be heard: a live region or a focus move."""
        if not phrases:
            self.checks.append(check("4.1.3", "journey-silent",
                                     f"{self.name}: {what}, and the screen reader says nothing",
                                     element={"path": what}))

    def mark_focus(self):
        self.page.evaluate("() => { window.__opener = document.activeElement; }")

    def expect_focus_back(self, what):
        if not self.page.evaluate("() => document.activeElement === window.__opener"):
            now = self.page.evaluate("() => document.activeElement && document.activeElement.outerHTML.slice(0, 80)")
            self.checks.append(check("2.4.3", "journey-focus-lost",
                                     f"{self.name}: after Escape the focus is not back on {what}",
                                     element={"path": now or "(body)"}))

    def skip(self, why):
        self.say(f"(skipped: {why})")


# The journeys. Each takes a Journey and the job; targets are found by role
# and name, so the same journey runs in every theme.
SEARCH = "main input[type=search], main input[name=query]"
RESULT = ".results a[href*='/items/'], .results a[href*='/entities/']"
HEADER_MENU = "header summary, header button[aria-haspopup], header button[aria-expanded]"


def search(j, job):
    j.open("/")
    if not j.tab_to(SEARCH, what="the search field"):
        return
    j.type("test")
    j.press("Enter", navigates=True)
    if not j.present(RESULT):
        j.skip("no results")
        return
    if not j.tab_to(RESULT, what="the first result"):
        return
    j.press("Enter", navigates=True)
    if j.present("a[href*='/bitstreams/'], a[href*='/download']"):
        j.tab_to("a[href*='/bitstreams/'], a[href*='/download']", what="a file of the item")


def sort_results(j, job):
    j.open("/search?query=test")
    if not j.present("form.sort select"):
        j.skip("no sort field")
        return
    if j.tab_to("form.sort select", what="the sort field"):
        j.expect_heard(j.press("ArrowDown"), "the sort order changed")


def filter_results(j, job):
    j.open("/search?query=test")
    facet = ".facets a[href*='f.']"
    if not j.present(facet):
        j.skip("no filter links")
        return
    if j.tab_to(facet, what="the first filter"):
        j.expect_heard(j.press("Enter"), "a filter applied")


def header_menu(j, job):
    j.open("/")
    if not j.present(HEADER_MENU, "Przeglądaj|Browse"):
        j.skip("no Browse menu in the header")
        return
    if not j.tab_to(HEADER_MENU, "Przeglądaj|Browse", what="the Browse menu"):
        return
    j.mark_focus()
    j.press("Enter")
    j.press("Tab")
    j.press("Escape")
    j.expect_focus_back("the Browse menu")


def accessibility_panel(j, job):
    j.open("/")
    button = "button"
    if not j.present(button, "Ułatwienia dostępu|Accessibility"):
        j.skip("no accessibility panel")
        return
    if not j.tab_to(button, "Ułatwienia dostępu|Accessibility", what="the accessibility panel's button"):
        return
    j.mark_focus()
    j.press("Enter")
    j.press("Tab")
    j.press("Escape")
    j.expect_focus_back("the accessibility panel's button")


def login(j, job):
    creds = job.get("login")
    if not creds:
        j.skip("no account")
        return
    j.open("/")
    opener = "header summary, header a[href*='login'], header button"
    if not j.present(opener, "Zaloguj|Log in"):
        j.skip("no Log in in the header")
        return
    if not j.tab_to(opener, "Zaloguj|Log in", what="Log in"):
        return
    if j.focused("a"):
        j.press("Enter", navigates=True)
    else:
        j.press("Enter")
    if not j.tab_to("input[type=email], input[name=user], input[name=email]", what="the e-mail field"):
        return
    j.type(creds["user"])
    j.press("Tab")
    j.type(creds["password"], secret=True)
    j.press("Enter", navigates=True)


JOURNEYS = {
    "anonymous": [search, sort_results, filter_results, header_menu, accessibility_panel, login],
    "logged-in": [search, header_menu],
}


def main():
    job = json.load(sys.stdin)
    out = pathlib.Path(job["out"])
    bundle = pathlib.Path(job["reader"]).read_text()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for journey in JOURNEYS[job["auth"]]:
            context = browser.new_context(viewport=DESKTOP, locale="pl-PL", reduced_motion="reduce", bypass_csp=True)
            context.add_init_script("localStorage.setItem('plain-scheme', 'light')")
            if job.get("cookie"):
                context.add_cookies([{"name": k, "value": v, "url": job["base"]}
                                     for k, _, v in (c.strip().partition("=") for c in job["cookie"].split(";")) if k])
            page = context.new_page()
            page.on("dialog", lambda d: d.dismiss())
            name = journey.__name__.replace("_", "-")
            j = Journey(page, job["base"], bundle, name)
            j.say(f"# {name} ({job['profile']}, {job['auth']})")
            result = {"url": f"journey:{name}", "kind": "journey", "auth": job["auth"], "profile": job["profile"],
                      "variant": "light", "error": None, "axe": [], "incomplete": [], "checks": []}
            try:
                journey(j, job)
            except PlaywrightError as error:
                result["error"] = str(error).splitlines()[0]
                j.say(f"(stopped: {result['error']})")
            result["checks"] = j.checks
            transcript = out / "journeys" / job["profile"] / job["auth"] / f"{name}.txt"
            transcript.parent.mkdir(parents=True, exist_ok=True)
            transcript.write_text("\n".join(j.lines) + "\n")
            result["reader"] = str(transcript.relative_to(out))
            print(json.dumps(result), flush=True)
            context.close()
        browser.close()


if __name__ == "__main__":
    main()
