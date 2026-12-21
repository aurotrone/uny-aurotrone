import os

from uny.ledger import Ledger


def test_persists_across_restart(tmp_path):
    p = str(tmp_path / "l.json")
    l1 = Ledger(p)
    t = l1.add("call dheeraj", due=1700000000)
    l1.note(t.id, "attempt 1: busy")
    l2 = Ledger(p)  # fresh object, same file: simulates a restart
    t2 = l2.get(t.id)
    assert t2.title == "call dheeraj"
    assert any("busy" in n["text"] for n in t2.notes)
    assert [x.title for x in l2.open_tasks()] == ["call dheeraj"]


def test_status_flow(tmp_path):
    l = Ledger(str(tmp_path / "l.json"))
    t = l.add("publish tarball")
    l.set_status(t.id, "done")
    assert l.open_tasks() == []
