"""End-to-end check of the quick search (plugins/iplweb-quick-search), Playwright.

Anonymous, desktop: "/" goes to the header field; the hint; typing shows the
groups; arrows, Tab between groups, Esc; Enter without a selection opens the
search page; recent searches (choose, clear); a click on an author opens the
filtered search. Polish texts. Without JavaScript the field is a plain form.
Logged in (own account, own community "plain tests: qs"): a collection that
anonymous visitors may not read is found only after login. The collection is
deleted at the end; the community stays (shared database rules).

    cd ~/Programowanie/bpp && PLAIN_URL=http://localhost:4438 REST=http://127.0.0.1:8089/server \\
      PLAIN_USER=... PLAIN_PASSWORD=... uv run python -I <path>/test/e2e/qs_quick_search.py

The dev server must run with PLUGINS=./plugins/iplweb-quick-search/index.mjs and
END_USER_AGREEMENT=0 (or an account that has accepted the agreement).
Screenshots go to SHOTS (default: no screenshots).
"""
import json
import os
import subprocess
import urllib.error
import urllib.parse
import urllib.request

from playwright.sync_api import expect, sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4438")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
USER = os.environ["PLAIN_USER"]
PASSWORD = os.environ["PLAIN_PASSWORD"]
SHOTS = os.environ.get("SHOTS", "")
COMMUNITY = "plain tests: qs"
SECRET = "Zxqvy hidden collection"  # a word no demo object has


class Rest:
    """Admin REST client for the fixture (own community and collection)."""

    def __init__(self):
        with urllib.request.urlopen(f"{REST}/api/security/csrf") as r:
            self.csrf = r.headers["DSPACE-XSRF-TOKEN"]
        body = urllib.parse.urlencode({"user": USER, "password": PASSWORD}).encode()
        r = self.open("POST", "/api/authn/login", body, "application/x-www-form-urlencoded")
        self.token = r.headers["Authorization"]

    def open(self, method, path, body=None, content_type=None):
        request = urllib.request.Request(f"{REST}{path}", data=body, method=method)
        request.add_header("Accept", "application/json")
        request.add_header("X-XSRF-TOKEN", self.csrf)
        request.add_header("Cookie", f"DSPACE-XSRF-COOKIE={self.csrf}")
        if getattr(self, "token", None):
            request.add_header("Authorization", self.token)
        if content_type:
            request.add_header("Content-Type", content_type)
        r = urllib.request.urlopen(request)
        self.csrf = r.headers.get("DSPACE-XSRF-TOKEN") or self.csrf
        return r

    def json(self, method, path, payload=None):
        body = json.dumps(payload).encode() if payload is not None else None
        r = self.open(method, path, body, "application/json" if body else None)
        text = r.read()
        return json.loads(text) if text else None

    def community(self):
        q = urllib.parse.quote(f'"{COMMUNITY}"')
        found = self.json("GET", f"/api/discover/search/objects?query={q}&dsoType=COMMUNITY")
        for o in found["_embedded"]["searchResult"]["_embedded"]["objects"]:
            dso = o["_embedded"]["indexableObject"]
            if dso["name"] == COMMUNITY:
                return dso["uuid"]
        return self.json("POST", "/api/core/communities", {
            "name": COMMUNITY, "metadata": {"dc.title": [{"value": COMMUNITY}]}})["uuid"]

    def hidden_collection(self, community):
        coll = self.json("POST", f"/api/core/collections?parent={community}", {
            "name": SECRET, "metadata": {"dc.title": [{"value": SECRET}]}})["uuid"]
        policies = self.json("GET", f"/api/authz/resourcepolicies/search/resource?uuid={coll}&embed=group")
        for p in policies["_embedded"]["resourcepolicies"]:
            group = p.get("_embedded", {}).get("group") or {}
            if p["action"] == "READ" and group.get("name") == "Anonymous":
                self.open("DELETE", f"/api/authz/resourcepolicies/{p['id']}")
        return coll

    def delete_collection(self, uuid):
        self.open("DELETE", f"/api/core/collections/{uuid}")


