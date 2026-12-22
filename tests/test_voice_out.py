"""Round 27: voice-out replies, identity guard, captcha types (math/audio)."""
import os
import tempfile

import pytest

from uny import captcha as cap_mod
from uny.captcha import (
    CaptchaError,
    solve_captcha,
    solve_math,
    words_to_digits,
)


def test_words_to_digits():
    assert words_to_digits("seven three one nine") == "7319"
    assert words_to_digits("one two three four five") == "12345"
    assert words_to_digits("4 2 7") == "427"
    assert words_to_digits("kuch nahi samajh aaya") == ""


def test_solve_math():
    assert solve_math("12 + 5 = ?") == "17"
    assert solve_math("5 x 3") == "15"
    assert solve_math("100 ÷ 4") == "25"
    assert solve_math("2^3") == "8"
    assert solve_math("7-2") == "5"
    with pytest.raises(CaptchaError):
        solve_math("import os")
    with pytest.raises(CaptchaError):
        solve_math("")


def test_fix_identity_and_wants_voice():
    from uny.runner import fix_identity, wants_voice

    assert fix_identity("Theek hai! Main Aarav hoon. Aaj kya kaam karna hai?") == \
        "Theek hai! main UNY hoon. Aaj kya kaam karna hai?"
    assert fix_identity("I am Aarav, how can I help?") == "I am UNY, how can I help?"
    assert fix_identity("Main UNY hoon, Aarav ka AI agent.") == "Main UNY hoon, Aarav ka AI agent."

    assert wants_voice("Voice me baat kro")
    assert wants_voice("Voice msg me hi baat kro")
    assert wants_voice("awaaz me batao")
    assert wants_voice("bol ke sunao")
    assert not wants_voice("kya haal bhai")
    assert not wants_voice("UNY_RUN: ls")


def _fake_audio_file(ext="ogg"):
    fd, path = tempfile.mkstemp(suffix=ext)
    os.write(fd, b"ID3fake")
    os.close(fd)
    return path


def test_solve_captcha_audio(monkeypatch):
    path = _fake_audio_file(".ogg")
    monkeypatch.setattr(cap_mod, "download_to", lambda s: s)
    monkeypatch.setattr("uny.voice.transcribe_audio", lambda p: "seven three one nine")
    assert solve_captcha(path, llm=object()) == "7319"


def test_solve_captcha_audio_math(monkeypatch):
    path = _fake_audio_file(".wav")
    monkeypatch.setattr(cap_mod, "download_to", lambda s: s)
    monkeypatch.setattr("uny.voice.transcribe_audio", lambda p: "what is twelve plus five")
    assert solve_captcha(path, llm=object()) == "17"


def test_solve_captcha_image_math(monkeypatch):
    monkeypatch.setattr(cap_mod, "download_to", lambda s: s)
    monkeypatch.setattr(cap_mod, "read_captcha", lambda p, llm, attempts=3, model=None: "12 + 5")
    assert solve_captcha("/tmp/x.png", llm=object()) == "17"


def test_solve_captcha_image_plain(monkeypatch):
    monkeypatch.setattr(cap_mod, "download_to", lambda s: s)
    monkeypatch.setattr(cap_mod, "read_captcha", lambda p, llm, attempts=3, model=None: "A7k2")
    assert solve_captcha("/tmp/x.png", llm=object()) == "A7k2"


def test_speech_text_strips_markdown():
    from uny.runner import _speech_text

    assert _speech_text("**bold** aur _italic_") == "bold aur italic"
    assert _speech_text("check [link](https://x.com) yahan") == "check link yahan"


def test_browser_drag_parses():
    from uny.browser import parse_browser_spec

    op, args = parse_browser_spec("drag 300 400 520 400")
    assert op == "drag" and list(args) == ["300", "400", "520", "400"]
    with pytest.raises(Exception):
        parse_browser_spec("drag 300 400")
