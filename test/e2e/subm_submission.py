"""End-to-end check of the submission (Playwright, Python).

In the test community (SUBM_COMMUNITY) the script creates through REST:
  - "e2e simple"       a collection with the default (traditional) form,
  - "e2e publications" a Publication collection (form with relation fields),
  - "e2e people"       a Person collection with one person to relate to.
Then, in the browser:
  1. simple: MyDSpace "New submission" -> entity type -> collection -> describe (name, title,
     date, type) -> upload a file (multipart) -> file editor: embargo ->
     accept the license -> deposit; checked through REST (archived item,
     metadata, the file and its embargo policy).
  2. complex: Publication -> the author lookup relates the person -> title,
     date -> no file (deposit is refused: the upload is mandatory),
     then save for later (back to MyDSpace), open it again and discard.
Everything created is deleted at the end (the collections with their items).

    PLAIN_URL=http://localhost:4431 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... SUBM_COMMUNITY=<uuid> python test/e2e/subm_submission.py
"""
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

from playwright.sync_api import expect, sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4431")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
USER = os.environ["PLAIN_USER"]
PASSWORD = os.environ["PLAIN_PASSWORD"]
COMMUNITY = os.environ["SUBM_COMMUNITY"]
SHOTS = os.environ.get("SHOTS")  # a directory for screenshots, optional
STAMP = time.strftime("%H%M%S")


class Rest:
    def __init__(self):
        with urllib.request.urlopen(f"{REST}/api/security/csrf") as r:
            self.csrf = r.headers["DSPACE-XSRF-TOKEN"]
        self.token = None
        body = f"user={urllib.parse.quote(USER)}&password={urllib.parse.quote(PASSWORD)}".encode()
        r = self.open("POST", "/api/authn/login", body, "application/x-www-form-urlencoded")
        self.token = r.headers["Authorization"]
        self.csrf = r.headers.get("DSPACE-XSRF-TOKEN") or self.csrf

    def open(self, method, path, body=None, content_type=None):
        request = urllib.request.Request(f"{REST}{path}", data=body, method=method)
        request.add_header("Accept", "application/json")
        request.add_header("X-XSRF-TOKEN", self.csrf)
        request.add_header("Cookie", f"DSPACE-XSRF-COOKIE={self.csrf}")
        if self.token:
            request.add_header("Authorization", self.token)
        if content_type:
            request.add_header("Content-Type", content_type)
        r = urllib.request.urlopen(request)
        self.csrf = r.headers.get("DSPACE-XSRF-TOKEN") or self.csrf
        return r

    def get(self, path):
        return json.load(self.open("GET", path))

    def status(self, path):
        try:
            return self.open("GET", path).status
        except urllib.error.HTTPError as e:
            return e.code

    def post_json(self, path, data):
        return json.load(self.open("POST", path, json.dumps(data).encode(), "application/json"))

    def delete(self, path):
        try:
            self.open("DELETE", path)
        except urllib.error.HTTPError as e:
            if e.code != 404:  # already gone
                raise

    def collection(self, name, entity=None):
        metadata = {"dc.title": [{"value": name}]}
        if entity:
            metadata["dspace.entity.type"] = [{"value": entity}]
        return self.post_json(f"/api/core/collections?parent={COMMUNITY}", {"name": name, "metadata": metadata})["uuid"]


def first(metadata, field):
    values = metadata.get(field) or []
    return values[0]["value"] if values else ""


def shot(page, name):
    if SHOTS:
        page.screenshot(path=os.path.join(SHOTS, f"e2e-{name}.png"), full_page=True)


def login(page):
    page.goto(f"{PLAIN}/login?next=/mydspace")
    page.locator("main").get_by_label("Email address").fill(USER)
    page.locator("main").get_by_label("Password").fill(PASSWORD)
    page.locator("main").get_by_role("button", name="Log in").click()
    if "/info/end-user-agreement" in page.url:
        page.get_by_label("I have read and I agree").check()
        page.locator(".eua-form").get_by_role("button", name="Save").click()
    page.wait_for_url("**/mydspace**")


