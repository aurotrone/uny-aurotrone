import pytest

from uny.audit import AuditLog
from uny.gates import Gate


def test_money_needs_approval_over_limit(tmp_path):
    g = Gate(AuditLog(str(tmp_path / "a.jsonl")), spend_limit=100)
    req = g.check("buy domain", amount=500)
    assert req.status == "pending"
    small = g.check("buy sticker", amount=50)
    assert small.status == "approved"   # within cap: no ask
    g.approve(req.id, by="aarav")
    assert g._requests[req.id].status == "approved"
    assert g.spent_today() == 550       # approved spend today: 50 within cap + 500 user-approved


def test_standing_preference_runs_without_asking(tmp_path):
    g = Gate(AuditLog(str(tmp_path / "a.jsonl")))
    g.allow_always("publish")
    assert g.check("publish tarball").status == "approved"
    assert g.check("send email").status == "pending"


def test_deny_blocks(tmp_path):
    g = Gate(AuditLog(str(tmp_path / "a.jsonl")))
    req = g.check("delete folder")
    g.deny(req.id)
    assert req.status == "denied"
