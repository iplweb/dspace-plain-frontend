"""Quick-search results open above everything, in a real browser.

Run by test/qs-stacking.test.mjs (it starts the sites on the portal demo
backend and names the field to type into); not meant to be run alone. Reads
JSON from stdin:

    {"sites": [{"name": "iplweb-plain", "base": "http://127.0.0.1:1234", "path": "/",
                "field": ".portal-search input[name=query]"}], "shots": "/tmp/x" or null}

and writes one JSON line per site and window width:

    {"site": "iplweb-plain", "width": 1440, "box": [x, y, w, h], "problems": []}

Checked (the field scrolled near the top, no cookie notice): after typing, the
open panel is in the window, at least as wide as the field (up to the window)
and starts right under it, and at three points of its visible part
document.elementFromPoint finds the panel itself: no banner, chips, section
below or decoration paints over it or clips it.

    uv run --no-project --with playwright python test/e2e/qs_stacking.py < job.json
"""
import json
import sys

from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import sync_playwright

WIDTHS = (1440, 768, 375)

MEASURE = """(field) => {
  const problems = [];
  const input = document.querySelector(field);
  const panel = [...document.querySelectorAll('.qs-panel')].find((p) => !p.hidden);
  if (!panel) return { box: null, problems: ['no open panel'] };
  const b = panel.getBoundingClientRect();
  const f = input.getBoundingClientRect();
  if (b.width < Math.min(f.width, innerWidth - 32) - 1) problems.push(`panel ${Math.round(b.width)}px narrower than the field (${Math.round(f.width)}px)`);
  if (b.top < f.bottom - 1 || b.top > f.bottom + 24) problems.push(`panel at ${Math.round(b.top)}, the field ends at ${Math.round(f.bottom)}`);
  if (b.left < -1 || b.right > innerWidth + 1) problems.push('panel out of the window');
  const bottom = Math.min(b.bottom, innerHeight - 2);
  for (const [fx, fy] of [[0.5, 0.15], [0.1, 0.5], [0.9, 0.85]]) {
    const x = b.left + b.width * fx;
    const y = b.top + (bottom - b.top) * fy;
    const hit = document.elementFromPoint(x, y);
    if (!panel.contains(hit)) problems.push(`at ${Math.round(x)},${Math.round(y)}: ${hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : 'nothing'} over the panel`);
  }
  return { box: [b.left, b.top, b.width, b.height].map(Math.round), problems };
}"""


def main():
    job = json.load(sys.stdin)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for site in job['sites']:
            for width in WIDTHS:
                page = browser.new_page(viewport={'width': width, 'height': 900})
                page.goto(site['base'] + site['path'])
                field = page.locator(site['field']).first
                if not field.is_visible():
                    # e.g. a header field that a narrow layout hides behind a button
                    print(json.dumps({'site': site['name'], 'width': width, 'box': None, 'skipped': True, 'problems': []}), flush=True)
                    page.close()
                    continue
                # the field near the top of the window: room for the panel under it
                field.evaluate('(e) => { e.scrollIntoView({ block: "start" }); scrollBy(0, -120); }')
                field.click()
                page.keyboard.type('poż', delay=60)
                try:
                    page.wait_for_selector('.qs-panel:not([hidden])', timeout=5000)
                except PlaywrightTimeout:
                    pass  # reported below: "no open panel"
                page.wait_for_timeout(300)
                result = page.evaluate(MEASURE, site['field'])
                if job.get('shots'):
                    page.screenshot(path=f"{job['shots']}/qs-{site['name']}-{width}.png")
                print(json.dumps({'site': site['name'], 'width': width, **result}), flush=True)
                page.close()
        browser.close()


if __name__ == '__main__':
    main()
