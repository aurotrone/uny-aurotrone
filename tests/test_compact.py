"""Round 19: context compaction (LLM summary + history pruning)."""
from uny.chat_history import ChatHistory


def _rm(path):
    import os
    try:
        os.remove(path)
    except OSError:
        pass


class FakeLLM:
    def __init__(self, reply="MERGED SUMMARY", fail=False):
        self.reply = reply
        self.fail = fail
        self.calls = []

    def chat(self, messages, max_tokens=300):
        self.calls.append((messages, max_tokens))
        if self.fail:
            raise RuntimeError("llm down")
        return self.reply


def _mk(path, n):
    h = ChatHistory(path, keep=20)
    for i in range(n):
        h.add("owner", f"user msg {i}", f"bot reply {i}")
    return h


def test_under_keep_noop():
    _rm("/tmp/uny_hist_a.json")
    _rm("/tmp/uny_chat_summary.json")
    llm = FakeLLM()
    path = "/tmp/uny_hist_a.json"
    h = _mk(path, 5)
    assert h.maybe_compact("owner", llm, keep=8) is False
    assert llm.calls == []
    assert h.count("owner") == 5


def test_over_keep_prunes_and_saves_summary():
    _rm("/tmp/uny_hist_b.json")
    _rm("/tmp/uny_chat_summary.json")
    llm = FakeLLM("Saaraansh: user ne 10 baatein ki")
    path = "/tmp/uny_hist_b.json"
    h = _mk(path, 12)
    assert h.maybe_compact("owner", llm, keep=8) is True
    assert h.count("owner") == 8
    assert h.get_summary("owner") == "Saaraansh: user ne 10 baatein ki"
    assert h.recent("owner", n=1) == [{"role": "user", "content": "user msg 11"},
                                      {"role": "assistant", "content": "bot reply 11"}]
    text = llm.calls[0][0][1]["content"]
    assert "user msg 0" in text and "(koi nahi)" in text


def test_summary_merge_carries_forward():
    _rm("/tmp/uny_hist_c.json")
    _rm("/tmp/uny_chat_summary.json")
    import json
    path = "/tmp/uny_hist_c.json"
    h = ChatHistory(path, keep=20)
    with open(h.summary_path, "w") as fh:
        json.dump({"owner": "old summary"}, fh)
    llm = FakeLLM("merged both")
    for i in range(10):
        h.add("owner", f"m{i}", f"r{i}")
    assert h.maybe_compact("owner", llm, keep=8) is True
    assert llm.calls[0][0][1]["content"].count("old summary") == 1
    assert h.get_summary("owner") == "merged both"


def test_llm_failure_leaves_history_intact():
    _rm("/tmp/uny_hist_d.json")
    _rm("/tmp/uny_chat_summary.json")
    path = "/tmp/uny_hist_d.json"
    h = _mk(path, 12)
    before = h.count("owner")
    assert h.maybe_compact("owner", FakeLLM(fail=True), keep=8) is False
    assert h.count("owner") == before
    assert h.get_summary("owner") == ""
