import time

from uny.audit import AuditLog
from uny.memory import Memory


def test_remember_recall_and_forget(tmp_path):
    m = Memory(str(tmp_path / "m.json"))
    f = m.remember("user prefers final-only progress updates", category="preference")
    hits = m.recall("progress updates preference")
    assert hits and hits[0]["id"] == f["id"]
    assert m.forget(f["id"]) is True
    assert m.recall("progress updates preference") == []


def test_ttl_expiry(tmp_path):
    m = Memory(str(tmp_path / "m.json"))
    m.remember("temporary address", ttl=0.05)
    time.sleep(0.06)
    assert m.recall("temporary address") == []
    assert m.stats()["expired"] == 1


def test_correction_retires_old_fact(tmp_path):
    m = Memory(str(tmp_path / "m.json"))
    old = m.remember("user lives in Delhi")
    m.correct(old["id"], "user lives in Mumbai", category="identity")
    hits = m.recall("where does the user live")
    assert len(hits) == 1 and "Mumbai" in hits[0]["text"]


def test_scope_and_importance_ranking(tmp_path):
    m = Memory(str(tmp_path / "m.json"))
    m.remember("shared project note", scope="public", importance=1)
    m.remember("very important server fact", importance=5)
    hits = m.recall("server fact")
    assert "very important" in hits[0]["text"]
    assert all(f["scope"] != "public" or f["text"].startswith("shared") for f in m.list_all(scope="public"))


def test_audit_chain_and_tamper(tmp_path):
    p = str(tmp_path / "a.jsonl")
    log = AuditLog(p)
    log.record("gate.check", {"q": 1})
    log.record("task.filed", {"q": 2})
    ok, bad = log.verify()
    assert ok and bad is None
    # tamper with the middle entry's action
    lines = open(p).read().splitlines()
    e = __import__("json").loads(lines[0])
    e["action"] = "tampered"
    lines[0] = __import__("json").dumps(e)
    open(p, "w").write("\n".join(lines) + "\n")
    reloaded = AuditLog(p)
    ok, bad = reloaded.verify()
    assert not ok and bad == 0


def test_audit_filter_export_stats(tmp_path):
    log = AuditLog(str(tmp_path / "a.jsonl"))
    log.record("gate.check", {})
    log.record("gate.approve", {})
    log.record("task.filed", {})
    assert len(log.filter("gate.")) == 2
    out = log.export(str(tmp_path / "export.json"))
    assert out.endswith("export.json")
    assert log.stats()["by_action"]["gate.check"] == 1


def test_compact_chat_folds_old_entries(tmp_path):
    m = Memory(str(tmp_path / "m.json"))
    for i in range(30):
        m.remember(f"chat tg:111 (111): message {i} about project {i}",
                   category="chat", ttl=60 * 60 * 24 * 7)
    removed = m.compact_chat(keep_per_key=10)
    assert removed == 20
    alive = m.list_all(category="chat")
    assert len(alive) == 11  # 10 recent raw entries + 1 summary
    assert any("earlier summary" in f["text"] for f in alive)
    # recall still reaches folded history through the summary fact
    hits = m.recall("project 5 chat")
    assert hits
