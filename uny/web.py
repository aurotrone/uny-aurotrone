"""Web tools: fetch a page's readable text, and (when a browser is installed)
take a screenshot. Stdlib for fetching; playwright for screenshots if present."""

from __future__ import annotations

import gzip
import io
import os
import re
from html.parser import HTMLParser
from urllib import parse as urlparse
from urllib.request import Request, build_opener

UA = "Mozilla/5.0 (X11; Linux x86_64) UNY/0.4"
URL_RE = re.compile(r"https?://[^\s<>\"')\]]+")


class WebToolError(RuntimeError):
    pass


class _TextExtract(HTMLParser):
    _SKIP = {"script", "style", "noscript", "svg", "head"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.chunks: list[str] = []
        self.title = ""
        self._skip_depth = 0
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        if tag in self._SKIP:
            self._skip_depth += 1
        if tag == "title":
            self._in_title = True
        if tag in {"p", "br", "div", "li", "h1", "h2", "h3", "h4", "tr"}:
            self.chunks.append("\n")

    def handle_endtag(self, tag):
        if tag in self._SKIP and self._skip_depth:
            self._skip_depth -= 1
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        elif not self._skip_depth and data.strip():
            self.chunks.append(data)


def extract_text(html: str) -> tuple[str, str]:
    """Return (title, readable text) from an HTML page."""
    parser = _TextExtract()
    try:
        parser.feed(html)
    except Exception:  # noqa: BLE001 - a broken page still yields what it parsed
        pass
    text = re.sub(r"\n{3,}", "\n\n", " ".join(parser.chunks).replace("\n ", "\n"))
    text = re.sub(r"[ \t]{2,}", " ", text).strip()
    return parser.title.strip()[:200], text


def fetch_url(url: str, max_chars: int = 4000, timeout: int = 25) -> dict[str, str]:
    """Fetch a URL and return {"url", "status", "title", "text"}."""
    parsed = urlparse.urlparse(url)
    if parsed.scheme not in {"http", "https"}:
        raise WebToolError("only http/https urls are supported")
    req = Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
    try:
        resp = build_opener().open(req, timeout=timeout)
        raw = resp.read(2_000_000)
        if resp.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = gzip.GzipFile(fileobj=io.BytesIO(raw)).read()
        ctype = resp.headers.get("Content-Type", "")
        status = str(resp.status)
    except Exception as exc:  # noqa: BLE001
        raise WebToolError(f"fetch failed: {exc}") from exc
    if "html" in ctype or "text" in ctype or not ctype:
        title, text = extract_text(raw.decode("utf-8", "replace"))
    else:
        title, text = "", raw[:max_chars].decode("utf-8", "replace")
    return {"url": url, "status": status, "title": title, "text": text[:max_chars]}


def find_urls(text: str) -> list[str]:
    seen: list[str] = []
    for match in URL_RE.findall(text):
        clean = match.rstrip(".,;:!?")
        if clean not in seen:
            seen.append(clean)
    return seen


def screenshot(url: str, out_path: str, width: int = 1280, height: int = 900,
               wait_ms: int = 2500) -> str:
    """Screenshot a URL with playwright's chromium; returns the file path."""
    try:
        from playwright.sync_api import sync_playwright  # type: ignore
    except ImportError as exc:
        raise WebToolError("browser not installed on this machine") from exc
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=["--no-sandbox"])
        page = browser.new_page(viewport={"width": width, "height": height})
        page.goto(url, timeout=45000, wait_until="domcontentloaded")
        page.wait_for_timeout(wait_ms)
        page.screenshot(path=out_path, full_page=False)
        browser.close()
    return out_path


def record_video(url: str, out_path: str, seconds: int = 6) -> str:
    """Record browsing a page as a webm video (real screen recording via headless browser)."""
    from playwright.sync_api import sync_playwright

    out_dir = os.path.dirname(out_path) or "."
    os.makedirs(out_dir, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox"])
        context = browser.new_context(record_video_dir=out_dir,
                                      viewport={"width": 1280, "height": 800})
        page = context.new_page()
        page.goto(url, timeout=30000, wait_until="domcontentloaded")
        page.wait_for_timeout(seconds * 1000)
        raw = page.video.path()
        context.close()
        browser.close()
    import shutil
    shutil.move(raw, out_path)
    return out_path
