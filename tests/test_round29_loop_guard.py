"""Round 29: continuous string-loop guard + history poison filter + Nemotron identity."""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from uny.chat_history import ChatHistory
from uny.llm import is_degenerate, trim_degenerate
from uny.speech import fix_identity

LOOP_TEXT = "नमस्ते! मुझे UNY कह सकते हैं और इनवीआईडीआईडीआईडीआईडीआईडीआईडीआईडीआईडीआईडीआईडी"
LATIN_LOOP = "Sure! Here is the answer IDIDIDIDIDIDIDIDIDIDIDID"


def test_continuous_devanagari_loop_is_degenerate():
    assert is_degenerate(LOOP_TEXT)


def test_continuous_latin_loop_is_degenerate():
    assert is_degenerate(LATIN_LOOP)


def test_clean_hinglish_not_degenerate():
    assert not is_degenerate("aaj mausam achha hai bhai, barish ke chances hain shaam ko")


def test_laughter_not_degenerate():
    assert not is_degenerate("sahi baat hai hahahaha chal theek hai")


def test_trim_cuts_at_loop_start():
    out = trim_degenerate(LOOP_TEXT)
    assert "आईडीआईडीआईडी" not in out
    assert "नमस्ते" in out


def test_trim_empty_loop_gives_note():
    out = trim_degenerate("IDIDIDIDIDIDIDIDIDIDIDID")
    assert out == "(jawab loop me fas gaya tha, dobara poochh lo)"


def test_fix_identity_nemotron_self_claims():
    assert "UNY" in fix_identity("मुझे नेमोट्रॉन कह सकते हैं")
    assert "Nemotron" not in fix_identity("I am Nemotron, your assistant")
    assert "main UNY" in fix_identity("main nemotron hu")


def test_fix_identity_keeps_third_party_mentions():
    text = "nemotron model nvidia ka open model hai"
    assert fix_identity(text) == text


def _mk_hist():
    fd, path = tempfile.mkstemp(suffix=".json")
    os.close(fd)
    os.unlink(path)
    return ChatHistory(path)


def test_history_add_trims_poisoned_reply():
    h = _mk_hist()
    h.add(1, "hey", LOOP_TEXT)
    entry = h._load()["1"][0]
    assert "आईडीआईडीआईडी" not in entry["a"]


def test_history_recent_skips_poisoned_entries():
    h = _mk_hist()
    h.add(1, "hello", LOOP_TEXT)
    h.add(1, "kya haal", "sab badhiya bhai")
    turns = h.recent(1)
    roles = [t["content"] for t in turns]
    assert any("sab badhiya bhai" in c for c in roles)
    assert not any("आईडीआईडीआईडी" in c for c in roles)
