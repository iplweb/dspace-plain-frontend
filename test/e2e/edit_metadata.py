"""End-to-end check of logging in and editing item metadata (Playwright, Python).

Edits a real item on the backend and puts it back as it was:
log in -> item page -> Edit menu -> change a value, add a value, move a value ->
save -> check through the REST API -> revert -> check again -> log out.

    PLAIN_URL=http://localhost:4410 REST=http://localhost:8086/server \
    PLAIN_USER=... PLAIN_PASSWORD=... python test/e2e/edit_metadata.py [item-uuid]

If the account has not accepted the end user agreement, the script accepts it
to get in and removes the acceptance again at the end.

The item needs at least two values of dc.subject. Defaults: the DSpace demo
data admin account (see docs/authentication.md) and a demo item.
"""
import json
import os
import sys
import urllib.parse
import urllib.request

from playwright.sync_api import expect, sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4410")
REST = os.environ.get("REST", "http://localhost:8086/server")
USER = os.environ.get("PLAIN_USER", "dspacedemo+admin@gmail.com")
PASSWORD = os.environ.get("PLAIN_PASSWORD", "dsp" + "ace")  # DSpace demo data password
ITEM = sys.argv[1] if len(sys.argv) > 1 else "c319e900-e1b2-6f0a-cab8-efae74727fb1"
FIELD = "dc.subject"
AGREEMENT = "dspace.agreements.end-user"


def rest_values(field):
    with urllib.request.urlopen(f"{REST}/api/core/items/{ITEM}?projection=allLanguages") as r:
        values = sorted(json.load(r)["metadata"].get(field, []), key=lambda v: v["place"])
        return [(v["value"], v["language"]) for v in values]


def remove_agreement():
    """Logs in at DSpace and removes dspace.agreements.end-user from the account."""
    with urllib.request.urlopen(f"{REST}/api/security/csrf") as r:
        csrf = r.headers["DSPACE-XSRF-TOKEN"]

    def call(method, path, body=None, content_type=None, token=None):
        request = urllib.request.Request(f"{REST}{path}", data=body, method=method)
        request.add_header("X-XSRF-TOKEN", csrf)
        request.add_header("Cookie", f"DSPACE-XSRF-COOKIE={csrf}")
        if token:
            request.add_header("Authorization", token)
        if content_type:
            request.add_header("Content-Type", content_type)
        return urllib.request.urlopen(request)

    form = urllib.parse.urlencode({"user": USER, "password": PASSWORD}).encode()
    r = call("POST", "/api/authn/login", form, "application/x-www-form-urlencoded")
    token, csrf = r.headers["Authorization"], r.headers.get("DSPACE-XSRF-TOKEN") or csrf
    uuid = json.load(call("GET", "/api/authn/status", token=token))["_links"]["eperson"]["href"].rsplit("/", 1)[1]
    values = json.load(call("GET", f"/api/eperson/epersons/{uuid}", token=token))["metadata"].get(AGREEMENT, [])
    ops = [{"op": "remove", "path": f"/metadata/{AGREEMENT}/{i}"} for i in reversed(range(len(values)))]
    if ops:
        call("PATCH", f"/api/eperson/epersons/{uuid}", json.dumps(ops).encode(), "application/json-patch+json", token)


def save(page):
    page.get_by_role("button", name="Save").click()
    expect(page.locator(".flash-success")).to_be_visible()


def main():
    original = rest_values(FIELD)
    assert len(original) >= 2, f"{ITEM} needs at least two values of {FIELD}"
    print("before:", original)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.goto(f"{PLAIN}/login?next=/items/{ITEM}")
        page.locator("main").get_by_label("Email address").fill(USER)
        page.locator("main").get_by_label("Password").fill(PASSWORD)
        page.locator("main").get_by_role("button", name="Log in").click()
        accepted = "/info/end-user-agreement" in page.url
        if accepted:
            print("accepting the end user agreement (removed again at the end)")
            page.get_by_label("I have read and I agree").check()
            page.locator(".eua-form").get_by_role("button", name="Save").click()
        expect(page.locator(".user-menu summary")).to_be_visible()

        page.locator(".edit-menu summary").click()
        page.get_by_role("link", name="Edit metadata").click()
        expect(page.locator("h1")).to_contain_text("Edit item")

        # change the first value, add one, move the (former) second one to the top
        group = page.locator(f'tbody[data-field="{FIELD}"]')
        group.locator("textarea").first.fill(original[0][0] + " (e2e)")
        rows = page.locator("[data-new-rows] tr")
        rows.first.locator('input[name$=".field"]').fill(FIELD)
        rows.first.locator("textarea").fill("e2e added value")
        rows.first.locator('input[name$=".language"]').fill("en")
        group.locator("tr").nth(1).locator('[data-move="-1"]').click()
        save(page)
        changed = rest_values(FIELD)
        print("changed:", changed)
        assert changed[0] == original[1], changed
        assert changed[1] == (original[0][0] + " (e2e)", original[0][1]), changed
        assert changed[-1] == ("e2e added value", "en"), changed

        # revert: remove the added value, restore the text, restore the order
        group = page.locator(f'tbody[data-field="{FIELD}"]')
        group.locator("tr").last.locator('input[name$=".remove"]').check()
        group.locator("tr").nth(1).locator("textarea").fill(original[0][0])
        group.locator("tr").nth(1).locator('[data-move="-1"]').click()
        save(page)
        after = rest_values(FIELD)
        print("reverted:", after)
        assert after == original, after

        # nothing to save
        page.get_by_role("button", name="Save").click()
        expect(page.locator(".flash")).to_contain_text("no changes")

        page.locator(".user-menu summary").click()
        page.get_by_role("button", name="Log out").click()
        expect(page.locator(".login-menu summary")).to_be_visible()
        page.goto(f"{PLAIN}/items/{ITEM}/edit/metadata")
        assert "/login" in page.url, page.url
        browser.close()
    if accepted:
        remove_agreement()
    print("OK")


if __name__ == "__main__":
    main()
