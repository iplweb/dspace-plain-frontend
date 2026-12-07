"""End-to-end check of the logged-in foundation (Playwright, Python).

log in -> (end user agreement, if not accepted yet) -> profile: change the
phone and the first name -> check through the REST API -> put both back ->
check again -> admin sidebar and user menu -> log out. If the script had to
accept the end user agreement, it removes the acceptance again at the end, so
the account is as it was.

    PLAIN_URL=http://localhost:4420 REST=http://localhost:8086/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... python test/e2e/profile.py

Defaults: the DSpace demo data admin account (see docs/authentication.md).
"""
import json
import os
import urllib.parse
import urllib.request

from playwright.sync_api import expect, sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4420")
REST = os.environ.get("REST", "http://localhost:8086/server")
USER = os.environ.get("PLAIN_USER", "dspacedemo+admin@gmail.com")
PASSWORD = os.environ.get("PLAIN_PASSWORD", "dsp" + "ace")  # DSpace demo data password
AGREEMENT = "dspace.agreements.end-user"


class Rest:
    """Reads (and, for the clean-up, patches) the account directly at DSpace."""

    def __init__(self):
        with urllib.request.urlopen(f"{REST}/api/security/csrf") as r:
            self.csrf = r.headers["DSPACE-XSRF-TOKEN"]
        body = f"user={urllib.parse.quote(USER)}&password={urllib.parse.quote(PASSWORD)}".encode()
        r = self._open("POST", "/api/authn/login", body, "application/x-www-form-urlencoded")
        self.token = r.headers["Authorization"]
        self.csrf = r.headers.get("DSPACE-XSRF-TOKEN") or self.csrf
        status = json.load(self._open("GET", "/api/authn/status"))
        self.uuid = status["_links"]["eperson"]["href"].rsplit("/", 1)[1]

    def _open(self, method, path, body=None, content_type=None):
        request = urllib.request.Request(f"{REST}{path}", data=body, method=method)
        request.add_header("Accept", "application/json")
        request.add_header("X-XSRF-TOKEN", self.csrf)
        request.add_header("Cookie", f"DSPACE-XSRF-COOKIE={self.csrf}")
        if getattr(self, "token", None):
            request.add_header("Authorization", self.token)
        if content_type:
            request.add_header("Content-Type", content_type)
        return urllib.request.urlopen(request)

    def metadata(self):
        return json.load(self._open("GET", f"/api/eperson/epersons/{self.uuid}"))["metadata"]

    def remove_agreement(self):
        values = self.metadata().get(AGREEMENT, [])
        ops = [{"op": "remove", "path": f"/metadata/{AGREEMENT}/{i}"} for i in reversed(range(len(values)))]
        if ops:
            self._open("PATCH", f"/api/eperson/epersons/{self.uuid}", json.dumps(ops).encode(),
                       "application/json-patch+json")


def first(metadata, field):
    values = metadata.get(field) or []
    return values[0]["value"] if values else ""


def main():
    rest = Rest()
    before = rest.metadata()
    # PLAIN_HAD_AGREEMENT=0: the account had none before an earlier, interrupted run
    had_agreement = first(before, AGREEMENT) == "true" and os.environ.get("PLAIN_HAD_AGREEMENT") != "0"
    name, phone = first(before, "eperson.firstname"), first(before, "eperson.phone")
    print("before:", {"firstname": name, "phone": phone, "agreement": had_agreement})
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.goto(f"{PLAIN}/login?next=/profile")
            page.locator("main").get_by_label("Email address").fill(USER)
            page.locator("main").get_by_label("Password").fill(PASSWORD)
            page.locator("main").get_by_role("button", name="Log in").click()
            if "/info/end-user-agreement" in page.url:
                print("accepting the end user agreement (removed again at the end)")
                page.get_by_label("I have read and I agree").check()
                page.locator(".eua-form").get_by_role("button", name="Save").click()
            expect(page.locator("h1")).to_have_text("Update Profile")

            # change: a phone number and the first name
            page.get_by_label("Contact Telephone").fill("+48 600 000 000")
            page.get_by_label("First Name").fill(name + " e2e")
            page.locator(".profile-form").get_by_role("button", name="Save").click()
            expect(page.locator(".flash-success")).to_contain_text("Profile saved")
            changed = rest.metadata()
            print("changed:", first(changed, "eperson.firstname"), first(changed, "eperson.phone"))
            assert first(changed, "eperson.phone") == "+48 600 000 000", changed
            assert first(changed, "eperson.firstname") == name + " e2e", changed
            expect(page.locator(".user-menu summary")).to_contain_text(name + " e2e")

            # revert
            page.get_by_label("Contact Telephone").fill(phone)
            page.get_by_label("First Name").fill(name)
            page.locator(".profile-form").get_by_role("button", name="Save").click()
            expect(page.locator(".flash-success")).to_be_visible()
            after = rest.metadata()
            assert first(after, "eperson.firstname") == name, after
            assert first(after, "eperson.phone") == phone, after

            # nothing changed -> warning, as in Angular
            page.locator(".profile-form").get_by_role("button", name="Save").click()
            expect(page.locator(".flash-warning")).to_contain_text("No changes")

            # admin sidebar (an administrator sees it) and the user menu
            expect(page.locator(".admin-sidebar")).to_be_visible()
            page.locator(".admin-sidebar summary", has_text="Edit").click()
            page.locator(".admin-sidebar").get_by_role("link", name="Community").last.click()
            expect(page.locator("h1")).to_have_text("Edit community")
            page.locator(".user-menu summary").click()
            expect(page.locator(".user-menu")).to_contain_text("Subscriptions")
            page.get_by_role("button", name="Log out").click()
            expect(page.locator(".login-menu summary")).to_be_visible()
            page.goto(f"{PLAIN}/profile")
            assert "/login" in page.url, page.url
            browser.close()
    finally:
        # logging out in DSpace invalidates every token of the account: log in again
        rest = Rest()
        if not had_agreement:
            rest.remove_agreement()
        final = rest.metadata()
        assert first(final, "eperson.firstname") == name and first(final, "eperson.phone") == phone, final
        assert (first(final, AGREEMENT) == "true") == had_agreement, final
    print("OK")


if __name__ == "__main__":
    main()
