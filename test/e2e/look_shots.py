"""Screenshots of the iplweb theme: every ready-made set (or layout) on the
home, search and item pages, light and dark, desktop and phone, and the
same pages of the Angular dspace-iplweb UI for comparison. Also checks the
acceptance rules carried over from dspace-iplweb (no page wider than the
window at 375 and 768 px, no requests to other hosts for fonts).

Needs the preview server (any look by query parameter, no publishing):

    PORT=4436 REST=… node themes/iplweb/tools/preview-server.mjs
    PLAIN_URL=http://localhost:4436 SHOTS=/tmp/shots uv run python -I test/e2e/look_shots.py [presets|layouts|angular]
    PLAIN_USER=… PLAIN_PASSWORD=… … look_shots.py designer   (the designer's steps; an administrator account)

Reads only; changes nothing (the designer is only looked at, nothing is published).
"""
import json
import os
import sys
import urllib.request
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4436")
ANGULAR = os.environ.get("ANGULAR_URL", "http://bequiet:8095")
SHOTS = os.environ.get("SHOTS", "/tmp/look-shots")
PRESETS = ["dspace", "university", "gallery", "minimal", "archive", "modern", "library", "night", "journal",
           "heritage", "brutalist", "nordic", "accessible", "lab", "avantgarde", "editorial"]
LAYOUTS = ["classic", "campus", "gallery", "reading", "archive", "sidebar", "catalogue", "bottom", "poster",
           "airy", "magazine", "portfolio", "clear"]


def first_item():
    """An item with a thumbnail (ITEM=/items/<uuid> to choose), else the first of a search."""
    if os.environ.get("ITEM"):
        return os.environ["ITEM"]
    with urllib.request.urlopen(f"{PLAIN}/search?query=apple+II") as r:
        page = r.read().decode()
    start = page.index('href="/items/') + 6
    return page[start:page.index('"', start)]


def check_width(page, label, problems):
    overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    if overflow > 1:
        problems.append(f"{label}: page wider than the window by {overflow}px")


def shoot(page, url, name, problems, full=True):
    page.goto(url, wait_until="networkidle")
    check_width(page, name, problems)
    page.screenshot(path=f"{SHOTS}/{name}.png", full_page=full)


def designer():
    """The designer's steps, light and dark, desktop and phone (log in, look, log nothing in)."""
    steps = ["style", "layout", "header", "home", "results", "colors", "fonts", "admin", "css", "imitate", "history"]
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for device, viewport in (("desktop", {"width": 1440, "height": 900}), ("phone", {"width": 390, "height": 844})):
            for mode in ("light", "dark"):
                context = browser.new_context(viewport=viewport, color_scheme=mode)
                page = context.new_page()
                page.goto(f"{PLAIN}/login?next=/admin/appearance")
                page.locator("main").get_by_label("Email address").fill(os.environ["PLAIN_USER"])
                page.locator("main").get_by_label("Password").fill(os.environ["PLAIN_PASSWORD"])
                page.locator("main").get_by_role("button", name="Log in").click()
                page.wait_for_load_state("networkidle")
                for step in steps if device == "desktop" and mode == "light" else ["style", "colors"]:
                    page.goto(f"{PLAIN}/admin/appearance?step={step}", wait_until="networkidle")
                    page.screenshot(path=f"{SHOTS}/designer-{step}-{device}-{mode}.png", full_page=device == "phone")
                context.close()
        browser.close()
    return 0


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else "presets"
    os.makedirs(SHOTS, exist_ok=True)
    if what == "designer":
        return designer()
    item = first_item()
    pages = {"home": "/", "search": "/search", "item": item}
    problems = []
    foreign = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for device, viewport in (("desktop", {"width": 1280, "height": 900}), ("phone", {"width": 375, "height": 800})):
            for mode in ("light", "dark"):
                context = browser.new_context(viewport=viewport, color_scheme=mode)
                page = context.new_page()
                page.on("request", lambda r: foreign.append(r.url) if r.resource_type == "font"
                        and urlparse(r.url).netloc != urlparse(PLAIN).netloc and "8095" not in r.url else None)
                if what == "angular":
                    context.add_cookies([{"name": "dsColorScheme", "value": mode, "url": ANGULAR}])
                    # plain keeps the visitor's choice in localStorage
                    context.add_init_script(f"try{{localStorage.setItem('plain-scheme','{mode}')}}catch(e){{}}")
                    for kind, path in pages.items():
                        if device == "phone" and kind != "home":
                            continue
                        shoot(page, f"{ANGULAR}{path}", f"angular-{kind}-{device}-{mode}", problems)
                        shoot(page, f"{PLAIN}{path}", f"plain-published-{kind}-{device}-{mode}", problems)
                    context.close()
                    continue
                names = PRESETS if what == "presets" else LAYOUTS
                param = "_ap_preset" if what == "presets" else "_ap_layout"
                for name in names:
                    for kind, path in pages.items():
                        if device == "phone" and kind == "item":
                            continue
                        sep = "&" if "?" in path else "?"
                        url = f"{PLAIN}{path}{sep}{param}={name}&_ap_mode={mode}"
                        shoot(page, url, f"{what}-{name}-{kind}-{device}-{mode}", problems, full=device == "phone")
                if device == "phone":
                    page.set_viewport_size({"width": 768, "height": 900})
                    for name in names:
                        page.goto(f"{PLAIN}/search?{param}={name}&_ap_mode={mode}", wait_until="networkidle")
                        check_width(page, f"{name} search 768px {mode}", problems)
                context.close()
        browser.close()
    print(json.dumps({"problems": problems, "foreign_fonts": sorted(set(foreign))}, indent=1))
    return 1 if problems or foreign else 0


if __name__ == "__main__":
    sys.exit(main())
