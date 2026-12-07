"""E2E: the administrative search (plugins/admin-search). Read-only.

Searches the test item "plaintest admin item" (community "plain tests:
admin"), checks the admin actions (Edit is local, the other edit pages link
to dspace-angular until they exist here), the facets and the paging.

    PLAIN_URL=http://localhost:4434 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... SHOTS=/tmp/shots python test/e2e/admin_search.py
"""
import pathlib
import re
import sys
import urllib.parse

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # python -I: no script dir on the path
from admin_common import PLAIN, Rest, login, shoot  # noqa: E402

QUERY = "plaintest admin item"


def main():
    rest = Rest()
    found = rest.get("/api/discover/search/objects?" + urllib.parse.urlencode({"query": f'"{QUERY}"', "dsoType": "ITEM"}))
    items = [o["_embedded"]["indexableObject"] for o in found["_embedded"]["searchResult"]["_embedded"]["objects"]]
    item = next(i for i in items if i["name"] == QUERY)
    uuid = item["uuid"]
    print("item:", uuid)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(viewport={"width": 1366, "height": 900})
        page = context.new_page()
        login(page, "/admin/search")
        expect(page.locator("h1")).to_have_text("Administrative Search")
        # the sidebar entry is local now
        expect(page.locator(".admin-sidebar a[href='/admin/search']")).to_have_count(1)

        # all objects, paged, with facets of administrativeView
        expect(page.locator(".admin-result")).to_have_count(10)
        expect(page.locator(".facets summary", has_text="Withdrawn")).to_have_count(1)
        expect(page.locator(".facets summary", has_text="Non-discoverable")).to_have_count(1)
        page.locator("nav.pagination a", has_text="2").first.click()
        page.wait_for_load_state()
        assert "page=2" in page.url, page.url
        expect(page.locator(".admin-result")).to_have_count(10)

        # the test item and its actions
        page.goto(f"{PLAIN}/admin/search?query={urllib.parse.quote(QUERY)}")
        result = page.locator(".admin-result", has=page.locator(f"a[href*='{uuid}']")).first
        expect(result).to_be_visible()
        expect(result.locator("h3")).to_contain_text(QUERY)
        edit = result.get_by_role("link", name="Edit", exact=True)
        expect(edit).to_have_attribute("href", f"/items/{uuid}/edit")
        discoverable = item.get("discoverable", True)
        withdrawn = item.get("withdrawn", False)
        expected = {
            "Move": "/edit/move",
            ("Make non-discoverable" if discoverable else "Make discoverable"): "/edit/private" if discoverable else "/edit/public",
            ("Reinstate" if withdrawn else "Withdraw"): "/edit/reinstate" if withdrawn else "/edit/withdraw",
            "Delete": "/edit/delete",
        }
        for label, suffix in expected.items():
            link = result.locator(".admin-search-actions a", has_text=re.compile(f"^{re.escape(label)}"))
            expect(link).to_have_count(1)
            href = link.get_attribute("href")
            assert href.endswith(f"/items/{uuid}{suffix}"), (label, href)
        labels = result.locator(".admin-search-actions a").all_inner_texts()
        print("actions:", labels)
        assert [x.replace(" ↗", "") for x in labels][2] == "Edit", labels  # Angular's order

        # a facet filter narrows the results and shows as a chip
        page.goto(f"{PLAIN}/admin/search")
        page.locator(".facets details", has=page.locator("summary", has_text="Withdrawn")).locator("li a").first.click()
        page.wait_for_load_state()
        assert "f.withdrawn=" in page.url, page.url
        expect(page.locator(".applied .chip")).to_have_count(1)

        # the public search has no admin actions
        page.goto(f"{PLAIN}/search?query={urllib.parse.quote(QUERY)}")
        expect(page.locator(".admin-search-actions")).to_have_count(0)

        state = context.storage_state()
        shoot(browser, f"/admin/search?query={urllib.parse.quote(QUERY)}", "admin-search", state)
        shoot(browser, "/admin/search", "admin-search-all", state, mobile=False)
        browser.close()
    print("admin search: OK")


if __name__ == "__main__":
    main()
