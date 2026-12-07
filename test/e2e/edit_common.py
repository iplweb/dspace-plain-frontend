"""Shared parts of the edit e2e scripts: the account, logging in through the
page (accepting the end user agreement if asked) and a small REST client for
checking what the pages changed."""
import json
import os
import urllib.error
import urllib.parse
import urllib.request

from playwright.sync_api import expect

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4433")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
AGREEMENT = "dspace.agreements.end-user"


def _agent_account():
    path = os.path.expanduser("~/Programowanie/plain-demo/agents.env")
    values = {}
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            if "=" in line and not line.lstrip().startswith("#"):
                key, value = line.strip().split("=", 1)
                values[key.removeprefix("export ").strip()] = value.strip().strip("'\"")
    return values.get("AGENT_EDIT_EMAIL"), values.get("AGENT_EDIT_PASSWORD")


USER = os.environ.get("PLAIN_USER") or _agent_account()[0]
PASSWORD = os.environ.get("PLAIN_PASSWORD") or _agent_account()[1]


def login(page, next_path="/"):
    """Logs in through the login form; returns True if it accepted the agreement."""
    page.goto(f"{PLAIN}/login?next={urllib.parse.quote(next_path)}")
    page.locator("main").get_by_label("Email address").fill(USER)
    page.locator("main").get_by_label("Password").fill(PASSWORD)
    page.locator("main").get_by_role("button", name="Log in").click()
    accepted = "/info/end-user-agreement" in page.url
    if accepted:
        page.get_by_label("I have read and I agree").check()
        page.locator(".eua-form").get_by_role("button", name="Save").click()
        page.goto(f"{PLAIN}{next_path}")
    expect(page.locator(".user-menu summary")).to_be_visible()
    return accepted


class Rest:
    """DSpace REST as the same account (a token of its own; never logs out)."""

    def __init__(self):
        with urllib.request.urlopen(f"{REST}/api/security/csrf") as r:
            self.csrf = r.headers["DSPACE-XSRF-TOKEN"]
        form = urllib.parse.urlencode({"user": USER, "password": PASSWORD}).encode()
        r = self._call("POST", "/api/authn/login", form, "application/x-www-form-urlencoded")
        self.token = r.headers["Authorization"]
        self.csrf = r.headers.get("DSPACE-XSRF-TOKEN") or self.csrf

    def _call(self, method, path, body=None, content_type=None):
        request = urllib.request.Request(path if path.startswith("http") else f"{REST}{path}", data=body, method=method)
        request.add_header("X-XSRF-TOKEN", self.csrf)
        request.add_header("Cookie", f"DSPACE-XSRF-COOKIE={self.csrf}")
        if getattr(self, "token", None):
            request.add_header("Authorization", self.token)
        if content_type:
            request.add_header("Content-Type", content_type)
        return urllib.request.urlopen(request)

    def get(self, path):
        with self._call("GET", path) as r:
            return json.load(r) if r.status != 204 else None

    def list(self, path, name):
        return (self.get(path) or {}).get("_embedded", {}).get(name, [])

    def status(self, path):
        try:
            with self._call("GET", path) as r:
                return r.status
        except urllib.error.HTTPError as error:
            return error.code

    def delete(self, path):
        """DELETE; a 404 means it is already gone."""
        try:
            self._call("DELETE", path).close()
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise

    def patch(self, path, ops):
        self._call("PATCH", path, json.dumps(ops).encode(), "application/json-patch+json").close()

    def remove_agreement(self):
        status = self.get("/api/authn/status")
        uuid = status["_links"]["eperson"]["href"].rsplit("/", 1)[1]
        values = self.get(f"/api/eperson/epersons/{uuid}")["metadata"].get(AGREEMENT, [])
        ops = [{"op": "remove", "path": f"/metadata/{AGREEMENT}/{i}"} for i in reversed(range(len(values)))]
        if ops:
            self.patch(f"/api/eperson/epersons/{uuid}", ops)
