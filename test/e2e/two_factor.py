"""Two-factor login end to end: a real dspace-iplweb backend (TWO_FACTOR_KEY set),
dspace-plain and Chromium with a virtual security key (CDP WebAuthn).

    PLAIN_URL=http://localhost:4410 REST=http://localhost:8080/server \
        E2E_EMAIL=a@example.org E2E_PASSWORD=… python test/e2e/two_factor.py

The account must exist, be a site administrator without the second step, and
have a password. Turns the second step on, uses every way in, turns it off.
"""

import base64
import hashlib
import hmac
import json
import os
import re
import struct
import sys
import time

import httpx
from playwright.sync_api import sync_playwright

PLAIN = os.environ.get("PLAIN_URL", "http://localhost:4410")
REST = os.environ.get("REST", "http://localhost:8080/server")
EMAIL = os.environ["E2E_EMAIL"]
PASSWORD = os.environ["E2E_PASSWORD"]
SHOTS = os.environ.get("SHOTS")
API = "/api/iplweb/two-factor"


def totp(secret, step):
    digest = hmac.new(base64.b32decode(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    o = digest[-1] & 15
    return f"{(struct.unpack('>I', digest[o:o + 4])[0] & 0x7FFFFFFF) % 10**6:06d}"


class Codes:
    """Codes that were not used yet: the backend accepts one step ahead, else wait."""

    def __init__(self, secret):
        self.secret, self.last = secret, 0

    def next(self):
        while True:
            now = int(time.time()) // 30
            step = max(now - 1, self.last + 1)
            if step <= now + 1:
                self.last = step
                return totp(self.secret, step)
            time.sleep(1)


class Rest:
    """The REST API without a front end."""

    def __init__(self):
        self.http = httpx.Client(timeout=30)
        self.token = None

    def post(self, path, **form):
        self.http.cookies.clear()
        csrf = self.http.get(REST + "/api/security/csrf").headers["DSPACE-XSRF-TOKEN"]
        headers = {"X-XSRF-TOKEN": csrf, "Cookie": f"DSPACE-XSRF-COOKIE={csrf}"}
        if self.token:
            headers["Authorization"] = self.token
        return self.http.post(REST + path, data=form, headers=headers)

    def login(self, **form):
        r = self.post("/api/authn/login", **form)
        h = r.headers.get("X-DSpace-Two-Factor")
        return r, json.loads(base64.urlsafe_b64decode(h + "=" * (-len(h) % 4))) if h else None

    def get(self, path, **headers):
        if self.token:
            headers["Authorization"] = self.token
        return self.http.get(REST + path, headers=headers)


def ok(what):
    print("ok  ", what, flush=True)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(locale="pl-PL", viewport={"width": 1100, "height": 1000})
        page = context.new_page()
        problems = []
        page.on("console", lambda m: problems.append(m.text) if m.type == "error" and "401" not in m.text and "422" not in m.text else None)
        page.on("pageerror", lambda e: problems.append(str(e)))
        cdp = context.new_cdp_session(page)
        cdp.send("WebAuthn.enable")
        cdp.send("WebAuthn.addVirtualAuthenticator", {"options": {
            "protocol": "ctap2", "transport": "usb", "hasResidentKey": False, "hasUserVerification": False,
            "automaticPresenceSimulation": True}})

        def shot(name):
            if SHOTS:
                page.screenshot(path=f"{SHOTS}/{name}.png", full_page=True)

        def password_step():
            context.clear_cookies()
            page.goto(PLAIN + "/login?next=/profile/two-factor")
            page.fill("#login-email", EMAIL)
            page.fill("#login-password", PASSWORD)
            page.click(".login-page form.login-form button[type=submit]")

        def logged_in():
            page.wait_for_url("**/profile/two-factor")
            assert page.locator(".user-menu").count() == 1

        def code_form(code):
            page.fill("#two-factor-code", code)
            page.click(".two-factor-form button[type=submit]")

        password_step()
        if "/info/end-user-agreement" in page.url:
            page.check("[name=accept]")
            page.click(".eua-form button[type=submit]")
        logged_in()
        shot("1-wylaczone")
        ok("password alone while the second step is off")

        page.goto(PLAIN + "/profile/two-factor/app")
        page.fill("#two-factor-password", "wrong")
        page.click(".two-factor-form button[type=submit]")
        assert "Hasło jest niepoprawne" in page.inner_text("[role=alert]:visible")
        page.fill("#two-factor-password", PASSWORD)
        page.click(".two-factor-form button[type=submit]")
        shot("2-qr")
        secret = page.inner_text(".two-factor-manual").replace(" ", "")
        codes = Codes(secret)
        code_form("000000")
        assert page.locator("#two-factor-error").is_visible()
        code_form(codes.next())
        recovery = page.locator(".two-factor-codes li").all_inner_texts()
        assert len(recovery) == 10 and all(re.fullmatch(r"([A-Z2-7]{4}-){3}[A-Z2-7]{4}", c) for c in recovery), recovery
        shot("3-kody-zapasowe")
        ok("authenticator app turned on, ten recovery codes")

        # ---- the REST API itself
        rest = Rest()
        r, step = rest.login(user=EMAIL, password="wrong")
        assert r.status_code == 401 and step is None
        r, step = rest.login(user=EMAIL, password=PASSWORD)
        assert r.status_code == 401 and "Authorization" not in r.headers, r.headers
        assert step["methods"] == ["totp", "recovery"] and "publicKey" not in step
        ok("REST: the password alone gives no token")
        ticket = step["ticket"]
        assert rest.login(twoFactorTicket="x" * 43, twoFactorCode="123456")[1] == {"error": "expired"}
        code = codes.next()
        r, _ = rest.login(twoFactorTicket=ticket, twoFactorCode=code)
        assert r.status_code == 200 and r.headers["Authorization"].startswith("Bearer ")
        me = Rest()
        me.token = r.headers["Authorization"]
        status = me.get("/api/authn/status").json()
        assert status["authenticated"] and status["authenticationMethod"] == "password", status
        ok("REST: ticket and code give a token of a password login")
        assert rest.login(twoFactorTicket=ticket, twoFactorCode=codes.next())[1]["error"] == "expired"
        assert rest.login(user=EMAIL, password=PASSWORD, twoFactorCode=code)[1]["error"] == "invalid"
        r, _ = rest.login(user=EMAIL, password=PASSWORD, twoFactorCode=codes.next())
        assert r.status_code == 200
        ok("REST: ticket and code work once; password and code in one request")
        r = me.post("/api/authn/login")
        assert r.status_code == 200 and "Authorization" in r.headers
        ok("REST: a token is refreshed without a code")

        state = me.get(API).json()
        assert state["active"] and state["totp"] and state["recoveryCodes"] == 10 and state["passwordLogin"], state
        assert me.post(API + "/disable").json() == {"error": "invalid"}
        assert me.post(API + "/disable", password=PASSWORD).json() == {"error": "invalid"}
        assert me.post(API + "/totp/start", password=PASSWORD).status_code == 422
        assert Rest().get(API).status_code == 401 and Rest().post(API + "/disable").status_code in (401, 403)
        assert me.get(API, **{"X-On-Behalf-Of": "11111111-1111-1111-1111-111111111111"}).status_code >= 400
        my_id = me.get("/api/authn/status?embed=eperson").json()["_embedded"]["eperson"]["id"]
        assert me.get(f"{API}/users/{my_id}").json() == {"enabled": True, "active": True}
        assert me.post(f"{API}/users/{my_id}/reset").status_code == 403
        ok("REST: an open session or the password alone cannot turn it off")

        # ---- log in with the app, add a key
        password_step()
        shot("4-drugi-krok-kod")
        code_form(codes.next())
        logged_in()
        ok("page: login with a code")
        page.goto(PLAIN + "/profile/two-factor/key")
        code_form(codes.next())
        page.fill("#two-factor-name", "YubiKey testowy")
        shot("5-dodawanie-klucza")
        page.click("[data-key=create]")
        page.wait_for_url("**/profile/two-factor")
        assert "YubiKey testowy" in page.inner_text("main")
        shot("6-wlaczone")
        ok("security key added")

        password_step()
        shot("7-drugi-krok-klucz")
        page.click("[data-key=get]")
        logged_in()
        assert "ostatnio użyty" in page.inner_text("main")
        ok("page: login with the security key")

        # the same answer of the key twice
        r, step = rest.login(user=EMAIL, password=PASSWORD)
        assert step["methods"] == ["totp", "key", "recovery"] and step["publicKey"]["userVerification"] == "discouraged"
        assert rest.login(twoFactorTicket=step["ticket"], twoFactorAssertion="{}")[1]["error"] == "invalid"
        page.goto(PLAIN + "/login")
        answer = page.evaluate("""async (o) => {
          const b = (t) => Uint8Array.from(atob(t.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
          const s = (x) => btoa(String.fromCharCode(...new Uint8Array(x))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
          const c = await navigator.credentials.get({publicKey: {...o, challenge: b(o.challenge),
            allowCredentials: o.allowCredentials.map(d => ({...d, id: b(d.id)}))}});
          return JSON.stringify({type: c.type, id: c.id, clientExtensionResults: {}, response: {
            authenticatorData: s(c.response.authenticatorData), clientDataJSON: s(c.response.clientDataJSON),
            signature: s(c.response.signature), userHandle: null}});
        }""", step["publicKey"])
        other = rest.login(user=EMAIL, password=PASSWORD)[1]
        assert rest.login(twoFactorTicket=other["ticket"], twoFactorAssertion=answer)[1]["error"] == "invalid"
        assert rest.login(twoFactorTicket=step["ticket"], twoFactorAssertion=answer)[0].status_code == 200
        assert rest.login(twoFactorTicket=step["ticket"], twoFactorAssertion=answer)[1]["error"] == "expired"
        ok("REST: a key's answer fits its own ticket only, once")

        # ---- recovery code, limit of attempts
        password_step()
        code_form(recovery[0].lower().replace("-", " "))
        logged_in()
        assert "Niewykorzystane kody: 9" in page.inner_text("main")
        assert rest.login(user=EMAIL, password=PASSWORD, twoFactorCode=recovery[0])[1]["error"] == "invalid"
        ok("a recovery code works once")
        errors = [rest.login(user=EMAIL, password=PASSWORD, twoFactorCode="abc")[1]["error"] for _ in range(4)]
        assert errors == ["invalid"] * 3 + ["locked"], errors
        assert rest.login(user=EMAIL, password=PASSWORD, twoFactorCode=recovery[1])[1]["error"] == "locked"
        password_step()
        page.click("[data-key=get]")
        logged_in()
        ok("locked after 5 wrong codes; the key still works")

        # ---- off, confirmed with the key (codes are locked)
        page.goto(PLAIN + "/profile/two-factor/off")
        shot("8-wylaczanie")
        page.click("[data-key=get]")
        page.wait_for_url("**/profile/two-factor")
        assert me.get(API).json()["active"] is False
        password_step()
        logged_in()
        ok("turned off with the key; the password alone is enough again")
        assert not problems, problems
        browser.close()


if __name__ == "__main__":
    sys.exit(main())