def start_submission(page, entity_label, collection_name):
    """MyDSpace (plugins/mydspace): New submission -> entity type -> collection -> /submit -> Start."""
    page.goto(f"{PLAIN}/mydspace")
    page.get_by_role("link", name="New submission").click()
    choice = page.locator("main .ui-select-list").get_by_role("link", name=entity_label, exact=True)
    if choice.count():
        choice.click()
    search = page.locator("main input[type=search]").last
    search.fill(collection_name)
    search.press("Enter")
    page.get_by_role("link", name=collection_name).click()
    # /submit asks first: opening the address creates nothing (a link from another site)
    page.get_by_role("button", name="Start the submission").click()
    expect(page.locator(".subm-collection")).to_contain_text(collection_name)
    return int(page.url.split("/workspaceitems/")[1].split("/")[0])


def simple(page, rest, collection):
    name = f"e2e simple {STAMP}"
    ws = start_submission(page, "Item", name)
    item_uuid = rest.get(f"/api/submission/workspaceitems/{ws}/item")["uuid"]
    print("workspace item", ws, "item", item_uuid)
    shot(page, "simple-new")
    s = "traditionalpageone"
    page.locator(f"input[name='m.{s}.dc.contributor.author.v']").first.fill("Tester, Eve")
    page.locator(f"input[name='m.{s}.dc.title.v']").fill(f"E2E submission {STAMP}")
    page.locator(f"input[name='m.{s}.dc.date.issued.y']").fill("2026")
    page.locator(f"input[name='m.{s}.dc.date.issued.mo']").fill("12")
    page.locator(f"select[name='m.{s}.dc.type.v']").first.select_option(label="Article")
    page.get_by_role("button", name="Save", exact=True).last.click()
    expect(page.locator(".flash-success")).to_contain_text("saved")

    # the file: chosen -> uploaded at once (submission.js clicks Upload)
    with page.expect_navigation():
        page.locator("input[type=file][name=file]").set_input_files(
            files=[{"name": "e2e.txt", "mimeType": "text/plain", "buffer": b"plain e2e file\n"}])
    expect(page.locator(".subm-files")).to_contain_text("e2e.txt")

    # the file editor: an embargo
    page.locator(".subm-files").get_by_role("button", name="Edit bitstream").click()
    expect(page.locator("h1")).to_have_text("Edit bitstream")
    page.locator("select[name='ac.name']").first.select_option("embargo")
    page.locator("input[name='ac.start']").first.fill("2027-01-01")
    shot(page, "simple-file-edit")
    page.get_by_role("button", name="Save metadata").click()
    expect(page.locator(".subm-files")).to_contain_text("Embargo until 2027-01-01")

    page.get_by_label("I confirm the license above").check()
    shot(page, "simple-before-deposit")
    page.get_by_role("button", name="Deposit").click()
    expect(page.locator(".flash-success")).to_contain_text("deposited")

    # REST: archived, metadata, file with the embargo
    item = rest.get(f"/api/core/items/{item_uuid}")
    assert item["inArchive"], item
    md = item["metadata"]
    assert first(md, "dc.title") == f"E2E submission {STAMP}", md
    assert first(md, "dc.contributor.author") == "Tester, Eve", md
    assert first(md, "dc.date.issued") == "2026-12", md
    assert first(md, "dc.type") == "Article", md
    assert rest.status(f"/api/submission/workspaceitems/{ws}") == 404
    bundles = rest.get(f"/api/core/items/{item_uuid}/bundles")["_embedded"]["bundles"]
    original = next(b for b in bundles if b["name"] == "ORIGINAL")
    files = rest.get(f"/api/core/bundles/{original['uuid']}/bitstreams")["_embedded"]["bitstreams"]
    assert [f["name"] for f in files] == ["e2e.txt"], files
    policies = rest.get(f"/api/authz/resourcepolicies/search/resource?uuid={files[0]['uuid']}&size=50")
    starts = [p.get("startDate") for p in policies["_embedded"]["resourcepolicies"] if p["action"] == "READ"]
    assert any(s and s.startswith("2027-01-01") for s in starts), starts
    print("simple: deposited and checked", item_uuid)


