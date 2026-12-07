"""End-to-end check of the appearance designer (/admin/appearance) against a
real DSpace, with JavaScript and without:

ready-made set -> the preview frame restyled in place -> undo/redo -> a colour
of the other mode -> home sections -> publish with a note (Site field
dspace.cms.theme and the history on the Administrator group, checked through
REST) -> anonymous visitors see it -> history restore -> imitate a site
(a public page, and a refused private address) -> export -> the same edits
without JavaScript -> discard.

It writes the Site's dspace.cms.theme and the Administrator group's
dspace.cms.theme-history; both are read first and put back exactly as they
were at the end (also when a check fails). If the account had to accept the
end user agreement, the acceptance is removed again.

    PLAIN_URL=http://localhost:4436 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... python test/e2e/look_designer.py

The account must be a site administrator.
"""
import json
import os
import urllib.parse
import urllib.request

from playwright.sync_api import expect, sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4436")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
USER = os.environ["PLAIN_USER"]
PASSWORD = os.environ["PLAIN_PASSWORD"]
THEME = "dspace.cms.theme"
HISTORY = "dspace.cms.theme-history"
AGREEMENT = "dspace.agreements.end-user"
IMITATE_URL = os.environ.get("IMITATE_URL", "https://example.org/")


class Rest:
    """The account's REST session: reads and puts back the Site and the Administrator group."""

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
        response = urllib.request.urlopen(request)
        self.csrf = response.headers.get("DSPACE-XSRF-TOKEN") or self.csrf
        return response

    def get(self, path):
        return json.load(self._open("GET", path))

    def patch(self, path, ops):
        self._open("PATCH", path, json.dumps(ops).encode(), "application/json-patch+json")

    def site(self):
        return self.get("/api/core/sites")["_embedded"]["sites"][0]

    def group(self):
        groups = self.get("/api/eperson/groups/search/byMetadata?query=Administrator&size=20")["_embedded"]["groups"]
        return next(g for g in groups if g["name"] == "Administrator")

    @staticmethod
    def values(dso, field):
        return [v["value"] for v in dso["metadata"].get(field, [])]

    def put_back(self, path, dso, field, values):
        """The field exactly as it was: remove what is there, add the old values in order."""
        ops = [{"op": "remove", "path": f"/metadata/{field}"}] if dso["metadata"].get(field) else []
        ops += [{"op": "add", "path": f"/metadata/{field}/-", "value": {"value": v, "language": None}} for v in values]
        if ops:
            self.patch(path, ops)

    def eperson(self):
        return self.get(f"/api/eperson/epersons/{self.uuid}")["metadata"]

    def remove_agreement(self):
        values = self.eperson().get(AGREEMENT, [])
        ops = [{"op": "remove", "path": f"/metadata/{AGREEMENT}/{i}"} for i in reversed(range(len(values)))]
        if ops:
            self.patch(f"/api/eperson/epersons/{self.uuid}", ops)


def frame_attr(page, name):
    return page.frame(name="apd-frame").evaluate(f"document.documentElement.getAttribute('{name}')")


def frame_var(page, name):
    return page.frame(name="apd-frame").evaluate(
        f"getComputedStyle(document.documentElement).getPropertyValue('{name}').trim()")


def step(page, name):
    page.locator(".apd-rail-item", has_text=name).click()
    page.wait_for_load_state("networkidle")
    page.wait_for_function("document.querySelector('.apd-frame')?.contentDocument?.readyState === 'complete'")


def log_in(page):
    page.goto(f"{PLAIN}/login?next=/admin/appearance")
    page.locator("main").get_by_label("Email address").fill(USER)
    page.locator("main").get_by_label("Password").fill(PASSWORD)
    page.locator("main").get_by_role("button", name="Log in").click()
    page.wait_for_load_state("networkidle")
    if "/info/end-user-agreement" in page.url:
        print("accepting the end user agreement (removed again at the end)")
        page.get_by_label("I have read and I agree").check()
        page.locator(".eua-form").get_by_role("button", name="Save").click()
        page.goto(f"{PLAIN}/admin/appearance")
    expect(page.locator("#apd-form")).to_be_visible()


