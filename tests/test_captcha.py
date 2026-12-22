"""Round 16: captcha reading module (UNY_CAPTCHA) — cleanup, votes, answer extraction."""
import io
import os
import tempfile

from PIL import Image, ImageDraw, ImageFont

from uny.captcha import CaptchaError, extract_answer, prepare_image, read_captcha, download_to, _vote


def _fake_captcha_png(text="A7k2", scale=3):
    img = Image.new("L", (120, 40), color=255)
    d = ImageDraw.Draw(img)
    d.text((10, 10), text, fill=0)
    img = img.resize((img.width * scale, img.height * scale), Image.LANCZOS)
    path = os.path.join(tempfile.gettempdir(), "uny_test_captcha.png")
    img.save(path, "PNG")
    return path


class FakeLLM:
    def __init__(self, replies):
        self.replies = list(replies)
        self.calls = 0

    def chat(self, messages, temperature=0.2, max_tokens=800, model=None):
        self.calls += 1
        assert max_tokens == 64, "captcha reads should use a small token cap"
        if not self.replies:
            raise AssertionError("unexpected extra vision call")
        item = self.replies.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def test_extract_answer_strips_noise():
    assert extract_answer("The code is: aB3x.") == "aB3x"
    assert extract_answer("  4 2 - x Z  ") == "42xZ"
    assert extract_answer("UNREADABLE") == ""
    assert extract_answer("i cannot read it, unreadable") == ""


def test_vote_majority_case_insensitive():
    assert _vote(["A7K2", "a7k2", "A7K9"]) == "A7K2"
    assert _vote(["x1", "x2", "x3"]) is None
    assert _vote([]) is None
    assert _vote(["Zz9"]) is None


def test_prepare_image_makes_png():
    path = _fake_captcha_png()
    assert os.path.isfile(path)
    out = prepare_image(path)
    assert out and out != path and os.path.isfile(out)
    with Image.open(out) as img:
        assert img.size[0] >= 120 * 3


def test_read_captcha_majority():
    path = _fake_captcha_png("A7k2")
    llm = FakeLLM(["Sure! the code is A7k2", "A7K2", "a7k2"])
    assert read_captcha(path, llm, attempts=3) == "A7k2"
    assert llm.calls == 2


def test_read_captcha_two_attempts_enough():
    path = _fake_captcha_png()
    llm = FakeLLM(["garbled!! @@"] and ["xx99", "xx99"])
    assert read_captcha(path, llm, attempts=3) == "xx99"


def test_read_captcha_unsure_marker():
    path = _fake_captcha_png()
    llm = FakeLLM(["z9q1", "Q1W2", "p0o9"])
    out = read_captcha(path, llm, attempts=3)
    assert out.startswith("z9q1") and "sure nahi" in out


def test_read_captcha_total_failure_raises():
    path = _fake_captcha_png()
    llm = FakeLLM([CaptchaError("down"), "UNREADABLE", "UNREADABLE."])
    try:
        read_captcha(path, llm, attempts=3)
        raise AssertionError("expected CaptchaError")
    except CaptchaError:
        pass


def test_download_local_and_bad():
    path = _fake_captcha_png()
    assert download_to(path) == path
    try:
        download_to("http://127.0.0.1:9/nope.png")
        raise AssertionError("expected CaptchaError")
    except CaptchaError:
        pass
    try:
        download_to("")
        raise AssertionError("expected CaptchaError")
    except CaptchaError:
        pass
