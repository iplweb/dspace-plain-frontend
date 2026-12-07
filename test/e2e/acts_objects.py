"""End-to-end check of the dspace-iplweb object actions for visitors
(plugins iplweb-share, iplweb-citation, iplweb-follow; Playwright, Python).

Item page: Cite panel (preview loads, format change, last format remembered,
copy with the Clipboard API, download), Share menu (copy link, e-mail link).
Citation page without JavaScript. Community page: Follow menu (copy the feed
address, login link), feed autodiscovery in the head. Screenshots (light and
dark, desktop and mobile) go to SHOTS. Read-only: nothing is written.

    cd ~/Programowanie/bpp && PLAIN_URL=http://localhost:4437 uv run python -I \\
        ~/Programowanie/dspace-plain-frontend-acts/test/e2e/acts_objects.py

The server must run with PLUGINS=./plugins/iplweb-share/index.mjs,
./plugins/iplweb-citation/index.mjs,./plugins/iplweb-follow/index.mjs.
"""
import json
import os
import re
import urllib.request

from playwright.sync_api import expect, sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4437")
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
SHOTS = os.environ.get("SHOTS", "/tmp/claude-1000/s/701897751593/scratchpad/shots-acts")


def rest(path):
    with urllib.request.urlopen(f"{REST}{path}") as r:
        return json.load(r)


def pick_item():
    """A publication of the demo data with a journal (several citation fields)."""
    found = rest("/api/discover/search/objects?dsoType=ITEM&f.entityType=Publication,equals&size=50")
    for o in found["_embedded"]["searchResult"]["_embedded"]["objects"]:
        item = o["_embedded"]["indexableObject"]
        if item["metadata"].get("dc.contributor.author") and item["metadata"].get("dc.date.issued"):
            return item
    raise AssertionError("no publication with authors and a date in the demo data")


def top_community():
    return rest("/api/core/communities/search/top?size=1&sort=dc.title,ASC")["_embedded"]["communities"][0]


def shot(page, name):
    os.makedirs(SHOTS, exist_ok=True)
    page.screenshot(path=os.path.join(SHOTS, f"{name}.png"), full_page=False)