def with_js(page, rest, original):
    page.goto(f"{PLAIN}/admin/appearance")
    page.wait_for_load_state("networkidle")
    shown = frame_attr(page, "data-ap")
    print("published:", shown)

    # a ready-made set: the frame is restyled without reloading
    page.frame(name="apd-frame").evaluate("window.__notReloaded = true")
    target = "library" if shown != "library" else "night"
    page.locator(f"button[value='preset:{target}']").click()
    expect(page.locator(".apd-badge-draft")).to_be_visible()
    page.wait_for_function(f"document.querySelector('.apd-frame').contentDocument.documentElement.getAttribute('data-ap') === '{target}'")
    assert page.frame(name="apd-frame").evaluate("window.__notReloaded") is True, "the frame was reloaded"
    page.locator("button[value='undo']").click()
    page.wait_for_function(f"document.querySelector('.apd-frame').contentDocument.documentElement.getAttribute('data-ap') === '{shown}'")
    page.locator("button[value='redo']").click()
    page.wait_for_function(f"document.querySelector('.apd-frame').contentDocument.documentElement.getAttribute('data-ap') === '{target}'")

    # a colour of the other mode, previewed in that mode
    step(page, "Colour scheme")
    mode = page.frame(name="apd-frame").evaluate("document.documentElement.getAttribute('data-ap-scheme')")
    other = "dark" if mode != "dark" else "light"
    page.locator(f".apd-scheme button[value='preview-mode:{other}']").click()
    page.wait_for_function(f"document.querySelector('.apd-frame').contentDocument.documentElement.getAttribute('data-scheme') === '{other}'")
    page.locator("input[name='ct.link']").fill("#ff00aa")
    page.locator("input[name='ct.link']").press("Tab")
    page.wait_for_function("getComputedStyle(document.querySelector('.apd-frame').contentDocument.documentElement).getPropertyValue('--link').trim() === '#ff00aa'")
    expect(page.locator(".apd-color button[value='reset-color:link']")).to_be_visible()

    # home page sections
    step(page, "Home page")
    page.locator("#apd-sec-communities").uncheck()
    page.wait_for_function("getComputedStyle(document.querySelector('.apd-frame').contentDocument.querySelector('.top-communities')).display === 'none'")

    # publish with a note
    page.locator(".apd-publish > summary").click()
    page.locator("input[name='publishNote']").fill("e2e look")
    page.locator("button[value='publish']").click()
    expect(page.locator(".apd-alert--success")).to_be_visible()
    expect(page.locator(".apd-badge-live")).to_be_visible()
    site = rest.site()
    theme = json.loads(Rest.values(site, THEME)[0])
    assert theme["preset"] == target and theme["meta"]["note"] == "e2e look", theme["meta"]
    assert theme["meta"]["savedBy"] == USER
    assert theme["scheme"]["alternate"]["link"] == "#ff00aa"
    assert "communities" not in theme["home"]["order"]
    history = Rest.values(rest.group(), HISTORY)
    if original["theme"]:
        assert history[0] == original["theme"][0], "the previous version is first in the history"
    print("published", target, "history:", len(history))

    # anonymous visitors see it
    anonymous = page.context.browser.new_page(bypass_csp=True)
    anonymous.goto(f"{PLAIN}/")
    assert anonymous.evaluate("document.documentElement.getAttribute('data-ap')") == target
    assert anonymous.locator(".top-communities").evaluate("e => getComputedStyle(e).display") == "none"
    anonymous.close()

    # history: the previous version back into the editor
    step(page, "History")
    if original["theme"]:
        page.locator("button[value='restore:0']").click()
        page.wait_for_function(f"document.querySelector('.apd-frame').contentDocument.documentElement.getAttribute('data-ap') === '{shown}'")

    # imitate a site: a private address is refused, a public page gives a proposal
    step(page, "Imitate")
    page.locator("input[name='imitateUrl']").fill("http://192.168.0.1/")
    page.locator("button[value='imitate']").click()
    expect(page.locator(".apd-panel .apd-alert")).to_contain_text("not a public address")
    page.locator("input[name='imitateUrl']").fill(IMITATE_URL)
    page.locator("button[value='imitate']").click()
    expect(page.locator(".apd-imitate-result")).to_be_visible(timeout=30000)
    page.locator("button[value='imitate-apply:colors']").click()
    expect(page.locator(".apd-badge-draft")).to_be_visible()

    # export
    step(page, "History")
    with page.expect_download() as download:
        page.locator("a[href='/admin/appearance/export']").click()
    exported = json.loads(open(download.value.path()).read())
    assert exported["version"] == 1, exported
    page.locator("button[value='discard']").click()
    expect(page.locator(".apd-badge-live")).to_be_visible()


