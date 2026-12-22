"""Round 24: server-size auto scaling + limitless spawn queueing."""
import os
import time

from uny.workers import WorkerRegistry, auto_worker_cap


def _clean_env(monkeypatch):
    monkeypatch.delenv("UNY_MAX_WORKERS", raising=False)


def test_auto_cap_scales_with_server(monkeypatch):
    _clean_env(monkeypatch)
    cap = auto_worker_cap()
    assert 4 <= cap <= 32
    # CPU aur RAM ka min hota hai
    cpu = os.cpu_count() or 2
    with open("/proc/meminfo") as fh:
        for line in fh:
            if line.startswith("MemTotal:"):
                ram_gb = int(line.split()[1]) / (1024 * 1024)
                break
    expected = max(4, min(cpu * 2, int(ram_gb / 1.5), 32))
    assert cap == expected


def test_env_override(monkeypatch):
    monkeypatch.setenv("UNY_MAX_WORKERS", "9")
    reg = WorkerRegistry("/tmp/w9.json")
    assert reg.max_workers == 9


def test_unlimited(monkeypatch):
    monkeypatch.setenv("UNY_MAX_WORKERS", "unlimited")
    reg = WorkerRegistry("/tmp/wu.json")
    assert reg.max_workers is None
    # unlimited me cap tak kabhi queue nahi hota
    reg.spawn("a", lambda t: "x")
    reg.spawn("b", lambda t: "y")
    assert reg.queued_count() == 0


def test_spawn_beyond_cap_queues_then_promotes(monkeypatch):
    monkeypatch.setenv("UNY_MAX_WORKERS", "1")
    reg = WorkerRegistry("/tmp/wq.json")
    done = []
    reg.spawn("pehla", lambda t: (time.sleep(0.3), done.append("a"))[1])
    second = reg.spawn("doosra", lambda t: "b")
    w = reg.get(second)
    assert w is not None
    assert w.status == "queued"
    # pehla khatam hote hi doosra apne aap chal padta hai
    deadline = time.time() + 5
    while time.time() < deadline:
        if reg.get(second).status == "done":
            break
        time.sleep(0.05)
    assert reg.get(second).status == "done"
    assert reg.get(second).result == "b"
    assert done == ["a"]


def test_restart_clears_queued(monkeypatch):
    monkeypatch.setenv("UNY_MAX_WORKERS", "1")
    reg = WorkerRegistry("/tmp/wr.json")
    reg.spawn("pehla", lambda t: time.sleep(0.5))
    reg.spawn("doosra", lambda t: "b")
    reg2 = WorkerRegistry("/tmp/wr.json")
    for w in reg2._workers.values():
        if w.status in ("running", "queued"):
            assert w.status == "failed"
    assert "restart ke beech me ruk gaya" in [w.error for w in reg2._workers.values()]


def test_report_shows_cap(monkeypatch):
    monkeypatch.setenv("UNY_MAX_WORKERS", "4")
    reg = WorkerRegistry("/tmp/wc.json")
    reg.spawn("task ek", lambda t: "ok")
    assert "cap 4" in reg.report()
