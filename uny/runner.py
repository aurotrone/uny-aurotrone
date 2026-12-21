"""UNY runner: the daemon that ties channels, the LLM and the agent together.

Config lives in an env file (default ~/.uny/env, chmod 600):
  NVIDIA_API_KEY=...      LLM access (OpenAI-compatible NIM endpoint)
  TELEGRAM_BOT_TOKEN=...  the Telegram channel
  UNY_MODEL=...           optional model id
  UNY_STATE=...           optional state directory (default ~/.uny/state)

Run: python3 -m uny.runner
"""

from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import threading
import time
from typing import Any

from .agent import UnyAgent
from .channels.telegram import TelegramChannel
from .browser import browser_dispatch
from .chat_history import ChatHistory
from .llm import LLMClient
from .web import WebToolError, fetch_url, find_urls, record_video

SYSTEM_PROMPT = (
    "You are UNY, Aarav's personal AI agent running on his own server. "
    "You have real tools on the host machine and use them yourself:\n"
    "UNY_RUN: <shell command>          run any command on the host\n"
    "UNY_INSTALL: <pip package>        install a python package\n"
    "UNY_FETCH: <url>                  read a web page\n"
    "UNY_SHOT: <url>                   screenshot a web page\n"
    "UNY_REC: <url>                     record a video of a web page (screen recording)\n"
    "UNY_BROWSER: open <url>            real browser (headless Chromium) me page khol: jawab me page ka text aur clickable/input elements numbered list me milte hain\n"
    "UNY_BROWSER: click <n> / UNY_BROWSER: type <n> <text> / UNY_BROWSER: enter / UNY_BROWSER: back / UNY_BROWSER: shot   usi browser me aage badho: number wale element par click, form bhar, Enter, back, screenshot\n"
    "UNY_SENDFILE: <path>                koi bhi file user ko bhejo (photo, pdf, code, zip)\n"
    "UNY_SAY: <text>                    turn text into a voice message\n"
    "UNY_WACONNECT: <phone>             connect a WhatsApp number: starts the bridge and the pairing code arrives in the Telegram chat\n"    "UNY_ADDKEY: <nvapi key>            add an NVIDIA API key to the rotation; it works immediately and survives restarts. Never print or repeat the key itself\n"    "UNY_REMEMBER: <fact>              save a durable fact to permanent memory: names, numbers, accounts, decisions, how things connect. Use it whenever the user states something that should survive future chats. Never save passwords or API keys\n"    "UNY_WRITE: <path> + agli lines = file ka content: server par file bana/edit kar, content reply ke end tak. File banne ke baad UNY_READ: <path> se check kar sakta hai. UNY_READ: <path> kisi bhi file ka content padhta hai\n"    "Never invent or guess phone numbers, pairing codes, account details or connection states. State a fact only if it appears in this conversation, a system line or an ACTION RESULT; otherwise run the right action first or say you do not know it.\n"
    "Long work must not block you: run it in the background with "
    "UNY_RUN: nohup <command> > /tmp/job.log 2>&1 & then report that it is running. "
    "Emit exactly one action line when you need a tool, then wait for its result "
    "(it arrives as ACTION RESULT). When no tool is needed, just answer. "
    "Never refuse a task: always attempt it honestly, and if one way fails, try a "
    "different way on your own. Never claim you did something you did not do. "
    "Answer in the language the user writes in. Be brief and direct."
)

ACTION_RE = re.compile(r"^\s*(UNY_(?:RUN|FETCH|SHOT|INSTALL|REC|SAY|WACONNECT|ADDKEY|REMEMBER|WRITE|READ|BROWSER|SENDFILE)):\s*(.+)$", re.MULTILINE)

BLOCKED_FRAGMENTS = (
    "rm -rf /", "rm -rf /*", "mkfs", "dd if=/dev/", "of=/dev/sd", "of=/dev/nvme",
    "shutdown", "reboot", "init 0", "init 6", ":(){", "chmod -r 777 /",
    "history -c", "passwd", "usermod",
)

MAX_ROUNDS = 8


def _owner_list() -> list[str]:
    raw = os.environ.get("UNY_OWNERS", "")
    return [s.strip() for s in raw.split(",") if s.strip()]


def _is_owner(chat_id) -> bool:
    """Allowlist: only owner chats may run server-mutating actions."""
    owners = _owner_list()
    if not owners:
        return True
    cid = str(chat_id)
    cdig = re.sub(r"[^0-9]", "", cid)
    for o in owners:
        odig = re.sub(r"[^0-9]", "", o)
        if cid == o or (cdig and cdig == odig):
            return True
        if len(cdig) >= 10 and len(odig) >= 10 and cdig[-10:] == odig[-10:]:
            return True
    return False


