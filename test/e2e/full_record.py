"""The full item page (/items/<id>/full) measured in a browser: at the wide widths
(WIDE, default 1440 and 1024) every field name (dc.contributor.author,
dc.description.provenance, oaire.citation.startPage…) and every language code
must sit on one line; at the narrow widths (NARROW, default 375) a row must be
stacked, the field name above the value and as wide as the table. At every width,
light and dark, the page must not be wider than the window (long URLs wrap).
test/full-record.test.mjs checks the CSS rules without a browser; this checks
what a theme or layout really renders.

    node test/e2e/portal-demo.mjs 4499 &
    REST=http://127.0.0.1:4499/server THEME=iplweb SITE_DIR=<site> \\
      PLUGINS=iplweb-site,iplweb-portal PORT=4498 node src/main.mjs &
    cd ~/Programowanie/bpp && PLAIN_URLS=http://localhost:4498 uv run python -I \\
      ~/Programowanie/dspace-plain-frontend/test/e2e/full_record.py

PLAIN_URLS takes several sites, comma-separated (one per theme or layout); ITEM
another item path (e.g. a real record on a test server, read anonymously).
SHOTS=<dir> also saves full-page screenshots. Reads only; exits 1 on a problem.
"""
import os
import sys

from playwright.sync_api import sync_playwright

URLS = [u for u in os.environ.get("PLAIN_URLS", "http://localhost:4498").split(",") if u]
ITEM = os.environ.get("ITEM", "/items/d0000000-0000-4000-8000-000000000001/full")
WIDE = [int(w) for w in os.environ.get("WIDE", "1440,1024").split(",") if w]
NARROW = [int(w) for w in os.environ.get("NARROW", "375").split(",") if w]
MODES = [m for m in os.environ.get("MODES", "light,dark").split(",") if m]
SHOTS = os.environ.get("SHOTS")

# the page is light (its background bright): the site's default may be light whatever the system says
LIGHT_PAGE = """() => {
  const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\\d+/g).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 128;
}"""

MEASURE = """() => {
  const table = document.querySelector('table.full-meta');
  if (!table) return null;
  const lines = (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  };
  const rows = [...table.querySelectorAll('tr')].map((tr) => {
    const [key, value, lang] = tr.children;
    return {
      key: key.textContent.trim(), keyLines: lines(key), keyDisplay: getComputedStyle(key).display,
      keyWidth: key.getBoundingClientRect().width, tableWidth: table.getBoundingClientRect().width,
      keyAbove: key.getBoundingClientRect().bottom <= value.getBoundingClientRect().top + 1,
      lang: lang ? lang.textContent.trim() : '', langLines: lang && lang.textContent.trim() ? lines(lang) : 0,
    };
  });
  return { rows, overflow: document.documentElement.scrollWidth - innerWidth };
}"""


def check(got, width, where):
    problems = []
    if got["overflow"] > 1:
        problems.append(f"{where}: the page is {got['overflow']}px wider than the window")
    for row in got["rows"]:
        if width in WIDE:
            if row["keyLines"] != 1:
                problems.append(f"{where}: {row['key']} takes {row['keyLines']} lines ({row['keyWidth']:.0f}px)")
            if row["langLines"] > 1:
                problems.append(f"{where}: the language {row['lang']} of {row['key']} takes {row['langLines']} lines")
        else:
            if row["keyDisplay"] != "block" or not row["keyAbove"]:
                problems.append(f"{where}: {row['key']} is not stacked above its value")
            elif row["keyWidth"] < row["tableWidth"] * 0.8:
                problems.append(f"{where}: {row['key']} is {row['keyWidth']:.0f}px wide in a {row['tableWidth']:.0f}px table")
    return problems


def main():
    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for url in URLS:
            for width in WIDE + NARROW:
                for mode in MODES:
                    context = browser.new_context(viewport={"width": width, "height": 900 if width > 600 else 812}, color_scheme=mode)
                    page = context.new_page()
                    page.goto(url + ITEM, wait_until="networkidle")
                    accept = page.locator("button.cookie-accept").first
                    if accept.count() and accept.is_visible():
                        accept.click()  # the consent notice would cover the page
                        page.goto(url + ITEM, wait_until="networkidle")
                    if mode == "dark" and page.evaluate(LIGHT_PAGE):
                        toggle = page.locator("[data-scheme-toggle]").first
                        if toggle.count() and toggle.is_visible():
                            toggle.click()  # the site's default is light: the switch (remembered)
                            page.wait_for_timeout(200)
                    where = f"{url}{ITEM} {width} {mode}"
                    got = page.evaluate(MEASURE)
                    if got is None:
                        problems.append(f"{where}: no full-record table")
                    else:
                        found = check(got, width, where)
                        widest = max((r["keyWidth"] for r in got["rows"]), default=0)
                        print(f"{where}: {len(got['rows'])} rows, field names {widest:.0f}px, {len(found)} problems")
                        problems += found
                    if SHOTS:
                        os.makedirs(SHOTS, exist_ok=True)
                        page.screenshot(path=f"{SHOTS}/{url.split(':')[-1]}-full-{width}-{mode}.png", full_page=True)
                    context.close()
        browser.close()
    for problem in problems:
        print("PROBLEM:", problem)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
