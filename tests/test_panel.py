"""Round 23: web panel - token auth, status/activity JSON, cmd box, browser pane."""
import json
import threading
import urllib.request
from http.server import ThreadingHTTPServer

from uny.panel import make_panel


class FakeAudit:
    def tail(self, n):
        class E:
            ts = "12:00"
            action = "runner.started"
            detail = {"ok": True}
        return [E()]


class FakeAgent:
    audit = FakeAudit()


def start(env_extra=None):
    env = {"UNY_PANEL_TOKEN": "tok123"}
    env.update(env_extra or {})
    handler_cls, token = make_panel(FakeAgent(), "/tmp", env,
                                    lambda chat, cmd: f"reply to {cmd}", 42)
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return port, token


def get(port, path, headers=None):
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


def test_auth_required():
    port, _ = start()
    code, _, _ = get(port, "/api/status")
    assert code == 401


def test_status_json():
    port, tok = start()
    code, body, hdrs = get(port, f"/api/status?token={tok}")
    assert code == 200 and "application/json" in hdrs.get("Content-Type", "")
    data = json.loads(body)
    assert data["pid"] > 0 and "uptime" in data


def test_activity_json():
    port, tok = start()
    code, body, _ = get(port, f"/api/activity?token={tok}")
    data = json.loads(body)
    assert data["activity"][0]["action"] == "runner.started"


def test_cmd_box():
    port, tok = start()
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/cmd?token={tok}",
        data=json.dumps({"cmd": "UNY_STATUS"}).encode(),
        headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=5) as r:
        data = json.loads(r.read())
    assert data["reply"] == "reply to UNY_STATUS"


def test_cmd_empty_400():
    port, tok = start()
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/cmd?token={tok}",
        data=json.dumps({"cmd": ""}).encode(),
        headers={"Content-Type": "application/json"}, method="POST")
    try:
        urllib.request.urlopen(req, timeout=5)
        assert False
    except urllib.error.HTTPError as e:
        assert e.code == 400


def test_page_html_and_pane_fallback():
    port, tok = start()
    code, body, hdrs = get(port, f"/?token={tok}")
    assert code == 200 and b"UNY panel" in body and "text/html" in hdrs.get("Content-Type", "")
    code, body, hdrs = get(port, f"/shot.png?token={tok}")
    # browser off in tests -> SVG placeholder, 200
    assert code == 200 and (b"svg" in body or b"png" == body[:3])
