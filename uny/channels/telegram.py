"""Telegram channel: long-polling bot over the plain HTTPS API, stdlib only.

The bot token comes from the environment at start time, never in code or the repo.
"""

from __future__ import annotations

from typing import Any, Callable

DEFAULT_API = "https://api.telegram.org"


class TelegramError(RuntimeError):
    pass


class TelegramChannel:
    def __init__(self, token: str, api_base: str = DEFAULT_API, transport: Any | None = None):
        self.token = token
        self.api_base = api_base.rstrip("/")
        self._transport = transport  # injectable for tests: (url, payload) -> dict

    def _call(self, method: str, payload: dict[str, Any]) -> dict[str, Any]:
        url = f"{self.api_base}/bot{self.token}/{method}"
        if self._transport is not None:
            return self._transport(url, payload)
        import urllib.error
        import urllib.request

        req = urllib.request.Request(
            url,
            data=__import__("json").dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=40) as resp:
                body = __import__("json").loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise TelegramError(f"telegram http {exc.code}: {exc.read().decode('utf-8', 'replace')[:200]}") from exc
        except Exception as exc:  # noqa: BLE001
            raise TelegramError(f"telegram request failed: {exc}") from exc
        if not body.get("ok"):
            raise TelegramError(f"telegram api error: {body.get('description')}")
        return body.get("result")

    def get_me(self) -> dict[str, Any]:
        return self._call("getMe", {})

    def poll(self, offset: int | None = None, timeout: int = 25) -> list[dict[str, Any]]:
        """Long-poll getUpdates; returns raw updates in order."""
        payload: dict[str, Any] = {"timeout": timeout}
        if offset is not None:
            payload["offset"] = offset
        return self._call("getUpdates", payload) or []

    @staticmethod
    def extract_messages(updates: list[dict[str, Any]]) -> list[tuple[int, str, int]]:
        """Flatten updates into (chat_id, text, update_id) triples."""
        out: list[tuple[int, str, int]] = []
        for upd in updates:
            uid = upd.get("update_id", 0)
            msg = upd.get("message") or upd.get("edited_message") or {}
            chat_id = (msg.get("chat") or {}).get("id")
            text = msg.get("text") or msg.get("caption") or ""
            # quoted reply: carry the earlier message so the bot answers it directly
            qmsg = msg.get("reply_to_message") or {}
            qtext = qmsg.get("text") or qmsg.get("caption") or ""
            if qtext and text:
                text = f'[user replied to this earlier message: "{qtext[:300]}"]\n{text}'
            if chat_id is not None and text:
                out.append((int(chat_id), text, uid))
        return out

    def send_photo(self, chat_id: int, path: str, caption: str = "") -> dict[str, Any]:
        return self._send_media("sendPhoto", "photo", chat_id, path, caption)

    def send_video(self, chat_id: int, path: str, caption: str = "") -> dict[str, Any]:
        return self._send_media("sendVideo", "video", chat_id, path, caption)

    def send_audio(self, chat_id: int, path: str, caption: str = "") -> dict[str, Any]:
        return self._send_media("sendAudio", "audio", chat_id, path, caption)

    def _send_media(self, method: str, field: str, chat_id: int, path: str,
                    caption: str = "") -> dict[str, Any]:
        import json
        import mimetypes
        import uuid
        import urllib.error
        import urllib.request

        url = f"{self.api_base}/bot{self.token}/{method}"
        boundary = uuid.uuid4().hex
        with open(path, "rb") as fh:
            data = fh.read()
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        parts = []
        for name, value in (("chat_id", str(chat_id)), ("caption", caption[:1000])):
            parts.append(
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n".encode("utf-8")
            )
        parts.append(
            (
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; "
                f'filename="{path.rsplit("/", 1)[-1]}"\r\nContent-Type: {ctype}\r\n\r\n'
            ).encode("utf-8") + data + b"\r\n"
        )
        parts.append(f"--{boundary}--\r\n".encode("utf-8"))
        body = b"".join(parts)
        req = urllib.request.Request(
            url, data=body,
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                out = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise TelegramError(f"telegram http {exc.code}: {exc.read().decode('utf-8', 'replace')[:200]}") from exc
        if not out.get("ok"):
            raise TelegramError(f"telegram api error: {out.get('description')}")
        return out.get("result")

    def send(self, chat_id: int, text: str) -> dict[str, Any]:
        return self._call("sendMessage", {"chat_id": chat_id, "text": text[:4000]})

    def typing(self, chat_id: int) -> None:
        try:
            self._call("sendChatAction", {"chat_id": chat_id, "action": "typing"})
        except Exception:  # noqa: BLE001 - cosmetic only
            pass

    def run_forever(self, handler: Callable[[int, str], str], audit: Any | None = None) -> None:
        """Loop forever: poll, queue each message per chat, send the reply back.

        Per-chat FIFO queues: one chat's messages always process strictly in
        order (no out-of-order or interleaved replies), different chats still
        run in parallel, and nothing is dropped: every polled message is
        queued and answered.
        """
        import threading
        import queue as _queue

        self._queues: dict[int, _queue.Queue] = {}
        self._chat_threads: set[int] = set()
        offset: int | None = None
        while True:
            updates = self.poll(offset=offset)
            for chat_id, text, uid in self.extract_messages(updates):
                offset = uid + 1  # acknowledge everything up to this update
                q = self._queues.setdefault(chat_id, _queue.Queue())
                if chat_id not in self._chat_threads:
                    threading.Thread(target=self._drain,
                                     args=(q, chat_id, handler, audit),
                                     daemon=True).start()
                    self._chat_threads.add(chat_id)
                q.put((text, uid))

    def _drain(self, q: Any, chat_id: int, handler: Callable[[int, str], str],
               audit: Any | None) -> None:
        while True:
            text, _uid = q.get()
            try:
                self._process(chat_id, text, handler, audit)
            finally:
                q.task_done()

    def _process(self, chat_id: int, text: str, handler: Callable[[int, str], str],
                 audit: Any | None) -> None:
        self.typing(chat_id)
        try:
            reply = handler(chat_id, text)
        except Exception as exc:  # noqa: BLE001 - the bot must stay up
            reply = f"error: {exc}"
            if audit:
                audit.record("telegram.handler_error", {"chat": chat_id, "error": str(exc)})
        if reply:
            self.send(chat_id, reply)
            if audit:
                audit.record("telegram.replied", {"chat": chat_id, "chars": len(reply)})
