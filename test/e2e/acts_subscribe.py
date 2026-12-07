"""End-to-end check of e-mail notifications in the Follow menu (plugin
iplweb-follow; Playwright, Python), as a logged-in administrator.

In the community "plain tests: acts" (created when missing, left in place) a
collection is created; then in plain: log in -> collection page -> Follow ->
"E-mail me about new items" -> weekly + monthly -> saved (checked through the
REST API: the subscription Angular would create) -> menu says subscribed ->
"Change notifications" -> daily only (PUT) -> checked. Clean-up: the
subscription and the collection are deleted. Never logs out (that would end
every token of the account).

    set -a; . ~/Programowanie/plain-demo/agents.env; set +a
    cd ~/Programowanie/bpp && PLAIN_URL=http://localhost:4437 uv run python -I \\
        ~/Programowanie/dspace-plain-frontend-acts/test/e2e/acts_subscribe.py

The server must run with PLUGINS=…/iplweb-follow/index.mjs (END_USER_AGREEMENT=0,
or the account must have accepted it).
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request

from playwright.sync_api import expect, sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4437")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
USER = os.environ["AGENT_ACTS_EMAIL"]
PASSWORD = os.environ["AGENT_ACTS_PASSWORD"]
SHOTS = os.environ.get("SHOTS", "/tmp/claude-1000/s/701897751593/scratchpad/shots-acts")
COMMUNITY = "plain tests: acts"


class Rest:
    """DSpace REST as the test account (set-up, checks and clean-up)."""

    def __init__(self):
        with urllib.request.urlopen(f"{REST}/api/security/csrf") as r:
            self.csrf = r.headers["DSPACE-XSRF-TOKEN"]
        self.token = None
        body = f"user={urllib.parse.quote(USER)}&password={urllib.parse.quote(PASSWORD)}".encode()
        r = self.open("POST", "/api/authn/login", body, "application/x-www-form-urlencoded")
        self.token = r.headers["Authorization"]
        self.csrf = r.headers.get("DSPACE-XSRF-TOKEN") or self.csrf
        status = json.load(self.open("GET", "/api/authn/status"))
        self.uuid = status["_links"]["eperson"]["href"].rsplit("/", 1)[1]

    def open(self, method, path, body=None, content_type=None):
        request = urllib.request.Request(f"{REST}{path}", data=body, method=method)
        request.add_header("Accept", "application/json")
        request.add_header("X-XSRF-TOKEN", self.csrf)
        request.add_header("Cookie", f"DSPACE-XSRF-COOKIE={self.csrf}")
        if self.token:
            request.add_header("Authorization", self.token)
        if content_type:
            request.add_header("Content-Type", content_type)
        response = urllib.request.urlopen(request)
        self.csrf = response.headers.get("DSPACE-XSRF-TOKEN") or self.csrf
        return response

    def json(self, method, path, payload=None):
        body = json.dumps(payload).encode() if payload is not None else None
        r = self.open(method, path, body, "application/json" if body else None)
        text = r.read()
        return json.loads(text) if text else None

    def community(self):
        top = self.json("GET", "/api/core/communities/search/top?size=100")
        for c in top["_embedded"]["communities"]:
            if c["name"] == COMMUNITY:
                return c["uuid"]
        made = self.json("POST", "/api/core/communities", {"name": COMMUNITY, "metadata": {"dc.title": [{"value": COMMUNITY}]}})
        print("created community", made["uuid"])
        return made["uuid"]

    def subscriptions(self, dso):
        found = self.json("GET", f"/api/core/subscriptions/search/findByEPersonAndDso?resource={dso}&eperson_id={self.uuid}")
        return found.get("_embedded", {}).get("subscriptions", [])


def frequencies(subscription):
    return sorted(p["value"] for p in subscription["subscriptionParameterList"] if p["name"] == "frequency")


def main():
    rest = Rest()
    parent = rest.community()
    collection = rest.json("POST", f"/api/core/collections?parent={parent}",
                           {"name": "acts follow e2e", "metadata": {"dc.title": [{"value": "acts follow e2e"}]}})["uuid"]
    print("collection:", collection)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(f"{PLAIN}/collections/{collection}")
            follow = page.locator("details.iplweb-follow")
            follow.locator("summary").click()
            follow.get_by_role("link", name="Log in").click()
            page.locator("main").get_by_label("Email address").fill(USER)
            page.locator("main").get_by_label("Password").fill(PASSWORD)
            page.locator("main").get_by_role("button", name="Log in").click()
            assert page.url.endswith(f"/collections/{collection}"), page.url  # back to the page

            follow.locator("summary").click()
            expect(follow.locator(".iplweb-follow-admin")).to_contain_text("Cronicle")
            page.screenshot(path=os.path.join(SHOTS, "collection-follow-admin.png"))
            follow.get_by_role("link", name="E-mail me about new items").click()
            expect(page.locator("h1")).to_have_text("Subscriptions")
            page.get_by_label("Weekly").check()
            page.get_by_label("Monthly").check()
            page.screenshot(path=os.path.join(SHOTS, "follow-form.png"))
            page.get_by_role("button", name="Submit").click()
            expect(page.locator(".flash-success")).to_be_visible()
            assert page.url.endswith(f"/collections/{collection}"), page.url
            subs = rest.subscriptions(collection)
            assert len(subs) == 1 and subs[0]["subscriptionType"] == "content", subs
            assert frequencies(subs[0]) == ["M", "W"], subs

            follow.locator("summary").click()
            expect(follow).to_contain_text("You get e-mails about new items here.")
            follow.get_by_role("link", name="Change notifications").click()
            expect(page.get_by_label("Weekly")).to_be_checked()
            expect(page.locator("main")).to_contain_text("Subscriptions")
            page.get_by_label("Weekly").uncheck()
            page.get_by_label("Monthly").uncheck()
            page.get_by_role("button", name="Submit").click()
            expect(page.locator(".ui-errors")).to_be_visible()  # at least one frequency
            page.get_by_label("Daily").check()
            page.get_by_role("button", name="Submit").click()
            expect(page.locator(".flash-success")).to_be_visible()
            subs = rest.subscriptions(collection)
            assert len(subs) == 1 and frequencies(subs[0]) == ["D"], subs

            # the profile's subscription list (plugins/account) shows it
            page.goto(f"{PLAIN}/subscriptions")
            expect(page.locator("main")).to_contain_text("acts follow e2e")
            browser.close()
            assert not errors, errors
    finally:
        rest = Rest()
        for s in rest.subscriptions(collection):
            rest.open("DELETE", f"/api/core/subscriptions/{s['id']}")
        try:
            rest.open("DELETE", f"/api/core/collections/{collection}")
        except urllib.error.HTTPError as error:
            print("could not delete the collection:", error.code)
            raise
    print("OK")


if __name__ == "__main__":
    main()
