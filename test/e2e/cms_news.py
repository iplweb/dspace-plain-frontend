"""End-to-end check of dspace-iplweb news (plugins/iplweb-news), Playwright.

admin: add a hidden news item (address made from the title while typing,
text in the visual editor) -> visitors get 404, the administrator sees it with
a notice -> show and pin it -> visitors see it on /news, on the home page and
with OpenGraph tags -> edit the title -> delete it (confirmation dialog) ->
visitors get 404 again. At the end the Site field dspace.cms.news must be as
it was; if not (a failed run), it is put back through the REST API.

    PLAIN_URL=http://localhost:4439 uv run python -I test/e2e/cms_news.py
"""
import pathlib
import re
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from cms_common import PLAIN, Rest, login, shot  # noqa: E402

from playwright.sync_api import expect, sync_playwright  # noqa: E402

FIELD = "dspace.cms.news"


def main():
    rest = Rest()
    before = rest.values(FIELD)
    stamp = time.strftime("%H%M%S")
    title = f"Plain e2e cms – Łódź {stamp}"
    slug = f"plain-e2e-cms-lodz-{stamp}"
    print("news values before:", len(before))
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            admin = browser.new_page(viewport={"width": 1280, "height": 900})
            visitor = browser.new_context(viewport={"width": 1280, "height": 900}).new_page()
            login(admin)

            admin.goto(f"{PLAIN}/admin/news")
            expect(admin.locator("h1")).to_have_text("News")
            admin.locator("[data-test=iplweb-news-add]").click()
            expect(admin.locator("h1")).to_have_text("New news item")
            admin.locator("#f-title").press_sequentially(title)
            expect(admin.locator("#f-slug")).to_have_value(slug)  # follows the title (page script)
            area = admin.locator(".html-editor [contenteditable=true]")
            expect(area).to_be_visible()
            area.click()
            admin.keyboard.type("First sentence of the news. ")
            admin.keyboard.press("Control+B")
            admin.keyboard.type("Bold part.")
            admin.locator("#f-hidden").check()
            shot(admin, "admin-news-editor")
            admin.locator("[data-test=iplweb-news-save]").click()
            expect(admin.locator(".flash-success")).to_contain_text("The news item was saved.")
            row = admin.locator("tr", has_text=title)
            expect(row).to_contain_text("Hidden")
            expect(row).to_contain_text(f"/news/{slug}")

            stored = [v for v, _ in rest.values(FIELD) if slug in v]
            assert len(stored) == 1 and ("<b>Bold part.</b>" in stored[0] or "<strong>Bold part.</strong>" in stored[0]), stored

            response = visitor.goto(f"{PLAIN}/news/{slug}")
            assert response.status == 404, response.status
            response = admin.goto(f"{PLAIN}/news/{slug}")
            assert response.status == 200
            expect(admin.locator(".news-hidden-notice")).to_be_visible()

            admin.goto(f"{PLAIN}/admin/news")
            row = admin.locator("tr", has_text=title)
            row.get_by_role("button", name="Show to visitors").click()
            expect(admin.locator(".flash-success")).to_contain_text("visible to visitors")
            admin.locator("tr", has_text=title).get_by_role("button", name="Pin to the top").click()
            expect(admin.locator(".flash-success")).to_contain_text("pinned")
            shot(admin, "admin-news-list")
            shot(admin, "admin-news-list-dark", dark=True)

            response = visitor.goto(f"{PLAIN}/news/{slug}")
            assert response.status == 200, response.status
            expect(visitor.locator("h1")).to_have_text(title)
            og = visitor.locator('meta[property="og:type"]').get_attribute("content")
            assert og == "article", og
            assert visitor.locator('meta[property="og:title"]').get_attribute("content") == title
            assert visitor.locator('meta[name="description"]').get_attribute("content").startswith("First sentence")
            shot(visitor, "news-item")
            visitor.goto(f"{PLAIN}/news")
            expect(visitor.locator(".news-archive")).to_contain_text(title)
            shot(visitor, "news-list")
            shot(visitor, "news-list-dark", dark=True)
            visitor.goto(f"{PLAIN}/")
            block = visitor.locator("[data-test=iplweb-news-home]")
            expect(block.locator(".news-title").first).to_have_text(title)  # pinned: first
            shot(visitor, "home-news")
            shot(visitor, "home-news-dark", dark=True)
            visitor.set_viewport_size({"width": 390, "height": 844})
            shot(visitor, "home-news-mobile")
            visitor.goto(f"{PLAIN}/news/{slug}")
            shot(visitor, "news-item-mobile")
            visitor.set_viewport_size({"width": 1280, "height": 900})

            admin.goto(f"{PLAIN}/admin/news")
            admin.locator("tr", has_text=title).get_by_role("link", name=re.compile("^Edit")).click()
            admin.locator("#f-title").fill(f"{title} (edited)")
            expect(admin.locator("#f-slug")).to_have_value(slug)  # an existing address stays
            admin.locator("[data-test=iplweb-news-save]").click()
            expect(admin.locator(".flash-success")).to_contain_text("saved")
            visitor.goto(f"{PLAIN}/news/{slug}")
            expect(visitor.locator("h1")).to_have_text(f"{title} (edited)")

            admin.on("dialog", lambda dialog: dialog.accept())
            admin.locator("tr", has_text=title).get_by_role("button", name="Delete").click()
            expect(admin.locator(".flash-success")).to_contain_text("deleted")
            expect(admin.locator("tr", has_text=title)).to_have_count(0)
            response = visitor.goto(f"{PLAIN}/news/{slug}")
            assert response.status == 404, response.status
            browser.close()
    finally:
        after = rest.values(FIELD)
        if after != before:
            print("restoring dspace.cms.news")
            rest.restore(FIELD, before)
    assert rest.values(FIELD) == before
    print("ok: news values after:", len(rest.values(FIELD)))


if __name__ == "__main__":
    main()
