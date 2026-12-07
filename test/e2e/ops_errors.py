"""End-to-end check of browser error reporting (plugins/iplweb-error-reporting).

Starts a fake Sentry/GlitchTip envelope endpoint and this frontend
(node plugins/ops/serve.mjs, port PORT) with SENTRY_DSN pointing at it, then
throws an error and an unhandled rejection in a page. Checks that both reach
the fake Sentry through /_plain/errors, scrubbed, tagged component=browser,
and that the DSN is nowhere in the page or its scripts. Stops what it started.

    PORT=4440 REST=http://127.0.0.1:8089/server python test/e2e/ops_errors.py
"""
import http.server
import json
import os
import subprocess
import threading
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
PORT = int(os.environ.get("PORT", "4440"))
REST = os.environ.get("REST", "http://127.0.0.1:8089/server")
PLAIN = f"http://localhost:{PORT}"
received = []


class FakeSentry(http.server.BaseHTTPRequestHandler):
    def do_POST(self):  # noqa: N802 (http.server API)
        body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        lines = body.split("\n")
        received.append({"path": self.path, "auth": self.headers["X-Sentry-Auth"], "event": json.loads(lines[2])})
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"{}")

    def log_message(self, *args):
        pass  # quiet


def main():
    sentry = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeSentry)
    threading.Thread(target=sentry.serve_forever, daemon=True).start()
    dsn = f"http://e2ekey@127.0.0.1:{sentry.server_address[1]}/42"
    env = {**os.environ, "PORT": str(PORT), "REST": REST, "SENTRY_DSN": dsn, "SENTRY_ENVIRONMENT": "e2e",
           "END_USER_AGREEMENT": "0"}
    server = subprocess.Popen(["node", "plugins/ops/serve.mjs"], cwd=ROOT, env=env,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    try:
        for _ in range(100):
            try:
                urllib.request.urlopen(f"{PLAIN}/healthz")
                break
            except OSError:
                time.sleep(0.1)
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page()
            page.goto(f"{PLAIN}/search?query=e2e&token=secret123")
            sources = page.content() + "".join(
                urllib.request.urlopen(f"{PLAIN}{src}").read().decode()
                for src in page.eval_on_selector_all("script[src]", "els => els.map(e => e.getAttribute('src'))"))
            assert "e2ekey" not in sources and dsn not in sources, "the DSN must not reach the browser"
            assert "/_plain/errors" in sources, "the reporting script is in the bundle"
            page.evaluate("setTimeout(() => { throw new TypeError('e2e browser error for ann@example.org'); })")
            page.evaluate("() => { Promise.reject(new Error('e2e rejection')); }")
            deadline = time.time() + 5
            while len(received) < 2 and time.time() < deadline:
                time.sleep(0.1)
            browser.close()
        assert len(received) == 2, received
        by_value = {r["event"]["exception"]["values"][0]["value"]: r for r in received}
        error = by_value["e2e browser error for [email]"]["event"]
        assert error["tags"] == {"component": "browser", "mechanism": "onerror"}, error["tags"]
        assert error["platform"] == "javascript"
        assert error["environment"] == "e2e"
        assert error["exception"]["values"][0]["type"] == "TypeError"
        assert "token=[redacted]" in error["request"]["url"], error["request"]
        assert "secret123" not in json.dumps(received)
        rejection = by_value["e2e rejection"]["event"]
        assert rejection["tags"]["mechanism"] == "unhandledrejection"
        assert all(r["path"] == "/api/42/envelope/" and "sentry_key=e2ekey" in r["auth"] for r in received)
        print("OK: browser errors reported through this server,", len(received), "events")
    finally:
        server.terminate()
        code = server.wait(15)
        output = server.stdout.read().decode()
        sentry.shutdown()
        assert code == 0, f"exit {code}: {output[-2000:]}"


if __name__ == "__main__":
    main()