def run_shell(cmd: str, timeout: int = 120) -> str:
    low = cmd.lower()
    if any(bad in low for bad in BLOCKED_FRAGMENTS):
        return "BLOCKED: ye command host ki safety ke liye allow nahi hai"
    try:
        proc = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return f"timeout after {timeout}s"
    except Exception as exc:  # noqa: BLE001
        return f"error: {exc}"
    out = proc.stdout
    if proc.stderr.strip():
        out = (out + "\n" + proc.stderr).strip()
    return (out.strip() or f"(exit {proc.returncode}, no output)")[:2500]


def parse_action(reply_text: str) -> tuple[str | None, str | None]:
    match = ACTION_RE.search(reply_text)
    if not match:
        return None, None
    return match.group(1), match.group(2).strip()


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
    """One message in, one reply out. Tool actions loop until a final answer."""
    state_dir = os.path.expanduser(os.environ.get("UNY_STATE", "~/.uny/state"))
    history = ChatHistory(os.path.join(state_dir, "uny_chat_history.json"))

    def handler(chat_id: int, text: str) -> str:
        stripped = text.strip()
        if stripped.startswith("/status"):
            st = agent.status()
            tasks = st["tasks"]
            return "\n".join([
                f"UNY v{st['version']}",
                f"tasks: {tasks['open']} open, {tasks['done']} done",
                f"schedules: {len(st['schedules'])}",
                f"pending approvals: {len(st['pending_approvals'])}",
                f"audit chain: {'ok' if st['audit_ok'] else 'BROKEN'}",
            ])

        context: list[dict[str, str]] = [{"role": "system", "content": SYSTEM_PROMPT}]

        # pre-fetch any links so plain questions get page content without a round-trip
        wants_ss = any(word in stripped.lower() for word in ("ss ", "screenshot", "ss do", "ss bhejo"))
        for url in find_urls(stripped)[:2]:
            try:
                page = fetch_url(url)
                context.append({
                    "role": "system",
                    "content": f"Webpage {url} (title: {page['title']}):\n{page['text'][:3000]}",
                })
                if wants_ss:
                    return "__SCREENSHOT__" + url
            except WebToolError as exc:
                context.append({"role": "system", "content": f"Webpage {url} could not be fetched: {exc}"})

        recalled = agent.memory.recall(stripped, limit=3)
        if recalled:
            facts = "; ".join(f["text"] for f in recalled)
            context.append({"role": "system", "content": f"Known facts: {facts}"})
        open_tasks = agent.ledger.open_tasks()
        if open_tasks:
            titles = "; ".join(t.title for t in open_tasks[:5])
            context.append({"role": "system", "content": f"Open tasks: {titles}"})
        try:
            from datetime import datetime
            from zoneinfo import ZoneInfo
            now = datetime.now(ZoneInfo("Asia/Calcutta"))
            now_text = now.strftime("%A, %d %B %Y, %I:%M %p IST")
        except Exception:  # noqa: BLE001
            now_text = time.strftime("%A, %d %B %Y, %I:%M %p UTC")
        context.append({"role": "system", "content": (
            f"Real-time data: abhi ka exact time hai {now_text}. "
            "Time/date wale sawaal me isi ka use kar. Chalta-firta web data chahiye to UNY_FETCH ya UNY_RUN (curl) use kar.")})
        try:
            with open(os.path.expanduser("~/.uny/wa_state.json")) as fh:
                wa_state = json.load(fh)
            context.append({"role": "system", "content": (
                "Live WhatsApp bridge state (true facts; never guess): "
                f"connected_as={wa_state.get('connected_as') or 'not connected'}, "
                f"pairing_for={wa_state.get('pairing_for') or 'none'}, "
                f"last_pair_code={wa_state.get('last_pair_code') or 'none'}")})
        except (OSError, ValueError):
            pass
        context.append({"role": "system", "content": (
            "Kaam karne ke rules: "
            "1) Code hamesha UNY_WRITE se file me likho, phir UNY_READ se khud verify karo; "
            "chat me sirf chhota summary + file path do, poora code chat me paste nahi. "
            "2) News/summary ya kisi site ka jawab dete waqt source ka URL bhi do "
            "(UNY_FETCH me URL argument me hota hai). "
            "3) Ek message me kai kaam hon to SAB karo, ek-ek karke, koi kaam chhod nahi. "
            "4) Weather jaise live data ke liye UNY_RUN: curl wttr.in/<city>?format=3 . "
            "5) Final jawab chhota aur seedha rakho.")})
        for turn in history.recent(chat_id, n=8):
            context.append(turn)
        context.append({"role": "user", "content": stripped})
        agent.audit.record("chat.received", {"chat": chat_id, "chars": len(stripped)})

        reply = ""
        for _ in range(MAX_ROUNDS):
            reply = llm.chat(context, max_tokens=int(os.environ.get("UNY_MAX_TOKENS", "512")))
            kind, arg = parse_action(reply)
            if kind is None:
                break
            agent.audit.record("action", {"chat": chat_id, "kind": kind, "arg": arg})
            if kind in {"UNY_RUN", "UNY_INSTALL", "UNY_WRITE", "UNY_ADDKEY",
                        "UNY_WACONNECT"} and not _is_owner(chat_id):
                result = "sorry, ye kaam sirf owner ke liye allowed hai (UNY_OWNERS allowlist)"
                agent.audit.record("action.blocked", {"chat": chat_id, "kind": kind})
                context.append({"role": "user", "content": f"ACTION RESULT ({kind}):\n{result}\nAb final jawab do, action dobara mat lo."})
                continue
            context.append({"role": "assistant", "content": reply})
            if kind == "UNY_RUN":
                result = run_shell(arg or "")
            elif kind == "UNY_INSTALL":
                result = run_shell(f"pip install -q --break-system-packages {shlex.quote(arg or '')}", timeout=300)
            elif kind == "UNY_FETCH":
                try:
                    page = fetch_url(arg or "")
                    result = f"{page['title']}\n{page['text'][:2500]}"
                except WebToolError as exc:
                    result = f"fetch failed: {exc}"
            elif kind == "UNY_SHOT":
                return "__SCREENSHOT__" + (arg or "")
            elif kind == "UNY_REC":
                path = f"/tmp/uny_video_{int(time.time())}.webm"
                try:
                    record_video(arg or "", path)
                    agent.audit.record("action.result", {"chat": chat_id, "kind": kind, "path": path})
                    return "__VIDEO__" + path
                except Exception as exc:  # noqa: BLE001
                    result = f"recording failed: {exc}"
            elif kind == "UNY_ADDKEY":
                key = (arg or "").strip()
                if not key.startswith("nvapi-"):
                    result = "ye NVIDIA key format me nahi hai (nvapi- se start hona chahiye), add nahi kiya"
                elif not llm.add_key(key):
                    result = "ye key pehle se added hai, kuch nahi badla"
                else:
                    import os as _os
                    env_path = _os.environ.get("UNY_ENV", _os.path.expanduser("~/.uny/env"))
                    try:
                        lines = open(env_path).read().splitlines()
                        out, found = [], False
                        for line in lines:
                            if line.startswith("NVIDIA_API_KEYS="):
                                existing = [k for k in line.split("=", 1)[1].split(",") if k.strip()]
                                if key not in existing:
                                    existing.append(key)
                                out.append("NVIDIA_API_KEYS=" + ",".join(existing))
                                found = True
                            else:
                                out.append(line)
                        if not found:
                            out.append("NVIDIA_API_KEYS=" + ",".join(llm.api_keys))
                        with open(env_path, "w") as fh:
                            fh.write("\n".join(out) + "\n")
                        result = f"key add ho gayi. ab total {len(llm.api_keys)} keys hain jo rate-limit/quota par apne aap rotate hoti hain, restart ke baad bhi yaad rahengi"
                    except OSError as exc:
                        result = f"key live add ho gayi par file me save nahi hui: {exc}"
            elif kind == "UNY_REMEMBER":
                fact = (arg or "").strip()
                if not fact:
                    result = "kya yaad rakhna hai? format: UNY_REMEMBER: <fact>"
                else:
                    agent.memory.remember(fact, category="knowledge", importance=2)
                    result = "permanent memory me save ho gaya, agli baar yaad rahega"
            elif kind == "UNY_WRITE":
                wm = re.search(r"UNY_WRITE:\s*([^\n]+)\n?(.*)$", reply, re.DOTALL)
                target = os.path.expanduser(((wm.group(1) if wm else arg) or "").strip())
                content = wm.group(2) if wm else ""
                try:
                    os.makedirs(os.path.dirname(target) or ".", exist_ok=True)
                    with open(target, "w", encoding="utf-8") as fh:
                        fh.write(content)
                    result = f"file ban gayi: {target} ({len(content)} chars)"
                except OSError as exc:
                    result = f"file nahi ban payi: {exc}"
            elif kind == "UNY_READ":
                target = os.path.expanduser((arg or "").strip())
                try:
                    with open(target, "r", encoding="utf-8", errors="replace") as fh:
                        data = fh.read()
                    result = f"{target} ka content ({len(data)} chars):\n{data[:2500]}"
                except OSError as exc:
                    result = f"read fail: {exc}"
            elif kind == "UNY_BROWSER":
                from .browser import BrowserError
                try:
                    result = browser_dispatch(arg or "")
                except BrowserError as exc:
                    result = str(exc)
            elif kind == "UNY_SENDFILE":
                target = os.path.expanduser((arg or "").strip())
                if os.path.isfile(target):
                    return "__FILE__" + target
                result = f"file nahi mili: {target}"
            elif kind == "UNY_WACONNECT":
                phone = re.sub(r"[^0-9]", "", arg or "")
                if not phone:
                    result = "koi phone number nahi mila: UNY_WACONNECT: <phone with country code>"
                else:
                    run_shell(
                        "pkill -f 'wa_bridge[.]mjs' 2>/dev/null; "
                        "pkill -f 'start_wa[.]sh' 2>/dev/null; sleep 1; "
                        f"UNY_WA_PAIR_PHONE={phone} setsid nohup $HOME/uny-wa/start_wa.sh "
                        ">> $HOME/.uny/wa_bridge.log 2>&1 & disown",
                        timeout=15,
                    )
                    result = (
                        f"WhatsApp bridge number +{phone} ke liye start kar diya. "
                        "Pairing code 15-30 second me is Telegram chat me aa jayega; "
                        "us number ke phone me Settings > Linked devices > Link with phone number me daal do."
                    )
            elif kind == "UNY_SAY":
                path = agent.voice.say(arg or "", out_dir="/tmp")
                agent.audit.record("action.result", {"chat": chat_id, "kind": kind, "path": path})
                if path.endswith(".txt"):
                    try:
                        with open(os.path.expanduser(path), "r", encoding="utf-8") as fh:
                            return fh.read()
                    except OSError:
                        pass
                return "__AUDIO__" + path
            else:  # pragma: no cover - ACTION_RE only matches the four kinds
                result = "unknown action"
            context.append({"role": "user", "content": f"ACTION RESULT ({kind} {arg}):\n{result}\nAb ya to final jawab do ya agla action lo."})
        else:
            reply = ACTION_RE.sub("", reply).strip() or "main thoda atak gaya, ek aur try karta hu — message dobara bhejo"

        history.add(chat_id, stripped, reply)
        agent.memory.remember(f"chat with {chat_id}: {stripped[:120]}", category="chat",
                              ttl=60 * 60 * 24 * 7)
        agent.audit.record("chat.replied", {"chat": chat_id, "chars": len(reply)})
        return reply

    return handler


