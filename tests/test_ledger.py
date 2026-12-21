import time

from uny.ledger import Ledger


def test_add_note_persists_across_restart(tmp_path):
    p = str(tmp_path / "ledger.json")
    led = Ledger(p)
    t = led.add("call dheeraj", due=time.time() + 3600)
    led.note(t.id, "reached voicemail", status_line="waiting on callback")
    again = Ledger(p)
    got = again.get(t.id)
    assert got.status_line == "waiting on callback"
    assert got.notes[-1]["text"] == "reached voicemail"


def test_similar_detects_duplicates(tmp_path):
    led = Ledger(str(tmp_path / "l.json"))
    led.add("publish npm package proxyline")
    twins = led.similar("publish npm package proxyline again")
    assert len(twins) == 1


def test_similar_ignores_unrelated(tmp_path):
    led = Ledger(str(tmp_path / "l.json"))
    led.add("buy groceries")
    assert led.similar("fix ci pipeline") == []


def test_overdue_and_due_within(tmp_path):
    led = Ledger(str(tmp_path / "l.json"))
    past = led.add("old thing", due=time.time() - 10)
    soon = led.add("soon thing", due=time.time() + 60)
    led.add("far thing", due=time.time() + 100000)
    assert [t.id for t in led.overdue()] == [past.id]
    assert [t.id for t in led.due_within(120)] == [soon.id]


def test_status_counts_and_close_evidence(tmp_path):
    led = Ledger(str(tmp_path / "l.json"))
    t = led.add("a job")
    led.set_status(t.id, "done", close_evidence="tests green on server")
    s = led.get(t.id).summary()
    assert s["status"] == "done" and "tests green" in s["status_line"]
    assert led.counts()["done"] == 1


def test_waiting_on(tmp_path):
    led = Ledger(str(tmp_path / "l.json"))
    t = led.add("client quote")
    led.set_waiting(t.id, "dheeraj")
    assert led.get(t.id).waiting_on == "dheeraj"
