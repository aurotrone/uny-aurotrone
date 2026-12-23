"""Round 34: WA image/document intake, loop-safe playwright, restart port takeover."""
import asyncio
import json
import os
import subprocess
import sys
import time
import types

import pytest

from uny.llm import LLMClient
from uny.runner import build_agent, make_wa_responder, start_wa_server


def _llm(content="seedha jawab"):
    return LLMClient(api_key="k", transport=lambda u, p: {
        "choices": [{"message": {"content": content}}]})


def test_wa_image_marker_describes_image(monkeypatch, tmp_path):
    import uny.vision as vision_mod

    seen = {}

    def fake_describe(path, question, llm):
        seen["path"] = path
        seen["q"] = question
        return "photo me ek bijli ka bill hai"

    monkeypatch.setattr(vision_mod, "describe_image", fake_describe)
    agent = build_agent(str(tmp_path))
    respond = make_wa_responder(agent, _llm())
    out = respond({"from": f"919{int(time.time())}",
                   "text": "ye kya hai\n[image received, saved at /tmp/pic1.jpg, sent by 91999] pic1.jpg"})
    assert out["reply"] == "photo me ek bijli ka bill hai"
    assert seen["path"] == "/tmp/pic1.jpg"
    assert "ye kya hai" in seen["q"]


def test_wa_document_marker_reads_file(tmp_path):
    doc = tmp_path / "notes.txt"
    doc.write_text("SECRET-CONTENT-42: project UNY roadmap")
    agent = build_agent(str(tmp_path))
    seen = {}

    def transport(url, payload):
        seen["msgs"] = payload.get("messages", [])
        return {"choices": [{"message": {"content": "padh liya"}}]}

    respond = make_wa_responder(agent, LLMClient(api_key="k", transport=transport))
    out = respond({"from": f"918{int(time.time())}",
                   "text": f"[document received, saved at {doc}, sent by 91999] notes.txt"})
    assert out["reply"] == "padh liya"
    sys_text = " ".join(m.get("content", "") for m in seen["msgs"] if m.get("role") == "system")
    assert "SECRET-CONTENT-42" in sys_text


def test_run_off_loop_works_inside_and_outside_asyncio():
    import uny.web as web_mod

    def target():
        return "ok"

    async def inside():
        return web_mod._run_off_loop(target)

    assert asyncio.run(inside()) == "ok"
    assert web_mod._run_off_loop(target) == "ok"


def test_screenshot_runs_off_loop(monkeypatch, tmp_path):
    import uny.web as web_mod

    out_png = tmp_path / "shot.png"

    class _FakePage:
        def goto(self, *a, **k):
            pass

        def wait_for_timeout(self, ms):
            pass

        def screenshot(self, path, full_page=False):
            with open(path, "wb") as fh:
                fh.write(b"FAKEPNG")

    class _FakeBrowser:
        def new_page(self, viewport=None):
            return _FakePage()

        def close(self):
            pass

    class _FakeChromium:
        def launch(self, args=None):
            return _FakeBrowser()

    class _FakePW:
        def __enter__(self):
            return types.SimpleNamespace(chromium=types.SimpleNamespace(
                launch=lambda args=None: _FakeBrowser()))

        def __exit__(self, *a):
            return False

    pw_mod = types.ModuleType("playwright")
    sync_mod = types.ModuleType("playwright.sync_api")
    sync_mod.sync_playwright = lambda: _FakePW()
    pw_mod.sync_api = sync_mod
    monkeypatch.setitem(sys.modules, "playwright", pw_mod)
    monkeypatch.setitem(sys.modules, "playwright.sync_api", sync_mod)

    async def inside():
        return web_mod.screenshot("https://example.com", str(out_png))

    assert asyncio.run(inside()) == str(out_png)
    assert out_png.read_bytes() == b"FAKEPNG"


def test_port_takeover_kills_stale_runner(monkeypatch, tmp_path):
    import socket as socket_mod
    import urllib.request

    s = socket_mod.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()

    code = ("import socket,time\n"
            f"# uny.runner placeholder process\n"
            f"srv=socket.socket();srv.bind(('127.0.0.1',{port}));srv.listen(5);time.sleep(60)\n")
    proc = subprocess.Popen(["python3", "-c", code])
    try:
        time.sleep(0.8)
        assert proc.poll() is None
        pidfile = tmp_path / "runner.pid"
        pidfile.write_text(str(proc.pid))
        start_wa_server(lambda payload: {"reply": "ok"}, port=port,
                        env={"UNY_RUNNER_PID": str(pidfile)})
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/wa", data=b"{}",
            headers={"content-type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            assert json.loads(resp.read())["reply"] == "ok"
        deadline = time.time() + 10
        while proc.poll() is None and time.time() < deadline:
            time.sleep(0.2)
        assert proc.poll() is not None, "stale runner nahi mara"
        assert pidfile.read_text().strip() == str(os.getpid())
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=5)
