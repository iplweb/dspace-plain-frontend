"""Metadata in the interface language, in a browser: on the community list, a
collection page and an item page, in Polish and in English, the names of
communities and collections are the ones in that language, the item keeps its
original title with the English title labelled under it, its abstract and
keywords are the ones in that language and the discipline (tagged pl) stays on
the English page; the full record shows every value. Light and dark mode.
test/metadata-languages.test.mjs checks the same HTML without a browser.

Against the demo backend (test/fixtures/multilingual.mjs):

    node test/e2e/languages-demo.mjs 4497 &
    REST=http://127.0.0.1:4497/server THEME=iplweb SITE_DIR=<site> \\
      PLUGINS=iplweb-site,iplweb-portal PORT=4496 node src/main.mjs &
    cd ~/Programowanie/bpp && PLAIN_URLS=http://localhost:4496 uv run python -I \\
      ~/Programowanie/dspace-plain-frontend/test/e2e/metadata_languages.py

PLAIN_URLS takes several sites, comma-separated (one per theme or layout).
SHOTS=<dir> also saves screenshots (<site>-<page>-<lang>-<mode>.png).
Reads only; exits 1 on a problem.
"""
import json
import os
import sys
from urllib.parse import quote

from playwright.sync_api import sync_playwright

URLS = [u for u in os.environ.get("PLAIN_URLS", "http://localhost:4496").split(",") if u]
MODES = [m for m in os.environ.get("MODES", "light,dark").split(",") if m]
SHOTS = os.environ.get("SHOTS")

COMMUNITY = "7761cb93-0000-4000-8000-000000000001"
COLLECTION = "63e144cc-0000-4000-8000-000000000002"
ITEM = "0ce95c8a-0000-4000-8000-000000000003"
TITLE = "Lokalni liderzy bezpieczeństwa. Dynamiczne sieci współdziałania"
ENGLISH_TITLE = "Local security leaders. Dynamic networks of cooperation"
DISCIPLINE = "nauki o bezpieczeństwie"

# page -> language -> (texts that must be visible, texts that must not be on the page)
EXPECT = {
    "community-list": ("/community-list", {
        "pl": (["Wydawnictwo Akademii Pożarniczej", "Publikacje pracowników"], ["Fire University Press", "Staff publications"]),
        "en": (["Fire University Press", "Staff publications"], ["Wydawnictwo Akademii Pożarniczej", "Publikacje pracowników"]),
    }),
    "collection": (f"/collections/{COLLECTION}", {
        "pl": (["Monografie", "Wydawnictwo Akademii Pożarniczej", "Monografie naukowe Akademii."],
               ["Monographs", "Fire University Press", "Scholarly monographs"]),
        "en": (["Monographs", "Fire University Press", "Scholarly monographs of the Academy."],
               ["Fire University Press Monografie", "Monografie naukowe", "Wydawnictwo Akademii Pożarniczej"]),
    }),
    "item": (f"/items/{ITEM}", {
        "pl": ([TITLE, "Tytuł w języku angielskim", ENGLISH_TITLE, "Monografia koncentruje się", "przywództwo lokalne",
                DISCIPLINE, "Monografie"],
               ["The monograph focuses", "local leadership", "Monographs"]),
        "en": ([TITLE, "English title", ENGLISH_TITLE, "The monograph focuses", "local leadership", "civil protection",
                DISCIPLINE, "Monographs", "Fire University Press"],
               ["Monografia koncentruje się", "przywództwo lokalne", "ochrona ludności"]),
    }),
    "full": (f"/items/{ITEM}/full", {
        "pl": ([TITLE, ENGLISH_TITLE, "Monografia koncentruje się", "The monograph focuses", "przywództwo lokalne",
                "local leadership"], []),
        "en": ([TITLE, ENGLISH_TITLE, "Monografia koncentruje się", "The monograph focuses", "przywództwo lokalne",
                "local leadership"], []),
    }),
}

LOCALE = {"pl": "pl-PL", "en": "en-GB"}
# the consent notice answered for every app (plugins/cookies/consent.mjs), so it does not cover the screenshots
CONSENT = quote(json.dumps({"authentication": True, "preferences": True, "acknowledgement": True,
                            "correlation-id": False, "matomo": False, "google-analytics": False},
                           separators=(",", ":")))


def main():
    problems = []
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for base in URLS:
            site = base.split("//")[-1].replace(":", "-").replace("/", "-")
            for lang in ("pl", "en"):
                for mode in MODES:
                    context = browser.new_context(locale=LOCALE[lang], color_scheme=mode,
                                                  viewport={"width": 1280, "height": 900})
                    # the consent notice answered (it would cover the page in the screenshots)
                    context.add_cookies([{"name": "orejime-anonymous", "url": base, "value": CONSENT}])
                    page = context.new_page()
                    for name, (path, by_lang) in EXPECT.items():
                        must, must_not = by_lang[lang]
                        response = page.goto(base + path)
                        where = f"{base}{path} [{lang}, {mode}]"
                        if not response or response.status != 200:
                            problems.append(f"{where}: HTTP {response.status if response else '-'}")
                            continue
                        if page.evaluate("document.documentElement.lang") != lang:
                            problems.append(f"{where}: <html lang> is {page.evaluate('document.documentElement.lang')}")
                        main_text = page.locator("main").inner_text()
                        for text in must:
                            if text not in main_text:
                                problems.append(f"{where}: missing {text!r}")
                        for text in must_not:
                            if text in main_text:
                                problems.append(f"{where}: should not show {text!r}")
                        if name == "item":
                            alt = page.locator(".alternative-title .value")
                            if alt.count() != 1 or alt.first.get_attribute("lang") != "en":
                                problems.append(f"{where}: the English title is not one value with lang=en")
                            if page.locator("h1").first.inner_text().strip() != TITLE:
                                problems.append(f"{where}: the heading is not the original title")
                        if SHOTS:
                            page.screenshot(path=os.path.join(SHOTS, f"{site}-{name}-{lang}-{mode}.png"), full_page=True)
                    context.close()
        browser.close()
    for problem in problems:
        print(problem)
    print("OK" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
