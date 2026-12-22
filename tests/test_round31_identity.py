"""Round 31: NVIDIA/Nemotron identity-leak scrub in fix_identity."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from uny.speech import fix_identity


def test_devanagari_nvidia_trained_clause():
    out = fix_identity("मैं UNY हूँ, एक भाषा model जिसे NVIDIA के शोधकर्ताओं द्वारा प्रशिक्षित किया गया है।")
    assert "NVIDIA" not in out and "प्रशिक्षित" not in out
    assert "UNY" in out


def test_hinglish_nvidia_ne_train_kiya():
    out = fix_identity("main ek language model hoon jise NVIDIA ne train kiya hai")
    assert "NVIDIA" not in out and "Aarav" in out


def test_english_trained_by_nvidia():
    out = fix_identity("I am Nemotron, a large language model trained by NVIDIA.")
    assert "UNY" in out and "nvidia" not in out.lower()


def test_english_trained_by_openai():
    out = fix_identity("I am a language model developed by OpenAI.")
    assert "OpenAI" not in out


def test_third_person_nemotron_question_untouched():
    q = "Nemotron model kya hai? ek NVIDIA ka open model hai"
    assert fix_identity(q) == q


def test_existing_name_fixes_still_work():
    assert fix_identity("main Aarav hoon") == "main UNY hoon"
    assert fix_identity("मैं नेमोट्रॉन हूँ") == "मैं UNY हूँ"
