"""UNY agent: wires the modules together behind one small surface."""

from __future__ import annotations

import time
from typing import Any

from .audit import AuditLog
from .connectors import Connectors
from .gates import Gate, Risk
from .ledger import Ledger
from .memory import Memory
from .schedules import Scheduler
from .voice import Voice


class UnyAgent:
    def __init__(self, workdir: str = ".", spend_limit: float | None = None):
        import os
        self.dir = workdir
        os.makedirs(workdir, exist_ok=True)
        p = lambda name: os.path.join(workdir, name)  # noqa: E731
        self.audit = AuditLog(p("uny_audit.jsonl"))
        self.ledger = Ledger(p("uny_ledger.json"))
        self.memory = Memory(p("uny_memory.json"))
        self.gates = Gate(self.audit, spend_limit=spend_limit)
        self.scheduler = Scheduler(store_path=p("uny_schedules.json"), audit=self.audit)
        self.connectors = Connectors(self.audit, store_path=p("uny_connectors.json"))
        self.voice = Voice(audit=self.audit)

    def run_due_jobs(self) -> list[dict[str, Any]]:
        return self.scheduler.tick()

    def ask(self, action: str, detail: dict[str, Any] | None = None,
            amount: float | None = None, low_risk: bool = False) -> Any:
        """Route an action through its approval gate, then run it if cleared."""
        req = self.gates.check(action, detail=detail, amount=amount, low_risk=low_risk)
        if req.status == "denied":
            raise PermissionError(f"denied: {action}")
        if req.status == "pending":
            return {"needs_approval": True, "request_id": req.id, "action": action}
        return self.connectors.call(action, **(detail or {}))

    def decide(self, request_id: str, approve: bool, by: str = "owner") -> None:
        if approve:
            req = self.gates.approve(request_id, by=by)
            self.connectors.call(req.action, **req.detail)
        else:
            self.gates.deny(request_id, by=by)
