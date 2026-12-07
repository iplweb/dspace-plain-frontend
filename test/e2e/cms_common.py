"""Shared helpers of the CMS end-to-end scripts (cms_news.py, cms_site_texts.py).

The account comes from PLAIN_USER / PLAIN_PASSWORD, else from AGENT_CMS_EMAIL /
AGENT_CMS_PASSWORD in ~/Programowanie/plain-demo/agents.env. Run the server
with END_USER_AGREEMENT=0 (or with an account that accepted the agreement).
"""
import json
import os
import pathlib
import urllib.parse
import urllib.request

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4439")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
SHOTS = pathlib.Path(os.environ.get("SHOTS", "/tmp/claude-1000/s/701897751593/scratchpad/shots-cms"))


def account():
    user, password = os.environ.get("PLAIN_USER"), os.environ.get("PLAIN_PASSWORD")
    if user and password:
        return user, password
    values = {}
    env_file = pathlib.Path.home() / "Programowanie/plain-demo/agents.env"
    for line in env_file.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.removeprefix("export ").strip()] = value.strip().strip("'\"")
    return values["AGENT_CMS_EMAIL"], values["AGENT_CMS_PASSWORD"]


class Rest:
    """Reads and (for the clean-up) patches the Site object directly at DSpace."""

    def __init__(self):
        user, password = account()
        with urllib.request.urlopen(f"{REST}/api/security/csrf") as r:
            self.csrf = r.headers["DSPACE-XSRF-TOKEN"]
        body = urllib.parse.urlencode({"user": user, "password": password}).encode()
        r = self._open("POST", "/api/authn/login", body, "application/x-www-form-urlencoded")
        self.token = r.headers["Authorization"]
        self.csrf = r.headers.get("DSPACE-XSRF-TOKEN") or self.csrf

    def _open(self, method, path, body=None, content_type=None):
        request = urllib.request.Request(f"{REST}{path}", data=body, method=method)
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

    def site(self):
        sites = json.load(self._open("GET", "/api/core/sites?projection=allLanguages"))
        return sites["_embedded"]["sites"][0]

    def values(self, field):
        """[(value, language)] of a Site field, in order."""
        return [(v["value"], v.get("language")) for v in self.site()["metadata"].get(field, [])]

    def restore(self, field, values):
        """Puts the field back as it was (remove + add, as the editors do)."""
        site = self.site()
        ops = [{"op": "remove", "path": f"/metadata/{field}"}] if site["metadata"].get(field) else []
        ops += [{"op": "add", "path": f"/metadata/{field}/-", "value": {"value": v, "language": lang}}
                for v, lang in values]
        if ops:
            self._open("PATCH", f"/api/core/sites/{site['uuid']}", json.dumps(ops).encode(),
                       "application/json-patch+json")


def login(page):
    user, password = account()
    page.goto(f"{PLAIN}/login?next=/")
    page.locator("main input[name=email]").fill(user)
    page.locator("main input[name=password]").fill(password)
    page.locator("main form button[type=submit]").first.click()
    page.wait_for_load_state()
    assert "/info/end-user-agreement" not in page.url, \
        "the account has not accepted the end user agreement: run the server with END_USER_AGREEMENT=0"


def shot(page, name, *, dark=False, full=True):
    SHOTS.mkdir(parents=True, exist_ok=True)
    if dark:
        page.evaluate("document.documentElement.dataset.scheme = 'dark'")
    page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=full)
    if dark:
        page.evaluate("delete document.documentElement.dataset.scheme")
