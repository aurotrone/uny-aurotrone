from uny.agent import UnyAgent


def test_agent_routes_risky_action_through_gate(tmp_path):
    agent = UnyAgent(workdir=str(tmp_path))
    agent.connectors.register("send_email", lambda **kw: "sent", schema={"to": "str"})
    out = agent.ask("send_email", detail={"to": "a@b.c"})
    assert out == {"needs_approval": True, "request_id": out["request_id"], "action": "send_email"}
    agent.decide(out["request_id"], approve=True)
    assert agent.audit.verify()[0] is True


def test_agent_low_risk_auto_runs_and_money_respects_cap(tmp_path):
    agent = UnyAgent(workdir=str(tmp_path), spend_limit=50)
    agent.connectors.register("read_page", lambda **kw: "page", schema={})
    agent.connectors.register("pay", lambda **kw: "paid", schema={})
    assert agent.ask("read_page", low_risk=True) == "page"      # plain reads run without an ask
    # plain actions still get classified HIGH unless allowlisted; money under cap runs:
    assert agent.ask("pay", amount=40) == "paid"
    req = agent.gates.check("pay", amount=900)   # over the 50 cap
    assert req.status == "pending"
    agent.decide(req.id, approve=False)          # owner says no
    assert req.status == "denied"
