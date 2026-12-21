"""Round 5: incoming photos auto-see (Telegram photo -> __IMAGE__ -> UNY_SEE)."""
import base64
import json

from uny.channels.telegram import TelegramChannel
from uny.runner import build_agent, make_handler
from uny.vision import describe_image


def test_extract_messages_photo_with_caption():
    ups = [{"update_id": 7, "message": {
        "chat": {"id": 55}, "message_id": 12,
        "photo": [{"file_id": "small", "width": 90}, {"file_id": "big", "width": 1280}],
        "caption": "ye kya hai?",
    }}]
    out = TelegramChannel.extract_messages(ups)
    assert out == [(55, "ye kya hai?", 7, 12, "big")]


def test_extract_messages_photo_no_caption():
    ups = [{"update_id": 8, "message": {
        "chat": {"id": 55}, "message_id": 13,
        "photo": [{"file_id": "only", "width": 500}],
    }}]
    out = TelegramChannel.extract_messages(ups)
    assert out == [(55, "", 8, 13, "only")]


def test_download_file_uses_getfile(tmp_path, monkeypatch):
    calls = []

    def transport(url, payload):
        calls.append((url, payload))
        if "getFile" in url:
            return {"file_path": "photos/file_5.jpg"}
        raise AssertionError("unexpected call")

    tg = TelegramChannel("TOK", transport=transport)
    saved = {}

    class FakeResp:
        def read(self):
            return b"JPGDATA"

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def fake_urlopen(req, timeout=None):
        saved["url"] = req.full_url
        return FakeResp()

    import urllib.request
    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    dest = str(tmp_path / "pic.jpg")
    out = tg.download_file("big", dest)
    assert out == dest
    assert open(dest, "rb").read() == b"JPGDATA"
    assert saved["url"].endswith("/file/botTOK/photos/file_5.jpg")
    assert calls[0][0].endswith("/botTOK/getFile")


def _handler(tmp_path, monkeypatch, answer="is photo me ek bill hai"):
    agent = build_agent(str(tmp_path))
    seen = {}

    def fake_describe(path, question, llm):
        seen["path"] = path
        seen["q"] = question
        return answer

    monkeypatch.setattr("uny.vision.describe_image", fake_describe)
    return make_handler(agent, object()), seen, answer


def test_handler_image_with_question(tmp_path, monkeypatch):
    handler, seen, answer = _handler(tmp_path, monkeypatch)
    out = handler(55, "__IMAGE__/tmp/pic.jpg|isme amount kitna hai?")
    assert out == answer
    assert seen == {"path": "/tmp/pic.jpg", "q": "isme amount kitna hai?"}


def test_handler_image_default_question(tmp_path, monkeypatch):
    handler, seen, _ = _handler(tmp_path, monkeypatch)
    handler(55, "__IMAGE__/tmp/pic.jpg|")
    assert seen["q"]  # fell back to the default ask


def test_handler_image_failure_is_friendly(tmp_path, monkeypatch):
    agent = build_agent(str(tmp_path))

    def boom(path, question, llm):
        raise RuntimeError("vision down")

    monkeypatch.setattr("uny.vision.describe_image", boom)
    handler = make_handler(agent, object())
    out = handler(55, "__IMAGE__/tmp/pic.jpg|kya hai?")
    assert "dikkat" in out and "vision down" in out
