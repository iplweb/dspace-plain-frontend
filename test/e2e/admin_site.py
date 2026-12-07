"""E2E: health, system-wide alert, CMS texts, end user agreement
(plugins/admin-site). Read only: the alert, the site texts and the agreement
are shared by everybody using the backend, so the forms are filled and
checked but never saved; the script verifies through REST that nothing
changed.

    PLAIN_URL=http://localhost:4434 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... SHOTS=/tmp/shots python test/e2e/admin_site.py
"""
import pathlib
import sys

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # python -I: no script dir on the path
from admin_common import PLAIN, Rest, login, shoot  # noqa: E402


def state(rest):
    """What these pages could change: the alerts and the Site metadata."""
    alerts = rest.get("/api/system/systemwidealerts")
    site = rest.get("/api/core/sites")["_embedded"]["sites"][0]
    full = rest.get(f"/api/core/sites/{site['uuid']}?projection=allLanguages")
    return (alerts.get("_embedded", {}).get("systemwidealerts", []), full["metadata"])


def main():
    rest = Rest()
    before = state(rest)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(viewport={"width": 1366, "height": 900})
        page = context.new_page()
        page.on("dialog", lambda d: d.dismiss())
        login(page, "/health")
        main_ = page.locator("main")

        # health: status and info tabs
        expect(page.locator("h1")).to_have_text("Health")
        expect(main_.get_by_role("link", name="Status")).to_have_attribute("aria-current", "page")
        expect(main_).to_contain_text("Database")
        expect(main_).to_contain_text("Solr: Search Core")
        expect(main_.locator("details.health-panel").first).to_have_attribute("open", "")
        main_.get_by_role("link", name="Info").click()
        expect(main_.get_by_role("link", name="Info")).to_have_attribute("aria-current", "page")
        expect(main_).to_contain_text("Application Backend")
        expect(main_).to_contain_text("10.1")
        storage = context.storage_state()
        shoot(browser, "/health", "site-health", storage)
        shoot(browser, "/health?tab=info", "site-health-info", storage, mobile=False)

        # system-wide alert: the form with the current alert, filled but not saved
        page.goto(f"{PLAIN}/admin/system-wide-alert")
        expect(page.locator("h1")).to_have_text("System-wide Alert")
        current = before[0][0] if before[0] else None
        if current:
            expect(main_.get_by_label("Alert message")).to_have_value(current["message"])
            expect(main_.get_by_label("ACTIVE")).to_be_checked(checked=current["active"])
            expect(main_.locator(".alert-preview .system-alert")).to_contain_text(current["message"])
        main_.get_by_label("Alert message").fill("plaintest alert, not saved")
        main_.get_by_label("Enable a countdown timer").check()
        main_.get_by_label("Date", exact=True).fill("2099-01-01")
        main_.get_by_label("Time", exact=True).fill("12:00")
        expect(main_.locator("#f-tz")).not_to_have_value("")
        expect(main_.get_by_role("button", name="Save")).to_be_visible()
        main_.get_by_role("link", name="Cancel").click()
        expect(page).to_have_url(f"{PLAIN}/")
        shoot(browser, "/admin/system-wide-alert", "site-system-wide-alert", storage)

        # CMS texts: choose a field, one textarea per language, back without saving
        page.goto(f"{PLAIN}/admin/edit-cms-metadata")
        expect(page.locator("h1")).to_have_text("Edit CMS Metadata")
        shoot(browser, "/admin/edit-cms-metadata", "site-cms-select", storage, mobile=False)
        main_.get_by_label("Select metadata to edit").select_option("dspace.cms.home-news")
        main_.get_by_role("button", name="Edit").click()
        expect(page.locator("h1")).to_have_text("Edit CMS Metadata 'dspace.cms.home-news'")
        news = {v.get("language"): v["value"] for v in before[1].get("dspace.cms.home-news", [])}
        for lang, label in (("en", "English"), ("pl", "Polski")):
            expect(main_.get_by_label(label)).to_have_value(news.get(lang, ""))
        shoot(browser, "/admin/edit-cms-metadata?field=dspace.cms.home-news", "site-cms-edit", storage)
        main_.get_by_label("English").fill("plaintest, not saved")
        main_.get_by_role("link", name="Back").click()
        expect(page).to_have_url(f"{PLAIN}/admin/edit-cms-metadata")

        # end user agreement: one textarea per language, not saved
        page.goto(f"{PLAIN}/admin/edit-user-agreement")
        expect(page.locator("h1")).to_have_text("Edit User Agreement")
        rights = {v.get("language"): v["value"] for v in before[1].get("dc.rights", [])}
        for lang, label in (("en", "English"), ("pl", "Polski")):
            expect(main_.get_by_label(label)).to_have_value(rights.get(lang, ""))
        expect(main_.get_by_role("button", name="Save")).to_be_visible()
        shoot(browser, "/admin/edit-user-agreement", "site-user-agreement", storage)
        browser.close()
    assert state(rest) == before, "the alert or the site metadata changed"
    print("admin_site: OK")


if __name__ == "__main__":
    main()
