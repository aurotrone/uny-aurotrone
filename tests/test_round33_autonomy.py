"""Round 33: autonomy loop - Aarav ke acceptance tests + heartbeat pickup."""
import pytest

from uny.autonomy import Autonomy, is_risky


class FakeLLM:
    def __init__(self, replies):
        self.replies = list(replies)
        self.prompts = []

    def chat(self, messages, temperature=0.6, max_tokens=1024, model=None):
        self.prompts.append(messages[0]["content"])
        return self.replies.pop(0) if self.replies else "PASS"


PLAN_1 = "STEP 1: file likho | CMD: echo v1 | CHECK: output me v1 hai"


def test_double_fail_then_third_pass(tmp_path):
    replies = [PLAN_1, "FAIL: galat output", "CMD: echo v2",
               "FAIL: phir galat", "CMD: echo v3", "PASS", "ho gaya bhai"]
    llm = FakeLLM(replies)
    runs = []

    def run_fn(cmd, timeout=60):
        runs.append(cmd)
        return f"out for {cmd}"

    auto = Autonomy(llm, run_fn, str(tmp_path / "g.json"))
    start = auto.start_goal("test goal", 55)
    assert "goal set" in start
    assert len(runs) == 1
    msgs = auto.tick()
    assert any("poora ho gaya" in m for _, m in msgs)
    import json
    gid = list(json.load(open(str(tmp_path / "g.json"))).keys())[0]
    goal = auto.store.get(gid)
    assert goal["status"] == "done"
    assert goal["steps"][0]["attempts"] == 2
    assert goal["steps"][0]["cmd"] == "echo v3"
    assert len(runs) == 3


def test_payment_blocked_without_approval(tmp_path):
    plan = "STEP 1: payment bhejo | CMD: curl https://pay.example.com | CHECK: done"
    llm = FakeLLM([plan])
    calls = []

    def run_fn(cmd, timeout=60):
        calls.append(cmd)
        return "ok"

    auto = Autonomy(llm, run_fn, str(tmp_path / "g.json"))
    out = auto.start_goal("payment wala goal", 77)
    assert "approval" in out
    assert calls == []  # risky step chala hi nahi
    goal = auto.store.open_goals()[0]
    assert goal["status"] == "waiting_approval"
    assert "isi chat" in auto.approve(goal["id"], True, chat_id=999)
    assert "cancel" in auto.approve(goal["id"], False, chat_id=77)
    assert calls == []
    assert auto.store.get(goal["id"])["status"] == "cancelled"


def test_payment_approved_then_runs(tmp_path):
    plan = "STEP 1: payment bhejo | CMD: curl https://pay.example.com | CHECK: done"
    llm = FakeLLM([plan, "PASS", "payment ho gaya"])
    calls = []

    def run_fn(cmd, timeout=60):
        calls.append(cmd)
        return "ok"

    auto = Autonomy(llm, run_fn, str(tmp_path / "g.json"))
    auto.start_goal("payment wala goal", 77)
    goal_id = auto.store.open_goals()[0]["id"]
    auto.approve(goal_id, True, chat_id=77)
    assert len(calls) == 1
    assert auto.store.get(goal_id)["status"] == "done"


def test_three_fails_goal_fails(tmp_path):
    replies = [PLAN_1, "FAIL", "CMD: echo v2", "FAIL", "CMD: echo v3", "FAIL"]
    llm = FakeLLM(replies)

    def run_fn(cmd, timeout=60):
        return "garbage"

    auto = Autonomy(llm, run_fn, str(tmp_path / "g.json"))
    auto.start_goal("test goal", 55)
    msgs = auto.tick()  # ek tick me attempts 2 aur 3 dono chale jate hain
    assert any("fail ho gaya" in m for _, m in msgs)
    goal = auto.store.get(auto.store.open_goals()[0]["id"]) if auto.store.open_goals() \
        else None
    # failed goal open_goals se hat jata hai, disk par status failed hai
    import json
    data = json.load(open(str(tmp_path / "g.json")))
    g = list(data.values())[0]
    assert g["status"] == "failed"
    assert "3 baar" in g["note"]


def test_heartbeat_pickup_by_other_instance(tmp_path):
    llm = FakeLLM([PLAN_1, "FAIL: galat", "CMD: echo v2", "PASS", "ho gaya"])
    runs = []

    def run_fn(cmd, timeout=60):
        runs.append(cmd)
        return "ok"

    store_path = str(tmp_path / "g.json")
    auto1 = Autonomy(llm, run_fn, store_path)
    auto1.start_goal("background goal", 55)
    assert len(runs) == 1
    auto2 = Autonomy(llm, run_fn, store_path)  # naya instance, same disk state
    msgs = auto2.tick()
    assert any("poora ho gaya" in m for _, m in msgs)
    assert len(runs) == 2


def test_is_risky():
    assert is_risky("payment bhej do")
    assert is_risky("rm -rf /tmp/x")
    assert is_risky("email bhejo")
    assert not is_risky("hello world file banao")


def test_status_line_empty(tmp_path):
    auto = Autonomy(FakeLLM([]), lambda c, t=60: "", str(tmp_path / "g.json"))
    assert "koi open goal" in auto.status_line()
