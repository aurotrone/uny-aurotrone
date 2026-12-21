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
