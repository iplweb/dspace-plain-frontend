"""E2E: Quality Assurance and publication claim pages (plugins/admin-notifications).

Read only: the sources and topics of Quality Assurance and the sources and
researchers of the publication claim render with the data the backend has.
No event or suggestion is changed.

    PLAIN_URL=http://localhost:4434 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... SHOTS=/tmp/shots python test/e2e/admin_notifications.py
"""
import pathlib
import sys

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # python -I: no script dir on the path
from admin_common import PLAIN, Rest, login, shoot  # noqa: E402


def main():
    rest = Rest()
    sources = rest.get("/api/integration/qualityassurancesources?size=60")["_embedded"]["qualityassurancesources"]
    claims = rest.get("/api/integration/suggestionsources?size=60")["_embedded"]["suggestionsources"]
    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(viewport={"width": 1366, "height": 900})
        page = context.new_page()
        login(page, "/notifications/quality-assurance")
        # QA sources (more than one here, so no redirect to the only source)
        page.goto(f"{PLAIN}/notifications/quality-assurance")
        expect(page.locator("h1")).to_have_text("Quality Assurance")
        for s in sources:
            expect(page.locator("main table")).to_contain_text(s["id"])
        # the admin alias shows the same
        page.goto(f"{PLAIN}/admin/notifications/quality-assurance")
        expect(page.locator("main table")).to_contain_text(sources[0]["id"])
        # topics of the first source (none on the demo data: the empty text)
        first = sources[0]["id"]
        page.locator("main table a.button").first.click()
        page.wait_for_load_state()
        assert page.url.endswith(f"/notifications/quality-assurance/{first}"), page.url
        topics = rest.get(f"/api/integration/qualityassurancetopics/search/bySource?source={first}&size=10")
        n = len((topics or {}).get("_embedded", {}).get("qualityassurancetopics", []))
        expect(page.locator("main h2")).to_contain_text("Topics")
        if n == 0:
            expect(page.locator("main table")).to_contain_text("No topics")
        print("QA:", len(sources), "sources,", n, "topics of", first)

        # publication claim: sources, then the researchers of the first one
        page.goto(f"{PLAIN}/admin/notifications/publication-claim")
        expect(page.locator("h1")).to_have_text("Publication claim")
        for s in claims:
            expect(page.locator("main table")).to_contain_text(s["id"])
        page.locator("main table a.button").first.click()
        page.wait_for_load_state()
        assert f"/admin/notifications/publication-claim/{claims[0]['id']}" in page.url, page.url
        expect(page.locator("main table")).to_be_visible()
        targets = rest.get(f"/api/integration/suggestiontargets/search/findBySource?source={claims[0]['id']}&size=10")
        t = len((targets or {}).get("_embedded", {}).get("suggestiontargets", []))
        if t == 0:
            expect(page.locator("main table")).to_contain_text("No target found.")
        print("claims:", len(claims), "sources,", t, "targets of", claims[0]["id"])

        # the sidebar links here
        page.goto(f"{PLAIN}/")
        expect(page.locator('.admin-sidebar a[href="/admin/notifications/publication-claim"]')).to_have_count(1)

        storage = context.storage_state()
        shoot(browser, "/notifications/quality-assurance", "qa-sources", storage)
        shoot(browser, f"/notifications/quality-assurance/{first}", "qa-topics", storage, mobile=False)
        shoot(browser, "/admin/notifications/publication-claim", "publication-claim", storage)
        shoot(browser, f"/admin/notifications/publication-claim/{claims[0]['id']}", "publication-claim-targets", storage, mobile=False)
        browser.close()
    print("ok")


if __name__ == "__main__":
    main()
