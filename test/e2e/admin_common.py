"""Shared parts of the administration e2e scripts (test/e2e/admin_*.py).

Environment: PLAIN_URL (the frontend), REST (DSpace REST, for checks and
clean-up), PLAIN_USER / PLAIN_PASSWORD (an administrator account), SHOTS (a
directory for screenshots; empty: none). The scripts never log out: DSpace
logout ends every session of the account.
"""
import json
import os
import pathlib
import urllib.error
import urllib.parse
import urllib.request

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4434")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
USER = os.environ["PLAIN_USER"]
PASSWORD = os.environ["PLAIN_PASSWORD"]
SHOTS = os.environ.get("SHOTS", "")


class Rest:
    """DSpace REST as the same account (checks and clean-up)."""

    def __init__(self):
        with urllib.request.urlopen(f"{REST}/api/security/csrf") as r:
            self.csrf = r.headers["DSPACE-XSRF-TOKEN"]
        body = urllib.parse.urlencode({"user": USER, "password": PASSWORD}).encode()
        r = self.open("POST", "/api/authn/login", body, "application/x-www-form-urlencoded")
        self.token = r.headers["Authorization"]
        self.csrf = r.headers.get("DSPACE-XSRF-TOKEN") or self.csrf

    def open(self, method, path, body=None, content_type=None):
        request = urllib.request.Request(path if path.startswith("http") else f"{REST}{path}", data=body, method=method)
        request.add_header("Accept", "application/json")
        request.add_header("X-XSRF-TOKEN", self.csrf)
        request.add_header("Cookie", f"DSPACE-XSRF-COOKIE={self.csrf}")
        if getattr(self, "token", None):
            request.add_header("Authorization", self.token)
        if content_type:
            request.add_header("Content-Type", content_type)
        response = urllib.request.urlopen(request)
        self.csrf = response.headers.get("DSPACE-XSRF-TOKEN") or self.csrf
        return response

    def get(self, path):
        """JSON of a GET, or None for 404/204."""
        try:
            r = self.open("GET", path)
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            raise
        text = r.read()
        return json.loads(text) if text else None

    def post_json(self, path, data):
        return json.loads(self.open("POST", path, json.dumps(data).encode(), "application/json").read() or b"null")

    def delete(self, path):
        """DELETE what still exists (DSpace answers 500, not 404, for some gone objects)."""
        if self.get(path) is None:
            return
        try:
            self.open("DELETE", path)
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise

    def test_collection(self):
        """The collection of the community "plain tests: admin" (created when missing)."""
        found = self.get("/api/discover/search/objects?" + urllib.parse.urlencode(
            {"query": '"plain tests: admin"', "dsoType": "COMMUNITY"}))
        objects = found["_embedded"]["searchResult"]["_embedded"]["objects"]
        community = next((o["_embedded"]["indexableObject"] for o in objects
                          if o["_embedded"]["indexableObject"]["name"] == "plain tests: admin"), None)
        if not community:
            community = self.post_json("/api/core/communities", {
                "name": "plain tests: admin", "metadata": {"dc.title": [{"value": "plain tests: admin"}]}})
        collections = self.get(f"/api/core/communities/{community['uuid']}/collections")["_embedded"]["collections"]
        if collections:
            return collections[0]
        return self.post_json(f"/api/core/collections?parent={community['uuid']}", {
            "name": "plaintest admin collection", "metadata": {"dc.title": [{"value": "plaintest admin collection"}]}})


def login(page, next_path="/"):
    page.goto(f"{PLAIN}/login?next={urllib.parse.quote(next_path)}")
    page.locator("main").get_by_label("Email address").fill(USER)
    page.locator("main").get_by_label("Password").fill(PASSWORD)
    page.locator("main").get_by_role("button", name="Log in").click()
    page.wait_for_load_state()


def shoot(browser, path, name, storage_state, mobile=True):
    """Screenshots of one page: desktop light + dark, mobile light (SHOTS set)."""
    if not SHOTS:
        return
    out = pathlib.Path(SHOTS)
    out.mkdir(parents=True, exist_ok=True)
    variants = [("desktop-light", {"width": 1366, "height": 900}, "light"),
                ("desktop-dark", {"width": 1366, "height": 900}, "dark")]
    if mobile:
        variants.append(("mobile-light", {"width": 390, "height": 844}, "light"))
    for suffix, viewport, scheme in variants:
        context = browser.new_context(viewport=viewport, color_scheme=scheme, storage_state=storage_state)
        page = context.new_page()
        page.goto(f"{PLAIN}{path}")
        page.wait_for_load_state("networkidle")
        page.screenshot(path=str(out / f"{name}-{suffix}.png"), full_page=True)
        context.close()
