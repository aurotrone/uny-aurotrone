"""Approval gates: risky work waits for an explicit yes; money has a hard cap."""

from __future__ import annotations

import json
import os
import threading
import time
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Callable

PENDING = "pending"
APPROVED = "approved"
DENIED = "denied"


class Risk(Enum):
    LOW = "low"          # reversible reads and drafts: run without asking
    HIGH = "high"        # sends, deletions, bookings: needs a yes
    MONEY = "money"      # anything that spends: needs a yes within the cap


@dataclass
class Request:
    id: str
    action: str
    detail: dict[str, Any] = field(default_factory=dict)
    risk: Risk = Risk.HIGH
    amount: float | None = None
    status: str = PENDING
    asked_at: float = field(default_factory=time.time)
    decided_at: float | None = None
    decided_by: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id, "action": self.action, "detail": self.detail,
            "risk": self.risk.value, "amount": self.amount, "status": self.status,
            "asked_at": self.asked_at, "decided_at": self.decided_at,
            "decided_by": self.decided_by,
        }


class Gate:
    """One ask per risky action. A yes clears that action only."""

    def __init__(self, audit: Any, spend_limit: float | None = None):
        self.audit = audit
        self.spend_limit = spend_limit
        self._lock = threading.Lock()
        self._requests: dict[str, Request] = {}
        self._auto_ok: set[str] = set()   # standing allowlist by action prefix

    def allow_always(self, action_prefix: str) -> None:
        """Standing preference the user set: these run without asking."""
        self._auto_ok.add(action_prefix)

    def check(self, action: str, detail: dict[str, Any] | None = None,
              amount: float | None = None, low_risk: bool = False) -> Request:
        """Classify the action and either run-ready approve it or open an ask.

        low_risk marks plain reads and drafts, which run without an ask.
        """
        with self._lock:
            if amount is not None:
                risk = Risk.MONEY
            else:
                risk = Risk.LOW if low_risk else Risk.HIGH
            req = Request(
                id=uuid.uuid4().hex[:12], action=action, detail=dict(detail or {}),
                risk=risk, amount=amount,
            )
            if any(action.startswith(p) for p in self._auto_ok):
                req.status = APPROVED
                req.decided_by = "standing_preference"
                req.decided_at = time.time()
            elif risk is Risk.LOW:
                req.status = APPROVED
                req.decided_by = "low_risk"
                req.decided_at = time.time()
            elif risk is Risk.MONEY:
                if self.spend_limit is not None and amount is not None and amount <= self.spend_limit:
                    req.status = APPROVED
                    req.decided_by = "spend_limit"
                    req.decided_at = time.time()
            self._requests[req.id] = req
            self.audit.record("gate.check", {"request": req.to_dict()})
            return req

    def approve(self, request_id: str, by: str = "owner") -> Request:
        with self._lock:
            req = self._requests[request_id]
            req.status = APPROVED
            req.decided_by = by
            req.decided_at = time.time()
            self.audit.record("gate.approve", {"request_id": request_id, "by": by})
            return req

    def deny(self, request_id: str, by: str = "owner") -> Request:
        with self._lock:
            req = self._requests[request_id]
            req.status = DENIED
            req.decided_by = by
            req.decided_at = time.time()
            self.audit.record("gate.deny", {"request_id": request_id, "by": by})
            return req

    def pending(self) -> list[Request]:
        return [r for r in self._requests.values() if r.status == PENDING]

    def spent_today(self) -> float:
        """Money approved for spending today (approved asks, executed or not)."""
        day = time.strftime("%Y-%m-%d")
        return sum(
            r.amount or 0 for r in self._requests.values()
            if r.status == APPROVED and r.amount is not None
            and time.strftime("%Y-%m-%d", time.localtime(r.decided_at or 0)) == day
        )
