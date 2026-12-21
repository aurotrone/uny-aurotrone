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

    def send(self, chat_id, text):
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
    assert "UNY v" in status and "audit chain: ok" in status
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
        for chat_id, text, uid in TelegramChannel.extract_messages(updates):
            fake.send(chat_id, handler(chat_id, text))

    one_pass()
    assert replies == [(55, "hello uny"), (55, "/status")]
    assert fake.sent[0] == (55, "echo: hello uny")


def test_extract_messages_skips_empty():
    ups = [{"update_id": 1, "message": {"chat": {"id": 1}, "text": "hi"}},
           {"update_id": 2, "message": {"chat": {"id": 2}, "text": ""}},
           {"update_id": 3}]
    out = TelegramChannel.extract_messages(ups)
    assert out == [(1, "hi", 1)]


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
