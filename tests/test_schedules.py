import time

from uny.schedules import Scheduler


def test_once_runs_and_finishes(tmp_path):
    sched = Scheduler(str(tmp_path / "s.json"))
    seen = []
    sched.register("ping", lambda p: seen.append(p))
    sched.once("ping job", time.time() - 1, "ping", {"n": 1})
    res = sched.tick()
    assert res and res[0]["ok"]
    assert seen == [{"n": 1}]
    s = sched.get(list(sched._items)[0])
    assert s.enabled is False  # one-shot done


def test_recurring_keeps_firing(tmp_path):
    sched = Scheduler(str(tmp_path / "s.json"))
    count = {"n": 0}
    sched.register("tick", lambda p: count.__setitem__("n", count["n"] + 1))
    sched.every("ticker", 0.0, "tick")
    sched.tick()
    sched.tick()
    assert count["n"] == 2


def test_backoff_then_stand_down(tmp_path):
    sched = Scheduler(str(tmp_path / "s.json"))
    calls = {"n": 0}

    def boom(p):
        calls["n"] += 1
        raise RuntimeError("429 too many")

    sched.register("fragile", boom)
    s = sched.every("fragile job", 0.0, "fragile")
    for _ in range(6):
        s.next_run = time.time() - 1
        sched.tick()
    assert calls["n"] == 5          # first run + 4 retries, then stood down
    assert s.enabled is False
    assert "gave up" in s.status_line()


def test_pause_resume_and_update(tmp_path):
    sched = Scheduler(str(tmp_path / "s.json"))
    hits = []
    sched.register("work", lambda p: hits.append(1))
    s = sched.every("job", 0.0, "work")
    sched.pause(s.id)
    assert sched.tick() == []
    sched.resume(s.id)
    assert sched.tick() and hits == [1]
    sched.update(s.id, name="renamed job")
    assert sched.get(s.id).name == "renamed job"


def test_duty_state_roundtrip_and_persistence(tmp_path):
    p = str(tmp_path / "s.json")
    sched = Scheduler(p)
    s = sched.every("checker", 3600, "noop")
    sched.set_duty_state(s.id, "Last dose given: Thu 8:20 PM")
    again = Scheduler(p)
    assert again.get(s.id).duty_state == "Last dose given: Thu 8:20 PM"
