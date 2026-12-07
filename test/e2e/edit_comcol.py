"""End-to-end check of creating and editing communities and collections
(Playwright, Python). Everything is created inside the test community and
deleted again at the end:

  sub-community: create with a logo -> Edit menu -> metadata -> delete logo ->
    Roles (create / delete the administrators group) -> Curate, Access control,
    Authorizations tabs open
  collection in it: create (entity type, submission definition) -> Content
    source (validation, save OAI settings, test them, switch off) -> template
    item (add, edit a value, delete) -> item mapper (map / unmap an item)
  delete the collection, then the sub-community (object-deletion script)

    PLAIN_URL=http://localhost:4433 REST=http://127.0.0.1:8089/server \
    python test/e2e/edit_comcol.py [COMMUNITY] [ITEM-TO-MAP] [OAI-URL]

The OAI URL must be reachable from the DSpace backend (it checks it on save).
"""
import os
import re
import sys
import time
import urllib.parse

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from edit_common import PLAIN, Rest, login  # noqa: E402

PARENT = sys.argv[1] if len(sys.argv) > 1 else "8d083eca-b2ec-4109-9ffc-95da1cd0cefe"
ITEM = sys.argv[2] if len(sys.argv) > 2 else "aa88fe97-6bfe-4c3f-9b05-04170e6f3c25"
OAI = sys.argv[3] if len(sys.argv) > 3 else "http://localhost:8080/server/oai/request"
PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de"
    "0000000c4944415478da63f8cfc000000301010018dd8db00000000049454e44ae426082"
)
UUID = re.compile(r"/(communities|collections)/([0-9a-f-]{36})$")


def flash_ok(page):
    expect(page.locator(".flash-success").first).to_be_visible()


def gone(rest, path):
    """The object-deletion script runs in the background: wait for it."""
    for _ in range(30):
        if rest.status(path) == 404:
            return True
        time.sleep(1)
    return False


