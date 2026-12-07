"""E2E: metadata schemas and fields, bitstream formats (plugins/admin-registries).

Creates the schema "plaintestx" (with a field) and the bitstream format
"plaintest-format", changes and deletes them through the pages. Whatever is
left after a failure is deleted through REST at the end; nothing else is
touched.

    PLAIN_URL=http://localhost:4434 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... SHOTS=/tmp/shots python test/e2e/admin_registries.py
"""
import pathlib
import sys

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # python -I: no script dir on the path
from admin_common import PLAIN, Rest, login, shoot  # noqa: E402

PREFIX = "plaintestx"
FORMAT = "plaintest-format"


def find_schema(rest):
    schemas = rest.get("/api/core/metadataschemas?size=1000")["_embedded"]["metadataschemas"]
    return next((s for s in schemas if s["prefix"] == PREFIX), None)


def list_page(rest, path, key, match, size):
    """1-based page of the list (in REST order) that shows the matching entry."""
    entries = rest.get(f"{path}?size=10000")["_embedded"][key]
    index = next(i for i, e in enumerate(entries) if match(e))
    return index // size + 1


def find_formats(rest):
    formats = rest.get("/api/core/bitstreamformats?size=1000")["_embedded"]["bitstreamformats"]
    return [f for f in formats if f["shortDescription"].startswith(FORMAT)]


def fields_of(rest, prefix):
    found = rest.get(f"/api/core/metadatafields/search/bySchema?schema={prefix}&size=100")
    return (found or {}).get("_embedded", {}).get("metadatafields", [])


def cleanup(rest):
    schema = find_schema(rest)
    if schema:
        for field in fields_of(rest, PREFIX):
            rest.delete(f"/api/core/metadatafields/{field['id']}")
        rest.delete(f"/api/core/metadataschemas/{schema['id']}")
    for f in find_formats(rest):
        rest.delete(f"/api/core/bitstreamformats/{f['id']}")


