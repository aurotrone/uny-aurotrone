import time

from uny.gates import Gate


class FakeAudit:
    def record(self, action, detail=None):
        self.last = (action, detail)


def test_high_risk_needs_approval_and_yes_runs_once(tmp_path):
    g = Gate(FakeAudit(), store_path=str(tmp_path / "g.json"))
    req = g.check("send_email", {"to": "x@y.z"})
    assert req.status == "pending"
    g.approve(req.id)
    assert g.get(req.id).status == "approved"


def test_low_risk_runs_without_ask(tmp_path):
    g = Gate(FakeAudit(), store_path=str(tmp_path / "g.json"))
    assert g.check("read_inbox", low_risk=True).status == "approved"


def test_standing_preference_auto_approves(tmp_path):
    g = Gate(FakeAudit(), store_path=str(tmp_path / "g.json"))
    g.allow_always("read_")
    assert g.check("read_inbox").decided_by == "standing_preference"
    again = Gate(FakeAudit(), store_path=str(tmp_path / "g.json"))
    assert again.check("read_mail").decided_by == "standing_preference"


def test_auto_approve_under_threshold(tmp_path):
    g = Gate(FakeAudit(), auto_approve_under=20.0, store_path=str(tmp_path / "g.json"))
    assert g.check("buy_snack", amount=15.0).status == "approved"
    assert g.check("buy_big", amount=50.0).status == "pending"


def test_daily_cap_accumulates_and_blocks(tmp_path):
    g = Gate(FakeAudit(), spend_limit=100.0, store_path=str(tmp_path / "g.json"))
    r1 = g.check("buy_a", amount=60.0)
    g.approve(r1.id)
    assert g.spent_today() == 60.0
    assert g.spend_remaining() == 40.0
    r2 = g.check("buy_b", amount=60.0)   # over the remaining cap
    assert r2.status == "pending"


def test_requests_persist_across_restart(tmp_path):
    p = str(tmp_path / "g.json")
    g = Gate(FakeAudit(), store_path=p)
    req = g.check("book_table", {"place": "Nopa"})
    again = Gate(FakeAudit(), store_path=p)
    assert again.get(req.id).status == "pending"
    again.approve(req.id)
    third = Gate(FakeAudit(), store_path=p)
    assert third.get(req.id).status == "approved"