def anonymous_finds(query):
    url = f"{PLAIN}/_iplweb/quick-search?format=json&q={urllib.parse.quote(query)}"
    with urllib.request.urlopen(url) as r:
        data = json.load(r)
    return [r["title"] for g in data["groups"] for r in g["results"]]


def shot(page, name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        page.screenshot(path=os.path.join(SHOTS, f"{name}.png"))


def anonymous(browser):
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.goto(f"{PLAIN}/")
    page.evaluate("localStorage.removeItem('dsIplwebQuickSearchRecent')")
    field = page.locator("form[data-qs] input[name=query]")
    panel = page.locator(".qs-panel")

    # "/" outside a text field goes to the search field; empty field: the hint
    page.locator("body").press("/")
    expect(field).to_be_focused()
    expect(field).to_have_value("")
    expect(panel).to_contain_text("Type at least 2 characters")
    expect(field).to_have_attribute("role", "combobox")
    expect(field).to_have_attribute("aria-expanded", "true")

    # typing: grouped results after the debounce
    field.type("smi")
    expect(page.locator("#qs-g-authors")).to_have_text("Authors")
    expect(page.locator("#qs-g-items")).to_have_text("Items")
    expect(panel.locator(".qs-opt", has_text="Smith, Ivan")).to_be_visible()
    expect(page.locator(".qs-live")).to_have_text("15 results")
    expect(panel.locator("#qs-all")).to_contain_text("Show all results for “smi”")
    shot(page, "desktop-light-en")

    # keyboard: arrows, Tab to the next group, Shift+Tab back, Esc
    field.press("ArrowDown")
    expect(field).to_have_attribute("aria-activedescendant", "qs-items-0")
    expect(page.locator("#qs-items-0")).to_have_attribute("aria-selected", "true")
    field.press("Tab")
    expect(field).to_have_attribute("aria-activedescendant", "qs-authors-0")
    expect(field).to_be_focused()
    field.press("Tab")
    expect(field).to_have_attribute("aria-activedescendant", "qs-all")
    field.press("Shift+Tab")
    expect(field).to_have_attribute("aria-activedescendant", "qs-authors-0")
    field.press("ArrowUp")
    expect(field).to_have_attribute("aria-activedescendant", "qs-items-9")
    field.press("Escape")
    expect(panel).to_be_hidden()
    expect(field).to_have_attribute("aria-expanded", "false")

    # Enter with nothing selected: the search page
    field.press("Enter")
    page.wait_for_url("**/search?query=smi")

    # recent searches: on focus with an empty field; choosing one searches it
    field = page.locator("form[data-qs] input[name=query]")
    panel = page.locator(".qs-panel")
    field.fill("")
    field.focus()
    expect(page.locator("#qs-g-recent")).to_have_text("Recent searches")
    expect(page.locator("#qs-recent-0")).to_have_text("smi")
    field.press("ArrowDown")
    field.press("Enter")
    expect(field).to_have_value("smi")
    expect(panel.locator(".qs-opt", has_text="Smith, Ivan")).to_be_visible()

    # a click on an author name: the search filtered to that author
    panel.locator(".qs-opt", has_text="Smith, Ivan").click()
    page.wait_for_url("**/search?f.author=Smith%2C+Ivan%2Cequals")
    expect(page.locator("article.card")).to_have_count(1)

    # nothing found; the mouse selects
    field = page.locator("form[data-qs] input[name=query]")
    field.fill("qqqqzzzz")
    expect(page.locator(".qs-msg")).to_have_text("Nothing found for “qqqqzzzz”.")
    page.locator("#qs-all").hover()
    expect(page.locator("#qs-all")).to_have_class("qs-opt qs-all active")

    # clearing the recent searches
    field.fill("")
    expect(page.locator("#qs-recent-0")).to_be_visible()
    page.locator(".qs-clear").click()
    expect(page.locator(".qs-panel")).to_contain_text("Type at least 2 characters")
    assert page.evaluate("localStorage.getItem('dsIplwebQuickSearchRecent')") is None

    # a click outside closes the panel
    page.locator("main").click()
    expect(page.locator(".qs-panel")).to_be_hidden()
    page.close()


def polish_dark_and_mobile(browser):
    for name, viewport, scheme in (("desktop-dark-pl", {"width": 1280, "height": 900}, "dark"),
                                   ("mobile-light-pl", {"width": 390, "height": 844}, "light"),
                                   ("mobile-dark-pl", {"width": 390, "height": 844}, "dark")):
        context = browser.new_context(viewport=viewport, color_scheme=scheme, has_touch=viewport["width"] < 500)
        context.add_cookies([{"name": "plain_lang", "value": "pl", "url": PLAIN}])
        page = context.new_page()
        page.goto(f"{PLAIN}/")
        field = page.locator("form[data-qs] input[name=query]")
        expect(field).to_have_attribute("placeholder", "Szukaj tytułów, autorów, kolekcji…")
        field.click()
        field.type("ma")
        expect(page.locator("#qs-g-items")).to_have_text("Publikacje")
        expect(page.locator("#qs-g-subjects")).to_have_text("Tematy")
        expect(page.locator("#qs-all")).to_contain_text("Pokaż wszystkie wyniki dla „ma”")
        box = page.locator(".qs-panel").bounding_box()
        assert box["x"] >= 0 and box["x"] + box["width"] <= viewport["width"] + 1, box
        shot(page, name)
        context.close()


def without_javascript(browser):
    context = browser.new_context(java_script_enabled=False)
    page = context.new_page()
    page.goto(f"{PLAIN}/")
    field = page.locator("form[data-qs] input[name=query]")
    assert field.get_attribute("role") is None
    field.fill("mastodon")
    field.press("Enter")
    page.wait_for_url("**/search?query=mastodon")
    expect(page.locator("article.card").first).to_contain_text("Mastodon")
    context.close()


def logged_in(browser, rest):
    community = rest.community()
    coll = rest.hidden_collection(community)
    try:
        # discovery keeps the read rights of an object in the index: refresh it
        subprocess.run(["docker", "exec", "plain-demo-backend-1", "/dspace/bin/dspace", "index-discovery", "-i", coll],
                       check=True, capture_output=True)
        assert SECRET not in anonymous_finds("zxqvy"), "anonymous visitors must not find it"
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.goto(f"{PLAIN}/login")
        form = page.locator("main form[action='/login']")
        form.locator("input[name=email]").fill(USER)
        form.locator("input[name=password]").fill(PASSWORD)
        form.locator("button[type=submit]").click()
        page.wait_for_load_state()
        field = page.locator("form[data-qs] input[name=query]")
        field.click()
        with page.expect_response(lambda r: "/_iplweb/quick-search" in r.url and "zxqvy" in r.url) as answer:
            field.type("zxqvy")
        assert answer.value.headers["x-quick-search-cache"] == "private"
        expect(page.locator("#qs-g-containers")).to_have_text("Communities and collections")
        option = page.locator(".qs-opt", has_text=SECRET)
        expect(option).to_have_attribute("href", f"/collections/{coll}")
        # no logout: DSpace would end every token of the account, also the one
        # the clean-up below needs; the session ends with the dev server
        page.close()
    finally:
        rest.delete_collection(coll)


def main():
    rest = Rest()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            anonymous(browser)
            polish_dark_and_mobile(browser)
            without_javascript(browser)
            logged_in(browser, rest)
        finally:
            browser.close()
    print("quick search e2e: ok")


if __name__ == "__main__":
    main()
