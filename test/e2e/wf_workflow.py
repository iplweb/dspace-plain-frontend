"""End-to-end check of MyDSpace and the reviewer workflow (Playwright, Python).

Through REST, as dspace-angular's pages do it: a collection in the test
community with a "reviewer" workflow step whose group holds the test account
(the collection roles page: POST …/workflowGroups/reviewer, then the member),
and two submissions deposited into it. Then in the browser, on MyDSpace's
"Workflow tasks": claim + approve the first one, claim + reject the second
one with a reason. Checked through REST (the first item archived, the second
back in its submitter's workspace) and removed again: items, workspace
items, the collection with its group. The community stays.

    PLAIN_URL=http://localhost:4432 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... WF_COMMUNITY=<uuid> python test/e2e/wf_workflow.py

Without PLAIN_USER/PLAIN_PASSWORD the AGENT_WF_* account of
~/Programowanie/plain-demo/agents.env is used; without WF_COMMUNITY the
community named "plain tests: wf". The account must have accepted the end
user agreement, or the frontend run with END_USER_AGREEMENT=0.
"""
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

from playwright.sync_api import expect, sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4432")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")


def account():
    user, password = os.environ.get("PLAIN_USER"), os.environ.get("PLAIN_PASSWORD")
    if user and password:
        return user, password
    env = {}
    with open(os.path.expanduser("~/Programowanie/plain-demo/agents.env")) as f:
        for line in f:
            line = line.strip()
            if "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                env[k.replace("export ", "").strip()] = v.strip().strip('"').strip("'")
    return env["AGENT_WF_EMAIL"], env["AGENT_WF_PASSWORD"]


USER, PASSWORD = account()


class Rest:
    def __init__(self):
        self.token = None
        with urllib.request.urlopen(f"{REST}/api/security/csrf") as r:
            self.csrf = r.headers["DSPACE-XSRF-TOKEN"]
        body = f"user={urllib.parse.quote(USER)}&password={urllib.parse.quote(PASSWORD)}"
        r = self.open("POST", "/api/authn/login", body.encode(), "application/x-www-form-urlencoded")
        self.token = r.headers["Authorization"]
        status = self.json("GET", "/api/authn/status")
        self.eperson_href = status["_links"]["eperson"]["href"]

    def open(self, method, path, body=None, content_type=None):
        url = path if path.startswith("http") else f"{REST}{path}"
        request = urllib.request.Request(url, data=body, method=method)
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

    def json(self, method, path, data=None, content_type="application/json"):
        body = None if data is None else (data if isinstance(data, bytes) else
                                          (data.encode() if isinstance(data, str) else json.dumps(data).encode()))
        text = self.open(method, path, body, content_type if body is not None else None).read().decode()
        return json.loads(text) if text.strip() else None

    def status(self, method, path):
        try:
            return self.open(method, path).status
        except urllib.error.HTTPError as e:
            return e.code


def find_community(rest):
    if os.environ.get("WF_COMMUNITY"):
        return os.environ["WF_COMMUNITY"]
    q = urllib.parse.urlencode({"query": '"plain tests: wf"', "dsoType": "COMMUNITY"})
    found = rest.json("GET", f"/api/discover/search/objects?{q}")
    for o in found["_embedded"]["searchResult"]["_embedded"]["objects"]:
        c = o["_embedded"]["indexableObject"]
        if c["name"] == "plain tests: wf":
            return c["uuid"]
    raise SystemExit('no community "plain tests: wf" (set WF_COMMUNITY)')


def submission(rest, collection, title):
    """A complete workspace item (title, date, type, file, license), deposited."""
    ws = rest.json("POST", f"/api/submission/workspaceitems?owningCollection={collection}&embed=item", {})
    wid, item = ws["id"], ws["_embedded"]["item"]["uuid"]
    ops = [{"op": "add", "path": "/sections/traditionalpageone/dc.title", "value": [{"value": title}]},
           {"op": "add", "path": "/sections/traditionalpageone/dc.date.issued", "value": [{"value": "2026"}]},
           {"op": "add", "path": "/sections/traditionalpageone/dc.type", "value": [{"value": "Article"}]},
           {"op": "add", "path": "/sections/license/granted", "value": True}]
    rest.json("PATCH", f"/api/submission/workspaceitems/{wid}", ops, "application/json-patch+json")
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"wf.txt\"\r\n"
            f"Content-Type: text/plain\r\n\r\nwf e2e\r\n--{boundary}--\r\n")
    rest.json("POST", f"/api/submission/workspaceitems/{wid}", body, f"multipart/form-data; boundary={boundary}")
    rest.json("POST", "/api/workflow/workflowitems", ws["_links"]["self"]["href"], "text/uri-list")
    return item


