"""End-to-end check of the Content-Security-Policy (plugins/ops) in a browser.

Visits the main anonymous pages and, logged in as an administrator, the
profile, the item edit page and the admin pages; clicks what runs scripts
(colour scheme switch, accessibility settings, admin sidebar). Fails on any
CSP violation, console error or page error. Read-only: changes nothing.
Takes screenshots into SHOTS (light + dark, desktop + mobile).

    PLAIN_URL=http://localhost:4440 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... python test/e2e/ops_csp.py

The server should run with END_USER_AGREEMENT=0 (or the account must have
accepted the end user agreement).
"""
import json
import os
import urllib.request

from playwright.sync_api import expect, sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4440")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
USER = os.environ["PLAIN_USER"]
PASSWORD = os.environ["PLAIN_PASSWORD"]
SHOTS = os.environ.get("SHOTS", "")

COLLECT = """
window.__csp = [];
document.addEventListener('securitypolicyviolation', (e) => {
  window.__csp.push(e.violatedDirective + ' ' + (e.blockedURI || 'inline') + ' ' + (e.sample || ''));
});
"""


def first_object(query):
    with urllib.request.urlopen(f"{REST}/api/discover/search/objects?{query}") as r:
        objects = json.load(r)["_embedded"]["searchResult"]["_embedded"]["objects"]
    return objects[0]["_embedded"]["indexableObject"] if objects else None


def main():
    item = first_object("dsoType=ITEM&size=1&f.has_content_in_original_bundle=true,equals")
    person = first_object("dsoType=ITEM&size=1&f.entityType=Person,equals")
    community = first_object("dsoType=COMMUNITY&size=1")
    collection = first_object("dsoType=COLLECTION&size=1")
    anonymous = ["/", "/search?query=test", "/browse/title", "/browse/author", "/community-list",
                 f"/items/{item['uuid']}", f"/items/{item['uuid']}/full", f"/communities/{community['uuid']}",
                 f"/collections/{collection['uuid']}", "/statistics", "/info/accessibility", "/info/feedback",
                 "/info/privacy", "/login", "/no-such-page"]
    if person:
        anonymous.append(f"/entities/person/{person['uuid']}")
    logged_in = ["/profile", f"/items/{item['uuid']}/edit/metadata", "/", f"/items/{item['uuid']}",
                 "/mydspace", "/admin/workflow"] + [p for p in os.environ.get("EXTRA_PAGES", "").split(",") if p]
    problems = []

    with sync_playwright() as p:
        browser = p.chromium.launch()

        def check(page, label):
            violations = page.evaluate("window.__csp")
            if violations:
                problems.append(f"{label}: CSP {violations}")

        def new_page(context, label_prefix):
            page = context.new_page()
            page.add_init_script(COLLECT)
            page.on("console", lambda m: m.type == "error" and problems.append(f"{label_prefix} {page.url}: console {m.text}"))
            page.on("pageerror", lambda e: problems.append(f"{label_prefix} {page.url}: error {e}"))
            return page

        context = browser.new_context(viewport={"width": 1280, "height": 900})
        page = new_page(context, "anon")
        for path in anonymous:
            response = page.goto(f"{PLAIN}{path}")
            assert response.headers.get("content-security-policy"), f"{path}: no CSP header"
            if path == "/":
                page.locator("[data-scheme-toggle]").first.click()  # colour scheme switch (bundle script)
                if SHOTS:
                    page.screenshot(path=f"{SHOTS}/home-dark-desktop.png")
                page.locator("[data-scheme-toggle]").first.click()
                if SHOTS:
                    page.screenshot(path=f"{SHOTS}/home-light-desktop.png")
            if path == "/info/accessibility" and page.locator(".a11y-scheme input").count():
                page.locator(".a11y-scheme input[value=dark]").check()  # inline script of that page
                expect(page.locator("html")).to_have_attribute("data-scheme", "dark")
                page.locator(".a11y-scheme input[value=auto]").check()
            check(page, f"anon {path}")
        context.close()

        mobile = browser.new_context(viewport={"width": 390, "height": 844}, color_scheme="dark")
        page = new_page(mobile, "mobile")
        page.goto(f"{PLAIN}/items/{item['uuid']}")
        check(page, "mobile item")
        if SHOTS:
            page.screenshot(path=f"{SHOTS}/item-dark-mobile.png")
        mobile.close()

        context = browser.new_context(viewport={"width": 1280, "height": 900})
        page = new_page(context, "user")
        page.goto(f"{PLAIN}/login?next=/profile")
        page.locator("main").get_by_label("Email address").fill(USER)
        page.locator("main").get_by_label("Password").fill(PASSWORD)
        page.locator("main").get_by_role("button", name="Log in").click()
        expect(page.locator("h1")).to_have_text("Update Profile")
        for path in logged_in:
            page.goto(f"{PLAIN}{path}")
            check(page, f"user {path}")
        if page.locator(".admin-sidebar summary").count():
            page.locator(".admin-sidebar summary").first.click()
            check(page, "user admin sidebar")
        if SHOTS:
            page.screenshot(path=f"{SHOTS}/logged-in-item.png")
        page.goto(f"{PLAIN}/items/{item['uuid']}/edit/metadata")
        if SHOTS:
            page.screenshot(path=f"{SHOTS}/edit-metadata.png", full_page=False)
        check(page, "user edit metadata")
        page.locator(".user-menu summary").click()
        page.get_by_role("button", name="Log out").click()
        expect(page.locator(".login-menu summary")).to_be_visible()
        context.close()
        browser.close()

    # missing resources (404 pages, REST data a page links to) are not this test's business
    problems = [p for p in problems if "Failed to load resource" not in p]
    if problems:
        print("\n".join(problems))
        raise SystemExit(1)
    print("OK: no CSP violations,", len(anonymous) + len(logged_in), "pages")


if __name__ == "__main__":
    main()
