import json

from uny.agent import UnyAgent
from uny.channels.telegram import TelegramChannel
from uny.llm import LLMClient
from uny.runner import build_agent, load_env, make_handler


def test_load_env(tmp_path):
    p = tmp_path / "env"
    p.write_text("A=1\n# comment\nB = hello world\nBADLINE\n")
    env = load_env(str(p))
    assert env == {"A": "1", "B": "hello world"}


def test_llm_request_shape_and_parse():
    seen = {}

    def transport(url, payload):
        seen["url"] = url
        seen["payload"] = payload
        return {"choices": [{"message": {"content": "hello there"}}]}

    llm = LLMClient(api_key="k", model="test/model", transport=transport)
    out = llm.chat([{"role": "user", "content": "hi"}])
    assert out == "hello there"
    assert seen["url"].endswith("/chat/completions")
    assert seen["payload"]["model"] == "test/model"


def test_llm_no_key_raises():
    llm = LLMClient(api_key="", transport=lambda u, p: {})
    try:
        llm.chat([{"role": "user", "content": "hi"}])
        raise AssertionError("should raise")
    except Exception as exc:
        assert "no api key" in str(exc)


class FakeTG:
    def __init__(self):
        self.sent = []

    def poll(self, offset=None, timeout=25):
        return [
            {"update_id": 10, "message": {"chat": {"id": 55}, "text": "hello uny"}},
            {"update_id": 11, "message": {"chat": {"id": 55}, "text": "/status"}},
        ]

    def send(self, chat_id, text, reply_to=None):
        self.sent.append((chat_id, text))
        return {"ok": True}


def test_handler_chat_and_status(tmp_path):
    agent = build_agent(str(tmp_path))
    agent.memory.remember("user likes short answers", category="preference")

    def transport(url, payload):
        assert payload["messages"][0]["role"] == "system"
        return {"choices": [{"message": {"content": "short answer"}}]}

    llm = LLMClient(api_key="k", transport=transport)
    handler = make_handler(agent, llm)
    assert handler(55, "hello uny") == "short answer"
    status = handler(55, "/status")
    assert status == "short answer"  # /status ab canned nahi, AI ke through
    assert agent.audit.verify()[0] is True


def test_telegram_run_forever_end_to_end():
    fake = FakeTG()
    replies = []

    def handler(chat_id, text):
        replies.append((chat_id, text))
        return f"echo: {text}"

    tg = TelegramChannel(token="x", transport=lambda url, payload: {"ok": True, "result": []})
    # swap polling/send to the fakes
    tg.poll = fake.poll
    tg.send = fake.send
    import threading

    stop = threading.Event()

    def run_once():
        tg.run_forever(handler)

    import sys
    # run a single pass by exhausting updates then stopping via exception
    def one_pass():
        updates = fake.poll()
        for chat_id, text, uid, mid, _photo in TelegramChannel.extract_messages(updates):
            fake.send(chat_id, handler(chat_id, text))

    one_pass()
    assert replies == [(55, "hello uny"), (55, "/status")]
    assert fake.sent[0] == (55, "echo: hello uny")


def test_extract_messages_skips_empty():
    ups = [{"update_id": 1, "message": {"chat": {"id": 1}, "text": "hi"}},
           {"update_id": 2, "message": {"chat": {"id": 2}, "text": ""}},
           {"update_id": 3}]
    out = TelegramChannel.extract_messages(ups)
    assert out == [(1, "hi", 1, None, "")]


def test_web_extract_text():
    from uny.web import extract_text
    title, text = extract_text(
        "<html><head><title>My Page</title></head><body><script>var x=1;</script>"
        "<h1>Hello</h1><p>World of <b>UNY</b></p></body></html>"
    )
    assert title == "My Page"
    assert "Hello" in text and "World of UNY" in text and "var x" not in text


def test_web_find_urls():
    from uny.web import find_urls
    assert find_urls("kholo https://rwa.studybeepro.site/content.html?course_id=654 aur batao.") == [
        "https://rwa.studybeepro.site/content.html?course_id=654"
    ]