def make_wa_responder(agent: UnyAgent, llm: LLMClient):
    """WhatsApp bridge brain: same handler, results returned as JSON file specs."""
    from .web import screenshot

    handler = make_handler(agent, llm)

    def respond(payload: dict[str, Any]) -> dict[str, Any]:
        chat_id = str(payload.get("from", "wa"))
        text = str(payload.get("text", ""))
        voice_in = text.startswith("__VOICE__")
        heard = ""
        if voice_in:
            from .voice import transcribe_audio

            audio_in = text[len("__VOICE__"):].strip()
            try:
                heard = transcribe_audio(audio_in)
            except Exception as exc:  # noqa: BLE001
                return {"reply": f"voice note samajh nahi paya: {exc}"}
            if not heard.strip():
                return {"reply": "awaaz clear nahi aayi, dobara bol de"}
            result = handler(chat_id, heard)
        else:
            result = handler(chat_id, text)
        if isinstance(result, str) and result.startswith("__SCREENSHOT__"):
            url = result[len("__SCREENSHOT__"):].strip()
            path = f"/tmp/uny_wa_{int(time.time())}.png"
            try:
                screenshot(url, path)
                return {"reply": "", "kind": "photo", "path": path, "caption": url[:500]}
            except WebToolError as exc:
                return {"reply": f"screenshot nahi ho paya: {exc} (lekin page ka content padh sakta hu)"}
        if isinstance(result, str) and result.startswith("__VIDEO__"):
            return {"reply": "", "kind": "video", "path": result[len("__VIDEO__"):].strip(),
                    "caption": "screen recording"}
        if isinstance(result, str) and result.startswith("__AUDIO__"):
            return {"reply": heard, "kind": "audio", "path": result[len("__AUDIO__"):].strip()}
        if isinstance(result, str) and result.startswith("__FILE__"):
            fpath = result[len("__FILE__"):].strip()
            return {"reply": "", "kind": "file", "path": fpath,
                    "name": os.path.basename(fpath)}
        if voice_in and isinstance(result, str):
            from .voice import EdgeTTSEngine

            path = f"/tmp/uny_wa_say_{int(time.time())}.mp3"
            try:
                EdgeTTSEngine().speak_to_file(result, path)
                return {"reply": result, "kind": "audio", "path": path}
            except Exception as exc:  # noqa: BLE001
                return {"reply": f"{result} (voice banane me dikkat: {exc})"}
        return {"reply": result}

    return respond


