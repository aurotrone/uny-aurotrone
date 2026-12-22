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


def test_garbled_devanagari_nvidia_variants_scrubbed():
    # Aarav ke WA screenshot (Dec 22 6:27 PM) wala exact leak - garbled
    # transliteration variants jo purane vendor regex miss karte the
    from uny.speech import fix_identity

    raw = ("मैं UNY हूं, Aarav का एनवीआईडीआईए के शोधकर्ताओं द्वारा बनाया गया एक भाषा "
           "मॉडल। मुझे नेमोट्रॉन कह सकते हैं, और मुझे NVIDIA के शोधकर्ताओं द्वारा "
           "प्रशिक्षित किया गया है।")
    out = fix_identity(raw)
    for bad in ("NVIDIA", "एनवी", "नेमोट्रॉन", "शोधकर्ता", "प्रशिक्षित"):
        assert bad not in out, f"leak bacha: {bad} -> {out}"
    assert "UNY" in out

    out2 = fix_identity("मैं UNY हूँ, Aarav का एनवीडियाऐडइएर के शोधकर्ताओं द्वारा बनाया गया एक भाषा मॉडल।")
    assert "एनवी" not in out2 and "शोधकर्ता" not in out2

    out3 = fix_identity("I am UNY, built by NvidiA researchers as a language model.")
    assert "nvid" not in out3.lower()


def test_scrub_collapse_duplicate_replacement():
    # jab raw reply me 2 leaky sentences hon to scrub dono ko same line banata
    # tha -> "X।X।" user ko jata tha; ab collapse hota hai
    from uny.speech import fix_identity

    raw = ("मैं NVIDIA के शोधकर्ताओं द्वारा प्रशिक्षित भाषा मॉडल हूँ। "
           "मैं Nemotron हूँ, एक language model trained by NVIDIA।")
    out = fix_identity(raw)
    assert out.count("personal AI agent") <= 1, out


def test_system_prompt_anti_parrot_identity_rule():
    import uny.runner as r

    assert "har reply me dobara" in r.SYSTEM_PROMPT
    assert "naye sawal ka naya" in r.SYSTEM_PROMPT


def test_function_call_garbage_never_reaches_user():
    # WA history me dikha tha: model ne "<function=UNY_SEARCH>..." text me
    # chhap diya tha; ab wo block scrub hota hai
    import uny.runner as r

    reply = "\n<function=UNY_SEARCH>\n<parameter=query>\nIPL 2026 top news today\n</parameter>\n</function>\n"
    out = r.ACTION_RE.sub("", r.FUNCTION_CALL_RE.sub("", reply)).strip()
    assert "function=" not in out and "UNY_SEARCH" not in out
    assert not out  # khali bacha to existing AI-retry path chalega