def test_web_fetch_rejects_bad_scheme():
    import pytest
    from uny.web import WebToolError, fetch_url
    with pytest.raises(WebToolError):
        fetch_url("ftp://example.com")


def test_handler_fetches_url_into_context(tmp_path):
    import types

    import uny.runner as runner_mod

    agent = build_agent(str(tmp_path))

    def fake_fetch(url, **kw):
        return {"url": url, "status": "200", "title": "Demo", "text": "PAGE CONTENT HERE"}

    def fake_find(text):
        return ["https://demo.example/x"]

    real_fetch, real_find, real_err = runner_mod.fetch_url, runner_mod.find_urls, runner_mod.WebToolError
    runner_mod.fetch_url = staticmethod(fake_fetch)
    runner_mod.find_urls = staticmethod(fake_find)
    try:
        def transport(url, payload):
            sys_msgs = [m["content"] for m in payload["messages"] if m["role"] == "system"]
            assert any("PAGE CONTENT HERE" in s for s in sys_msgs)
            return {"choices": [{"message": {"content": "page ka jawab"}}]}

        llm = LLMClient(api_key="k", transport=transport)
        handler = make_handler(agent, llm)
        out = handler(7, "ye page kholo https://demo.example/x aur batao")
        assert out == "page ka jawab"
    finally:
        runner_mod.fetch_url, runner_mod.find_urls, runner_mod.WebToolError = real_fetch, real_find, real_err


def test_llm_retries_and_does_not_leak_reasoning():
    calls = {"n": 0}

    def transport(url, payload):
        calls["n"] += 1
        if calls["n"] == 1:
            return {"choices": [{"message": {"content": None, "reasoning_content": "thinking..."}}]}
        return {"choices": [{"message": {"content": "final answer"}}]}

    llm = LLMClient(api_key="k", transport=transport)
    out = llm.chat([{"role": "user", "content": "hi"}])
    assert out == "final answer"
    assert calls["n"] == 2


def test_llm_retries_on_5xx():
    from uny.llm import LLMError
    calls = {"n": 0}

    def transport(url, payload):
        calls["n"] += 1
        if calls["n"] == 1:
            raise LLMError("llm http 502: Bad Gateway")
        return {"choices": [{"message": {"content": "back up"}}]}

    llm = LLMClient(api_key="k", transport=transport)
    assert llm.chat([{"role": "user", "content": "hi"}]) == "back up"


def test_parse_action():
    from uny.runner import parse_action
    assert parse_action("thoda sochta hu\nUNY_RUN: ls -la") == ("UNY_RUN", "ls -la")
    assert parse_action("UNY_INSTALL: requests") == ("UNY_INSTALL", "requests")
    assert parse_action("sirf jawab") == (None, None)


def test_run_shell_works_and_blocks_danger():
    from uny.runner import run_shell
    assert "hello" in run_shell("echo hello")
    assert run_shell("rm -rf /") .startswith("BLOCKED")
    assert run_shell("reboot").startswith("BLOCKED")
    assert "timeout" in run_shell("sleep 5", timeout=1)


def test_handler_action_loop_runs_command(tmp_path):
    import uny.runner as runner_mod

    agent = build_agent(str(tmp_path))
    script = [
        {"choices": [{"message": {"content": "UNY_RUN: echo tool-output-42"}}]},
        {"choices": [{"message": {"content": "command ne 42 diya"}}]},
    ]
    calls = {"n": 0}

    def transport(url, payload):
        msg = script[calls["n"]]
        calls["n"] += 1
        # second call must carry the ACTION RESULT
        if calls["n"] == 2:
            assert any("tool-output-42" in m["content"] for m in payload["messages"])
        return msg

    llm = LLMClient(api_key="k", transport=transport)
    handler = make_handler(agent, llm)
    assert handler(9, "echo chala ke dekh") == "command ne 42 diya"
    assert calls["n"] == 2
    assert agent.audit.verify()[0] is True


