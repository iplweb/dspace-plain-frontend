"""E2E: access control (plugins/admin-access) — e-people, groups with members
and subgroups, bulk access control.

Creates an e-person and two groups named "plaintest-…", changes them, deletes
them (also in `finally`). Bulk access runs on the item "plaintest admin item"
of the community "plain tests: admin" (mode "add", openaccess) and the
process it started is deleted at the end. Never presses "Reset password"
(real e-mail) and never impersonates or logs out.

    PLAIN_URL=http://localhost:4434 REST=http://127.0.0.1:8089/server \\
    PLAIN_USER=... PLAIN_PASSWORD=... SHOTS=/tmp/shots python test/e2e/admin_access.py
"""
import pathlib
import re
import sys
import time
import urllib.parse

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # python -I: no script dir on the path
from admin_common import PLAIN, Rest, login, shoot  # noqa: E402

STAMP = time.strftime("%Y%m%d%H%M%S")
EMAIL = f"plaintest-{STAMP}@example.org"
GROUP_A = f"plaintest-group-{STAMP}-a"
GROUP_B = f"plaintest-group-{STAMP}-b"
ITEM = "plaintest admin item"


def find_group(rest, name):
    found = rest.get("/api/eperson/groups/search/byMetadata?" + urllib.parse.urlencode({"query": name, "size": 20}))
    return next((g for g in (found or {}).get("_embedded", {}).get("groups", []) if g["name"] == name), None)


def find_person(rest):
    return rest.get("/api/eperson/epersons/search/byEmail?" + urllib.parse.urlencode({"email": EMAIL}))


def flash(page, text):
    expect(page.locator(".flash-success")).to_contain_text(text)


