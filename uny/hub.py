"""UNY Hub: UNY ke andar orchestrator layer jo baaki agent repos ko chalata hai.

Idea: har agent repo ek registry entry hai (kya karta hai, kaise call hota hai).
Router task padh kar sahi agent chunta hai (keyword scoring, optional LLM),
dispatcher subprocess me wrapper chalata hai, aur run ki poori history
uny_hub_runs.jsonl + audit log me jaati hai. Naya agent jodna = registry me ek
entry, naya wrapper file chahiye to wrappers dir me.

Day-1: chotu-agent aur batak enabled; baaki entries disabled rakhi hain, jaise
hi unke wrapper banenge, registry me enabled=true karke chalu ho jayenge.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time
from typing import Any

RUN_RESULT_CAP = 8000  # stdout/stderr itne chars tak hi store hota hai

DEFAULT_AGENTS: list[dict[str, Any]] = [
    {"name": "chotu-agent", "kind": "wrapper", "wrapper": "chotu_agent.py", "enabled": True,
     "what": "tiny code agent: python code likhta hai tools call karne ke liye, data/maths/search chhote kaam",
     "skills": ["code", "python", "data", "search", "maths", "tool"], "priority": 10, "timeout": 600},
    {"name": "batak", "kind": "wrapper", "wrapper": "batak.sh", "enabled": True,
     "what": "goose CLI agent: terminal kaam, file edits, commands chalana",
     "skills": ["terminal", "command", "file", "edit", "shell", "refactor"], "priority": 10, "timeout": 600},
    {"name": "auro-mind", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "plan-and-execute general agent: browser, files, code, web research",
     "skills": ["plan", "browser", "research", "web", "execute"], "priority": 20, "timeout": 1200},
    {"name": "use-me", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "real browser automation AI agents ke liye: click, type, screenshot, form",
     "skills": ["browser", "click", "form", "screenshot", "scrape"], "priority": 20, "timeout": 1200},
    {"name": "kun-zero", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "autonomous end-to-end agent: task lega, khud plan + tools + finish",
     "skills": ["autonomous", "end-to-end", "plan"], "priority": 30, "timeout": 1800},
    {"name": "auroforge", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "AI software engineer: plan, code, commands, tests, PR",
     "skills": ["code", "engineering", "pr", "test"], "priority": 30, "timeout": 1800},
    {"name": "aurocode", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "coding agent editor me: plan, edit, run, verify",
     "skills": ["code", "editor", "fix"], "priority": 30, "timeout": 1800},
    {"name": "aurocrew", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "role-based multi-agent crews: PM/architect/engineer/QA style teams",
     "skills": ["team", "crew", "roles", "multi-agent"], "priority": 40, "timeout": 1800},
    {"name": "aurosmith", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "software-company style multi-agent: idea se project tak",
     "skills": ["project", "team", "build"], "priority": 40, "timeout": 1800},
    {"name": "auroswarm", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "lightweight multi-agent workflows: handoffs, guardrails, tracing",
     "skills": ["workflow", "handoff", "multi-agent"], "priority": 40, "timeout": 900},
    {"name": "agni", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "production agent framework: tools, memory, knowledge, reasoning",
     "skills": ["memory", "knowledge", "reasoning", "framework"], "priority": 40, "timeout": 900},
    {"name": "auroloop", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "autonomous agent platform: visual builder, schedules, marketplace",
     "skills": ["platform", "schedule", "builder"], "priority": 50, "timeout": 900},
    {"name": "aakash", "kind": "manual", "wrapper": "", "enabled": False,
     "what": "browser automation agent: AI workflows, self-healing, screenshots",
     "skills": ["browser", "workflow", "screenshot"], "priority": 50, "timeout": 1200},
]


def _tokens(text: str) -> list[str]:
    words = re.split(r"[^a-z0-9_+-]+", (text or "").lower())
    stop = {"the", "and", "for", "with", "this", "that", "kar", "karo", "karke",
            "hai", "hain", "ka", "ke", "ki", "ko", "me", "mein", "se", "aur", "ek"}
    return [w for w in words if w and w not in stop]


class Hub:
    """Agent registry + router + subprocess dispatcher, runs log ke saath."""

    def __init__(self, store_path: str = "uny_hub_registry.json",
                 runs_path: str = "uny_hub_runs.jsonl",
                 audit: Any | None = None,
                 wrappers_dir: str | None = None,
                 llm: Any | None = None):
        self.store_path = store_path
        self.runs_path = runs_path
        self.audit = audit
        self.wrappers_dir = wrappers_dir or os.path.join(
            os.path.dirname(os.path.abspath(__file__)), "hub_wrappers")
        self.llm = llm  # optional: LLMClient jo router ko sahi agent chunne de
        self._lock = threading.Lock()
        self._agents: list[dict[str, Any]] = []
        self._load()

    # ---- registry --------------------------------------------------------
    def _load(self) -> None:
        if os.path.exists(self.store_path):
            try:
                with open(self.store_path, "r", encoding="utf-8") as fh:
                    self._agents = json.load(fh)
                return
            except (OSError, ValueError):
                pass  # kharab store: defaults se phir seed karo
        self._agents = [dict(e) for e in DEFAULT_AGENTS]
        self._save()

    def _save(self) -> None:
        tmp = self.store_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(self._agents, fh, indent=2, ensure_ascii=False)
        os.replace(tmp, self.store_path)

    def list(self, enabled_only: bool = False) -> list[dict[str, Any]]:
        rows = [dict(a) for a in self._agents]
        if enabled_only:
            rows = [a for a in rows if a.get("enabled")]
        rows.sort(key=lambda a: (a.get("priority", 99), a.get("name", "")))
        return rows

    def get(self, name: str) -> dict[str, Any] | None:
        for a in self._agents:
            if a.get("name", "").lower() == (name or "").lower():
                return a
        return None

    def set_enabled(self, name: str, enabled: bool) -> bool:
        with self._lock:
            a = self.get(name)
            if not a:
                return False
            a["enabled"] = bool(enabled)
            self._save()
        self.audit and self.audit.record("hub.agent.enabled", {"agent": name, "enabled": enabled})
        return True

    def add(self, entry: dict[str, Any]) -> dict[str, Any]:
        if not entry.get("name"):
            raise ValueError("agent entry me 'name' chahiye")
        if self.get(entry["name"]):
            raise ValueError(f"'{entry['name']}' pehle se registry me hai")
        entry.setdefault("kind", "manual")
        entry.setdefault("enabled", False)
        entry.setdefault("priority", 50)
        entry.setdefault("timeout", 600)
        with self._lock:
            self._agents.append(entry)
            self._save()
        self.audit and self.audit.record("hub.agent.added", {"agent": entry["name"]})
        return entry

    # ---- router ----------------------------------------------------------
    def pick(self, task: str, mode: str = "keyword") -> dict[str, Any] | None:
        """Task ke liye best enabled agent chuno. mode: keyword | llm."""
        enabled = [a for a in self.list(enabled_only=True)]
        if not enabled:
            return None
        if len(enabled) == 1:
            return enabled[0]
        if mode == "llm" and self.llm is not None:
            picked = self._pick_with_llm(task, enabled)
            if picked:
                return picked
        return self._pick_by_keywords(task, enabled)

    def _pick_by_keywords(self, task: str, enabled: list[dict[str, Any]]) -> dict[str, Any]:
        words = set(_tokens(task))
        best: dict[str, Any] | None = None
        best_score = -1
        for a in enabled:
            hay = set(_tokens(" ".join(a.get("skills", [])) + " " + a.get("what", "")
                              + " " + a.get("name", "")))
            score = 2 * len(words & hay) + (1 if a.get("name", "").lower() in task.lower() else 0)
            score -= a.get("priority", 50) / 100.0  # halka tie-break
            if score > best_score:
                best, best_score = a, score
        return best if best_score > 0 else enabled[0]

    def _pick_with_llm(self, task: str, enabled: list[dict[str, Any]]) -> dict[str, Any] | None:
        try:
            names = "\n".join(f"- {a['name']}: {a.get('what', '')}" for a in enabled)
            reply = self.llm.chat([
                {"role": "system", "content": "You route a task to one agent. Reply with ONLY the agent name."},
                {"role": "user", "content": f"Agents:\n{names}\n\nTask: {task}"},
            ], max_tokens=32)
            name = reply.strip().strip("\"'`.").split()[0].lower() if reply.strip() else ""
            for a in enabled:
                if a["name"].lower() == name:
                    return a
        except Exception:  # noqa: BLE001 — router fail hua to keyword fallback
            pass
        return None

    # ---- dispatcher ------------------------------------------------------
    def run(self, name: str, task: str) -> dict[str, Any]:
        """Ek agent ko subprocess me chalao, result dict wapas do."""
        a = self.get(name)
        if not a:
            return {"ok": False, "error": f"agent '{name}' registry me nahi"}
        if not a.get("enabled"):
            return {"ok": False, "error": f"agent '{name}' disabled hai (uny hub enable {name})"}
        argv = self._argv(a, task)
        started = time.time()
        try:
            proc = subprocess.run(argv, capture_output=True, text=True,
                                  timeout=float(a.get("timeout", 600)),
                                  cwd=a.get("cwd") or None,
                                  env={**os.environ, **(a.get("env") or {})})
            ok, out, err = proc.returncode == 0, proc.stdout, proc.stderr
        except subprocess.TimeoutExpired as exc:
            ok, out, err = False, (exc.stdout or ""), (exc.stderr or "")
            err = (err or "") + f"\nhub: timeout after {a.get('timeout', 600)}s"
        except FileNotFoundError as exc:
            ok, out, err = False, "", f"hub: wrapper/command nahi mila: {exc}"
        duration = round(time.time() - started, 1)
        result = {"ok": ok, "agent": a["name"], "task": task, "duration_s": duration,
                  "stdout": (out or "")[-RUN_RESULT_CAP:], "stderr": (err or "")[-RUN_RESULT_CAP:]}
        self._log_run(result)
        self.audit and self.audit.record("hub.run", {
            "agent": a["name"], "ok": ok, "duration_s": duration, "task": task[:200]})
        return result

    def auto(self, task: str, mode: str = "keyword") -> dict[str, Any]:
        """Router agent chune, fir dispatch. Return me 'picked' hota hai."""
        picked = self.pick(task, mode=mode)
        if not picked:
            return {"ok": False, "error": "koi enabled agent nahi mila", "picked": None}
        out = self.run(picked["name"], task)
        out["picked"] = picked["name"]
        return out

    def _argv(self, a: dict[str, Any], task: str) -> list[str]:
        kind = a.get("kind", "manual")
        if kind == "wrapper":
            wrapper = a.get("wrapper", "")
            if not wrapper:
                raise ValueError(f"agent '{a['name']}' ke liye wrapper set nahi hai")
            path = os.path.join(self.wrappers_dir, wrapper)
            if not os.path.exists(path):
                raise FileNotFoundError(path)
            if wrapper.endswith(".py"):
                return [sys.executable, path, task]
            return ["bash", path, task]
        cmd = a.get("command") or []
        if not cmd:
            raise ValueError(f"agent '{a['name']}' ke liye command/wrapper kuch nahi set")
        return [c.format(task=task) if isinstance(c, str) else c for c in cmd]

    def _log_run(self, result: dict[str, Any]) -> None:
        row = {"ts": time.time(), **result}
        with self._lock:
            with open(self.runs_path, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    def runs(self, n: int = 20) -> list[dict[str, Any]]:
        if not os.path.exists(self.runs_path):
            return []
        with open(self.runs_path, "r", encoding="utf-8") as fh:
            lines = [line for line in fh if line.strip()]
        return [json.loads(line) for line in lines[-n:]]

    def summary(self) -> str:
        rows = self.list()
        on = sum(1 for a in rows if a.get("enabled"))
        return f"hub: {len(rows)} agents registry me, {on} enabled"
