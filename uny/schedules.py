"""Background schedules with self-healing retry: backoff with jitter, then stand down."""

from __future__ import annotations

import json
import os
import random
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable

MAX_ATTEMPTS = 5
_BASE_DELAY = 30.0  # seconds


def _now() -> float:
    return time.time()


@dataclass
class Schedule:
    id: str
    name: str
    run_every: float | None = None      # recurring interval, seconds
    run_at: float | None = None         # one-shot, epoch seconds
    action: str = ""                    # registered action name
    payload: dict[str, Any] = field(default_factory=dict)
    enabled: bool = True
    attempt: int = 0
    last_error: str | None = None
    next_run: float = field(default_factory=_now)

    def to_dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items()}

    @staticmethod
    def from_dict(raw: dict[str, Any]) -> "Schedule":
        s = Schedule(id=raw["id"], name=raw["name"], action=raw.get("action", ""))
        for k, v in raw.items():
            if k not in ("id", "name", "action"):
                setattr(s, k, v)
        return s


class Scheduler:
    """Runs registered actions on time, retries failures with exponential backoff."""

    def __init__(self, store_path: str = "uny_schedules.json", audit: Any | None = None):
        self.store_path = store_path
        self.audit = audit
        self._actions: dict[str, Callable[[dict[str, Any]], Any]] = {}
        self._items: dict[str, Schedule] = {}
        self._lock = threading.Lock()
        self._timer: threading.Timer | None = None
        self._load()

    def _load(self) -> None:
        if not os.path.exists(self.store_path):
            return
        with open(self.store_path, "r", encoding="utf-8") as fh:
            for raw in json.load(fh):
                s = Schedule.from_dict(raw)
                self._items[s.id] = s

    def _save(self) -> None:
        tmp = self.store_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump([s.to_dict() for s in self._items.values()], fh, ensure_ascii=False, indent=1)
        os.replace(tmp, self.store_path)

    def register(self, name: str, fn: Callable[[dict[str, Any]], Any]) -> None:
        self._actions[name] = fn

    def every(self, name: str, seconds: float, action: str, payload: dict[str, Any] | None = None) -> Schedule:
        with self._lock:
            # first run happens right away, then every interval after that
            s = Schedule(id=uuid.uuid4().hex[:12], name=name, run_every=seconds, action=action,
                         payload=dict(payload or {}), next_run=_now())
            self._items[s.id] = s
            self._save()
            return s

    def once(self, name: str, when: float, action: str, payload: dict[str, Any] | None = None) -> Schedule:
        with self._lock:
            s = Schedule(id=uuid.uuid4().hex[:12], name=name, run_at=when, action=action,
                         payload=dict(payload or {}), next_run=when)
            self._items[s.id] = s
            self._save()
            return s

    def cancel(self, schedule_id: str) -> bool:
        with self._lock:
            if schedule_id in self._items:
                del self._items[schedule_id]
                self._save()
                return True
            return False

    def _backoff(self, s: Schedule) -> float | None:
        """Exponential backoff with jitter. None means permanently failed."""
        s.attempt += 1
        if s.attempt >= MAX_ATTEMPTS:
            s.enabled = False
            s.last_error = f"gave up after {MAX_ATTEMPTS} attempts"
            if self.audit:
                self.audit.record("schedule.failed", {"schedule": s.id, "name": s.name, "attempts": s.attempt})
            return None
        delay = _BASE_DELAY * (2 ** (s.attempt - 1))
        return delay + random.uniform(0, delay / 4)

    def tick(self) -> list[dict[str, Any]]:
        """Run everything due. Called by the loop thread or manually."""
        results: list[dict[str, Any]] = []
        now = _now()
        with self._lock:
            due = [s for s in self._items.values() if s.enabled and s.next_run <= now]
            for s in due:
                fn = self._actions.get(s.action)
                retry_delay: float | None = None
                try:
                    if fn is None:
                        raise KeyError(f"no action registered: {s.action}")
                    fn(s.payload)
                    results.append({"schedule": s.name, "ok": True})
                    s.attempt = 0
                    s.last_error = None
                    if self.audit:
                        self.audit.record("schedule.ran", {"schedule": s.id, "name": s.name})
                except Exception as exc:  # noqa: BLE001 - background jobs must never crash the loop
                    retry_delay = self._backoff(s)
                    s.last_error = str(exc)
                    results.append({"schedule": s.name, "ok": False, "retry_in": retry_delay, "error": str(exc)})
                    if self.audit:
                        self.audit.record("schedule.retry", {"schedule": s.id, "error": str(exc),
                                                             "attempt": s.attempt, "retry_in": retry_delay})
                if retry_delay is not None:
                    # a failure waits out the backoff before trying again, interval or not
                    s.next_run = now + (retry_delay if retry_delay else 0)
                    if not s.enabled:
                        s.next_run = 0
                elif s.enabled:
                    if s.run_every:
                        s.next_run = now + s.run_every
                    else:
                        s.enabled = False
            self._save()
        return results

    def _loop(self) -> None:
        while True:
            self.tick()
            time.sleep(5)

    def start(self) -> None:
        t = threading.Thread(target=self._loop, daemon=True)
        t.start()

    def list_enabled(self) -> list[Schedule]:
        return [s for s in self._items.values() if s.enabled]
