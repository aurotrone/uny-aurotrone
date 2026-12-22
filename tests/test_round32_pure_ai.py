"""Round 32: sab jawab AI ke through - canned command paths hataye.

Aarav's ask: "Kuchh bhi command fix mtt rkhna sbb ai ke through aayge".
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from uny.agent import UnyAgent
from uny.llm import LLMClient
from uny.runner import build_agent, make_handler


class ScriptedLLM:
    """chat() ke har call pe next response deta hai; contexts record karta hai."""

    def __init__(self, responses):
        self.responses = list(responses)
        self.contexts = []

    def chat(self, context, max_tokens=512, **kw):
        self.contexts.append(context)
        return self.responses.pop(0) if self.responses else ""


def _agent(tmp_path):
    return build_agent(str(tmp_path))


def test_status_goes_through_ai_not_canned(tmp_path):
    agent = _agent(tmp_path)
    llm = ScriptedLLM(["status ready bhai"])
    handler = make_handler(agent, llm)
    out = handler(55, "/status")
    assert out == "status ready bhai"
    assert "UNY v" not in out and "audit chain" not in out
    assert llm.contexts[0][0]["role"] == "system"


def test_uny_status_action_returns_facts(tmp_path):
    agent = _agent(tmp_path)
    llm = ScriptedLLM(["UNY_STATUS: give me status", "status aaya:"])
    handler = make_handler(agent, llm)
    out = handler(55, "status bata")
    assert any("STATUS:" in c.get("content", "") for turn in llm.contexts for c in turn)
    assert "status aaya" in out


def test_empty_reply_gets_ai_retry_not_canned_line(tmp_path):
    agent = _agent(tmp_path)
    llm = ScriptedLLM(["", "main yaha hoon bhai, kya karna hai?"])
    handler = make_handler(agent, llm)
    out = handler(55, "hii")
    assert out == "main yaha hoon bhai, kya karna hai?"
    assert "atack gaya" not in out
    # retry me nudge context me gaya tha
    assert any("sirf final jawab do" in c.get("content", "")
               for turn in llm.contexts for c in turn)


def test_double_empty_reply_honest_short_line(tmp_path):
    agent = _agent(tmp_path)
    llm = ScriptedLLM(["", ""])
    handler = make_handler(agent, llm)
    out = handler(55, "hii")
    assert "atack gaya" not in out
    assert out  # honest chhoti line, khali nahi


def test_wa_state_injected_only_on_wa_related_text(tmp_path, monkeypatch):
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    (home / ".uny").mkdir()
    (home / ".uny" / "wa_state.json").write_text(
        '{"connected_as": "919761202106", "pairing_for": null, "last_pair_code": "ABC"}')
    agent = _agent(tmp_path)

    llm = ScriptedLLM(["hii!", "pairing ready"])
    handler = make_handler(agent, llm)
    handler(55, "hii")
    plain = "\n".join(c["content"] for c in llm.contexts[0])
    assert "Live WhatsApp bridge state" not in plain
    handler(55, "whatsapp pairing kaise hota hai")
    wa = "\n".join(c["content"] for c in llm.contexts[1])
    assert "Live WhatsApp bridge state" in wa
    assert "919761202106" in wa