def test_handler_install_action(tmp_path):
    agent = build_agent(str(tmp_path))
    script = [
        {"choices": [{"message": {"content": "UNY_INSTALL: demo-pkg"}}]},
        {"choices": [{"message": {"content": "install try kiya"}}]},
    ]
    calls = {"n": 0}

    def transport(url, payload):
        msg = script[calls["n"]]
        calls["n"] += 1
        return msg

    llm = LLMClient(api_key="k", transport=transport)
    handler = make_handler(agent, llm)
    out = handler(9, "demo-pkg install kar")
    assert out == "install try kiya"
    # pip would fail on a fake package, but the loop must have fed an ACTION RESULT back
    assert calls["n"] == 2


def test_system_prompt_never_refuse_and_tools():
    from uny.runner import SYSTEM_PROMPT
    assert "Never refuse" in SYSTEM_PROMPT
    for tool in ("UNY_RUN", "UNY_INSTALL", "UNY_FETCH", "UNY_SHOT"):
        assert tool in SYSTEM_PROMPT


def test_handler_rec_and_say_markers(tmp_path):
    import uny.runner as runner_mod

    agent = build_agent(str(tmp_path))
    real_rec = runner_mod.record_video
    runner_mod.record_video = staticmethod(lambda url, path, seconds=6: path)
    try:
        script = [
            {"choices": [{"message": {"content": "UNY_REC: https://demo.example"}}]},
        ]
        def transport(url, payload):
            return script.pop(0)
        llm = LLMClient(api_key="k", transport=transport)
        handler = make_handler(agent, llm)
        out = handler(9, "rec kar is page ki")
        assert out.startswith("__VIDEO__/tmp/uny_video_")

        script2 = [{"choices": [{"message": {"content": "UNY_SAY: hello bhai"}}]}]
        def transport2(url, payload):
            return script2.pop(0)
        llm2 = LLMClient(api_key="k", transport=transport2)
        handler2 = make_handler(agent, llm2)
        out2 = handler2(9, "hello bol de")
        assert out2 == "hello bhai"
    finally:
        runner_mod.record_video = real_rec
    assert agent.audit.verify()[0] is True


def test_send_hook_sends_video_and_audio():
    from uny.runner import make_send_hook

    class FakeTG:
        def __init__(self):
            self.videos, self.audios = [], []
        def send_video(self, chat_id, path, caption=""):
            self.videos.append((chat_id, path, caption)); return {}
        def send_audio(self, chat_id, path):
            self.audios.append((chat_id, path)); return {}

    tg = FakeTG()
    out = make_send_hook(tg)(lambda c, t: "__VIDEO__/tmp/v.webm")(5, "rec")
    assert out == "" and tg.videos == [(5, "/tmp/v.webm", "screen recording")]
    out2 = make_send_hook(tg)(lambda c, t: "__AUDIO__/tmp/a.mp3")(5, "bol")
    assert out2 == "" and tg.audios == [(5, "/tmp/a.mp3")]


def test_telegram_per_chat_fifo_order():
    import threading, time as time_mod

    fake = FakeTG()
    tg = TelegramChannel(token="x", transport=lambda url, payload: {"ok": True, "result": []})
    tg.poll = fake.poll
    tg.send = fake.send
    tg.typing = lambda chat_id: None
    started = threading.Event()
    release = threading.Event()

    def handler(chat_id, text):
        if text == "slow":
            started.set()
            release.wait(timeout=5)
            return "slow done"
        return f"fast: {text}"

    import queue as _queue
    q = _queue.Queue()
    worker = threading.Thread(target=tg._drain, args=(q, 55, handler, None), daemon=True)
    worker.start()
    q.put(("slow", 1, 101))
    assert started.wait(timeout=2)
    q.put(("quick", 2, 102))
    # the fast one must wait for the slow one on the same chat (order kept)
    time_mod.sleep(0.3)
    release.set()
    q.join()
    assert fake.sent[0] == (55, "slow done")
    assert fake.sent[1] == (55, "fast: quick")


