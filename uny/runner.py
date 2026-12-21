"""UNY runner: the daemon that ties channels, the LLM and the agent together.

Config lives in an env file (default ~/.uny/env, chmod 600):
  NVIDIA_API_KEY=...      LLM access (OpenAI-compatible NIM endpoint)
  TELEGRAM_BOT_TOKEN=...  the Telegram channel
  UNY_MODEL=...           optional model id
  UNY_STATE=...           optional state directory (default ~/.uny/state)

Run: python3 -m uny.runner
"""

from __future__ import annotations

import os
import threading
import time
from typing import Any

from .agent import UnyAgent
from .channels.telegram import TelegramChannel
from .llm import LLMClient

SYSTEM_PROMPT = (
    "You are UNY, a personal AI assistant. Be brief, warm and direct. "
    "Answer in the language the user writes in. Never claim actions you did not take."
)


def load_env(path: str) -> dict[str, str]:
    env: dict[str, str] = {}
    if not os.path.exists(path):
        return env
    with open(path, "r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            env[key.strip()] = value.strip()
    return env


def build_agent(workdir: str) -> UnyAgent:
    return UnyAgent(workdir=workdir)


def make_handler(agent: UnyAgent, llm: LLMClient) -> Any:
    """One message in, one reply out. /status is answered straight from the agent."""

    def handler(chat_id: int, text: str) -> str:
        stripped = text.strip()
        if stripped.startswith("/status"):
            st = agent.status()
            tasks = st["tasks"]
            lines = [
                f"UNY v{st['version']}",
                f"tasks: {tasks['open']} open, {tasks['done']} done",
                f"schedules: {len(st['schedules'])}",
                f"pending approvals: {len(st['pending_approvals'])}",
                f"audit chain: {'ok' if st['audit_ok'] else 'BROKEN'}",
            ]
            return "\n".join(lines)

        context: list[dict[str, str]] = [{"role": "system", "content": SYSTEM_PROMPT}]
        recalled = agent.memory.recall(stripped, limit=3)
        if recalled:
            facts = "; ".join(f["text"] for f in recalled)
            context.append({"role": "system", "content": f"Known facts: {facts}"})
        open_tasks = agent.ledger.open_tasks()
        if open_tasks:
            titles = "; ".join(t.title for t in open_tasks[:5])
            context.append({"role": "system", "content": f"Open tasks: {titles}"})
        context.append({"role": "user", "content": stripped})
        agent.audit.record("chat.received", {"chat": chat_id, "chars": len(stripped)})
        reply = llm.chat(context)
        agent.memory.remember(f"chat with {chat_id}: {stripped[:120]}", category="chat",
                              ttl=60 * 60 * 24 * 7)
        agent.audit.record("chat.replied", {"chat": chat_id, "chars": len(reply)})
        return reply

    return handler


def main() -> None:
    env_path = os.environ.get("UNY_ENV", os.path.expanduser("~/.uny/env"))
    env = {**os.environ, **load_env(env_path)}
    state_dir = env.get("UNY_STATE", os.path.expanduser("~/.uny/state"))
    agent = build_agent(state_dir)
    llm = LLMClient(api_key=env.get("NVIDIA_API_KEY", ""),
                    model=env.get("UNY_MODEL", "meta/llama-3.1-8b-instruct"))
    token = env.get("TELEGRAM_BOT_TOKEN", "")
    if not token:
        raise SystemExit("TELEGRAM_BOT_TOKEN missing (set it in ~/.uny/env)")

    def jobs_loop() -> None:
        while True:
            agent.run_due_jobs()
            time.sleep(30)

    threading.Thread(target=jobs_loop, daemon=True).start()
    me = TelegramChannel(token).get_me()
    agent.audit.record("runner.started", {"telegram_user": me.get("username")})
    print(f"UNY runner up: @{me.get('username')}", flush=True)
    TelegramChannel(token).run_forever(make_handler(agent, llm), audit=agent.audit)


if __name__ == "__main__":
    main()
