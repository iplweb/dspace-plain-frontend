"""End-to-end check of the item Relationships tab (Playwright, Python).

On a Publication of the test community: add a Person as author through the
local search of the "Add" page, check it through REST, remove it again
without copying virtual metadata.

    PLAIN_URL=http://localhost:4433 python test/e2e/edit_relationships.py [PUBLICATION] [PERSON]
"""
import os
import sys

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from edit_common import PLAIN, Rest, login  # noqa: E402

PUBLICATION = sys.argv[1] if len(sys.argv) > 1 else "9afcaa50-52f1-4097-bb50-c24aee866c81"
PERSON = sys.argv[2] if len(sys.argv) > 2 else "bde599e4-6db4-4e09-ac65-5c382bc66cb1"


def relationships(rest):
    return {r["id"] for r in rest.list(f"/api/core/items/{PUBLICATION}/relationships?size=100", "relationships")}


def main():
    rest = Rest()
    before = relationships(rest)
    added = set()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        accepted = login(page, f"/items/{PUBLICATION}/edit/relationships")
        try:
            page.goto(f"{PLAIN}/items/{PUBLICATION}/edit/relationships")
            # the "Add" of the authors (Person) relationship type
            links = [a.get_attribute("href") for a in page.locator('a[href*="relationships/add"]').all()]
            for href in links:
                page.goto(f"{PLAIN}{href}")
                if page.locator("h1").inner_text().startswith("Authors"):
                    break
            else:
                raise AssertionError("no authors relationship type")
            page.locator("main").locator('input[name="query"]').fill(PERSON)
            page.locator("main").get_by_role("button", name="Search").click()
            page.locator(f'input[name="id"][value="{PERSON}"]').check()
            page.locator("main").get_by_role("button", name="Add", exact=True).click()
            expect(page.locator(".flash-success").first).to_be_visible()
            added = relationships(rest) - before
            assert len(added) == 1, added
            rel = rest.get(f"/api/core/relationships/{next(iter(added))}")
            assert PERSON in rel["_links"]["rightItem"]["href"], rel["_links"]
            page.locator(f'input[name="remove"][value="{next(iter(added))}"]').check()
            page.locator("main form", has=page.locator('input[name="remove"]')).get_by_role("button", name="Save").first.click()
            expect(page.locator(".flash-success").first).to_be_visible()
            assert relationships(rest) == before
            added = set()
        finally:
            browser.close()
            for rid in added:
                rest.delete(f"/api/core/relationships/{rid}")
            if accepted:
                rest.remove_agreement()
    print("OK")


if __name__ == "__main__":
    main()
