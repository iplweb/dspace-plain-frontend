"""E2E: COAR Notify LDN services and the notify dashboard (plugins/admin-ldn).

Creates a service "plaintest-ldn-<stamp>" through the form, renames it, adds
and removes an inbound pattern, disables it from the list and deletes it
there; every step is checked through REST. The service is deleted in any
case at the end. The dashboard answers 404 while COAR Notify is off
(ldn.enabled=false, as on the demo backend).

    PLAIN_URL=http://localhost:4434 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... SHOTS=/tmp/shots python test/e2e/admin_ldn.py
"""
import pathlib
import sys
import time

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # python -I: no script dir on the path
from admin_common import PLAIN, Rest, login, shoot  # noqa: E402

NAME = f"plaintest-ldn-{int(time.time())}"


def services(rest):
    body = rest.get("/api/ldn/ldnservices?size=100") or {}
    return body.get("_embedded", {}).get("ldnservices", [])


def ours(rest):
    return [s for s in services(rest) if s["name"].startswith(NAME)]


def main():
    rest = Rest()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 900})
            page = context.new_page()
            page.on("dialog", lambda d: d.accept())  # data-confirm of the submit and delete buttons
            login(page, "/admin/ldn/services")

            # create
            page.goto(f"{PLAIN}/admin/ldn/services")
            page.locator("main a.button", has_text="New").click()
            page.wait_for_load_state()
            assert page.url.endswith("/admin/ldn/services/new"), page.url
            form = page.locator("main form.ui-form")
            form.get_by_label("Name").fill(NAME)
            form.get_by_label("Description").fill("e2e test service")
            form.locator("#f-url").fill("https://plaintest.example")
            form.locator("#f-score").fill("1.5")  # out of 0..1: refused first
            form.locator("#f-lowerIp").fill("127.0.0.1")
            form.locator("#f-upperIp").fill("127.0.0.2")
            form.locator("#f-ldnUrl").fill(f"https://plaintest.example/{NAME}/inbox")
            form.locator('select[name="p.0.pattern"]').select_option("request-review")
            form.locator('select[name="p.0.constraint"]').select_option("item-is-public_condition")
            form.get_by_role("button", name="Save", exact=True).click()
            page.wait_for_load_state()
            expect(page.locator("main .ui-errors")).to_be_visible()
            assert not ours(rest), "invalid service was created"
            form = page.locator("main form.ui-form")
            form.locator("#f-score").fill("0.5")
            form.get_by_role("button", name="Save", exact=True).click()
            page.wait_for_load_state()
            assert page.url.endswith("/admin/ldn/services"), page.url
            created = ours(rest)
            assert len(created) == 1, created
            svc = created[0]
            assert svc["enabled"] is True and svc["score"] in (0.5, "0.5"), svc
            assert [(x["pattern"], x["constraint"]) for x in svc["notifyServiceInboundPatterns"]] == \
                [("request-review", "item-is-public_condition")], svc
            sid = svc["id"]
            print("created", sid)

            # edit: rename, add a pattern (the empty row), then remove the first one
            page.goto(f"{PLAIN}/admin/ldn/services/edit/{sid}")
            form = page.locator("main form.ui-form")
            form.get_by_label("Name").fill(f"{NAME}-renamed")
            form.locator('select[name="p.1.pattern"]').select_option("request-ingest")
            form.get_by_role("button", name="Save", exact=True).click()
            page.wait_for_load_state()
            svc = rest.get(f"/api/ldn/ldnservices/{sid}")
            assert svc["name"] == f"{NAME}-renamed", svc
            assert [x["pattern"] for x in svc["notifyServiceInboundPatterns"]] == ["request-review", "request-ingest"], svc
            page.goto(f"{PLAIN}/admin/ldn/services/edit/{sid}")
            page.locator('input[name="p.0.remove"]').check()
            page.locator("main form.ui-form").get_by_role("button", name="Save", exact=True).click()
            page.wait_for_load_state()
            svc = rest.get(f"/api/ldn/ldnservices/{sid}")
            assert [x["pattern"] for x in svc["notifyServiceInboundPatterns"]] == ["request-ingest"], svc
            print("edited")

            # disable from the list
            page.goto(f"{PLAIN}/admin/ldn/services")
            row = page.locator("main tr", has_text=f"{NAME}-renamed")
            row.get_by_role("button", name="Enabled").click()
            page.wait_for_load_state()
            assert rest.get(f"/api/ldn/ldnservices/{sid}")["enabled"] is False
            expect(page.locator("main tr", has_text=f"{NAME}-renamed").get_by_role("button", name="Disabled")).to_be_visible()
            print("disabled")

            storage = context.storage_state()
            shoot(browser, "/admin/ldn/services", "ldn-services", storage)
            shoot(browser, f"/admin/ldn/services/edit/{sid}", "ldn-service-edit", storage, mobile=False)
            shoot(browser, "/admin/ldn/services/new", "ldn-service-new", storage)

            # delete from the list (browser confirm accepted)
            page.goto(f"{PLAIN}/admin/ldn/services")
            page.locator("main tr", has_text=f"{NAME}-renamed").locator("button.danger").click()
            page.wait_for_load_state()
            assert not ours(rest), "service not deleted"
            print("deleted")

            # the dashboard needs COAR Notify on
            enabled = (rest.get("/api/config/properties/ldn.enabled") or {}).get("values", ["false"])[0] == "true"
            r = page.goto(f"{PLAIN}/admin/notify-dashboard")
            if not enabled:
                assert r.status == 404, r.status
                print("dashboard 404 (ldn.enabled=false)")
            else:
                expect(page.locator("h1")).to_have_text("Notify Dashboard")
            browser.close()
    finally:
        for s in ours(rest):
            rest.delete(f"/api/ldn/ldnservices/{s['id']}")
    print("ok")


if __name__ == "__main__":
    main()
