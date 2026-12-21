"""Round 6: owner ke TG + WA chats ek hi shared conversation history me."""
from uny.runner import build_agent, make_handler


class RecallLLM:
    """Reply 'yaad hai' only if the context carries the earlier fact."""

    def __init__(self):
        self.last_context = None

    def chat(self, context, max_tokens=512):
        self.last_context = context
        joined = " ".join(c.get("content", "") for c in context[:-1])
        return "yaad hai" if "AaravMalikFact" in joined else "nahi yaad"


def test_owner_shares_history_across_chats(tmp_path, monkeypatch):
    monkeypatch.setenv("UNY_OWNERS", "7581137308,919761202106")
    monkeypatch.setenv("UNY_STATE", str(tmp_path / "state"))
    agent = build_agent(str(tmp_path))
    monkeypatch.setattr(agent.memory, "recall", lambda *a, **k: [])
    handler = make_handler(agent, RecallLLM())
    first = handler(7581137308, "yaad rakhna: AaravMalikFact")
    assert first == "nahi yaad"  # pehli baar kuch nahi tha
    second = handler("919761202106@s.whatsapp.net", "wo kya tha jo bataya tha?")
    assert second == "yaad hai"


def test_non_owner_chats_stay_separate(tmp_path, monkeypatch):
    monkeypatch.setenv("UNY_OWNERS", "7581137308")
    monkeypatch.setenv("UNY_STATE", str(tmp_path / "state"))
    agent = build_agent(str(tmp_path))
    monkeypatch.setattr(agent.memory, "recall", lambda *a, **k: [])
    handler = make_handler(agent, RecallLLM())
    handler(7581137308, "yaad rakhna: AaravMalikFact")
    other = handler(424242, "wo kya tha jo bataya tha?")
    assert other == "nahi yaad"


def test_no_owners_means_per_chat(tmp_path, monkeypatch):
    monkeypatch.delenv("UNY_OWNERS", raising=False)
    monkeypatch.setenv("UNY_STATE", str(tmp_path / "state"))
    agent = build_agent(str(tmp_path))
    monkeypatch.setattr(agent.memory, "recall", lambda *a, **k: [])
    handler = make_handler(agent, RecallLLM())
    handler(1, "yaad rakhna: AaravMalikFact")
    other = handler(2, "wo kya tha jo bataya tha?")
    assert other == "nahi yaad"
