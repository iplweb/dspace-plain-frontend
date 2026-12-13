"""Contrast of every control of the header and the portal's utility bar at
rest, under the mouse (:hover), focused from the keyboard (:focus-visible)
and pressed (:active), in light and dark mode. For each link, button and
menu summary in .portal-topbar and .site-header the text colour is measured
against the background actually painted under it (the first opaque
background of the element or its ancestors) and must reach 4.5:1 (WCAG AA).
A focus outline must reach 3:1 against the header.

Catches a theme's hover colour meant for a plain header link landing on a
control a site painted as a button (the APOŻ "Zaloguj": the iplweb theme's
header-link hover colour, blue, on the button's navy background).

    node test/e2e/portal-demo.mjs 4499 &
    REST=http://127.0.0.1:4499/server SITE_DIR=<site with portal.json> THEME=iplweb \\
      PLUGINS=iplweb-site,iplweb-portal PORT=4498 node src/main.mjs &
    cd ~/Programowanie/bpp && PLAIN_URL=http://localhost:4498 uv run python -I \\
      ~/Programowanie/dspace-plain-frontend/test/e2e/header_states.py

PAGES (comma-separated, default "/,/search"), SHOTS=<dir>: a screenshot of
the header for every hovered control that is a button or the login menu.
Reads only; exits 1 when a pair is below its ratio.
"""
import os
import sys

from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4498")
PAGES = [p for p in os.environ.get("PAGES", "/,/search").split(",") if p]
SHOTS = os.environ.get("SHOTS")
WIDTH = int(os.environ.get("WIDTH", "1440"))

CONTROLS = ".portal-topbar :is(a, button, summary), .site-header :is(a, button, summary)"

# colour of the text and of the background painted under an element
MEASURE = """(el) => {
  const parse = (c) => { const m = c.match(/[\\d.]+/g) || []; return m.length >= 3 ? [+m[0], +m[1], +m[2], m.length > 3 ? +m[3] : 1] : null; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  // the backgrounds from the element up, composed over white
  const layers = [];
  for (let e = el; e; e = e.parentElement) {
    const bg = parse(getComputedStyle(e).backgroundColor);
    if (bg && bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break; }
  }
  let bg = [255, 255, 255];
  for (const l of layers.reverse()) bg = over(l, bg);
  const s = getComputedStyle(el);
  const fg = over(parse(s.color), bg);
  const out = { text: ratio(fg, bg), fg: s.color, bg: `rgb(${bg.map(Math.round).join(', ')})` };
  // "auto": the browser's own two-tone ring (themes without a ring of their own)
  if (s.outlineStyle !== 'none' && s.outlineStyle !== 'auto' && parseFloat(s.outlineWidth) > 0) {
    const ring = parse(s.outlineColor);
    // the ring lies outside the element (outline-offset >= 0): on the parent's background
    let pbg = [255, 255, 255]; const pl = [];
    for (let e = el.parentElement; e; e = e.parentElement) {
      const b = parse(getComputedStyle(e).backgroundColor);
      if (b && b[3] > 0) { pl.push(b); if (b[3] >= 1) break; }
    }
    for (const l of pl.reverse()) pbg = over(l, pbg);
    out.ring = ratio(over(ring, parseFloat(s.outlineOffset) < 0 ? bg : pbg), parseFloat(s.outlineOffset) < 0 ? bg : pbg);
  }
  return out;
}"""

LABEL = """(el) => (el.getAttribute('aria-label') || el.textContent || el.className || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40)"""


def check(page, path, mode, failures):
    page.goto(f"{PLAIN}{path}", wait_until="networkidle")
    controls = page.locator(CONTROLS)
    for i in range(controls.count()):
        el = controls.nth(i)
        if not el.is_visible():
            continue
        # icon-only controls (flags, the switch, A+ in a circle) need 3:1, text 4.5:1
        text = el.evaluate("(e) => e.textContent.trim()")
        icon = len(text) <= 2 or el.evaluate("(e) => !!e.querySelector('svg') && e.textContent.trim().length <= 2")
        need = 3 if icon else 4.5
        name = el.evaluate(LABEL)
        states = [
            ("rest", None),
            ("hover", lambda: el.hover(timeout=3000)),
            # a key press first: programmatic focus then counts as keyboard focus (:focus-visible)
            ("focus", lambda: (page.keyboard.press("Shift"), el.focus())),
        ]
        for state, act in states:
            page.mouse.move(0, page.viewport_size["height"] - 1)
            page.evaluate("() => document.activeElement && document.activeElement.blur()")
            if act:
                try:
                    act()
                except PlaywrightTimeout:
                    # hidden by the state before (a menu that closed, a phone-only control)
                    continue
            m = el.evaluate(MEASURE)
            ok = m["text"] >= need and ("ring" not in m or state != "focus" or m["ring"] >= 3)
            line = f"{mode:5} {path:8} {state:5} {name!r:44} text {m['text']:.2f}" + (f" ring {m['ring']:.2f}" if "ring" in m else "") + f"  {m['fg']} on {m['bg']}"
            if not ok:
                failures.append(line)
                print("FAIL", line)
            elif os.environ.get("VERBOSE"):
                print("ok  ", line)
            if SHOTS and state == "hover" and el.evaluate("(e) => e.matches('.login-menu > summary, button, .button')"):
                os.makedirs(SHOTS, exist_ok=True)
                slug = "".join(c if c.isalnum() else "-" for c in name.lower()).strip("-")[:24]
                page.locator(".site-header").screenshot(path=os.path.join(SHOTS, f"hover-{slug}-{mode}.png"))
        # :active: the button held down; the mouse leaves before it is let go, so nothing is clicked
        try:
            el.hover(timeout=3000)
        except PlaywrightTimeout:
            continue  # hidden by the state before (see above)
        page.mouse.down()
        m = el.evaluate(MEASURE)
        page.mouse.move(0, page.viewport_size["height"] - 1)
        page.mouse.up()
        if m["text"] < need:
            line = f"{mode:5} {path:8} active {name!r:44} text {m['text']:.2f}  {m['fg']} on {m['bg']}"
            failures.append(line)
            print("FAIL", line)
        page.evaluate("() => document.querySelectorAll('details[open]').forEach((d) => d.removeAttribute('open'))")


def main():
    failures = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for mode in ("light", "dark"):
            ctx = browser.new_context(viewport={"width": WIDTH, "height": 900}, color_scheme=mode)
            page = ctx.new_page()
            for path in PAGES:
                check(page, path, mode, failures)
            ctx.close()
        browser.close()
    print(f"{len(failures)} pair(s) below the ratio")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
