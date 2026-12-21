import json
import time

from uny.agent import UnyAgent
from uny.connectors import Connectors, ValidationError


def test_connector_validation_and_retry(tmp_path):
    c = Connectors(store_path=str(tmp_path / "c.json"))
    attempts = {"n": 0}

    def flaky(**kw):
        attempts["n"] += 1
        if attempts["n"] < 3:
            raise RuntimeError("temp fail")
        return "sent"

    c.register("send_email", flaky, schema={"required": ["to"]})
    assert c.call("send_email", to="a@b.c", retries=3) == "sent"
    assert attempts["n"] == 3


def test_connector_missing_field_rejected_without_retry(tmp_path):
    c = Connectors(store_path=str(tmp_path / "c.json"))
    attempts = {"n": 0}

    def fn(**kw):
        attempts["n"] += 1
        return "ok"

    c.register("send_email", fn, schema={"required": ["to"]})
    try:
        c.call("send_email", retries=3)
        raise AssertionError("should have raised")
    except ValidationError:
        pass
    assert attempts["n"] == 0


def test_connector_persistence_and_disable(tmp_path):
    p = str(tmp_path / "c.json")
    c = Connectors(store_path=p)
    c.register("ping", lambda **kw: "pong", description="test tool")
    again = Connectors(store_path=p)
    assert any(t["name"] == "ping" for t in again.list_tools())
    c.disable("ping")
    try:
        c.call("ping")
        raise AssertionError("should have raised")
    except RuntimeError:
        pass


def test_agent_full_flow(tmp_path):
    agent = UnyAgent(workdir=str(tmp_path), spend_limit=100.0)
    agent.connectors.register("publish_package", lambda **kw: f"published {kw.get('name')}",
                              schema={"required": ["name"]})
    filed = agent.file_task("publish npm package proxyline", origin="user_requested")
    agent.ledger.note(filed["task"].id, "attempted, hit 429")
    pending = agent.ask("publish_package", detail={"name": "proxyline"})
    assert pending["needs_approval"] is True
    result = agent.decide(pending["request_id"], True)
    assert result == "published proxyline"
    done = agent.complete_task(filed["task"].id, "registry shows package live")
    assert done["status"] == "done"


def test_agent_status_overview(tmp_path):
    agent = UnyAgent(workdir=str(tmp_path))
    agent.file_task("another job", due=time.time() - 5)
    st = agent.status()
    assert st["version"] == "0.2.0"
    assert st["tasks"]["open"] == 1
    assert len(st["overdue"]) == 1
    assert st["audit_ok"] is True


def test_scheduled_job_tied_to_ledger(tmp_path):
    agent = UnyAgent(workdir=str(tmp_path))
    agent.connectors.register("beep", lambda **kw: "beeped")
    t = agent.file_task("watch the listing")
    agent.schedule_every("watcher", 3600, "beep", task_id=t["task"].id)
    assert len(agent.scheduler.list_all()) == 1
    assert "watcher" in agent.ledger.get(t["task"].id).notes[-1]["text"]


def test_voice_call_lifecycle(tmp_path):
    agent = UnyAgent(workdir=str(tmp_path))
    from uny.voice import CallBrief
    brief = CallBrief(recipient="clinic", objective="book appointment",
                      verify_with=["slot availability"], callback_allowed=False,
                      withhold_user_name=True)
    call = agent.voice.draft_call(brief)
    script = call.brief.script()
    assert "Leave the user's name out" in script
    agent.voice.set_state(call.id, "dialing")
    agent.voice.log_line(call.id, "uny", "Hello, I am an AI assistant")
    agent.voice.set_state(call.id, "ended", outcome="booked Tuesday 10am")
    assert agent.voice.get(call.id).outcome == "booked Tuesday 10am"
    assert agent.voice.history()[0]["transcript"][-1]["speaker"] == "uny"
