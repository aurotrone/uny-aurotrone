"""Task ledger: durable record of every task across restarts."""

from __future__ import annotations

import json
import os
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

OPEN = "open"
DONE = "done"
CANCELLED = "cancelled"


def _now() -> float:
    return time.time()


@dataclass
class Task:
    id: str
    title: str
    status: str = OPEN
    created_at: float = field(default_factory=_now)
    updated_at: float = field(default_factory=_now)
    due: float | None = None
    notes: list[dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "status": self.status,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "due": self.due,
            "notes": self.notes,
        }

    @staticmethod
    def from_dict(raw: dict[str, Any]) -> "Task":
        return Task(
            id=raw["id"],
            title=raw["title"],
            status=raw.get("status", OPEN),
            created_at=raw.get("created_at", _now()),
            updated_at=raw.get("updated_at", _now()),
            due=raw.get("due"),
            notes=raw.get("notes", []),
        )


class Ledger:
    """Append-only notes on tasks, persisted to JSON so a restart keeps everything."""

    def __init__(self, path: str = "uny_ledger.json"):
        self.path = path
        self._lock = threading.Lock()
        self._tasks: dict[str, Task] = {}
        self._load()

    def _load(self) -> None:
        if not os.path.exists(self.path):
            return
        with open(self.path, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
        for item in raw.get("tasks", []):
            t = Task.from_dict(item)
            self._tasks[t.id] = t

    def _save(self) -> None:
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump({"tasks": [t.to_dict() for t in self._tasks.values()]}, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, self.path)

    def add(self, title: str, due: float | None = None, task_id: str | None = None) -> Task:
        with self._lock:
            task = Task(id=task_id or uuid.uuid4().hex[:12], title=title, due=due)
            self._tasks[task.id] = task
            task.notes.append({"ts": _now(), "text": f"task filed: {title}"})
            self._save()
            return task

    def get(self, task_id: str) -> Task:
        return self._tasks[task_id]

    def note(self, task_id: str, text: str, status_line: str | None = None) -> Task:
        with self._lock:
            task = self._tasks[task_id]
            task.notes.append({"ts": _now(), "text": text})
            if status_line:
                task.notes.append({"ts": _now(), "text": f"status: {status_line}"})
            task.updated_at = _now()
            self._save()
            return task

    def set_status(self, task_id: str, status: str) -> Task:
        with self._lock:
            task = self._tasks[task_id]
            task.status = status
            task.updated_at = _now()
            self._save()
            return task

    def open_tasks(self) -> list[Task]:
        return sorted((t for t in self._tasks.values() if t.status == OPEN), key=lambda t: t.due or 0)

    def overdue(self) -> list[Task]:
        now = _now()
        return [t for t in self.open_tasks() if t.due and t.due < now]

    def find(self, word: str) -> list[Task]:
        w = word.lower()
        return [t for t in self._tasks.values() if w in t.title.lower()]
