from uny.audit import AuditLog
from uny.memory import Memory


def test_memory_recall_and_expiry(tmp_path):
    m = Memory(str(tmp_path / "m.json"))
    f = m.remember("client dheeraj phone 8395843589", category="contacts")
    m.remember("weekend sale on milk", ttl=-1)  # already expired
    hits = m.recall("dheeraj number")
    assert hits and hits[0]["id"] == f["id"]
    assert m.recall("sale") == []
    assert m.forget(f["id"]) is True


def test_audit_chain_survives_restart(tmp_path):
    p = str(tmp_path / "a.jsonl")
    a = AuditLog(p)
    a.record("task.add", {"id": 1})
    a.record("send.email", {"to": "x"})
    ok, bad = a.verify()
    assert ok and bad is None
    b = AuditLog(p)  # reload from disk
    ok, bad = b.verify()
    assert ok and bad is None
    assert [e.action for e in b.tail(2)] == ["task.add", "send.email"]