def without_js(browser):
    context = browser.new_context(java_script_enabled=False, viewport={"width": 1280, "height": 900}, bypass_csp=True)
    page = context.new_page()
    log_in(page)
    page.goto(f"{PLAIN}/admin/appearance?step=layout")
    page.locator("button[value='layout:sidebar']").click()
    page.wait_for_load_state("networkidle")
    assert "/admin/appearance" in page.url, page.url
    expect(page.locator(".apd-badge-draft")).to_be_visible()
    assert frame_attr(page, "data-ap-header") == "side"
    page.goto(f"{PLAIN}/admin/appearance?step=header")
    page.locator("input[name='header.accentBar']").uncheck()
    page.locator(".apd-apply button").click()
    page.wait_for_load_state("networkidle")
    assert frame_var(page, "--ap-accent-bar") == "0px"
    page.locator("button[value='discard']").click()
    expect(page.locator(".apd-badge-live")).to_be_visible()
    context.close()


def csp_check(browser):
    """With the Content-Security-Policy in force: the designer, its frame and a change work, nothing is refused."""
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    refused = []
    page.on("console", lambda m: refused.append(m.text) if "Content Security Policy" in m.text else None)
    log_in(page)
    page.wait_for_load_state("networkidle")
    page.locator("button[value='preset:night']").click()
    expect(page.locator(".apd-badge-draft")).to_be_visible()
    expect(page.frame_locator("iframe[name=apd-frame]").locator("html[data-ap='night']")).to_have_count(1)
    page.locator("button[value='discard']").click()
    expect(page.locator(".apd-badge-live")).to_be_visible()
    page.goto(f"{PLAIN}/")
    page.wait_for_load_state("networkidle")
    assert not refused, refused
    page.close()


def main():
    rest = Rest()
    had_agreement = (rest.eperson().get(AGREEMENT) or [{}])[0].get("value") == "true" \
        and os.environ.get("PLAIN_HAD_AGREEMENT") != "0"
    site, group = rest.site(), rest.group()
    original = {"theme": Rest.values(site, THEME), "history": Rest.values(group, HISTORY)}
    print("before: theme", "set" if original["theme"] else "none", "history", len(original["history"]))
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            csp_check(browser)
            # the checks below evaluate strings in the page, which the CSP rightly forbids
            page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
            log_in(page)
            with_js(page, rest, original)
            without_js(browser)
            browser.close()
    finally:
        rest = Rest()
        site, group = rest.site(), rest.group()
        rest.put_back(f"/api/core/sites/{site['uuid']}", site, THEME, original["theme"])
        rest.put_back(f"/api/eperson/groups/{group['id']}", group, HISTORY, original["history"])
        if not had_agreement:
            rest.remove_agreement()
        assert Rest.values(rest.site(), THEME) == original["theme"]
        assert Rest.values(rest.group(), HISTORY) == original["history"]
        print("put back: theme and history as before")
    print("OK")


if __name__ == "__main__":
    main()
