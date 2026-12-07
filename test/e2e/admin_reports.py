"""E2E: content reports and the audit log (plugins/admin-reports). Read-only.

The demo backend has content reports disabled (contentreport.enable unset)
and audit.enabled=false, so this checks that the pages render with their
forms, that presets and predicate rows work without JavaScript, and that the
disabled state is shown. With both enabled it also checks the result tables.

    PLAIN_URL=http://localhost:4434 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... SHOTS=/tmp/shots python test/e2e/admin_reports.py
"""
import pathlib
import sys

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # python -I: no script dir on the path
from admin_common import PLAIN, Rest, login, shoot  # noqa: E402


def config_true(rest, name):
    found = rest.get(f"/api/config/properties/{name}")
    return bool(found) and found.get("values", [None])[0] == "true"


def main():
    rest = Rest()
    reports_on = config_true(rest, "contentreport.enable")
    audit_on = config_true(rest, "audit.enabled")
    print("contentreport.enable:", reports_on, "audit.enabled:", audit_on)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(viewport={"width": 1366, "height": 900})
        page = context.new_page()
        login(page, "/admin/reports/collections")

        # sidebar entries follow the configuration, as in Angular
        expect(page.locator(".admin-sidebar a[href='/admin/reports/collections']")).to_have_count(1 if reports_on else 0)
        expect(page.locator(".admin-sidebar a[href='/auditlogs']")).to_have_count(1 if audit_on else 0)

        # ---- filtered collections
        expect(page.locator("h1")).to_have_text("Collection Filter Report")
        expect(page.locator("input[name=filters]")).to_have_count(31)
        page.get_by_role("button", name="Select all filters", exact=True).click()
        page.wait_for_load_state()
        expect(page.locator("input[name=filters]:checked")).to_have_count(31)
        page.get_by_role("button", name="Deselect all filters").click()
        page.wait_for_load_state()
        expect(page.locator("input[name=filters]:checked")).to_have_count(0)
        page.get_by_label("Is Item - always true").check()
        page.get_by_role("button", name="Show Collections").first.click()
        page.wait_for_load_state()
        assert "filters=is_item" in page.url and "action=run" in page.url, page.url
        if reports_on:
            expect(page.locator(".report-table")).to_be_visible()
        else:
            expect(page.locator(".ui-errors")).to_contain_text("404")
        filtered_collections = page.url.replace(PLAIN, "")

        # ---- filtered items
        page.goto(f"{PLAIN}/admin/reports/queries")
        expect(page.locator("h1")).to_have_text("Metadata Query Report")
        expect(page.locator("#f-collections option").first).to_have_text("Whole Repository")
        expect(page.locator("select[name=pf]")).to_have_count(1)
        # a preset fills the predicate rows
        page.get_by_label("Predefined Queries").select_option("q4")
        page.get_by_role("button", name="Use this query").click()
        page.wait_for_load_state()
        expect(page.locator("select[name=pf]")).to_have_value("dc.contributor.author")
        expect(page.locator("select[name=po]")).to_have_value("like")
        expect(page.locator("input[name=pv]")).to_have_value("% and %")
        # add and remove a row (no JavaScript involved)
        page.locator(".report-predicate button[value=add-row]").first.click()
        page.wait_for_load_state()
        expect(page.locator(".report-predicate")).to_have_count(2)
        page.locator(".report-predicate button[value=remove-1]").click()
        page.wait_for_load_state()
        expect(page.locator(".report-predicate")).to_have_count(1)
        expect(page.locator("select[name=pf]")).to_have_value("dc.contributor.author")
        page.get_by_role("button", name="Run Item Query").first.click()
        page.wait_for_load_state()
        assert "action=run" in page.url and "po=like" in page.url, page.url
        if reports_on:
            expect(page.locator("#results")).to_be_visible()
        else:
            expect(page.locator(".ui-errors")).to_contain_text("404")
        filtered_items = page.url.replace(PLAIN, "")

        # ---- audit log
        page.goto(f"{PLAIN}/auditlogs")
        expect(page.locator("h1")).to_have_text("All Audit Logs")
        if audit_on:
            expect(page.locator(".audit-table")).to_be_visible()
        else:
            expect(page.locator("main")).to_contain_text("No audits found.")
        item = rest.get("/api/discover/search/objects?query=%22plaintest%20admin%20item%22&dsoType=ITEM")
        uuid = item["_embedded"]["searchResult"]["_embedded"]["objects"][0]["_embedded"]["indexableObject"]["uuid"]
        page.goto(f"{PLAIN}/items/{uuid}/auditlogs")
        expect(page.locator("h1")).to_have_text("Object Audit Logs")
        expect(page.locator(".audit-object a")).to_have_text("plaintest admin item")
        if not audit_on:
            expect(page.locator("main h2")).to_have_text("Audit feature is currently disabled")

        state = context.storage_state()
        shoot(browser, filtered_collections, "admin-reports-collections", state, mobile=False)
        shoot(browser, "/admin/reports/queries?action=preset&presetQuery=q4", "admin-reports-queries", state, mobile=False)
        shoot(browser, filtered_items, "admin-reports-queries-run", state, mobile=False)
        shoot(browser, "/auditlogs", "admin-audit", state, mobile=False)
        shoot(browser, f"/items/{uuid}/auditlogs", "admin-audit-object", state, mobile=False)
        browser.close()
    print("admin reports: OK")


if __name__ == "__main__":
    main()
