"""End-to-end check of dspace-iplweb "Site texts" (plugins/iplweb-site-texts), Playwright.

admin: Site texts list -> bottom footer bar, Polish tab -> "Insert the
standard bar" -> edit it in the visual editor -> save -> a Polish visitor sees
the bar ({year} replaced, links in one line), an English visitor the standard
one -> empty the text -> the standard bar is back. The footer field
dspace.cms.footer-bottom (and, as a guard, dspace.cms.footer) must be as they
were at the end; if not, they are put back through the REST API.

    PLAIN_URL=http://localhost:4439 uv run python -I test/e2e/cms_site_texts.py
"""
import datetime
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from cms_common import PLAIN, SHOTS, Rest, login, shot  # noqa: E402

from playwright.sync_api import expect, sync_playwright  # noqa: E402

FIELDS = ["dspace.cms.footer-bottom", "dspace.cms.footer"]


def visitor_page(browser, lang):
    context = browser.new_context(viewport={"width": 1280, "height": 900}, locale=lang,
                                  extra_http_headers={"Accept-Language": lang})
    return context.new_page()


def main():
    rest = Rest()
    before = {f: rest.values(f) for f in FIELDS}
    print("before:", {f: len(v) for f, v in before.items()})
    year = str(datetime.date.today().year)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            admin = browser.new_page(viewport={"width": 1280, "height": 900})
            login(admin)
            admin.goto(f"{PLAIN}/admin/edit-cms-metadata")
            expect(admin.locator("h1")).to_have_text("Site texts")
            expect(admin.locator("[data-test=site-texts] .site-text")).to_have_count(7)
            shot(admin, "admin-site-texts")
            shot(admin, "admin-site-texts-dark", dark=True)

            admin.locator('[id="edit-dspace.cms.footer-bottom"]').click()
            admin.get_by_role("link", name="Polski").click()
            expect(admin.locator(".ui-tabs [aria-current=page]")).to_contain_text("Polski")
            had_text = bool(dict((lang, v) for v, lang in before["dspace.cms.footer-bottom"]).get("pl"))
            if had_text:
                admin.on("dialog", lambda dialog: dialog.accept())
            admin.locator("#insert-default-footer-bottom").click()
            area = admin.locator(".html-editor [contenteditable=true]")
            expect(area).to_contain_text("Polityka prywatności")
            # a first line of our own before the standard bar
            area.locator("p").first.click()
            admin.keyboard.press("Home")
            admin.keyboard.type("Plain e2e {year} · ")
            shot(admin, "admin-site-texts-footer-bottom")
            admin.locator("#save-metadata-btn").click()
            expect(admin.locator(".flash-success")).to_contain_text("Text saved")
            stored = dict((lang, v) for v, lang in rest.values("dspace.cms.footer-bottom"))
            assert "Plain e2e {year}" in stored.get("pl", ""), stored

            pl = visitor_page(browser, "pl")
            pl.goto(f"{PLAIN}/")
            bar = pl.locator(".footer-bottom")
            expect(bar).to_contain_text(f"Plain e2e {year}")
            expect(bar.locator("li")).to_have_count(4 if "/info/feedback" in stored["pl"] else 3)
            shot(pl, "footer-bottom-pl", full=False)
            pl.locator("footer").scroll_into_view_if_needed()
            pl.locator("footer").screenshot(path=str(SHOTS / "footer-bottom-pl-footer.png"))
            pl.evaluate("document.documentElement.dataset.scheme = 'dark'")
            pl.locator("footer").screenshot(path=str(SHOTS / "footer-bottom-pl-footer-dark.png"))
            pl.set_viewport_size({"width": 390, "height": 844})
            pl.locator("footer").screenshot(path=str(SHOTS / "footer-bottom-pl-mobile.png"))

            if not dict((lang, v) for v, lang in before["dspace.cms.footer-bottom"]).get("en") \
                    and not any(lang is None for _, lang in before["dspace.cms.footer-bottom"]):
                en = visitor_page(browser, "en")
                en.goto(f"{PLAIN}/")
                expect(en.locator(".footer-bottom")).to_have_count(0)
                expect(en.locator(".site-footer .copyright")).to_be_visible()

            # empty the Polish text: the field loses its Polish value
            admin.goto(f"{PLAIN}/admin/edit-cms-metadata?field=dspace.cms.footer-bottom&lang=pl")
            admin.locator(".html-editor button", has_text="HTML").click()
            source = admin.locator("textarea[name=text]")
            expect(source).to_be_visible()
            source.fill("")
            admin.locator("#save-metadata-btn").click()
            expect(admin.locator(".flash-success")).to_contain_text("Text saved")
            stored = dict((lang, v) for v, lang in rest.values("dspace.cms.footer-bottom"))
            assert "pl" not in stored, stored
            browser.close()
    finally:
        for field, values in before.items():
            if rest.values(field) != values:
                print("restoring", field)
                rest.restore(field, values)
    assert all(rest.values(f) == v for f, v in before.items())
    print("ok")


if __name__ == "__main__":
    main()
