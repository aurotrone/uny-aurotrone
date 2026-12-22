"""Round 20: parallel sub-agent workers + registry."""
import time
from uny.workers import WorkerRegistry


def _rm(path):
    try:
        os_remove(path)
    except OSError:
        pass


os_remove = __import__("os").remove


def test_spawn_runs_and_completes():
    path = "/tmp/uny_workers_a.json"
    _rm(path)
    reg = WorkerRegistry(path)
    wid = reg.spawn("sab scrap karo", lambda t: f"done with {t}")
    assert wid == "W-1"
    for _ in range(50):
        w = reg.get(wid)
        if w.status == "done":
            break
        time.sleep(0.02)
    w = reg.get(wid)
    assert w.status == "done" and w.result == "done with sab scrap karo"


def test_failure_recorded():
    path = "/tmp/uny_workers_b.json"
    _rm(path)
    reg = WorkerRegistry(path)

    def boom(t):
        raise ValueError("kharab ho gaya")
    wid = reg.spawn("bad task", boom)
    for _ in range(50):
        if reg.get(wid).status == "failed":
            break
        time.sleep(0.02)
    w = reg.get(wid)
    assert w.status == "failed" and "ValueError" in w.error


def test_parallel_workers_run_concurrently():
    path = "/tmp/uny_workers_c.json"
    _rm(path)
    reg = WorkerRegistry(path, max_workers=4)
    started = time.time()

    def slow(t):
        time.sleep(0.4)
        return t
    ids = [reg.spawn(f"task{i}", slow) for i in range(3)]
    for wid in ids:
        for _ in range(100):
            if reg.get(wid).status in ("done", "failed"):
                break
            time.sleep(0.02)
    elapsed = time.time() - started
    assert all(reg.get(i).status == "done" for i in ids)
    assert elapsed < 1.0  # parallel: ~0.4s total, not 1.2s serial


def test_running_cap():
    path = "/tmp/uny_workers_d.json"
    _rm(path)
    reg = WorkerRegistry(path, max_workers=1)

    def slow(t):
        time.sleep(0.3)
        return t
    reg.spawn("a", slow)
    time.sleep(0.05)  # let it start
    assert reg.running_count() == 1
    wid2 = reg.spawn("b", slow)
    # second spawn allowed but report shows it queued/running; cap advisory stays
    assert reg.get(wid2).task == "b"


def test_persistence_restart_marks_running_as_failed():
    path = "/tmp/uny_workers_e.json"
    _rm(path)
    reg = WorkerRegistry(path)
    reg._counter = 5
    w = __import__("uny.workers", fromlist=["Worker"]).Worker("W-6", "chal raha tha")
    w.status = "running"
    reg._workers["W-6"] = w
    reg._save()
    reg2 = WorkerRegistry(path)
    assert reg2.get("W-6").status == "failed"
    assert "restart" in reg2.get("W-6").error
    assert reg2._counter == 5


def test_report_and_result_text():
    path = "/tmp/uny_workers_f.json"
    _rm(path)
    reg = WorkerRegistry(path)
    assert "koi worker nahi" in reg.report()
    assert "nahi mila" in reg.result_text("W-99")
    wid = reg.spawn("task", lambda t: "answer")
    for _ in range(50):
        if reg.get(wid).status == "done":
            break
        time.sleep(0.02)
    assert wid in reg.report() and "answer" in reg.result_text(wid)
