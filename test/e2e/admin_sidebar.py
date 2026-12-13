"""The admin sidebar collapsed to a rail of icons, in a real browser.

Run by test/admin-sidebar.test.mjs (it starts the site on a fake DSpace, logs
in and names the themes); not meant to be run alone. Reads JSON from stdin:

    {"sites": [{"name": "plain", "base": "http://127.0.0.1:1234", "cookie": "plain_session=...",
                "query": ""}], "browsers": ["chromium", "firefox"], "shots": "/tmp/x" or null}

and writes one JSON line per site, browser and colour scheme:

    {"site": "plain", "browser": "chromium", "mode": "dark", "problems": []}

Checked on a wide window: after collapsing, every entry (the header and each
entry or group of the first level) shows its whole icon, visible, inside the
rail and centred in it, with contrast at least 3:1 against what is behind it;
nothing sticks out sideways; the labels stay accessible names and become
tooltips; the collapsed state survives a reload; a group clicked in the rail
expands the sidebar with the group open and the labels back.

    uv run --no-project --with playwright python test/e2e/admin_sidebar.py < job.json
"""
import json
import sys

from playwright.sync_api import sync_playwright

RAIL = """() => {
  const sb = document.querySelector('.admin-sidebar');
  const r = sb.getBoundingClientRect();
  const rgba = (c) => c.match(/[\\d.]+/g).map(Number);
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
    const m = rgba(c);
    return .2126 * f(m[0]) + .7152 * f(m[1]) + .0722 * f(m[2]);
  };
  const background = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = getComputedStyle(e).backgroundColor;
      const m = rgba(c);
      if (m.length < 4 || m[3] > 0) return c;
    }
    return 'rgb(255, 255, 255)';
  };
  const problems = [];
  if (sb.open) problems.push('the sidebar did not collapse');
  if (sb.scrollWidth > sb.clientWidth + 1) problems.push(`content sticks out of the rail: ${sb.scrollWidth} > ${sb.clientWidth}`);
  const entries = [sb.querySelector(':scope > summary'), ...sb.querySelectorAll('nav > ul > li > a, nav .group > details > summary')];
  for (const entry of entries) {
    const icon = entry.querySelector('.icon');
    const b = icon.getBoundingClientRect();
    const what = `icon ${icon.textContent}`;
    if (!icon.checkVisibility() || b.width < 8 || b.height < 8) problems.push(`${what} not visible (${b.width}x${b.height})`);
    if (b.left < r.left || b.right > r.left + sb.clientWidth + .5) problems.push(`${what} cut off: ${b.left}-${b.right}, rail ${r.left}-${r.left + sb.clientWidth}`);
    if (Math.abs((b.left + b.right) / 2 - (r.left + sb.clientWidth / 2)) > 2) problems.push(`${what} not centred`);
    const [l1, l2] = [lum(getComputedStyle(icon).color), lum(background(entry))];
    const ratio = (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05);
    if (ratio < 3) problems.push(`${what}: contrast ${ratio.toFixed(2)} < 3`);
  }
  for (const entry of sb.querySelectorAll('nav a, nav .group summary')) {
    const label = entry.querySelector('.label')?.textContent.trim();
    if (!label) problems.push(`an entry without a label: ${entry.outerHTML.slice(0, 80)}`);
    else if (!entry.title) problems.push(`${label}: no tooltip in the rail`);
  }
  return problems;
}"""

EXPANDED = """() => {
  const sb = document.querySelector('.admin-sidebar');
  const group = sb.querySelector('nav .group details');
  const problems = [];
  if (!sb.open) problems.push('a group clicked in the rail did not expand the sidebar');
  if (!group.open) problems.push('the group clicked in the rail is not open');
  for (const label of sb.querySelectorAll(':scope > summary .label, nav > ul > li > a .label, nav .group > details > summary .label')) {
    if (label.getBoundingClientRect().width < 20) problems.push(`label ${label.textContent} hidden after expanding`);
  }
  if (sb.querySelector('nav a[title]')) problems.push('tooltips left after expanding');
  return problems;
}"""


def check(browser, site, mode, shots):
    context = browser.new_context(viewport={"width": 1280, "height": 800}, color_scheme=mode)
    name, value = site["cookie"].split("=", 1)
    context.add_cookies([{"name": name, "value": value, "url": site["base"], "sameSite": "Lax"}])
    page = context.new_page()
    page.goto(site["base"] + "/profile" + site.get("query", ""), wait_until="networkidle")
    page.locator(".admin-sidebar > summary").click()
    page.wait_for_timeout(100)
    tag = f"{site['name']}-{browser.browser_type.name}-{mode}"
    if shots:
        page.screenshot(path=f"{shots}/{tag}-collapsed.png")
    problems = page.evaluate(RAIL)
    page.reload(wait_until="networkidle")
    if page.evaluate("document.querySelector('.admin-sidebar').open"):
        problems.append("the collapsed state was not kept after a reload")
    page.locator(".admin-sidebar nav .group summary").first.click()
    page.wait_for_timeout(100)
    if shots:
        page.screenshot(path=f"{shots}/{tag}-expanded.png")
    problems += page.evaluate(EXPANDED)
    context.close()
    return problems


def main():
    job = json.load(sys.stdin)
    with sync_playwright() as p:
        for name in job["browsers"]:
            browser = getattr(p, name).launch()
            for site in job["sites"]:
                for mode in ("light", "dark"):
                    problems = check(browser, site, mode, job.get("shots"))
                    print(json.dumps({"site": site["name"], "browser": name, "mode": mode, "problems": problems}), flush=True)
            browser.close()


if __name__ == "__main__":
    main()