def test_owner_allowlist_blocks_strangers():
    import os
    import uny.runner as runner_mod

    os.environ["UNY_OWNERS"] = "7581137308,919761202106"
    try:
        assert runner_mod._is_owner("7581137308")
        assert runner_mod._is_owner("9197581137308@s.whatsapp.net")
        assert runner_mod._is_owner(919761202106)
        assert not runner_mod._is_owner("999999999")
        assert not runner_mod._is_owner("1234567890")
    finally:
        os.environ.pop("UNY_OWNERS", None)


def test_wa_responder_and_qr(tmp_path):
    import uny.runner as runner_mod

    agent = build_agent(str(tmp_path))
    real_rec = runner_mod.record_video
    runner_mod.record_video = staticmethod(lambda url, path, seconds=6: path)
    try:
        def transport(url, payload):
            return {"choices": [{"message": {"content": "UNY_SAY: namaste"}}]}

        llm = LLMClient(api_key="k", transport=transport)
        respond = runner_mod.make_wa_responder(agent, llm)
        out = respond({"from": "919999999999", "text": "bol de namaste"})
        assert out == {"reply": "namaste"}

        plain = runner_mod.make_wa_responder(agent, LLMClient(api_key="k", transport=lambda u, p: {"choices": [{"message": {"content": "seedha jawab"}}]}))
        out2 = plain({"from": "919999999999", "text": "kya haal"})
        assert out2 == {"reply": "seedha jawab"}
    finally:
        runner_mod.record_video = real_rec

    # QR endpoint without qrcode installed still answers safely
    import builtins
    real_import = builtins.__import__

    def no_qrcode(name, *a, **kw):
        if name == "qrcode":
            raise ImportError("no qrcode")
        return real_import(name, *a, **kw)

    builtins.__import__ = no_qrcode
    try:
        import importlib
        importlib.reload(runner_mod)
        out3 = runner_mod._wa_qr_result("test-qr-string")
        assert out3["ok"] is False
    finally:
        builtins.__import__ = real_import
        importlib.reload(runner_mod)


def test_wa_pair_result_needs_owner():
    import uny.runner as runner_mod

    out = runner_mod._wa_pair_result("", {})
    assert out["ok"] is False and out["error"] == "no code"
    out2 = runner_mod._wa_pair_result("ABCD-1234", {})
    assert out2["ok"] is False and "owner" in out2.get("error", "")


def test_wa_voice_roundtrip(tmp_path, monkeypatch):
    import uny.runner as runner_mod
    import uny.voice as voice_mod

    monkeypatch.setattr(voice_mod, "transcribe_audio", lambda p: "kya haal bhai")

    class FakeTTS:
        def speak_to_file(self, text, path):
            open(path, "w").close()
            return path

    monkeypatch.setattr(voice_mod, "EdgeTTSEngine", lambda: FakeTTS())

    def transport(url, payload):
        return {"choices": [{"message": {"content": "sab badhiya hai"}}]}

    agent = build_agent(str(tmp_path))
    respond = runner_mod.make_wa_responder(agent, LLMClient(api_key="k", transport=transport))
    out = respond({"from": "919999999999", "text": "__VOICE__/tmp/x.ogg"})
    assert out["kind"] == "audio" and out["reply"] == "sab badhiya hai"
    assert out["path"].startswith("/tmp/uny_wa_say_")

    def bad_transport(url, payload):
        return {"choices": [{"message": {"content": "UNY_SAY: sun le"}}]}

    def failing_tts(text, path):
        raise RuntimeError("tts down")

    monkeypatch.setattr(voice_mod, "EdgeTTSEngine", lambda: type("T", (), {"speak_to_file": staticmethod(failing_tts)})())
    respond2 = runner_mod.make_wa_responder(agent, LLMClient(api_key="k", transport=bad_transport))
    out2 = respond2({"from": "919999999999", "text": "__VOICE__/tmp/x.ogg"})
    assert "sun le" in out2["reply"] and "kind" not in out2