def main():
    rest = Rest()
    cleanup(rest)  # an interrupted earlier run
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 900})
            page = context.new_page()
            page.on("dialog", lambda d: d.accept())  # "Delete the selected entries?"
            login(page, "/admin/registries/metadata")
            main_ = page.locator("main")
            expect(page.locator("h1")).to_have_text("Metadata Registry")

            # a new schema: first a name Angular refuses, then a good one
            main_.get_by_label("Namespace").fill("http://example.org/plaintest")
            main_.get_by_role("textbox", name="Name", exact=True).fill("bad name")
            main_.get_by_role("button", name="Save").click()
            expect(main_.locator(".ui-error")).to_contain_text("cannot contain dots, commas or spaces")
            main_.get_by_role("textbox", name="Name", exact=True).fill(PREFIX)
            main_.get_by_role("button", name="Save").click()
            expect(page.locator(".flash-success")).to_contain_text(f'Successfully created metadata schema "{PREFIX}"')
            schema = find_schema(rest)
            assert schema and schema["namespace"] == "http://example.org/plaintest", schema

            # edit the namespace (the name is locked); the new schema may be on a later page
            schema_page = list_page(rest, "/api/core/metadataschemas", "metadataschemas", lambda s: s["prefix"] == PREFIX, 25)
            page.goto(f"{PLAIN}/admin/registries/metadata?page={schema_page}")
            main_.get_by_role("link", name=f"Edit {PREFIX}").click()
            expect(main_.locator("h2").first).to_have_text("Edit metadata schema")
            expect(main_.get_by_role("textbox", name="Name", exact=True)).to_be_disabled()
            main_.get_by_label("Namespace").fill("http://example.org/plaintest2")
            main_.get_by_role("button", name="Save").click()
            expect(page.locator(".flash-success")).to_contain_text(f'Successfully edited metadata schema "{PREFIX}"')
            assert find_schema(rest)["namespace"] == "http://example.org/plaintest2"

            # its fields: add, edit the scope note, delete
            main_.get_by_role("link", name=PREFIX, exact=True).click()
            expect(page.locator("h1")).to_have_text(f'Metadata Schema: "{PREFIX}"')
            expect(main_).to_contain_text("No metadata fields to show.")
            main_.get_by_label("Element").fill("plaintest")
            main_.get_by_label("Qualifier").fill("one")
            main_.get_by_label("Scope Note").fill("A test field")
            main_.get_by_role("button", name="Save").click()
            expect(page.locator(".flash-success")).to_contain_text('Successfully created metadata field "plaintest.one"')
            expect(main_.locator("table")).to_contain_text(f"{PREFIX}.plaintest.one")
            main_.get_by_role("link", name=f"Edit {PREFIX}.plaintest.one").click()
            expect(main_.get_by_label("Element")).to_be_disabled()
            main_.get_by_label("Scope Note").fill("Changed note")
            main_.get_by_role("button", name="Save").click()
            expect(page.locator(".flash-success")).to_contain_text('Successfully edited metadata field "plaintest.one"')
            expect(main_.locator("table")).to_contain_text("Changed note")
            assert [f["scopeNote"] for f in fields_of(rest, PREFIX)] == ["Changed note"]
            storage = context.storage_state()
            shoot(browser, f"/admin/registries/metadata/{PREFIX}", "registries-schema", storage)
            main_.get_by_label(f"Select {PREFIX}.plaintest.one").check()
            main_.get_by_role("button", name="Delete selected").click()
            expect(page.locator(".flash-success")).to_contain_text("Successfully deleted 1 metadata fields")
            assert fields_of(rest, PREFIX) == []

            # bulk delete of the schema
            shoot(browser, f"/admin/registries/metadata?page={schema_page}", "registries-metadata", storage)
            main_.get_by_role("link", name="Back").click()
            expect(page.locator("h1")).to_have_text("Metadata Registry")
            page.goto(f"{PLAIN}/admin/registries/metadata?page={schema_page}")
            main_.get_by_label(f"Select {PREFIX}").check()
            main_.get_by_role("button", name="Delete selected").click()
            expect(page.locator(".flash-success")).to_contain_text("Successfully deleted 1 metadata schemas")
            assert find_schema(rest) is None

            # bitstream formats: add, edit, delete
            page.goto(f"{PLAIN}/admin/registries/bitstream-formats")
            expect(page.locator("h1")).to_have_text("Bitstream Format Registry")
            main_.get_by_role("link", name="Add a new bitstream format").click()
            expect(main_.get_by_role("textbox", name="Name", exact=True)).to_have_attribute("required", "")  # the browser checks it
            main_.get_by_role("textbox", name="Name", exact=True).fill(FORMAT)
            main_.get_by_label("MIME Type").fill("application/x-plaintest")
            main_.get_by_label("Description").fill("Test format")
            main_.get_by_label("Support level").select_option("SUPPORTED")
            main_.get_by_label("Internal").check()
            main_.get_by_label("File extensions").first.fill("ptx")
            shoot(browser, "/admin/registries/bitstream-formats/add", "registries-format-add", storage, mobile=False)
            main_.get_by_role("button", name="Save").click()
            expect(page.locator(".flash-success")).to_contain_text("The new bitstream format was successfully created.")
            created = find_formats(rest)
            assert len(created) == 1 and created[0]["extensions"] == ["ptx"] and created[0]["internal"], created
            fid = created[0]["id"]
            page.goto(f"{PLAIN}/admin/registries/bitstream-formats/{fid}/edit")
            expect(page.locator("h1")).to_have_text(f"Bitstream format: {FORMAT}")
            shoot(browser, f"/admin/registries/bitstream-formats/{fid}/edit", "registries-format-edit", storage)
            main_.get_by_role("textbox", name="Name", exact=True).fill(f"{FORMAT} 2")
            main_.get_by_label("Support level").select_option("KNOWN")
            main_.get_by_label("Internal").uncheck()
            main_.get_by_role("button", name="Save").click()
            expect(page.locator(".flash-success")).to_contain_text("The bitstream format was successfully edited.")
            changed = rest.get(f"/api/core/bitstreamformats/{fid}")
            assert changed["shortDescription"] == f"{FORMAT} 2" and changed["supportLevel"] == "KNOWN" and not changed["internal"], changed
            shoot(browser, "/admin/registries/bitstream-formats?size=100", "registries-formats", storage)
            page.goto(f"{PLAIN}/admin/registries/bitstream-formats?size=100")
            main_.get_by_label(f"Select {FORMAT} 2").check()
            main_.get_by_role("button", name="Delete selected").click()
            expect(page.locator(".flash-success")).to_contain_text("Successfully removed 1 format(s)")
            assert find_formats(rest) == []
            browser.close()
        print("admin_registries: OK")
    finally:
        cleanup(rest)


if __name__ == "__main__":
    main()
