"""Real browser control: a headless Chromium the agent drives step by step.

Ported pattern from Agent Zero's browser use: one persistent headless
session; `open` returns the page text plus the interactive elements with
numbered indices, and click/type/enter/back/shot act on those indices.
Playwright is imported lazily so the bot still runs without it installed.
"""

from __future__ import annotations

import re
import threading
from typing import Any

SELECTOR = 'a, button, input, textarea, select, [role="button"], [onclick]'
MAX_TEXT = 3000
MAX_ELEMENTS = 40


class BrowserError(RuntimeError):
    pass


def parse_browser_spec(spec: str) -> tuple[str, list[str]]:
    """Split a UNY_BROWSER argument into (op, args). Raises BrowserError."""
    spec = (spec or "").strip()
    if not spec:
        raise BrowserError("UNY_BROWSER me kya karna hai? open <url> / click <n> / type <n> <text> / enter / back / shot")
    parts = spec.split(None, 1)
    op = parts[0].lower()
    rest = parts[1].strip() if len(parts) > 1 else ""
    if op == "open":
        if not rest:
            raise BrowserError("URL do: UNY_BROWSER: open <url>")
        return "open", [rest]
    if op in {"click", "type"}:
        m = re.match(r"(\d+)\s*(.*)$", rest, re.DOTALL)
        if not m:
            raise BrowserError(f"index number do: UNY_BROWSER: {op} <n>" + (" <text>" if op == "type" else ""))
        return op, [m.group(1), m.group(2)]
    if op in {"enter", "back", "shot", "screenshot"}:
        return ("shot" if op == "screenshot" else op), []
    raise BrowserError(f"ye op samajh nahi aya: {op} (open/click/type/enter/back/shot)")


class BrowserSession:
    """One headless Chromium, driven with numbered-element actions."""

    def __init__(self) -> None:
        self._pw: Any | None = None
        self._browser: Any | None = None
        self._page: Any | None = None
        self._elements: list[dict[str, Any]] = []
        self._lock = threading.Lock()

    def _ensure(self) -> Any:
        if self._page is not None and not self._page.is_closed():
            return self._page
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as exc:
            raise BrowserError(
                "browser engine installed nahi hai: UNY_INSTALL: playwright, "
                "phir UNY_RUN: python3 -m playwright install chromium"
            ) from exc
        if self._pw is None:
            self._pw = sync_playwright().start()
        if self._browser is None or not self._browser.is_connected():
            self._browser = self._pw.chromium.launch(headless=True, args=["--no-sandbox"])
        ctx = self._browser.new_context(viewport={"width": 1280, "height": 800})
        self._page = ctx.new_page()
        return self._page

    def _interactive(self, page: Any) -> list[dict[str, Any]]:
        try:
            rows = page.evaluate(
                """() => Array.from(document.querySelectorAll(
                     'a, button, input, textarea, select, [role="button"], [onclick]'
                   )).map((el, i) => {
                     const r = el.getBoundingClientRect();
                     if (r.width < 2 || r.height < 2) return null;
                     const label = (el.innerText || el.value || el.placeholder ||
                       el.getAttribute('aria-label') || el.getAttribute('name') ||
                       (el.tagName === 'A' ? el.getAttribute('href') : '') || '').trim();
                     if (!label) return null;
                     return {raw: i, tag: el.tagName.toLowerCase(), label: label.slice(0, 60)};
                   }).filter(Boolean)"""
            )
        except Exception:  # noqa: BLE001 - a broken page must not crash the session
            rows = []
        out = []
        for n, row in enumerate(rows[:MAX_ELEMENTS], start=1):
            out.append({"index": n, "raw": row["raw"], "tag": row["tag"], "label": row["label"]})
        return out

    def _describe(self) -> str:
        page = self._page
        try:
            title = page.title()
        except Exception:  # noqa: BLE001
            title = ""
        try:
            text = page.inner_text("body")[:MAX_TEXT]
        except Exception:  # noqa: BLE001
            text = ""
        self._elements = self._interactive(page)
        lines = [f"TITLE: {title}", f"URL: {page.url}", "PAGE TEXT:", text or "(empty)",
                 "ELEMENTS (index. tag: label) — click/type in numbers:"]
        lines += [f"{e['index']}. {e['tag']}: {e['label']}" for e in self._elements]
        return "\n".join(lines)

    def open(self, url: str) -> str:
        with self._lock:
            if not re.match(r"^https?://", url):
                url = "https://" + url
            page = self._ensure()
            try:
                page.goto(url, timeout=30000, wait_until="domcontentloaded")
                page.wait_for_timeout(1200)
            except Exception as exc:  # noqa: BLE001
                raise BrowserError(f"page khuli nahi: {exc}") from exc
            return self._describe()

    def _row(self, index: int) -> dict[str, Any]:
        for row in self._elements:
            if row["index"] == index:
                return row
        raise BrowserError(f"index {index} is page par nahi hai; pehle open/click karke nayi list lo")

    def click(self, index: int) -> str:
        with self._lock:
            page = self._ensure()
            row = self._row(index)
            try:
                page.locator(SELECTOR).nth(row["raw"]).click(timeout=10000)
                page.wait_for_timeout(1200)
            except Exception as exc:  # noqa: BLE001
                raise BrowserError(f"click fail: {exc}") from exc
            return self._describe()

    def type(self, index: int, text: str, submit: bool = False) -> str:
        with self._lock:
            page = self._ensure()
            row = self._row(index)
            try:
                loc = page.locator(SELECTOR).nth(row["raw"])
                loc.fill(text, timeout=10000)
                if submit:
                    loc.press("Enter", timeout=5000)
                page.wait_for_timeout(1200)
            except Exception as exc:  # noqa: BLE001
                raise BrowserError(f"type fail: {exc}") from exc
            return self._describe()

    def enter(self) -> str:
        with self._lock:
            page = self._ensure()
            try:
                page.keyboard.press("Enter")
                page.wait_for_timeout(1500)
            except Exception as exc:  # noqa: BLE001
                raise BrowserError(f"enter fail: {exc}") from exc
            return self._describe()

    def back(self) -> str:
        with self._lock:
            page = self._ensure()
            try:
                page.go_back(timeout=15000)
                page.wait_for_timeout(1000)
            except Exception as exc:  # noqa: BLE001
                raise BrowserError(f"back fail: {exc}") from exc
            return self._describe()

    def shot(self, path: str) -> str:
        with self._lock:
            page = self._ensure()
            try:
                page.screenshot(path=path, full_page=False)
            except Exception as exc:  # noqa: BLE001
                raise BrowserError(f"screenshot fail: {exc}") from exc
            return path


_SESSION: BrowserSession | None = None


def get_session() -> BrowserSession:
    global _SESSION
    if _SESSION is None:
        _SESSION = BrowserSession()
    return _SESSION


def browser_dispatch(spec: str) -> str:
    """Run one UNY_BROWSER action; `shot` returns a __FILE__-sendable path."""
    op, args = parse_browser_spec(spec)
    session = get_session()
    if op == "open":
        return session.open(args[0])
    if op == "click":
        return session.click(int(args[0]))
    if op == "type":
        text = args[1]
        submit = text.endswith("<enter>")
        if submit:
            text = text[: -len("<enter>")].strip()
        return session.type(int(args[0]), text, submit=submit)
    if op == "enter":
        return session.enter()
    if op == "back":
        return session.back()
    if op == "shot":
        path = f"/tmp/uny_browser_{int(__import__('time').time())}.png"
        session.shot(path)
        return "__FILE__" + path
    raise BrowserError(f"unknown op: {op}")
