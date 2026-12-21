"""Memory: durable facts with keyword recall."""

from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from typing import Any

_STOP = set("the a an of in on for to is are was were and or with at from".split())


def _now() -> float:
    return time.time()


def _tokens(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in _STOP}


class Memory:
    """Facts saved with a category and optional expiry, recalled by search."""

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

    def remember(self, text: str, category: str = "knowledge", ttl: float | None = None) -> dict[str, Any]:
        with self._lock:
            fact = {
                "id": uuid.uuid4().hex[:12],
                "text": text,
                "category": category,
                "saved_at": _now(),
                "expires_at": _now() + ttl if ttl else None,
                "tokens": sorted(_tokens(text)),
            }
            self._facts.append(fact)
            self._save()
            return fact

    def _alive(self, fact: dict[str, Any]) -> bool:
        exp = fact.get("expires_at")
        return exp is None or exp > _now()

    def recall(self, query: str, limit: int = 10) -> list[dict[str, Any]]:
        q = _tokens(query)
        scored: list[tuple[float, dict[str, Any]]] = []
        for fact in self._facts:
            if not self._alive(fact):
                continue
            overlap = len(q & set(fact["tokens"]))
            if overlap:
                scored.append((overlap, fact))
        scored.sort(key=lambda pair: (-pair[0], -pair[1]["saved_at"]))
        return [f for _, f in scored[:limit]]

    def forget(self, fact_id: str) -> bool:
        with self._lock:
            before = len(self._facts)
            self._facts = [f for f in self._facts if f["id"] != fact_id]
            self._save()
            return len(self._facts) < before

    def list_all(self, category: str | None = None) -> list[dict[str, Any]]:
        return [f for f in self._facts if self._alive(f) and (category is None or f["category"] == category)]
