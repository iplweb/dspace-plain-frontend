"""The gap between the page and its footer, measured in a browser: on every page
in PAGES, at every width in WIDTHS, light and dark, the footer's top must be at
least MIN_GAP_REM below the lowest visible box inside <main> (the content and any
sidebar column in it, e.g. the search settings' "results per page" select).
test/footer-gap.test.mjs checks the CSS rule without a browser; this checks
what a theme or layout really renders.

    node test/e2e/portal-demo.mjs 4499 &
    REST=http://127.0.0.1:4499/server THEME=iplweb SITE_DIR=<site> \\
      PLUGINS=iplweb-site,iplweb-portal PORT=4498 node src/main.mjs &
    cd ~/Programowanie/bpp && PLAIN_URLS=http://localhost:4498 uv run python -I \\
      ~/Programowanie/dspace-plain-frontend/test/e2e/footer_gap.py

PLAIN_URLS takes several sites, comma-separated (one per theme or layout).
SHOTS=<dir> also saves full-page screenshots. Reads only; exits 1 on a problem.
"""
import os
import sys

from playwright.sync_api import sync_playwright

URLS = [u for u in os.environ.get("PLAIN_URLS", "http://localhost:4498").split(",") if u]
PAGES = [p for p in os.environ.get("PAGES", ",".join([
    "/communities/c0000000-0000-4000-8000-000000000001",
    "/search", "/", "/community-list", "/browse/title", "/login",
    "/items/i0000000-0000-4000-8000-000000000001",
])).split(",") if p]
WIDTHS = [int(w) for w in os.environ.get("WIDTHS", "1440,375").split(",") if w]
MODES = [m for m in os.environ.get("MODES", "light,dark").split(",") if m]
MIN_GAP_REM = float(os.environ.get("MIN_GAP_REM", "1"))
SHOTS = os.environ.get("SHOTS")

MEASURE = """() => {
  const footer = document.querySelector('.site-footer');
  const main = document.querySelector('main');
  if (!footer || !main) return null;
  let bottom = 0, last = '';
  for (const el of main.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed' || cs.position === 'absolute' || cs.display === 'none' || cs.visibility === 'hidden') continue;
    const box = el.getBoundingClientRect();
    if (box.height > 0 && box.width > 0 && box.bottom > bottom) {
      bottom = box.bottom;
      last = el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
    }
  }
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return { gap: (footer.getBoundingClientRect().top - bottom) / rem, last };
}"""


def main():
    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for url in URLS:
            for width in WIDTHS:
                for mode in MODES:
                    context = browser.new_context(viewport={"width": width, "height": 900 if width > 600 else 812}, color_scheme=mode)
                    page = context.new_page()
                    for path in PAGES:
                        page.goto(url + path, wait_until="networkidle")
                        accept = page.locator("button.cookie-accept").first
                        if accept.count() and accept.is_visible():
                            accept.click()  # the consent notice would cover the page
                            page.goto(url + path, wait_until="networkidle")
                        if mode == "dark" and page.evaluate("document.documentElement.dataset.scheme") == "light":
                            toggle = page.locator("[data-scheme-toggle]").first
                            if toggle.count() and toggle.is_visible():
                                toggle.click()  # the site's default is light: the switch (remembered)
                                page.wait_for_timeout(200)
                        got = page.evaluate(MEASURE)
                        where = f"{url}{path} {width} {mode}"
                        if got is None:
                            print(f"{where}: no <main> or footer, skipped")
                            continue
                        print(f"{where}: {got['gap']:.2f} rem below {got['last']}")
                        if got["gap"] < MIN_GAP_REM:
                            problems.append(f"{where}: {got['gap']:.2f} rem between {got['last']} and the footer (< {MIN_GAP_REM})")
                        if SHOTS:
                            os.makedirs(SHOTS, exist_ok=True)
                            name = (url.split(":")[-1] + "-" + (path.strip("/").split("/")[0] or "home"))
                            page.screenshot(path=f"{SHOTS}/{name}-{width}-{mode}.png", full_page=True)
                    context.close()
        browser.close()
    for problem in problems:
        print("PROBLEM:", problem)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
