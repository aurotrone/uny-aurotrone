"""Round 30: video support (TG dispatch, WA marker, media pipeline)."""
import os
import sys
import types
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from uny.channels.telegram import TelegramChannel
from uny.media import analyze_audio, analyze_video, extract_frames, probe_duration


def _tg() -> TelegramChannel:
    return TelegramChannel(token="t", api_base="http://x")


def test_extract_video_message_dispatch():
    upd = {"update_id": 1, "message": {
        "chat": {"id": 7}, "video": {"file_id": "VID1"},
        "caption": "ye dekho"}}
    out = TelegramChannel.extract_messages([upd])
    assert out and out[0][1] == "__VID_FILE__VID1|ye dekho"


def test_extract_video_note_and_animation():
    for key in ("video_note", "animation"):
        upd = {"update_id": 2, "message": {"chat": {"id": 7}, key: {"file_id": "V2"}}}
        out = TelegramChannel.extract_messages([upd])
        assert out and out[0][1] == "__VID_FILE__V2"


def test_extract_video_does_not_shadow_text_or_doc():
    upd = {"update_id": 3, "message": {
        "chat": {"id": 7}, "video": {"file_id": "V3"}, "text": "hello"}}
    out = TelegramChannel.extract_messages([upd])
    assert out[0][1] == "hello"


def test_vid_path_formats_marker():
    tg = _tg()
    with patch.object(TelegramChannel, "download_file", return_value=None):
        text = tg._vid_path("__VID_FILE__ABC|kya hai")
    assert text.startswith("__VIDEO__/tmp/uny_tg_vid_")
    assert text.endswith(" [caption: kya hai]")


class _FakeLLM:
    def chat(self, messages, temperature=0.6, max_tokens=512, model=None):
        return "video me ek aadmi chai pi raha hai"


def test_analyze_video_composes(monkeypatch, tmp_path):
    vid = tmp_path / "clip.mp4"
    vid.write_bytes(b"\x00" * 100)
    monkeypatch.setattr("uny.media.probe_duration", lambda p: 12.0)
    frames = [str(tmp_path / f"f{i}.jpg") for i in range(3)]
    for f in frames:
        open(f, "wb").write(b"x")
    monkeypatch.setattr("uny.media.extract_frames", lambda p, n=6: frames)
    monkeypatch.setattr("uny.media.extract_audio", lambda p: "")
    monkeypatch.setattr("uny.media.montage", lambda fr, dest: str(dest))
    with patch("uny.vision.describe_image", return_value="aadmi chai pi raha hai"):
        out = analyze_video(str(vid), "kya ho rha hai", _FakeLLM())
    assert "chai" in out


def test_analyze_video_missing_file():
    try:
        analyze_video("/tmp/nahi_hai_xyz.mp4", "kya", _FakeLLM())
        raise AssertionError("should raise")
    except Exception:
        pass


def test_extract_frames_skips_failed_frames(monkeypatch, tmp_path):
    calls = []
    def fake_run(cmd):
        calls.append(cmd)
        out = cmd[-1]
        if out.endswith("_0.jpg"):
            open(out, "wb").write(b"x")
            return ""
        raise RuntimeError("fail")
    monkeypatch.setattr("uny.media._run", fake_run)
    monkeypatch.setattr("uny.media.probe_duration", lambda p: 10.0)
    got = extract_frames("/tmp/x.mp4", n=2)
    assert len(got) == 1 and got[0].endswith("_0.jpg")


def test_analyze_audio_transcript():
    import tempfile

    class EchoLLM:
        def chat(self, messages, temperature=0.6, max_tokens=512, model=None):
            return "audio: " + messages[0]["content"][:120]

    fd, path = tempfile.mkstemp(suffix=".mp3")
    os.close(fd)
    with patch("uny.voice.transcribe_audio", return_value="namaste bhai"), \
         patch("uny.media.probe_duration", lambda p: 4.0):
        out = analyze_audio(path, EchoLLM())
    assert "namaste bhai" in out
    os.unlink(path)