def main():
    rest = Rest()
    processes = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 900})
            page = context.new_page()
            page.on("dialog", lambda d: d.accept())  # data-confirm of delete buttons
            login(page, "/access-control/epeople")
            main_ = page.locator("main")
            expect(page.locator("h1")).to_have_text("EPeople")

            # e-people: search by metadata, then by e-mail (exact)
            main_.get_by_placeholder("Search people...").fill("agent-admin")
            main_.get_by_role("button", name="Search").click()
            expect(main_.locator("table")).to_contain_text("agent-admin@plain-demo.test")
            main_.get_by_label("Search", exact=True).select_option("email")  # the scope select
            main_.get_by_placeholder("Search people...").fill("agent-admin@plain-demo.test")
            main_.get_by_role("button", name="Search").click()
            expect(main_.locator("tbody tr")).to_have_count(1)
            state = context.storage_state()
            shoot(browser, "/access-control/epeople", "access-epeople-list", state)

            # create an e-person
            main_.get_by_role("link", name="Add EPerson").click()
            main_.get_by_label("First name").fill("Plaintest")
            main_.get_by_label("Last name").fill("Person")
            main_.get_by_label("Email").fill(EMAIL)
            main_.get_by_role("button", name="Create EPerson").click()
            flash(page, 'Successfully created EPerson "Plaintest Person"')
            person = find_person(rest)
            assert person and person["canLogIn"] is True, person
            # the same e-mail again is refused
            page.goto(f"{PLAIN}/access-control/epeople/create")
            main_.get_by_label("First name").fill("X")
            main_.get_by_label("Last name").fill("Y")
            main_.get_by_label("Email").fill(EMAIL)
            main_.get_by_role("button", name="Create EPerson").click()
            expect(main_.locator(".ui-errors")).to_contain_text("This email is already taken")

            # edit: last name and "requires certificate"
            page.goto(f"{PLAIN}/access-control/epeople/{person['uuid']}/edit")
            expect(page.locator("h1")).to_have_text("Edit EPerson")
            expect(main_).to_contain_text("This EPerson is not a member of any groups")
            main_.get_by_label("Last name").fill("Person2")
            main_.get_by_label("Requires certificate").check()
            main_.get_by_role("button", name="Save").click()
            flash(page, 'Successfully edited EPerson "Plaintest Person2"')
            person = find_person(rest)
            assert person["metadata"]["eperson.lastname"][0]["value"] == "Person2", person
            assert person["requireCertificate"] is True, person

            # groups: create two
            for name, description in ((GROUP_A, "first"), (GROUP_B, "")):
                page.goto(f"{PLAIN}/access-control/groups")
                main_.get_by_role("link", name="Add group").click()
                main_.get_by_label("Group name").fill(name)
                main_.get_by_label("Description").fill(description)
                main_.get_by_role("button", name="Save").click()
                flash(page, f'Successfully created Group "{name}"')
                expect(page.locator("h1")).to_have_text("Edit group")
            group_a, group_b = find_group(rest, GROUP_A), find_group(rest, GROUP_B)
            assert group_a and group_b
            edit_a = f"{PLAIN}/access-control/groups/{group_a['uuid']}/edit"

            # groups list: search
            page.goto(f"{PLAIN}/access-control/groups")
            main_.get_by_placeholder("Search groups...").fill(f"plaintest-group-{STAMP}")
            main_.get_by_role("button", name="Search").click()
            expect(main_.locator("tbody tr")).to_have_count(2)
            shoot(browser, f"/access-control/groups?query=plaintest-group-{STAMP}", "access-groups-list", state)

            # edit the description of A
            page.goto(edit_a)
            main_.get_by_label("Description").fill("changed description")
            main_.get_by_role("button", name="Save").click()
            flash(page, f'Successfully edited Group "{GROUP_A}"')
            assert find_group(rest, GROUP_A)["metadata"]["dc.description"][0]["value"] == "changed description"

            # members: find the e-person, add
            page.locator("#members").get_by_role("searchbox").fill(EMAIL)
            page.locator("#members").get_by_role("button", name="Search").click()
            page.get_by_role("button", name='Add member with name "Plaintest Person2"').click()
            flash(page, 'Successfully added member: "Plaintest Person2"')
            expect(page.locator("#members table").first).to_contain_text(EMAIL)
            # subgroups: find B, add
            page.locator("#subgroups").get_by_role("searchbox").fill(GROUP_B)
            page.locator("#subgroups").get_by_role("button", name="Search").click()
            page.get_by_role("button", name=f'Add subgroup with name "{GROUP_B}"').click()
            flash(page, f'Successfully added subgroup: "{GROUP_B}"')
            members = rest.get(f"/api/eperson/groups/{group_a['uuid']}/epersons")["_embedded"]["epersons"]
            subgroups = rest.get(f"/api/eperson/groups/{group_a['uuid']}/subgroups")["_embedded"]["subgroups"]
            assert [e["uuid"] for e in members] == [person["uuid"]], members
            assert [g["uuid"] for g in subgroups] == [group_b["uuid"]], subgroups
            shoot(browser, f"/access-control/groups/{group_a['uuid']}/edit", "access-group-edit", state, mobile=False)

            # the person's page lists the group
            page.goto(f"{PLAIN}/access-control/epeople/{person['uuid']}/edit")
            expect(main_.locator("table")).to_contain_text(GROUP_A)
            shoot(browser, f"/access-control/epeople/{person['uuid']}/edit", "access-eperson-edit", state, mobile=False)

            # remove member and subgroup
            page.goto(edit_a)
            page.get_by_role("button", name='Remove member with name "Plaintest Person2"').click()
            flash(page, 'Successfully deleted member: "Plaintest Person2"')
            page.get_by_role("button", name=f'Remove subgroup with name "{GROUP_B}"').click()
            flash(page, f'Successfully deleted subgroup: "{GROUP_B}"')
            assert not rest.get(f"/api/eperson/groups/{group_a['uuid']}/epersons")["_embedded"]["epersons"]

            # delete the groups (A from its page, B from the list) and the person
            page.goto(edit_a)
            main_.get_by_role("button", name="Delete Group").click()
            flash(page, f'Successfully deleted group "{GROUP_A}"')
            page.goto(f"{PLAIN}/access-control/groups?query={GROUP_B}")
            main_.get_by_role("button", name=f'Delete "{GROUP_B}"').click()
            flash(page, f'Successfully deleted group "{GROUP_B}"')
            assert find_group(rest, GROUP_A) is None and find_group(rest, GROUP_B) is None
            page.goto(f"{PLAIN}/access-control/epeople/{person['uuid']}/edit")
            main_.get_by_role("button", name="Delete EPerson").click()
            flash(page, 'Successfully deleted EPerson "Plaintest Person2"')
            assert find_person(rest) is None

            # bulk access: select the test item, add openaccess to the item
            page.goto(f"{PLAIN}/access-control/bulk-access?" + urllib.parse.urlencode({"query": f'"{ITEM}"'}))
            main_.get_by_role("checkbox", name=ITEM).check()
            main_.get_by_role("button", name="Update selection").click()
            expect(main_).to_contain_text("Current selection(1)")
            shoot(browser, page.url.replace(PLAIN, ""), "access-bulk", state)
            main_.get_by_label("Item's Metadata").check()
            main_.get_by_label("Add to existing ones").first.check()
            main_.locator('select[name="item_name"]').first.select_option("openaccess")
            main_.get_by_role("button", name="Execute").click()
            flash(page, "The process was successfully created")
            m = re.search(r"/processes/(\d+)", page.url)
            assert m, page.url
            processes.append(int(m.group(1)))
            for _ in range(30):
                status = rest.get(f"/api/system/processes/{processes[-1]}")["processStatus"]
                if status in ("COMPLETED", "FAILED"):
                    break
                time.sleep(1)
            assert status == "COMPLETED", status
            parameters = rest.get(f"/api/system/processes/{processes[-1]}")["parameters"]
            assert {"name": "-f", "value": "data.json"} in parameters, parameters
            print("bulk access process", processes[-1], status)
            browser.close()
        print("OK")
    finally:
        for name in (GROUP_A, GROUP_B):
            group = find_group(rest, name)
            if group:
                rest.delete(f"/api/eperson/groups/{group['uuid']}")
        person = find_person(rest)
        if person:
            rest.delete(f"/api/eperson/epersons/{person['uuid']}")
        for pid in processes:
            rest.delete(f"/api/system/processes/{pid}")


if __name__ == "__main__":
    main()
