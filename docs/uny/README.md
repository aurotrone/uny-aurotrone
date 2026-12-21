# UNY

UNY is the next phase of Aurotrone: a highly advanced agent built on the Aurotrone base, with the best features from other agents (Hermes, Zero, Superbot, Dots and more).

This is the first build: the seven core systems, each small, tested, and ready to grow.

## The seven modules

| Module | What it does |
| --- | --- |
| `uny/ledger.py` | Task ledger: every task with append-only notes, survives restarts |
| `uny/schedules.py` | Background schedules: runs on time, retries failures with exponential backoff + jitter, stands down after 5 attempts |
| `uny/gates.py` | Approval gates: risky work waits for a yes, money has a hard cap, standing preferences run without asking |
| `uny/memory.py` | Memory: durable facts with categories and optional expiry, recalled by keyword search |
| `uny/connectors.py` | Connector registry: tools join with a schema, without touching the core |
| `uny/voice.py` | Voice: pluggable speech engine and structured call briefs |
| `uny/agent.py` | Wires everything together behind one small surface |

Every action flows through a tamper-evident audit log (`uny/audit.py`): entries are hash-chained, so edits or deletions break the chain and `verify()` catches them.

## Quick start

```bash
pip install pytest
pytest tests/
```

```python
from uny.agent import UnyAgent

agent = UnyAgent(spend_limit=50)
agent.connectors.register("send_email", lambda **kw: "sent")
out = agent.ask("send_email", detail={"to": "friend@example.com"})
# {"needs_approval": True, "request_id": "..."} -> wait for the owner's yes
agent.decide(out["request_id"], approve=True)
```

## Roadmap

- Real channel adapters (Telegram, WhatsApp, Slack) on top of the connector registry
- Model backend behind the same registry (OpenAI-compatible APIs)
- Persistent scheduler daemon (systemd) instead of the in-process loop
- Web UI for the ledger, gates and audit log
