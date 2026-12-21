"""LLM client: OpenAI-compatible chat endpoints (NVIDIA NIM and friends).

The key comes from the environment at start time, never in code or the repo.
"""

from __future__ import annotations

import json
from typing import Any

DEFAULT_BASE = "https://integrate.api.nvidia.com/v1"


class LLMError(RuntimeError):
    pass


class LLMClient:
    def __init__(self, api_key: str = "", model: str = "nvidia/nemotron-3.5-lightning-30b-a3b",
                 base_url: str = DEFAULT_BASE, transport: Any | None = None,
                 api_keys: list[str] | None = None):
        keys: list[str] = []
        for cand in [api_key] + list(api_keys or []):
            cand = (cand or "").strip()
            if cand and cand not in keys:
                keys.append(cand)
        self.api_keys = keys
        self.api_key = keys[0] if keys else ""
        self.model = model
        self.base_url = base_url.rstrip("/")
        self._transport = transport  # injectable for tests: (url, payload) -> dict

    def add_key(self, key: str) -> bool:
        """Add a key to the rotation at runtime. False when empty or already present."""
        key = (key or "").strip()
        if not key or key in self.api_keys:
            return False
        self.api_keys.append(key)
        self.api_key = key
        return True

    def chat(self, messages: list[dict[str, str]], temperature: float = 0.6,
             max_tokens: int = 1024, model: str | None = None) -> str:
        """One chat completion: [{"role": ..., "content": ...}, ...] -> text."""
        if not self.api_key:
            raise LLMError("no api key configured")
        if max_tokens is None:
            max_tokens = 1024
        use_model = model or self.model
        payload = {"model": use_model, "messages": messages,
                   "temperature": temperature, "max_tokens": max_tokens}
        lm = use_model.lower()
        if "qwen" in lm or "nemotron-3.5" in lm:
            # reasoning tokens burn seconds; turn thinking off for fast chat
            payload["chat_template_kwargs"] = {"enable_thinking": False}
        last_exc: Exception | None = None
        keys = self.api_keys or [""]
        for key in keys:  # rotate to the next key on auth/rate-limit/quota failures
            self.api_key = key
            try:
                return self._chat_once(dict(payload), temperature, max_tokens)
            except LLMError as exc:
                last_exc = exc
                text = str(exc)
                if "http 401" in text or "http 403" in text or "http 429" in text:
                    continue  # this key is bad or rate-limited: try the next one
                raise
        raise last_exc if last_exc else LLMError("llm call failed")

    def _chat_once(self, payload: dict[str, Any], temperature: float,
                   max_tokens: int) -> str:
        last_exc: Exception | None = None
        for attempt in range(2):  # one retry for transient upstream errors
            try:
                body = self._post("/chat/completions", payload)
                msg = body["choices"][0]["message"]
                content = msg.get("content") or ""
                if content.strip():
                    return content
                # reasoning-only answer (no visible content): retry with room to answer
                payload["max_tokens"] = max_tokens * 3
                last_exc = LLMError("model returned only its thinking, no answer")
            except LLMError as exc:
                last_exc = exc
                if "http 5" not in str(exc) and "thinking" not in str(exc):
                    raise
        raise last_exc if last_exc else LLMError("llm call failed")

    def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        url = self.base_url + path
        if self._transport is not None:
            return self._transport(url, payload)
        import urllib.error
        import urllib.request

        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
                "Accept": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise LLMError(f"llm http {exc.code}: {exc.read().decode('utf-8', 'replace')[:300]}") from exc
        except Exception as exc:  # noqa: BLE001
            raise LLMError(f"llm request failed: {exc}") from exc