def complex_form(page, rest, person):
    name = f"e2e publications {STAMP}"
    ws = start_submission(page, "Publication", name)
    print("workspace item", ws)
    s = "publicationStep"
    page.locator(f"input[name='m.{s}.dc.title.v']").fill(f"E2E publication {STAMP}")
    page.locator(f"input[name='m.{s}.dc.date.issued.y']").fill("2025")
    # the author lookup: relate the person (saves the form first)
    page.locator("[data-field='dc.contributor.author']").get_by_role("button", name="Lookup").click()
    expect(page.locator("h1")).to_have_text("Author")
    page.get_by_placeholder("Search...").fill(f"Submtest{STAMP}")
    page.get_by_placeholder("Search...").press("Enter")
    page.locator(".subm-lookup-list input[name=entity]").first.check()
    page.get_by_role("button", name="Add the selected").click()
    expect(page.locator("[data-field='dc.contributor.author'] .subm-chip")).to_contain_text(f"Submtest{STAMP}")
    expect(page.locator(f"input[name='m.{s}.dc.title.v']")).to_have_value(f"E2E publication {STAMP}")
    shot(page, "complex-relation")

    item_uuid = rest.get(f"/api/submission/workspaceitems/{ws}/item")["uuid"]
    rels = rest.get(f"/api/core/items/{item_uuid}/relationships")["_embedded"]["relationships"]
    assert len(rels) == 1, rels

    # no file: DSpace refuses the deposit, the page says why
    page.get_by_label("I confirm the license above").check()
    page.get_by_role("button", name="Deposit").click()
    expect(page.locator(".flash-warning")).to_contain_text("Deposit cannot be completed")
    expect(page.locator("#section_upload")).to_contain_text("upload")
    assert rest.status(f"/api/submission/workspaceitems/{ws}") == 200

    # save for later (back to MyDSpace), open it again, discard
    page.get_by_role("button", name="Save for later").click()
    page.wait_for_url("**/mydspace**")
    expect(page.locator(".flash-success")).to_contain_text("saved")
    page.goto(f"{PLAIN}/workspaceitems/{ws}/edit")
    page.on("dialog", lambda d: d.accept())
    page.get_by_role("button", name="Discard").click()
    expect(page.locator(".flash-success")).to_contain_text("discarded")
    assert rest.status(f"/api/submission/workspaceitems/{ws}") == 404
    print("complex: related, refused, discarded")


def main():
    rest = Rest()
    created = []
    try:
        created.append(rest.collection(f"e2e simple {STAMP}"))
        created.append(rest.collection(f"e2e publications {STAMP}", "Publication"))
        people = rest.collection(f"e2e people {STAMP}", "Person")
        created.append(people)
        person = rest.post_json(f"/api/core/items?owningCollection={people}", {
            "name": f"Submtest{STAMP}, Person", "inArchive": True, "discoverable": True, "withdrawn": False,
            "metadata": {
                "dc.title": [{"value": f"Submtest{STAMP}, Person"}],
                "person.familyName": [{"value": f"Submtest{STAMP}"}], "person.givenName": [{"value": "Person"}],
                "dspace.entity.type": [{"value": "Person"}],
            },
        })["uuid"]
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            login(page)
            simple(page, rest, created[0])
            complex_form(page, rest, person)
            browser.close()
    finally:
        rest = Rest()
        for uuid in reversed(created):
            rest.delete(f"/api/core/collections/{uuid}")
        for uuid in created:
            assert rest.status(f"/api/core/collections/{uuid}") == 404, uuid
        print("cleaned up", len(created), "collections")
    print("OK")


if __name__ == "__main__":
    main()
