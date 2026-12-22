"""Round 28: backlog skip, degeneration guard, voice cap, standby basics."""
import time

from uny.channels.telegram import TelegramChannel
from uny.llm import is_degenerate, trim_degenerate
from uny.speech import cap_speech


def test_skip_backlog_jumps_to_latest():
    seen = {}

    def transport(url, payload):
        seen["offset"] = payload.get("offset")
        return {"ok": True, "result": [{"update_id": 4242}]}

    tg = TelegramChannel(token="x", transport=transport)
    assert tg.skip_backlog() == 4243
    assert seen["offset"] == -1  # telegram ka documented last-update trick


def test_skip_backlog_survives_errors():
    tg = TelegramChannel(token="x", transport=lambda url, payload: 1 / 0)
    assert tg.skip_backlog() is None


def test_voice_cap_short_reply_stays_whole():
    spoken, rest = cap_speech("chota jawab hai")
    assert spoken == "chota jawab hai" and rest == ""


def test_voice_cap_long_reply_splits():
    text = "Ek lamba paragraph. " * 60  # 21*60 chars
    spoken, rest = cap_speech(text)
    assert len(spoken) <= 720
    assert rest.startswith("Ek") or len(rest) > 0
    assert len(spoken) + len(rest) <= len(" ".join(text.split())) + 50


def test_degenerate_detected():
    garbage = "khabar: " + " ".join(["ID"] * 60)
    assert is_degenerate(garbage)
    good = "Aaj ki news: 1) weather 2) market 3) sports. Sab theek hai aur din achha ja raha hai."
    assert not is_degenerate(good)


def test_trim_degenerate_cuts_loop():
    garbage = "news: ID ID ID ID ID ID ID ID ID ID ID ID ID ID ID ID ID ID ID ID"
    out = trim_degenerate(garbage)
    assert "ID ID ID ID" not in out  # loop ke baad kat gaya
    assert "loop" in out


def test_stop_event_stops_poll_loop():
    calls = {"n": 0}

    def transport(url, payload):
        calls["n"] += 1
        return {"ok": True, "result": []}

    tg = TelegramChannel(token="x", transport=transport)
    tg._stop_event.set()
    import threading

    t = threading.Thread(target=tg.run_forever, args=(lambda c, s: "x", None), daemon=True)
    t.start()
    t.join(timeout=5)
    assert not t.is_alive()  # turant ruk gaya, poll nahi kiya
