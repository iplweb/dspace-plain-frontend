"""Screenshots of the portal home page (contrib/plugins/iplweb-portal) at
1440, 1280, 1024, 768 and 375 px (WIDTHS), light and dark, with and without
JavaScript. Checks that no page is wider than the window, that the header
(utility bar, logo, menu, login) is the same on every page of PAGES, that the login
button stays on the logo's row from 1280 px up, that nothing is loaded from other
hosts, that the utility bar's buttons work (A+ enlarges the text, the switch
changes the mode) and that the page works without JavaScript (A+ hidden, the
search box submits).

Against the demo backend (no real DSpace, nothing to log in to):

    node test/e2e/portal-demo.mjs 4499 &
    REST=http://127.0.0.1:4499/server SITE_DIR=<site with portal.json> THEME=iplweb \\
      PLUGINS=iplweb-site,iplweb-portal PORT=4498 node src/main.mjs &
    cd ~/Programowanie/bpp && PLAIN_URL=http://localhost:4498 SHOTS=/tmp/portal uv run python -I \\
      ~/Programowanie/dspace-plain-frontend/test/e2e/portal_shots.py

Reads only.
"""
import os
import sys
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4498")
SHOTS = os.environ.get("SHOTS", "/tmp/portal-shots")
PAGES = [p for p in os.environ.get("PAGES", "/").split(",") if p]
WIDTHS = [int(w) for w in os.environ.get("WIDTHS", "1440,1280,1024,768,375").split(",") if w]
# FOLLOWS_SYSTEM=1: the site's scheme default is "system", dark must come without the switch
FOLLOWS_SYSTEM = os.environ.get("FOLLOWS_SYSTEM") == "1"
# the header (utility bar, logo, menu, login) must sit exactly as on the first page
HEADER_PARTS = (".portal-topbar", ".site-header", ".portal-brand", ".portal-brand-name", ".site-header .main-nav",
                ".site-header .login-menu")
HEADER_JS = """(parts) => parts.map((s) => { const e = document.querySelector(s); if (!e) return null;
  const r = e.getBoundingClientRect(); return [s, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })"""


def main():
    os.makedirs(SHOTS, exist_ok=True)
    problems = []
    host = urlparse(PLAIN).netloc
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for width in WIDTHS:
            device, viewport = str(width), {"width": width, "height": 900 if width > 600 else 812}
            for mode in ("light", "dark"):
                context = browser.new_context(viewport=viewport, color_scheme=mode)
                page = context.new_page()
                foreign = []
                page.on("request", lambda r: foreign.append(r.url) if urlparse(r.url).netloc not in (host, "") and not r.url.startswith("data:") else None)
                first_header = None
                for path in PAGES:
                    page.goto(PLAIN + path, wait_until="networkidle")
                    accept = page.locator("button.cookie-accept").first
                    if accept.count() and accept.is_visible():
                        accept.click()  # the consent notice would cover the page
                        page.goto(PLAIN + path, wait_until="networkidle")
                    scheme = page.evaluate("document.documentElement.dataset.scheme || ''")
                    if FOLLOWS_SYSTEM and path == PAGES[0] and scheme not in (mode, ""):
                        problems.append(f"{device} {mode} {path}: the page shows {scheme}, not the system's mode")
                    if mode == "dark" and page.evaluate("getComputedStyle(document.documentElement).colorScheme") != "dark" \
                            and page.evaluate("document.documentElement.dataset.scheme") != "dark":
                        # the switch (remembered for the next pages): the site's own default is light
                        page.locator("[data-scheme-toggle]").first.click()
                        page.wait_for_timeout(200)
                        if page.evaluate("document.documentElement.dataset.scheme") != "dark":
                            problems.append(f"{device} {path}: the switch did not turn dark mode on")
                    overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
                    if overflow > 1:
                        wide = page.evaluate("""[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1)
                          .slice(0, 3).map((e) => e.tagName + '.' + [...e.classList].join('.'))""")
                        problems.append(f"{device} {mode} {path}: page wider than the window by {overflow}px: {wide}")
                    if width >= 1280:
                        rows = page.evaluate("""(() => { const b = document.querySelector('.site-header .brand')?.getBoundingClientRect();
                          const l = document.querySelector('.site-header .login-menu, .site-header .user-menu')?.getBoundingClientRect();
                          return b && l ? [b.top, b.bottom, l.top, l.bottom] : null; })()""")
                        if rows and (rows[2] >= rows[1] or rows[3] <= rows[0]):
                            problems.append(f"{device} {mode} {path}: the login button is not on the logo's row")
                    header = page.evaluate(HEADER_JS, list(HEADER_PARTS))
                    if first_header is None:
                        first_header = header
                    elif header != first_header:
                        moved = [f"{a} -> {b}" for a, b in zip(first_header, header) if a != b]
                        problems.append(f"{device} {mode} {path}: the header differs from {PAGES[0]}: {moved}")
                    name = "home" if path == "/" else path.strip("/").replace("/", "-")
                    page.screenshot(path=f"{SHOTS}/{name}-{device}-{mode}.png", full_page=True)
                if device == "1440" and mode == "dark":
                    # the switch back to light, and the choice remembered on the next page
                    page.locator("[data-scheme-toggle]").first.click()
                    page.wait_for_timeout(200)
                    page.reload(wait_until="networkidle")
                    if page.evaluate("document.documentElement.dataset.scheme") != "light":
                        problems.append("the switch did not turn dark mode off (or it was not remembered)")
                    page.screenshot(path=f"{SHOTS}/home-1440-dark-switched.png")
                if device == "1440" and mode == "light":
                    toggle = page.locator("[data-text-size-toggle]")
                    if toggle.count():
                        before = page.evaluate("getComputedStyle(document.body).zoom")
                        toggle.click()
                        after = page.evaluate("getComputedStyle(document.body).zoom")
                        if before == after:
                            problems.append("A+ did not change the text size")
                        page.screenshot(path=f"{SHOTS}/home-1440-light-textsize.png")
                        toggle.click()
                        toggle.click()  # back to 100 %
                page.evaluate("localStorage.clear()")
                if foreign:
                    problems.append(f"{device} {mode}: requests to other hosts: {sorted(set(foreign))[:5]}")
                context.close()
        # without JavaScript: A+ hidden, the banner's search box works
        context = browser.new_context(viewport={"width": 1440, "height": 900}, java_script_enabled=False)
        page = context.new_page()
        page.goto(PLAIN + "/", wait_until="networkidle")
        if page.locator("[data-text-size-toggle]").count() and page.locator("[data-text-size-toggle]").is_visible():
            problems.append("no JavaScript: the A+ button is shown but cannot work")
        page.screenshot(path=f"{SHOTS}/home-1440-nojs.png", full_page=True)
        box = page.locator(".portal-search input[type=search]")
        if box.count():
            box.fill("ewakuacja")
            page.locator(".portal-search button").click()
            page.wait_for_load_state()
            if "/search" not in page.url or "query=ewakuacja" not in page.url:
                problems.append(f"no JavaScript: the banner's search went to {page.url}")
        context.close()
        browser.close()
    for problem in problems:
        print("PROBLEM:", problem)
    print(f"screenshots in {SHOTS}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
