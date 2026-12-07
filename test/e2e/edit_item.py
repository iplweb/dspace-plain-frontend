"""End-to-end check of the item edit tabs (Playwright, Python).

Works on an item of the test community and puts everything back:
  Status      make private -> public, withdraw -> reinstate, move to another
              collection (inherit policies) and back
  Bitstreams  upload into ORIGINAL -> edit page (description) -> remove
  Metadata    add a dc.subject value -> remove it
  Authorizations  add a READ policy for Anonymous -> delete it
  Collection mapper  map into the other collection -> unmap
  Version history    create a version with a summary -> delete it
  Curate      run the first task (a process starts)
  Access control, Relationships: the tabs open; access control
              without a choice answers with the error Angular shows

    PLAIN_URL=http://localhost:4433 REST=http://127.0.0.1:8089/server \
    PLAIN_USER=... PLAIN_PASSWORD=... python test/e2e/edit_item.py ITEM COLLECTION2

PLAIN_USER defaults to AGENT_EDIT_* from ~/Programowanie/plain-demo/agents.env.
If the account has not accepted the end user agreement, the script accepts it
and removes the acceptance again at the end.
"""
import os
import re
import sys
import urllib.parse

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from edit_common import PLAIN, Rest, login  # noqa: E402

ITEM = sys.argv[1] if len(sys.argv) > 1 else "aa88fe97-6bfe-4c3f-9b05-04170e6f3c25"
OTHER = sys.argv[2] if len(sys.argv) > 2 else "3e0e7299-fa69-40e8-94e5-5c0b47000b42"


def flash_ok(page):
    expect(page.locator(".flash-success").first).to_be_visible()