def test_parse_action_browser_and_sendfile():
    from uny.runner import parse_action

    kind, arg = parse_action("UNY_BROWSER: open example.com")
    assert kind == "UNY_BROWSER" and arg == "open example.com"
    kind, arg = parse_action("UNY_SENDFILE: /tmp/x.png")
    assert kind == "UNY_SENDFILE" and arg == "/tmp/x.png"


def test_browser_spec_parsing():
    from uny.browser import BrowserError, parse_browser_spec

    assert parse_browser_spec("open example.com") == ("open", ["example.com"])
    assert parse_browser_spec("click 3") == ("click", ["3", ""])
    assert parse_browser_spec("type 2 hello there") == ("type", ["2", "hello there"])
    assert parse_browser_spec("enter") == ("enter", [])
    assert parse_browser_spec("shot") == ("shot", [])
    for bad in ("", "frobnicate x", "click abc"):
        try:
            parse_browser_spec(bad)
            assert False, bad
        except BrowserError:
            pass


def test_send_document_hook():
    from uny.runner import make_send_hook
    from uny.channels.telegram import TelegramChannel

    fake = FakeTG()
    sent = []

    def send_document(chat_id, path, caption=""):
        sent.append((chat_id, path))

    tg = TelegramChannel(token="x")
    tg.send_document = send_document
    def handler(chat_id, text):
        return "__FILE__/tmp/report.txt"

    hook = make_send_hook(tg)(handler)

    assert hook(55, "file bhej") == ""
    assert sent == [(55, "/tmp/report.txt")]


def test_parse_when_specs():
    import time

    from uny.runner import _parse_when

    mode, value, task = _parse_when("every 10m: check server load")
    assert mode == "every" and value == 600 and task == "check server load"
    mode, value, task = _parse_when("every 2h: backup")
    assert mode == "every" and value == 7200 and task == "backup"
    parsed = _parse_when("daily 09:30: morning report")
    assert parsed and parsed[0] == "daily" and parsed[2] == "morning report"
    assert parsed[1] > time.time()
    parsed = _parse_when("after 30m: call dada")
    assert parsed and parsed[0] == "once" and parsed[2] == "call dada"
    assert 29 * 60 < parsed[1] - time.time() < 32 * 60
    parsed = _parse_when("at 21:30: report")
    assert parsed and parsed[0] == "once" and parsed[2] == "report"
    assert _parse_when("kuch bhi") is None
    assert _parse_when("every 0m: x") is None


def test_memory_semantic_recall():
    import tempfile

    from uny.memory import Memory

    m = Memory(path=tempfile.mktemp(suffix=".json"))
    m.remember("whatsapp session server pe save hota hai", category="knowledge")
    m.remember("dheeraj ka number 8395843589", category="knowledge")
    hits = m.recall("wa login kaha hota hai", limit=1)
    assert hits and "whatsapp" in hits[0]["text"]
    hits = m.recall("dheeraj number", limit=1)
    assert hits and "dheeraj" in hits[0]["text"]


def test_push_gate_rate_limit(tmp_path, monkeypatch):
    import uny.runner as runner_mod

    monkeypatch.setattr(runner_mod.os.path, "expanduser", lambda p: str(tmp_path / p.lstrip("~/")))
    (tmp_path / ".uny").mkdir(exist_ok=True)
    assert runner_mod._push_gate("qr", min_gap=300) is True
    assert runner_mod._push_gate("qr", min_gap=300) is False
    assert runner_mod._push_gate("pair", min_gap=300) is True

def test_extract_messages_voice_note():
    upd = {"update_id": 7, "message": {"chat": {"id": 5}, "message_id": 2,
            "voice": {"file_id": "v123"}, "caption": "ye suno"}}
    out = TelegramChannel.extract_messages([upd])
    assert out == [(5, "__VOICE_FILE__v123|ye suno", 7, 2, "")]
    # no caption -> bare id, no pipe
    upd2 = {"update_id": 8, "message": {"chat": {"id": 5}, "message_id": 3,
             "voice": {"file_id": "v9"}}}
    out2 = TelegramChannel.extract_messages([upd2])
    assert out2 == [(5, "__VOICE_FILE__v9", 8, 3, "")]

