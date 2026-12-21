"""Connector registry: tools join without touching the core."""

from __future__ import annotations

import json
import os
import threading
from typing import Any, Callable

SPEC_KEY = "schema"


class Connectors:
    """Named tools with declared input shapes; the core never imports them directly."""

    def __init__(self, audit: Any | None = None, store_path: str = "uny_connectors.json"):
        self.audit = audit
        self.store_path = store_path
        self._tools: dict[str, dict[str, Any]] = {}
        self._lock = threading.Lock()
        self._load_meta()

    def _load_meta(self) -> None:
        if not os.path.exists(self.store_path):
            return
        with open(self.store_path, "r", encoding="utf-8") as fh:
            for name, spec in json.load(fh).items():
                self._tools[name] = {"handler": None, SPEC_KEY: spec.get(SPEC_KEY, {}),
                                     "description": spec.get("description", "")}

    def _save_meta(self) -> None:
        tmp = self.store_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump({n: {"schema": t[SPEC_KEY], "description": t["description"]}
                       for n, t in self._tools.items()}, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, self.store_path)

    def register(self, name: str, handler: Callable[..., Any], schema: dict[str, Any] | None = None,
                 description: str = "") -> None:
        with self._lock:
            self._tools[name] = {"handler": handler, SPEC_KEY: dict(schema or {}), "description": description}
            self._save_meta()

    def call(self, name: str, **args: Any) -> Any:
        with self._lock:
            tool = self._tools.get(name)
        if tool is None or tool["handler"] is None:
            raise KeyError(f"connector not registered: {name}")
        result = tool["handler"](**args)
        if self.audit:
            self.audit.record("connector.call", {"name": name, "args": {k: str(v)[:200] for k, v in args.items()}})
        return result

    def list_tools(self) -> list[dict[str, Any]]:
        return [{"name": n, "description": t["description"], "schema": t[SPEC_KEY]}
                for n, t in self._tools.items()]
