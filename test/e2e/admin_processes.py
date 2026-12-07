"""E2E: processes, curation, metadata import (validate only), exports, batch
import (validate only) and "new process" (plugins/admin-processes).

Everything runs on the collection of the community "plain tests: admin";
the imports only validate, so no item changes. Every process this script
starts is deleted at the end (and only those).

    PLAIN_URL=http://localhost:4434 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... SHOTS=/tmp/shots python test/e2e/admin_processes.py
"""
import pathlib
import re
import sys
import time

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # python -I: no script dir on the path
from admin_common import PLAIN, Rest, login, shoot  # noqa: E402

started = []


def process_id(page):
    m = re.search(r"/processes/(\d+)", page.url) or re.search(r"new_process_id=(\d+)", page.url)
    assert m, page.url
    started.append(int(m.group(1)))
    return int(m.group(1))


def wait_done(page, pid):
    for _ in range(30):
        page.goto(f"{PLAIN}/processes/{pid}")
        if page.locator("[data-admin-refresh]").count() == 0:
            return
        time.sleep(1)
    raise AssertionError(f"process {pid} did not finish")


def main():
    rest = Rest()
    collection = rest.test_collection()
    print("collection:", collection["handle"])
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 900})
            page = context.new_page()
            page.on("dialog", lambda d: d.accept())
            login(page, "/admin/curation-tasks")
            expect(page.locator("h1")).to_have_text("System curation tasks")

            # curation: noop on the test collection
            page.get_by_label("Task:").select_option("noop")
            page.get_by_label("Handle:").fill(collection["handle"])
            page.get_by_role("button", name="Start").click()
            expect(page.locator(".flash-success")).to_contain_text("The curation task has been started successfully")
            pid = process_id(page)
            wait_done(page, pid)
            expect(page.locator("main")).to_contain_text(f"-i {collection['handle']}")
            expect(page.locator("main")).to_contain_text("COMPLETED")
            page.get_by_role("link", name="Retrieve process output").click()
            expect(page.locator(".admin-log")).to_contain_text("Curation task: noop performed on")
            print("curation ok:", pid)
            # the log file downloads with the session
            with page.expect_download() as download:
                page.locator("a[href^='/processes/files/']").first.click()
            assert download.value.suggested_filename.endswith(".log")

            # export metadata of the test collection (selector -> confirm -> process)
            page.goto(f"{PLAIN}/admin/export/metadata")
            page.locator("main").get_by_role("searchbox").fill('"plaintest admin collection"')
            page.locator("main").get_by_role("button", name="Search").click()
            page.get_by_role("link", name=collection["name"]).click()
            expect(page.locator("h1")).to_contain_text(f"Export metadata for {collection['name']}")
            page.get_by_role("button", name="Export").click()
            export_id = process_id(page)
            wait_done(page, export_id)
            csv_link = page.locator("a[href$='.csv']")
            expect(csv_link).to_have_count(1)
            with page.expect_download() as download:
                csv_link.click()
            csv_path = download.value.path()
            print("metadata export ok:", export_id)

            # metadata import of that CSV, validate only (default)
            page.goto(f"{PLAIN}/admin/metadata-import")
            expect(page.get_by_label("Validate Only")).to_be_checked()
            page.get_by_role("button", name="Proceed").click()  # no file: the browser blocks (required)
            assert "/admin/metadata-import" in page.url
            page.get_by_label("Drop a metadata CSV to import").set_input_files(csv_path)
            page.get_by_role("button", name="Proceed").click()
            pid = process_id(page)
            wait_done(page, pid)
            expect(page.locator("main")).to_contain_text("-v true")
            page.get_by_role("link", name="Retrieve process output").click()
            expect(page.locator(".admin-log")).to_contain_text("The script has completed")
            print("metadata import (validate) ok:", pid)

            # batch export of the collection, then validate the zip in batch import
            page.goto(f"{PLAIN}/admin/export/batch/{collection['uuid']}")
            page.get_by_role("button", name="Export").click()
            pid = process_id(page)
            wait_done(page, pid)
            with page.expect_download() as download:
                page.locator("a[href$='.zip']").click()
            zip_path = download.value.path()
            page.goto(f"{PLAIN}/admin/batch-import")
            page.get_by_role("link", name="Select Collection").click()
            page.locator("main").get_by_role("searchbox").fill('"plaintest admin collection"')
            page.locator("main").get_by_role("button", name="Search").click()
            page.get_by_role("link", name=collection["name"]).click()
            expect(page.locator("main")).to_contain_text(collection["name"])
            page.get_by_label("Drop a batch ZIP to import").set_input_files(zip_path)
            page.get_by_role("button", name="Proceed").click()
            pid = process_id(page)
            wait_done(page, pid)
            expect(page.locator("main")).to_contain_text(f"--collection {collection['uuid']}")
            page.get_by_role("link", name="Retrieve process output").click()
            expect(page.locator(".admin-log")).to_contain_text("End of Test Run")
            print("batch import (validate) ok:", pid)

            # new process: curate with -v, from the form built from the script
            page.goto(f"{PLAIN}/processes/new")
            page.get_by_label("Script").select_option("curate")  # submits itself (JS)
            page.wait_for_url(re.compile(r"script=curate"))
            page.get_by_role("textbox", name="--task (Parameter value)").fill("noop")
            page.get_by_role("textbox", name="--id (Parameter value)").fill(collection["handle"])
            page.locator("#f-p--v").check()
            page.get_by_role("button", name="Save").click()
            expect(page.locator(".flash-success")).to_contain_text("The process was successfully created")
            pid = process_id(page)
            expect(page.locator("tr.row-highlight")).to_contain_text(str(pid))
            wait_done(page, pid)
            expect(page.locator("main")).to_contain_text("-t noop")
            print("new process ok:", pid)

            # create similar process: prefilled
            page.get_by_role("link", name="Create similar process").click()
            expect(page.get_by_role("textbox", name="--task (Parameter value)").first).to_have_value("noop")

            storage = context.storage_state()
            shoot(browser, "/processes", "processes-overview", storage)
            shoot(browser, f"/processes/{started[0]}?log", "process-detail", storage)
            shoot(browser, "/processes/new?script=metadata-import", "process-new", storage)
            shoot(browser, "/admin/curation-tasks", "curation-tasks", storage, mobile=False)
            shoot(browser, "/admin/metadata-import", "metadata-import", storage)
            shoot(browser, "/admin/batch-import", "batch-import", storage, mobile=False)
            shoot(browser, "/admin/export/metadata", "export-metadata", storage, mobile=False)

            # bulk delete through the overview: tick this run's processes
            page.goto(f"{PLAIN}/processes")
            for pid in started:
                box = page.locator(f"input[name=id][value='{pid}']")
                if box.count():
                    box.check()
            page.get_by_role("button", name=re.compile("^Delete")).first.click()
            expect(page.locator(".flash-success")).to_contain_text("successfully deleted")
            browser.close()
    finally:
        for pid in started:
            rest.delete(f"/api/system/processes/{pid}")
        left = [pid for pid in started if rest.get(f"/api/system/processes/{pid}")]
        print("processes left:", left)
        assert not left
    print("admin_processes: OK")


if __name__ == "__main__":
    main()