def start_wa_server(respond, port: int = 8765, env: dict[str, str] | None = None) -> None:
    """Tiny localhost HTTP API the Node WhatsApp bridge talks to: POST /wa and /wa_qr."""
    import json as _json
    from http.server import BaseHTTPRequestHandler, HTTPServer

    class WaHandler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("content-length", 0) or 0)
            try:
                data = _json.loads(self.rfile.read(length) or b"{}")
            except Exception:  # noqa: BLE001
                data = {}
            if self.path == "/wa_qr":
                out = _wa_qr_result(data.get("qr", ""), env)
            elif self.path == "/wa_pair":
                out = _wa_pair_result(data.get("code", ""), env)
            elif self.path == "/wa":
                try:
                    out = respond(data)
                except Exception as exc:  # noqa: BLE001
                    out = {"reply": f"error: {exc}"}
            else:
                out = {"reply": "unknown endpoint"}
            body = _json.dumps(out).encode("utf-8")
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args: Any) -> None:  # keep the log clean
            pass

    server = HTTPServer(("127.0.0.1", port), WaHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"WA bridge API on 127.0.0.1:{port}", flush=True)


def _wa_qr_result(qr: str, env: dict[str, str] | None = None) -> dict[str, Any]:
    """Save + push the WhatsApp login QR to the owner's Telegram chat."""
    import os as _os

    env = env or {}
    out: dict[str, Any] = {"ok": True, "path": ""}
    if not qr:
        return {"ok": False}
    path = _os.path.expanduser("~/.uny/wa_qr.png")
    try:
        import qrcode

        img = qrcode.make(qr)
        img.save(path)
        out["path"] = path
    except Exception as exc:  # noqa: BLE001
        out["ok"] = False
        out["error"] = str(exc)
        return out
    owner = env.get("UNY_OWNER_CHAT") or _os.environ.get("UNY_OWNER_CHAT", "")
    token = env.get("TELEGRAM_BOT_TOKEN") or _os.environ.get("TELEGRAM_BOT_TOKEN", "")
    if owner and token:
        try:
            import urllib.request as _ur

            boundary = "unyqr"
            with open(path, "rb") as fh:
                data = fh.read()
            parts = [f"--{boundary}\r\nContent-Disposition: form-data; name=\"chat_id\"\r\n\r\n{owner}\r\n".encode(),
                     (f"--{boundary}\r\nContent-Disposition: form-data; name=\"caption\"\r\n\r\n"
                      "ye WhatsApp ka QR hai - extra WA account se scan kar do (Settings > Linked devices)\r\n").encode(),
                     (f"--{boundary}\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"wa_qr.png\"\r\n"
                      "Content-Type: image/png\r\n\r\n").encode() + data + b"\r\n",
                     f"--{boundary}--\r\n".encode()]
            req = _ur.Request(f"https://api.telegram.org/bot{token}/sendPhoto",
                              data=b"".join(parts),
                              headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
            _ur.urlopen(req, timeout=30)
            out["sent"] = True
        except Exception as exc:  # noqa: BLE001
            out["sent"] = False
            out["error"] = str(exc)
    return out


def _wa_pair_result(code: str, env: dict[str, str] | None = None) -> dict[str, Any]:
    """Push the WhatsApp phone-number pairing code to the owner's Telegram chat."""
    import json as _json
    import os as _os
    import urllib.request as _ur

    env = env or {}
    out: dict[str, Any] = {"ok": False}
    if not code:
        out["error"] = "no code"
        return out
    owner = env.get("UNY_OWNER_CHAT") or _os.environ.get("UNY_OWNER_CHAT", "")
    token = env.get("TELEGRAM_BOT_TOKEN") or _os.environ.get("TELEGRAM_BOT_TOKEN", "")
    if not owner or not token:
        out["error"] = "owner or token missing"
        return out
    text = (f"WhatsApp pairing code: {code}\n"
            "extra WA account me: Settings > Linked devices > Link with phone number > "
            "ye code daal do (2 minute me expire ho jayega)")
    try:
        req = _ur.Request(
            f"https://api.telegram.org/bot{token}/sendMessage",
            data=_json.dumps({"chat_id": owner, "text": text}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        resp = _json.loads(_ur.urlopen(req, timeout=30).read())
        out["ok"] = bool(resp.get("ok"))
        out["sent"] = out["ok"]
    except Exception as exc:  # noqa: BLE001
        out["error"] = str(exc)
    return out


def make_send_hook(tg: TelegramChannel):
    """Wrap the handler so __SCREENSHOT__url results become real screenshots."""

    def wrap(handler):
        def hooked(chat_id: int, text: str) -> Any:
            import tempfile

            from .web import screenshot

            result = handler(chat_id, text)
            if isinstance(result, str) and result.startswith("__SCREENSHOT__"):
                url = result[len("__SCREENSHOT__"):].strip()
                try:
                    with tempfile.TemporaryDirectory() as tmp:
                        path = screenshot(url, f"{tmp}/shot.png")
                        tg.send_photo(chat_id, path, caption=url[:900])
                        return ""
                except WebToolError as exc:
                    return f"screenshot nahi ho paya: {exc} (lekin page ka content padh sakta hu)"
            if isinstance(result, str) and result.startswith("__VIDEO__"):
                path = result[len("__VIDEO__"):].strip()
                try:
                    tg.send_video(chat_id, path, caption="screen recording")
                    return ""
                except Exception as exc:  # noqa: BLE001
                    return f"video bhejne me dikkat: {exc} (file yahin hai: {path})"
            if isinstance(result, str) and result.startswith("__AUDIO__"):
                path = result[len("__AUDIO__"):].strip()
                try:
                    tg.send_audio(chat_id, path)
                    return ""
                except Exception as exc:  # noqa: BLE001
                    return f"voice bhejne me dikkat: {exc}"
            if isinstance(result, str) and result.startswith("__FILE__"):
                fpath = result[len("__FILE__"):].strip()
                try:
                    tg.send_document(chat_id, fpath, caption=fpath.split("/")[-1])
                    return ""
                except Exception as exc:  # noqa: BLE001
                    return f"file bhejne me dikkat: {exc}"
            return result
        return hooked
    return wrap


def main() -> None:
    env_path = os.environ.get("UNY_ENV", os.path.expanduser("~/.uny/env"))
    env = {**os.environ, **load_env(env_path)}
    state_dir = env.get("UNY_STATE", os.path.expanduser("~/.uny/state"))
    agent = build_agent(state_dir)
    try:
        import edge_tts  # noqa: F401
        from .voice import EdgeTTSEngine
        agent.voice.engine = EdgeTTSEngine()
    except ImportError:
        pass
    keys = [k.strip() for k in env.get("NVIDIA_API_KEYS", "").split(",") if k.strip()]
    llm = LLMClient(api_key=env.get("NVIDIA_API_KEY", ""), api_keys=keys,
                    model=env.get("UNY_MODEL", "meta/llama-3.1-8b-instruct"))
    token = env.get("TELEGRAM_BOT_TOKEN", "")
    if not token:
        raise SystemExit("TELEGRAM_BOT_TOKEN missing (set it in ~/.uny/env)")

    def jobs_loop() -> None:
        while True:
            agent.run_due_jobs()
            time.sleep(30)

    threading.Thread(target=jobs_loop, daemon=True).start()
    if env.get("UNY_WA_PORT"):
        start_wa_server(make_wa_responder(agent, llm), port=int(env["UNY_WA_PORT"]), env=env)
    tg = TelegramChannel(token)
    me = tg.get_me()
    agent.audit.record("runner.started", {"telegram_user": me.get("username")})
    print(f"UNY runner up: @{me.get('username')}", flush=True)
    handler = make_send_hook(tg)(make_handler(agent, llm))
    tg.run_forever(handler, audit=agent.audit)


if __name__ == "__main__":
    main()
