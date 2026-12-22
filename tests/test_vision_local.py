"""Round 26: local (inbuilt) vision fallback — network-free tests."""
import pytest

from uny import vision, vision_local


def test_disabled_by_default(monkeypatch):
    monkeypatch.delenv("UNY_LOCAL_VISION", raising=False)
    assert vision_local.enabled() is False
    with pytest.raises(vision_local.LocalVisionError):
        vision_local.describe_image_local("/tmp/x.png", "kya hai")


def _tiny_png(tmp_path):
    from PIL import Image
    p = tmp_path / "img.png"
    Image.new("RGB", (8, 8), "red").save(p)
    return str(p)


def test_api_fail_falls_back(monkeypatch, tmp_path):
    img = _tiny_png(tmp_path)

    class Boom:
        def chat(self, *a, **k):
            raise RuntimeError("503 down")

    monkeypatch.setenv("UNY_LOCAL_VISION", "1")
    monkeypatch.setattr(vision_local, "describe_image_local",
                        lambda path, q: "LOCAL-ANSWER")
    out = vision.describe_image(img, "kya hai", Boom())
    assert out == "LOCAL-ANSWER"


def test_api_ok_no_fallback(monkeypatch, tmp_path):
    img = _tiny_png(tmp_path)
    calls = []

    class Ok:
        def chat(self, *a, **k):
            calls.append(1)
            return "API-ANSWER"

    monkeypatch.setenv("UNY_LOCAL_VISION", "1")

    def _boom(*a, **k):
        raise AssertionError("fallback nahi hona chahiye tha")

    monkeypatch.setattr(vision_local, "describe_image_local", _boom)
    out = vision.describe_image(img, "kya hai", Ok())
    assert out == "API-ANSWER"
    assert calls


def test_engine_info(monkeypatch):
    monkeypatch.delenv("UNY_LOCAL_VISION", raising=False)
    assert "OFF" in vision_local.engine_info()
    monkeypatch.setenv("UNY_LOCAL_VISION", "1")
    assert "ON" in vision_local.engine_info()
