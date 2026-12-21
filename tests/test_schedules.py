from uny.schedules import Scheduler


def test_runs_due_job_and_retries_with_backoff(tmp_path):
    calls = []
    sch = Scheduler(store_path=str(tmp_path / "s.json"))
    sch.register("ping", lambda payload: calls.append(payload) or (_ for _ in ()).throw(RuntimeError("429")))
    sch.every("check npm", 3600, "ping", {"pkg": "proxyline"})
    out = sch.tick()
    assert out[0]["ok"] is False
    assert "429" in out[0]["error"]
    assert out[0]["retry_in"] >= 30  # first backoff wait
    assert calls == [{"pkg": "proxyline"}]


def test_recovers_after_failure(tmp_path):
    state = {"fail": True}
    sch = Scheduler(store_path=str(tmp_path / "s.json"))
    sch.register("job", lambda payload: (_ for _ in ()).throw(RuntimeError("down")) if state["fail"] else "ok")
    sch.every("job", 60, "job")
    first = sch.tick()[0]
    assert first["ok"] is False
    state["fail"] = False
    sch._items[list(sch._items)[0]].next_run = 0  # force due again
    second = sch.tick()[0]
    assert second["ok"] is True