def main():
    rest = Rest()
    item = rest.get(f"/api/core/items/{ITEM}?embed=owningCollection")
    home = item["_embedded"]["owningCollection"]["uuid"]
    assert item["discoverable"] and not item["withdrawn"], "the item must start public and not withdrawn"
    uploaded = None
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.on("dialog", lambda dialog: dialog.accept())  # data-confirm questions
        accepted = login(page, f"/items/{ITEM}")
        try:
            page.locator(".edit-menu summary").click()
            page.locator(".edit-menu").locator("[data-menu=edit-dso]").click()
            expect(page.locator("h1")).to_contain_text("Edit Item")

            # Status: private -> public
            page.goto(f"{PLAIN}/items/{ITEM}/edit/status")
            page.locator(f'a[href="/items/{ITEM}/edit/private"]').click()
            page.locator("button.perform-action").click()
            flash_ok(page)
            assert rest.get(f"/api/core/items/{ITEM}")["discoverable"] is False
            page.locator(f'a[href="/items/{ITEM}/edit/public"]').click()
            page.locator("button.perform-action").click()
            flash_ok(page)
            assert rest.get(f"/api/core/items/{ITEM}")["discoverable"] is True

            # withdraw -> reinstate
            page.locator(f'a[href="/items/{ITEM}/edit/withdraw"]').click()
            page.locator("button.perform-action").click()
            flash_ok(page)
            assert rest.get(f"/api/core/items/{ITEM}")["withdrawn"] is True
            page.locator(f'a[href="/items/{ITEM}/edit/reinstate"]').click()
            page.locator("button.perform-action").click()
            flash_ok(page)
            assert rest.get(f"/api/core/items/{ITEM}")["withdrawn"] is False

            # move there and back
            for target in (OTHER, home):
                name = rest.get(f"/api/core/collections/{target}")["name"]
                page.goto(f"{PLAIN}/items/{ITEM}/edit/move?query={urllib.parse.quote(name)}")
                page.locator(f'input[name="collection"][value="{target}"]').check()
                page.locator('input[name="inheritPolicies"]').check()
                page.locator("form.ui-form button[type=submit], form button.button[type=submit]").last.click()
                flash_ok(page)
                owner = rest.get(f"/api/core/items/{ITEM}?embed=owningCollection")["_embedded"]["owningCollection"]["uuid"]
                assert owner == target, owner

            # Bitstreams: upload, edit, remove
            page.goto(f"{PLAIN}/items/{ITEM}/edit/bitstreams")
            page.locator(".edit-tab-pane").get_by_role("link", name="Upload").first.click()
            page.locator("#f-file").set_input_files({"name": "e2e.txt", "mimeType": "text/plain", "buffer": b"e2e upload"})
            page.locator("form button.button[type=submit]").last.click()
            expect(page).to_have_url(re.compile(r"/bitstreams/[0-9a-f-]{36}/edit"))
            uploaded = page.url.split("/bitstreams/")[1].split("/")[0]
            page.locator("#f-description").fill("e2e description")
            page.get_by_role("button", name="Save").click()
            flash_ok(page)
            assert rest.get(f"/api/core/bitstreams/{uploaded}")["metadata"]["dc.description"][0]["value"] == "e2e description"
            page.goto(f"{PLAIN}/items/{ITEM}/edit/bitstreams")
            page.locator(f'input[name="remove"][value="{uploaded}"]').check()
            page.locator('button.button[name="save"]').click()
            flash_ok(page)
            assert rest.status(f"/api/core/bitstreams/{uploaded}") == 404
            uploaded = None

            # Metadata: add a value, remove it
            page.goto(f"{PLAIN}/items/{ITEM}/edit/metadata")
            rows = page.locator("[data-new-rows] tr")
            rows.first.locator('input[name$=".field"]').fill("dc.subject")
            rows.first.locator("textarea").fill("e2e subject")
            page.get_by_role("button", name="Save").click()
            flash_ok(page)
            values = [v["value"] for v in rest.get(f"/api/core/items/{ITEM}")["metadata"].get("dc.subject", [])]
            assert "e2e subject" in values, values
            group = page.locator('tbody[data-field="dc.subject"]')
            group.locator("tr", has_text="e2e subject").locator('input[name$=".remove"]').check()
            page.get_by_role("button", name="Save").click()
            flash_ok(page)
            assert "e2e subject" not in [v["value"] for v in rest.get(f"/api/core/items/{ITEM}")["metadata"].get("dc.subject", [])]

            # Authorizations: add a READ policy for Anonymous, delete it
            policies_before = {p["id"] for p in rest.list(f"/api/authz/resourcepolicies/search/resource?uuid={ITEM}&size=100", "resourcepolicies")}
            page.goto(f"{PLAIN}/items/{ITEM}/edit/authorizations")
            page.locator(f'a[href^="/items/{ITEM}/edit/authorizations/create"]').first.click()
            page.locator("#f-name").fill("e2e policy")
            page.locator("#f-policyType").select_option("TYPE_CUSTOM")
            page.locator("#f-action").select_option("READ")
            page.locator('button[name="scope"][value="group"]').click()
            page.locator("#grantee-query").fill("Anonymous")
            page.locator('button.button[name="op"][value="search"]').click()
            page.locator("tr", has_text="Anonymous").locator('button[name="pick"]').first.click()
            page.locator('button[name="op"][value="save"]').click()
            flash_ok(page)
            added = [p for p in rest.list(f"/api/authz/resourcepolicies/search/resource?uuid={ITEM}&size=100", "resourcepolicies")
                     if p["id"] not in policies_before]
            assert [p["name"] for p in added] == ["e2e policy"], [p["id"] for p in added]
            box = page.locator(f'input[name="policy"][value="{added[0]["id"]}"]')
            box.check()
            page.locator("form", has=box).locator('button[name="op"][value="delete"]').click()
            flash_ok(page)
            assert rest.status(f"/api/authz/resourcepolicies/{added[0]['id']}") == 404

            # Collection mapper: map, unmap
            other_name = rest.get(f"/api/core/collections/{OTHER}")["name"]
            page.goto(f"{PLAIN}/items/{ITEM}/edit/mapper?tab=map&query={urllib.parse.quote(other_name)}")
            page.locator(f'input[name="id"][value="{OTHER}"]').check()
            page.locator("form.dso-select button.button[type=submit]").click()
            flash_ok(page)
            mapped = [c["uuid"] for c in rest.list(f"/api/core/items/{ITEM}/mappedCollections", "mappedCollections")]
            assert OTHER in mapped, mapped
            page.goto(f"{PLAIN}/items/{ITEM}/edit/mapper")
            page.locator(f'input[name="id"][value="{OTHER}"]').check()
            page.locator("form.dso-select button.button[type=submit]").click()
            flash_ok(page)
            assert OTHER not in [c["uuid"] for c in rest.list(f"/api/core/items/{ITEM}/mappedCollections", "mappedCollections")]

            # Version history: create a version, delete it (its new item goes with it)
            history = rest.get(f"/api/core/items/{ITEM}/version?embed=versionhistory")
            before = {v["id"] for v in rest.list(f"/api/versioning/versionhistories/{history['_embedded']['versionhistory']['id']}/versions", "versions")}
            page.goto(f"{PLAIN}/items/{ITEM}/version/create")
            page.locator("#f-summary").fill("e2e version")
            # like Angular, it goes on to the new version's submission form
            with page.expect_navigation():
                page.locator("main form button.button[type=submit]").last.click()
            versions = rest.list(f"/api/versioning/versionhistories/{history['_embedded']['versionhistory']['id']}/versions", "versions")
            new = [v for v in versions if v["id"] not in before]
            assert len(new) == 1 and new[0]["summary"] == "e2e version", new
            page.goto(f"{PLAIN}/items/{ITEM}/edit/versionhistory/delete?version={new[0]['id']}")
            page.locator("main form button.danger").last.click()
            flash_ok(page)
            assert rest.status(f"/api/versioning/versions/{new[0]['id']}") == 404

            # Curate: run the first task; it starts a "curate" process
            page.goto(f"{PLAIN}/items/{ITEM}/edit/curate")
            with page.expect_navigation():
                page.locator("main form button.button[type=submit]").first.click()
            assert re.search(r"/processes/\d+", page.url), page.url

            # the other tabs open
            for tab in ("relationships", "access-control"):
                page.goto(f"{PLAIN}/items/{ITEM}/edit/{tab}")
                expect(page.locator(f'[data-tab-pane="{tab}"], .edit-tab-pane')).to_be_visible()
            page.get_by_role("button", name="Execute").click()
            expect(page.locator(".ui-errors, .flash-error").first).to_be_visible()
        finally:
            for policy in rest.list(f"/api/authz/resourcepolicies/search/resource?uuid={ITEM}&size=100", "resourcepolicies"):
                if policy["name"] == "e2e policy":
                    rest.delete(f"/api/authz/resourcepolicies/{policy['id']}")
            history = rest.get(f"/api/core/items/{ITEM}/version?embed=versionhistory")["_embedded"]["versionhistory"]["id"]
            for version in rest.list(f"/api/versioning/versionhistories/{history}/versions?embed=item", "versions"):
                draft = version["_embedded"]["item"]
                if version["summary"] == "e2e version" and draft and not draft["inArchive"]:
                    workspace = rest.get(f"/api/submission/workspaceitems/search/item?uuid={draft['uuid']}")
                    rest.delete(f"/api/submission/workspaceitems/{workspace['id']}")
            if uploaded:
                rest.delete(f"/api/core/bitstreams/{uploaded}")
            browser.close()
            if accepted:
                rest.remove_agreement()
    print("OK")


if __name__ == "__main__":
    main()
