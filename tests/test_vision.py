import base64
import os

import pytest

from uny.llm import LLMClient
from uny.vision import VisionError, describe_image, load_image, sniff_mime

# a real 1x1 red PNG
PNG_1PX = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==")


def _write_img(tmp_path, data=PNG_1PX, name="img.png"):
    p = tmp_path / name
    p.write_bytes(data)
    return str(p)


def test_sniff_mime_png_jpeg_webp():
    assert sniff_mime(PNG_1PX) == "image/png"
    assert sniff_mime(b"\xff\xd8\xff\xe0" + b"x" * 8) == "image/jpeg"
    webp = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"y" * 8
    assert sniff_mime(webp) == "image/webp"
    with pytest.raises(VisionError):
        sniff_mime(b"not an image at all")


def test_load_image_errors(tmp_path):
    with pytest.raises(VisionError):
        load_image("")
    with pytest.raises(VisionError):
        load_image("/nonexistent/nope.png")
    empty = tmp_path / "empty.png"
    empty.write_bytes(b"")
    with pytest.raises(VisionError):
        load_image(str(empty))
    with pytest.raises(VisionError):
        load_image(str(tmp_path / "notimg.txt")) if (tmp_path / "notimg.txt").write_text("hello") else None


def test_describe_builds_multimodal_payload(tmp_path):
    path = _write_img(tmp_path)
    seen = {}

    def transport(url, payload):
        seen["url"], seen["payload"] = url, payload
        return {"choices": [{"message": {"content": "A tiny red square."}}]}

    llm = LLMClient(api_key="nvapi-test", transport=transport)
    out = describe_image(path, "kya hai isme?", llm)
    assert out == "A tiny red square."
    assert "/chat/completions" in seen["url"]
    assert seen["payload"]["model"] == "nvidia/nemotron-3.5-super-vl-120b-a12b"
    content = seen["payload"]["messages"][0]["content"]
    assert content[0] == {"type": "text", "text": "kya hai isme?"}
    data_url = content[1]["image_url"]["url"]
    assert data_url.startswith("data:image/png;base64,")
    assert base64.b64decode(data_url.split(",", 1)[1]) == PNG_1PX


def test_describe_default_question_and_custom_model(tmp_path):
    path = _write_img(tmp_path, name="photo.jpg",
                      data=b"\xff\xd8\xff" + b"x" * 10)
    seen = {}

    def transport(url, payload):
        seen["payload"] = payload
        return {"choices": [{"message": {"content": "desc"}}]}

    llm = LLMClient(api_key="nvapi-test", transport=transport)
    describe_image(path, "", llm, model="nvidia/vila")
    assert seen["payload"]["model"] == "nvidia/vila"
    assert seen["payload"]["messages"][0]["content"][0]["text"] == "Describe this image in detail."


def test_missing_file_gives_friendly_error(tmp_path):
    llm = LLMClient(api_key="nvapi-test", transport=lambda u, p: {})
    with pytest.raises(VisionError, match="file nahi mili"):
        describe_image(str(tmp_path / "ghost.png"), "", llm)
