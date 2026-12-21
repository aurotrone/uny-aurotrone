"""Voice: pluggable speech engine and structured call briefs."""

from __future__ import annotations

import os
import time
from dataclasses import dataclass, field
from typing import Any, Protocol


class TTSEngine(Protocol):
    def speak_to_file(self, text: str, path: str) -> str: ...


class NullTTSEngine:
    """Offline engine: writes a placeholder so the pipeline can be tested without keys."""

    def speak_to_file(self, text: str, path: str) -> str:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)
        return path


@dataclass
class CallBrief:
    """Everything a call needs, decided before the line is dialed."""

    recipient: str
    objective: str
    facts: list[str] = field(default_factory=list)
    verify_with: list[str] = field(default_factory=list)   # what to confirm, never assume
    callback_allowed: bool = False

    def script(self) -> str:
        lines = [f"Objective: {self.objective}"]
        if self.facts:
            lines.append("Facts to state: " + "; ".join(self.facts))
        if self.verify_with:
            lines.append("Verify, do not assume: " + "; ".join(self.verify_with))
        lines.append("If asked for a callback: " + ("allowed" if self.callback_allowed else "take a message instead"))
        return "\n".join(lines)


class Voice:
    def __init__(self, engine: TTSEngine | None = None, audit: Any | None = None):
        self.engine = engine or NullTTSEngine()
        self.audit = audit

    def say(self, text: str, out_dir: str = "out") -> str:
        path = os.path.join(out_dir, f"uny_say_{int(time.time())}.txt")
        self.engine.speak_to_file(text, path)
        if self.audit:
            self.audit.record("voice.say", {"chars": len(text)})
        return path

    def draft_call(self, brief: CallBrief) -> str:
        if self.audit:
            self.audit.record("voice.call_brief", {"recipient": brief.recipient})
        return brief.script()
