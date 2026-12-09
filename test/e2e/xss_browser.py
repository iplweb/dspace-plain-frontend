"""XSS in a real browser: opens pages with poisoned data and reports every
payload that ran.

Run by test/xss-browser.test.mjs (it starts the poisoning proxy and the site,
collects the addresses with the crawler and maps the numbers back to the
data); not meant to be run alone. Reads JSON from stdin:

    {"base": "http://127.0.0.1:1234", "urls": ["/", ...], "cookie": "plain_session=...",
     "browsers": ["chromium", "firefox"]}

and writes one JSON line per page to stdout:

    {"url": "/", "browser": "chromium", "ran": [12, 900004], "error": null}

On every page: a trap `window.xss(n)` set before any script of the page, then
the page's own scripts run (live search, menus), every element gets
mouseover/focus/pointer events (payloads with onmouseover, onfocus), links
with a javascript: address are clicked, and the trap is read. Nothing is
submitted, only GET pages are opened.

    uv run --no-project --with playwright python test/e2e/xss_browser.py < job.json
"""
import json
import sys

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

TRAP = """
window.__xss = [];
window.xss = (n) => { window.__xss.push(Number(n)); };
"""

PROVOKE = """
() => {
  const events = ['mouseover', 'mouseenter', 'pointerover', 'focus', 'focusin', 'mousemove', 'animationstart'];
  for (const el of document.querySelectorAll('body *')) {
    for (const type of events) {
      el.dispatchEvent(new Event(type, { bubbles: true }));
    }
  }
  for (const a of document.querySelectorAll('a[href], area[href]')) {
    if (a.protocol === 'javascript:') {
      a.click();
    }
  }
  return window.__xss;
}
"""


def visit(page, base, url):
    page.goto(base + url, wait_until="load", timeout=60000)
    try:
        page.wait_for_load_state("networkidle", timeout=5000)
    except PlaywrightError:
        pass  # a page that keeps a connection open: what has loaded is enough
    ran = page.evaluate(PROVOKE)
    page.wait_for_timeout(100)  # handlers started by the events
    return sorted(set(ran + page.evaluate("() => window.__xss")))


def main():
    job = json.load(sys.stdin)
    base = job["base"]
    with sync_playwright() as p:
        for name in job.get("browsers", ["chromium"]):
            browser = getattr(p, name).launch()
            context = browser.new_context()
            if job.get("cookie"):
                cookies = []
                for part in job["cookie"].split(";"):
                    key, _, value = part.strip().partition("=")
                    if key:
                        cookies.append({"name": key, "value": value, "url": base})
                context.add_cookies(cookies)
            context.add_init_script(TRAP)
            page = context.new_page()
            page.on("dialog", lambda d: d.dismiss())
            for url in job["urls"]:
                result = {"url": url, "browser": name, "ran": [], "error": None}
                try:
                    result["ran"] = visit(page, base, url)
                except PlaywrightError as error:
                    result["error"] = str(error).splitlines()[0]
                    if page.is_closed():
                        page = context.new_page()
                print(json.dumps(result), flush=True)
            browser.close()


if __name__ == "__main__":
    main()