def main():
    item = pick_item()
    title = item["metadata"]["dc.title"][0]["value"]
    community = top_community()
    print("item:", item["uuid"], title)
    print("community:", community["uuid"], community["name"])
    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ---- item page, desktop, light ------------------------------------------
        context = browser.new_context(viewport={"width": 1280, "height": 900}, color_scheme="light")
        context.grant_permissions(["clipboard-read", "clipboard-write"], origin=PLAIN)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(f"{PLAIN}/items/{item['uuid']}")
        cite = page.locator("details.iplweb-cite")
        share = page.locator("details.iplweb-share")
        expect(cite.locator("summary")).to_have_text("Cite")
        expect(share.locator("summary")).to_have_text("Share")
        # without JS the form has a "Show" button; the script hides it
        expect(cite.locator("[data-cite-show]")).to_be_hidden()

        cite.locator("summary").click()
        preview = cite.locator("[data-cite-preview]")
        expect(preview).to_contain_text(title)
        expect(preview.locator(".csl-entry")).to_be_visible()
        shot(page, "item-cite-apa-light")
        cite.locator("select").select_option("bibtex")
        expect(preview.locator("pre")).to_contain_text("@")
        assert page.evaluate("localStorage.getItem('dsIplwebCitationStyle')") == "bibtex"
        cite.locator("[data-cite-copy]").click()
        expect(page.locator(".iplweb-cite-toast")).to_have_text("Citation copied to the clipboard")
        copied = page.evaluate("navigator.clipboard.readText()")
        assert copied.startswith("@"), copied
        with page.expect_download() as d:
            cite.locator("[data-cite-download]").click()
        assert d.value.suggested_filename.endswith(".bib"), d.value.suggested_filename
        cite.locator("select").select_option("vancouver")
        expect(preview.locator(".csl-left-margin")).to_be_visible()
        shot(page, "item-cite-vancouver-light")
        page.keyboard.press("Escape")
        expect(cite.locator(".iplweb-cite-panel")).to_be_hidden()

        # remembered on the next visit
        page.reload()
        cite.locator("summary").click()
        expect(cite.locator("select")).to_have_value("vancouver")
        expect(preview.locator(".csl-left-margin")).to_be_visible()
        page.mouse.click(5, 5)
        expect(cite.locator(".iplweb-cite-panel")).to_be_hidden()

        # share: Chromium on Linux has no navigator.share: the menu
        share.locator("summary").click()
        menu = share.locator(".iplweb-share-menu")
        expect(menu).to_be_visible()
        expect(share.locator("[data-share-manual]")).to_be_hidden()
        mail = share.get_by_role("link", name="Send by e-mail")
        assert mail.get_attribute("href").startswith("mailto:?subject="), mail.get_attribute("href")
        shot(page, "item-share-light")
        share.get_by_role("button", name="Copy link").click()
        expect(page.locator(".iplweb-share-toast")).to_have_text("Link copied")
        url = page.evaluate("navigator.clipboard.readText()")
        assert url == share.get_attribute("data-url"), url
        assert "?" not in url and "#" not in url
        expect(menu).to_be_hidden()
        context.close()

        # ---- copying refused: the address / text shown selected ----------------------
        context = browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()
        page.add_init_script("Object.defineProperty(navigator, 'clipboard', { value: undefined });")
        page.goto(f"{PLAIN}/items/{item['uuid']}")
        page.locator("details.iplweb-share summary").click()
        page.get_by_role("button", name="Copy link").click()
        field = page.locator("details.iplweb-share [data-share-url]")
        expect(field).to_be_visible()
        expect(field).to_be_focused()
        page.keyboard.press("Escape")
        page.locator("details.iplweb-cite summary").click()
        page.locator("details.iplweb-cite [data-cite-copy]").click()
        expect(page.locator("details.iplweb-cite [data-cite-manual] textarea")).to_be_focused()
        context.close()

        # ---- dark, mobile -------------------------------------------------------
        context = browser.new_context(viewport={"width": 390, "height": 844}, color_scheme="dark", is_mobile=True)
        page = context.new_page()
        page.goto(f"{PLAIN}/items/{item['uuid']}")
        page.locator("details.iplweb-cite summary").click()
        expect(page.locator("details.iplweb-cite [data-cite-preview]")).to_contain_text(title)
        shot(page, "item-cite-mobile-dark")
        page.keyboard.press("Escape")
        page.goto(f"{PLAIN}/communities/{community['uuid']}")
        page.locator("details.iplweb-follow summary").click()
        shot(page, "community-follow-mobile-dark")
        context.close()

        context = browser.new_context(viewport={"width": 1280, "height": 900}, color_scheme="dark")
        page = context.new_page()
        page.goto(f"{PLAIN}/items/{item['uuid']}")
        page.locator("details.iplweb-cite summary").click()
        expect(page.locator("details.iplweb-cite .csl-entry")).to_be_visible()
        shot(page, "item-cite-dark")
        page.keyboard.press("Escape")
        page.locator("details.iplweb-share summary").click()
        shot(page, "item-share-dark")
        context.close()

        # ---- citation page without JavaScript ------------------------------------------
        context = browser.new_context(viewport={"width": 1280, "height": 900}, java_script_enabled=False, locale="pl-PL",
                                      extra_http_headers={"Accept-Language": "pl"})
        page = context.new_page()
        page.goto(f"{PLAIN}/items/{item['uuid']}")
        page.locator("details.iplweb-cite summary").click()
        page.locator("details.iplweb-cite select").select_option("iso690")
        page.locator("details.iplweb-cite").get_by_role("button", name="Pokaż").click()
        assert re.search(r"/items/[0-9a-f-]+/cite\?style=iso690$", page.url), page.url
        expect(page.locator("h1")).to_have_text("Eksportuj cytowanie")
        expect(page.locator("[data-cite-preview]")).to_contain_text(title)
        expect(page.locator("[data-cite-copy]")).to_be_hidden()
        shot(page, "cite-page-nojs-pl")
        with page.expect_download() as d:
            page.get_by_role("link", name=re.compile("Pobierz")).click()
        assert d.value.suggested_filename.endswith("-iso690.txt"), d.value.suggested_filename
        # follow menu without JS: the feed address is there to copy
        page.goto(f"{PLAIN}/communities/{community['uuid']}")
        page.locator("details.iplweb-follow summary").click()
        expect(page.locator("details.iplweb-follow [data-follow-url]")).to_be_visible()
        shot(page, "community-follow-nojs-pl")
        page.locator("details.iplweb-share summary").click()
        expect(page.locator("details.iplweb-share [data-share-url]")).to_be_visible()
        context.close()

        # ---- community page: follow menu, feeds ---------------------------------------
        context = browser.new_context(viewport={"width": 1280, "height": 900}, color_scheme="light")
        context.grant_permissions(["clipboard-read", "clipboard-write"], origin=PLAIN)
        page = context.new_page()
        page.goto(f"{PLAIN}/communities/{community['uuid']}")
        rss = page.locator('head link[type="application/rss+xml"]')
        expect(rss).to_have_count(1)
        href = rss.get_attribute("href")
        assert f"scope={community['uuid']}" in href and "format=rss" in href, href
        expect(page.locator('head link[type="application/atom+xml"]')).to_have_count(1)
        with urllib.request.urlopen(href.replace("http://bequiet:8095/server", REST)) as r:
            assert b"<rss" in r.read(2000)
        follow = page.locator("details.iplweb-follow")
        follow.locator("summary").click()
        expect(follow.get_by_role("link", name="Log in")).to_have_attribute("href", f"/login?next=%2Fcommunities%2F{community['uuid']}")
        shot(page, "community-follow-light")
        follow.get_by_role("button", name="Copy RSS feed address").click()
        expect(page.locator(".iplweb-follow-toast")).to_have_text("Feed address copied")
        assert page.evaluate("navigator.clipboard.readText()") == href
        expect(page.locator(".search-head a.rss")).to_be_hidden()
        page.goto(f"{PLAIN}/search?query=dengue")
        expect(page.locator('head link[type="application/rss+xml"]')).to_have_count(1)
        context.close()
        browser.close()
        assert not errors, errors
    print("OK, screenshots in", SHOTS)


if __name__ == "__main__":
    main()