def card(page, title):
    """The MyDSpace result card of `title`, waiting for discovery to index it."""
    locator = page.locator("article.mds-result", has_text=title)
    for _ in range(20):
        if locator.count():
            return locator
        time.sleep(1)
        page.reload()
    raise AssertionError(f"{title} not on {page.url}")


def main():
    rest = Rest()
    community = find_community(rest)
    stamp = time.strftime("%H%M%S")
    titles = {"approve": f"wf e2e approve {stamp}", "reject": f"wf e2e reject {stamp}"}
    collection = rest.json("POST", f"/api/core/collections?parent={community}",
                           {"name": f"wf e2e {stamp}", "metadata": {"dc.title": [{"value": f"wf e2e {stamp}"}]}})["uuid"]
    items = {}
    try:
        group = rest.json("POST", f"/api/core/collections/{collection}/workflowGroups/reviewer",
                          {"metadata": {"dc.description": [{"value": "wf e2e reviewer group"}]}})
        rest.json("POST", f"/api/eperson/groups/{group['uuid']}/epersons", rest.eperson_href, "text/uri-list")
        for key, title in titles.items():
            items[key] = None
            items[key] = submission(rest, collection, title)
        print("deposited:", items)

        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.goto(f"{PLAIN}/login?next=/mydspace")
            page.locator("main input[type=email]").fill(USER)
            page.locator("main input[type=password]").fill(PASSWORD)
            page.locator("main button[type=submit]").click()
            page.wait_for_load_state()
            page.goto(f"{PLAIN}/mydspace?configuration=workflow")
            expect(page.locator(".switch-configuration select")).to_have_value("workflow")

            # claim + approve
            c = card(page, titles["approve"])
            expect(c.locator(".status-mydspaceWaitingController")).to_be_visible()
            c.get_by_role("button", name="Claim").click()
            expect(page.locator(".flash-success")).to_contain_text("Operation successful")
            c = card(page, titles["approve"])
            expect(c.locator(".status-mydspaceValidation")).to_be_visible()
            c.get_by_role("button", name="Approve").click()
            expect(page.locator(".flash-success")).to_contain_text("Operation successful")

            # claim + reject with a reason (the form does not send without one)
            c = card(page, titles["reject"])
            c.get_by_role("button", name="Claim").click()
            expect(page.locator(".flash-success")).to_be_visible()
            c = card(page, titles["reject"])
            c.locator(".mds-reject summary").click()
            c.get_by_role("button", name="Reject item").click()
            expect(c.locator("textarea[name=reason]")).to_be_visible()  # still here: required
            c.locator("textarea[name=reason]").fill("wf e2e: missing abstract")
            c.get_by_role("button", name="Reject item").click()
            expect(page.locator(".flash-success")).to_contain_text("Operation successful")
            browser.close()

        approved = rest.json("GET", f"/api/core/items/{items['approve']}")
        assert approved["inArchive"] is True, approved
        found = rest.json("GET", f"/api/submission/workspaceitems/search/item?uuid={items['reject']}")
        assert found and found["id"], found
        provenance = [v["value"] for v in rest.json("GET", f"/api/core/items/{items['reject']}")["metadata"]
                      .get("dc.description.provenance", [])]
        assert any("missing abstract" in v for v in provenance), provenance
        print("approved item archived, rejected item back in the workspace: OK")
    finally:
        # clean up: the workspace / workflow items, the items, the collection (with its group)
        for key, item in items.items():
            if not item:
                continue
            for path in (f"/api/submission/workspaceitems/search/item?uuid={item}",
                         f"/api/workflow/workflowitems/search/item?uuid={item}"):
                try:
                    obj = rest.json("GET", path)
                except urllib.error.HTTPError:
                    obj = None  # not in this state
                if obj:
                    kind = "submission/workspaceitems" if obj["type"] == "workspaceitem" else "workflow/workflowitems"
                    print("delete", key, obj["type"], rest.status("DELETE", f"/api/{kind}/{obj['id']}"))
            if rest.status("GET", f"/api/core/items/{item}") == 200:
                print("delete item", key, rest.status("DELETE", f"/api/core/items/{item}"))
        print("delete collection", rest.status("DELETE", f"/api/core/collections/{collection}"))


if __name__ == "__main__":
    main()
