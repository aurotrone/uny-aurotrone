"""Memory: durable facts with keyword recall.

v0.2: importance, private-vs-shared scoping, corrections that retire the
old fact, and a purge of expired facts.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from typing import Any

_STOP = set("the a an of in on for to is are was were and or with at from".split())
PUBLIC = "public"
PRIVATE = "private"


def _now() -> float:
    return time.time()


def _tokens(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in _STOP}


class Memory:
    """Facts saved with a category, scope and optional expiry, recalled by search."""

    def __init__(self, path: str = "uny_memory.json"):
        self.path = path
        self._lock = threading.Lock()
        self._facts: list[dict[str, Any]] = []
        self._load()

    def _load(self) -> None:
        if not os.path.exists(self.path):
            return
        with open(self.path, "r", encoding="utf-8") as fh:
            self._facts = json.load(fh)

    def _save(self) -> None:
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(self._facts, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, self.path)

    def remember(self, text: str, category: str = "knowledge", ttl: float | None = None,
                 importance: int = 1, scope: str = PRIVATE) -> dict[str, Any]:
        with self._lock:
            fact = {
                "id": uuid.uuid4().hex[:12],
                "text": text,
                "category": category,
                "importance": max(1, min(5, importance)),
                "scope": scope,
                "saved_at": _now(),
                "expires_at": _now() + ttl if ttl else None,
                "superseded_by": None,
                "tokens": sorted(_tokens(text)),
            }
            self._facts.append(fact)
            self._save()
            return fact

    def correct(self, old_fact_id: str, new_text: str, **kwargs: Any) -> dict[str, Any]:
        """Save the corrected fact and retire the one it replaces."""
        with self._lock:
            for f in self._facts:
                if f["id"] == old_fact_id:
                    f["superseded_by"] = "pending"
            self._save()
        new = self.remember(new_text, **kwargs)
        with self._lock:
            for f in self._facts:
                if f["id"] == old_fact_id:
                    f["superseded_by"] = new["id"]
            self._save()
        return new

    def _alive(self, fact: dict[str, Any]) -> bool:
        exp = fact.get("expires_at")
        if exp is not None and exp <= _now():
            return False
        return fact.get("superseded_by") is None

    def recall(self, query: str, limit: int = 10, include_public: bool = True) -> list[dict[str, Any]]:
        q = _tokens(query)
        scored: list[tuple[float, dict[str, Any]]] = []
        for fact in self._facts:
            if not self._alive(fact):
                continue
            if not include_public and fact.get("scope") != PRIVATE:
                continue
            overlap = len(q & set(fact["tokens"]))
            if overlap:
                score = overlap * 2 + fact.get("importance", 1)
                scored.append((score, fact))
        scored.sort(key=lambda pair: (-pair[0], -pair[1]["saved_at"]))
        return [f for _, f in scored[:limit]]

    def forget(self, fact_id: str) -> bool:
        with self._lock:
            before = len(self._facts)
            self._facts = [f for f in self._facts if f["id"] != fact_id]
            self._save()
            return len(self._facts) < before

    def purge_expired(self) -> int:
        with self._lock:
            alive = [f for f in self._facts if self._alive(f) or f.get("superseded_by")]
            removed = len(self._facts) - len(alive)
            self._facts = alive
            self._save()
            return removed

    def list_all(self, category: str | None = None, scope: str | None = None) -> list[dict[str, Any]]:
        return [
            f for f in self._facts
            if self._alive(f)
            and (category is None or f["category"] == category)
            and (scope is None or f.get("scope", PRIVATE) == scope)
        ]

    def stats(self) -> dict[str, int]:
        alive = [f for f in self._facts if self._alive(f)]
        return {"total": len(self._facts), "alive": len(alive),
                "expired": len(self._facts) - len(alive)}
