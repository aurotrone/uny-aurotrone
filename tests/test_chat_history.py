import os

from uny.chat_history import ChatHistory


def test_roundtrip_and_persistence(tmp_path):
    path = str(tmp_path / "hist.json")
    a = ChatHistory(path)
    a.add("c1", "wa login karo", "bridge start ho gaya")
    a.add("c1", "bhejo pare code", "code X5TR9X4D hai")
    b = ChatHistory(path)  # fresh instance, same file: shared history
    turns = b.recent("c1")
    assert turns == [
        {"role": "user", "content": "wa login karo"},
        {"role": "assistant", "content": "bridge start ho gaya"},
        {"role": "user", "content": "bhejo pare code"},
        {"role": "assistant", "content": "code X5TR9X4D hai"},
    ]


def test_keeps_only_last_n_per_chat(tmp_path):
    path = str(tmp_path / "hist.json")
    h = ChatHistory(path, keep=2)
    for i in range(5):
        h.add("c1", f"m{i}", f"r{i}")
    h.add("c2", "other", "chat")
    turns = h.recent("c1")
    assert [t["content"] for t in turns] == ["m3", "r3", "m4", "r4"]
    assert len(h.recent("c2")) == 2


def test_missing_file_is_empty(tmp_path):
    assert ChatHistory(str(tmp_path / "none.json")).recent("c1") == []
