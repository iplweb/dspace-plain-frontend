"""The search field in the header keeps a usable width, in a real browser.

Run by test/header-search.test.mjs (it starts the site on a fake DSpace, logs
in and names the themes); not meant to be run alone. Reads JSON from stdin:

    {"sites": [{"name": "plain", "base": "http://127.0.0.1:1234", "cookie": "plain_session=...",
                "min": 192}], "browsers": ["chromium"], "shots": "/tmp/x" or null}

and writes one JSON line per site, browser, window width and state (anonymous,
admin sidebar expanded, collapsed):

    {"site": "plain", "browser": "chromium", "width": 1024, "state": "open", "search": 752, "problems": []}

Checked: the search field is visible and at least `min` px wide (a theme with
a magnifier that opens on focus gives a smaller min), the page is not wider
than the window and no part of the header bar sticks out of it, also with two
more links in the menu (a long menu moves the search down, never squeezes it).

    uv run --no-project --with playwright python test/e2e/header_search.py < job.json
"""
import json
import sys

from playwright.sync_api import sync_playwright

WIDTHS = (375, 768, 900, 1024, 1280)

MEASURE = """(min) => {
  const problems = [];
  const input = document.querySelector('.site-header .quick-search input');
  const box = input.getBoundingClientRect();
  if (!input.checkVisibility() || box.width < min) problems.push(`search ${Math.round(box.width)}px wide (< ${min})`);
  const over = document.documentElement.scrollWidth - innerWidth;
  if (over > 1) problems.push(`page ${over}px wider than the window`);
  const bar = document.querySelector('.site-header .bar').getBoundingClientRect();
  for (const el of document.querySelectorAll('.site-header .bar > *')) {
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > Math.min(bar.right, innerWidth) + 1 || r.left < bar.left - 1)) problems.push(`${el.className} sticks out of the bar`);
  }
  return { search: Math.round(box.width), problems };
}"""

LONGER = """() => {
  const nav = document.querySelector('.site-header .main-nav');
  for (const text of ['Statystyki', 'Nowości w repozytorium']) {
    const a = document.createElement('a');
    a.href = '#';
    a.textContent = text;
    nav.append(a);
  }
}"""


def check(browser, site, width, state, shots):
    context = browser.new_context(viewport={"width": width, "height": 800})
    if state != "anonymous":
        name, value = site["cookie"].split("=", 1)
        context.add_cookies([{"name": name, "value": value, "url": site["base"], "sameSite": "Lax"}])
        context.add_init_script(f"localStorage.setItem('plain-sidebar', '{state}')")
    page = context.new_page()
    page.goto(site["base"] + ("/community-list" if state == "anonymous" else "/profile"), wait_until="networkidle")
    result = page.evaluate(MEASURE, site["min"])
    if shots:
        page.screenshot(path=f"{shots}/{site['name']}-{browser.browser_type.name}-{width}-{state}.png",
                        clip={"x": 0, "y": 0, "width": width, "height": 240})
    page.evaluate(LONGER)
    longer = page.evaluate(MEASURE, site["min"])
    result["problems"] += [f"with a longer menu: {p}" for p in longer["problems"]]
    context.close()
    return result


def main():
    job = json.load(sys.stdin)
    with sync_playwright() as p:
        for name in job["browsers"]:
            browser = getattr(p, name).launch()
            for site in job["sites"]:
                for width in WIDTHS:
                    for state in ("anonymous", "open", "closed"):
                        result = check(browser, site, width, state, job.get("shots"))
                        print(json.dumps({"site": site["name"], "browser": name, "width": width, "state": state, **result}), flush=True)
            browser.close()


if __name__ == "__main__":
    main()
