"""Per-chat conversation memory: recent turns replayed into context, persisted to disk.

Each chat keeps its last `keep` exchanges; on every message the recent turns are
replayed so the bot can relate follow-ups ("bhejo pare code") to what came before.
Reads the file on every access so multiple handler instances share one history.
"""

from __future__ import annotations

import json
import os
import threading
from typing import Any


class ChatHistory:
    def __init__(self, path: str, keep: int = 12):
        self.path = path
        self.keep = keep
        self._lock = threading.Lock()

    def _load(self) -> dict[str, list[dict[str, str]]]:
        try:
            with open(self.path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def _save(self, chats: dict[str, list[dict[str, str]]]) -> None:
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(chats, fh, ensure_ascii=False)
        os.replace(tmp, self.path)

    def recent(self, chat_id: Any, n: int = 8) -> list[dict[str, str]]:
        with self._lock:
            hist = self._load().get(str(chat_id), [])[-n:]
            turns: list[dict[str, str]] = []
            for entry in hist:
                turns.append({"role": "user", "content": entry["u"]})
                turns.append({"role": "assistant", "content": entry["a"]})
            return turns

    def add(self, chat_id: Any, user: str, assistant: str) -> None:
        with self._lock:
            chats = self._load()
            hist = chats.setdefault(str(chat_id), [])
            hist.append({"u": (user or "")[:2000], "a": (assistant or "")[:2000]})
            chats[str(chat_id)] = hist[-self.keep:]
            self._save(chats)