def main():
    rest = Rest()
    community = collection = None
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.on("dialog", lambda dialog: dialog.accept())
        accepted = login(page, f"/communities/{PARENT}")
        try:
            # create a sub-community with a logo
            page.goto(f"{PLAIN}/communities/create?parent={PARENT}")
            page.locator('input[name="dc.title"]').fill("e2e community")
            page.locator('textarea[name="dc.description.abstract"]').fill("e2e abstract")
            page.locator('input[name="logo"]').set_input_files({"name": "logo.png", "mimeType": "image/png", "buffer": PNG})
            page.locator("form.comcol-form button.button[type=submit]").click()
            flash_ok(page)
            community = UUID.search(page.url).group(2)
            data = rest.get(f"/api/core/communities/{community}?embed=logo&embed=parentCommunity")
            assert data["_embedded"]["parentCommunity"]["uuid"] == PARENT
            assert data["_embedded"]["logo"], "no logo"

            # Edit menu -> metadata
            page.locator(".edit-menu summary").click()
            page.locator(".edit-menu [data-menu=edit-dso]").click()
            expect(page.locator("h1")).to_contain_text("Edit Community")
            page.locator('input[name="dc.title"]').fill("e2e community (edited)")
            page.locator("form.comcol-form button.button[type=submit]").click()
            flash_ok(page)
            assert rest.get(f"/api/core/communities/{community}")["name"] == "e2e community (edited)"

            # delete the logo
            page.locator(".comcol-logo a.danger").click()
            page.locator("main form button.danger").click()
            flash_ok(page)
            assert not rest.get(f"/api/core/communities/{community}?embed=logo")["_embedded"].get("logo")

            # Roles: create and delete the administrators group
            page.locator('[data-tab="roles"]').click()
            role = page.locator(".comcol-role.community-admin")
            role.get_by_role("button", name="Create").click()
            expect(role.locator('a[href*="/access-control/groups/"]')).to_be_visible()
            assert rest.get(f"/api/core/communities/{community}/adminGroup")["name"].startswith("COMMUNITY_")
            role = page.locator(".comcol-role.community-admin")
            role.get_by_role("button", name="Delete").click()
            if page.locator("main form button.danger").count() and "_confirm" in page.content():
                page.locator("main form button.danger").click()
            expect(page.locator(".comcol-role.community-admin")).to_contain_text("None")
            assert rest.status(f"/api/core/communities/{community}/adminGroup") == 204

            for tab in ("curate", "access-control", "authorizations"):
                page.locator(f'[data-tab="{tab}"]').click()
                expect(page.locator(f'.edit-tabs [data-tab="{tab}"][aria-current="page"]')).to_be_visible()
            expect(page.locator(".edit-tab-pane")).to_contain_text("Anonymous")

            # create a collection in it
            page.goto(f"{PLAIN}/collections/create?parent={community}")
            page.locator('input[name="dc.title"]').fill("e2e collection")
            page.locator('select[name="dspace.entity.type"]').select_option("Publication")
            page.locator('select[name="dspace.submission.definition"]').select_option("traditional")
            page.locator("form.comcol-form button.button[type=submit]").click()
            flash_ok(page)
            collection = UUID.search(page.url).group(2)
            data = rest.get(f"/api/core/collections/{collection}")
            assert data["metadata"]["dspace.entity.type"][0]["value"] == "Publication"

            # Content source
            page.goto(f"{PLAIN}/collections/{collection}/edit/source")
            page.locator('input[name="enabled"]').check()
            page.get_by_role("button", name="Save").click()
            expect(page.locator(".ui-error").first).to_be_visible()
            page.locator('input[name="oaiSource"]').fill(OAI)
            page.locator('select[name="metadataConfigId"]').select_option("dc")
            page.get_by_role("button", name="Save").click()
            flash_ok(page)
            harvester = rest.get(f"/api/core/collections/{collection}/harvester")
            assert (harvester["harvest_type"], harvester["oai_source"], harvester["oai_set_id"]) == ("METADATA_ONLY", OAI, "all"), harvester
            with page.expect_navigation():
                page.get_by_role("button", name="Test configuration").click()
            page.goto(f"{PLAIN}/collections/{collection}/edit/source")
            page.locator('input[name="enabled"]').uncheck()
            page.get_by_role("button", name="Save").click()
            flash_ok(page)
            assert rest.get(f"/api/core/collections/{collection}/harvester")["harvest_type"] == "NONE"

            # template item: add, edit, delete
            page.goto(f"{PLAIN}/collections/{collection}/edit/metadata")
            page.locator(".template-controls").get_by_role("button", name="Add").click()
            expect(page.locator("h1")).to_contain_text("Edit Template Item")
            rows = page.locator("[data-new-rows] tr")
            rows.first.locator('input[name$=".field"]').fill("dc.subject")
            rows.first.locator("textarea").fill("e2e template subject")
            page.get_by_role("button", name="Save").click()
            flash_ok(page)
            template = rest.get(f"/api/core/collections/{collection}/itemtemplate")
            assert template["metadata"]["dc.subject"][0]["value"] == "e2e template subject"
            page.goto(f"{PLAIN}/collections/{collection}/edit/metadata")
            page.locator(".template-controls").get_by_role("button", name="Delete").click()
            page.locator("main form button.danger").click()
            flash_ok(page)
            assert rest.status(f"/api/core/collections/{collection}/itemtemplate") in (204, 404)

            # Item mapper: map the item, then unmap it
            name = rest.get(f"/api/core/items/{ITEM}")["name"]
            page.goto(f"{PLAIN}/collections/{collection}")
            page.locator(".edit-menu summary").click()
            page.locator(".edit-menu [data-menu=item-mapper]").click()
            page.goto(f"{PLAIN}/collections/{collection}/edit/mapper?tab=map&query={urllib.parse.quote(name)}")
            page.locator(f'input[name="id"][value="{ITEM}"]').check()
            page.locator("form.dso-select button.button[type=submit]").click()
            flash_ok(page)
            assert collection in [c["uuid"] for c in rest.list(f"/api/core/items/{ITEM}/mappedCollections", "mappedCollections")]
            page.locator(f'input[name="id"][value="{ITEM}"]').check()
            page.locator("form.dso-select button.button[type=submit]").click()
            flash_ok(page)
            assert collection not in [c["uuid"] for c in rest.list(f"/api/core/items/{ITEM}/mappedCollections", "mappedCollections")]

            # delete the collection, then the community
            page.goto(f"{PLAIN}/collections/{collection}/edit/metadata")
            page.get_by_role("link", name="Delete this collection").click()
            page.get_by_role("button", name="Confirm").click()
            assert gone(rest, f"/api/core/collections/{collection}")
            collection = None
            page.goto(f"{PLAIN}/communities/{community}/edit/metadata")
            page.get_by_role("link", name="Delete this community").click()
            page.get_by_role("button", name="Confirm").click()
            assert gone(rest, f"/api/core/communities/{community}")
            community = None
        finally:
            browser.close()
            if collection:
                rest.delete(f"/api/core/items/{ITEM}/mappedCollections/{collection}")
                rest.delete(f"/api/core/collections/{collection}")
            if community:
                rest.delete(f"/api/core/communities/{community}")
            if accepted:
                rest.remove_agreement()
    print("OK")


if __name__ == "__main__":
    main()
