"""Speech helpers: voice-out detection, identity guard, TTS text cleanup.

Runner (WhatsApp) aur Telegram channel dono ye use karte hain, taaki bot
voice mangne par voice hi de aur kabhi user ban ke baat na kare.
"""

from __future__ import annotations

import re

_VOICE_ASK_RE = re.compile(
    r"voice[\s-]*(?:me|msg|message|note|ma|mein)|awaaz[\s-]*me|audio[\s-]*me|"
    r"bol[\s-]*(?:kar|ke|kr)|awaz[\s-]*me", re.IGNORECASE)

_IDENTITY_FIXES = [
    (re.compile(r"\bmain\s+aarav\s+(hoon|hu|hai)\b", re.IGNORECASE), "main UNY hoon"),
    (re.compile(r"\bi\s+am\s+aarav\b", re.IGNORECASE), "I am UNY"),
    (re.compile(r"\bmai\s+aarav\s+(hoon|hu)\b", re.IGNORECASE), "main UNY hoon"),
    (re.compile(r"मुझे\s+नेमोट्रॉन", re.UNICODE), "मुझे UNY"),
    (re.compile(r"\bमैं\s+नेमोट्रॉन", re.UNICODE), "मैं UNY"),
    (re.compile(r"\bi\s+am\s+nemotron\b", re.IGNORECASE), "I am UNY"),
    (re.compile(r"\bmy\s+name\s+is\s+nemotron\b", re.IGNORECASE), "my name is UNY"),
    (re.compile(r"\bmain\s+nemotron\b", re.IGNORECASE), "main UNY"),
    # model apni training identity leak karta hai ("jise NVIDIA ke shodhkartaaon
    # dvara prashikshit kiya gaya hai" / "trained by NVIDIA") - clause rewire
    (re.compile(r"एक\s+भाषा\s*model\s+जिसे\s+[^,।.\n]*?किया\s+गया\s*है", re.UNICODE),
     "Aarav ka personal AI agent"),
    (re.compile(
        r"जिसे\s+(?:NVIDIA|एनवीडिया|नेमोट्रॉन|Google|OpenAI|Meta)\S*\s+के?\s*"
        r"शोधकर्ताओं?\s+द्वारा\s+प्रशिक्षित\s+किया\s+गया\s*है?", re.UNICODE),
     "Aarav ke apne server pe chalta hoon"),
    (re.compile(r"\b(?:a|an)\s+language\s+model\s+(?:trained|developed|created|built)\s+by\s+\S+",
                re.IGNORECASE), "Aarav's personal AI agent"),
    (re.compile(r"\b(?:trained|developed|created|built)\s+by\s+(?:NVIDIA|OpenAI|Anthropic|Google|Meta)\b",
                re.IGNORECASE), "made by Aarav"),
    (re.compile(r"\b(?:NVIDIA|एनवीडिया|नेमोट्रॉन|OpenAI|Anthropic|Google|Meta)\s+"
                r"(?:ne|ने)\s+(?:train|प्रशिक्षित)\s*(?:kiya|किया)(?:\s+h(?:ai|u))?", re.UNICODE),
     "Aarav ne banaya hai"),
]

_MD_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")
_MD_STRIP = re.compile(r"[*_#`]")


def wants_voice(text: str) -> bool:
    """User ne text me voice reply maanga? ('voice me baat kro' jaisa)."""
    return bool(_VOICE_ASK_RE.search(text or ""))


def fix_identity(text: str) -> str:
    """Bot kabhi Aarav ban ke baat na kare: naam ki galti UNY me badlo."""
    out = text or ""
    for rx, repl in _IDENTITY_FIXES:
        out = rx.sub(repl, out)
    return out


def speech_text(text: str) -> str:
    """TTS ke liye markdown hatao."""
    out = _MD_LINK.sub(lambda m: m.group(1), text or "")
    return re.sub(r"\s+", " ", _MD_STRIP.sub(" ", out)).strip()


def cap_speech(text: str, cap: int = 700) -> tuple[str, str]:
    """Voice ke liye reply kaato: boli jaane wali hissa chhota rakho, baaki text me.

    Lambi list/table/report voice me padhna bekaar hai aur TTS ka time kha jaata
    hai; pehla ~cap char (sentence boundary pe) hi bola jaata hai, baaki ka text
    message jaata hai.
    """
    flat = speech_text(text)
    if len(flat) <= cap:
        return text, ""
    cut = flat[:cap]
    best = -1
    for sep in (". ", "! ", "? ", "\n", "| "):
        idx = cut.rfind(sep)
        if idx > cap * 0.5 and idx > best:
            best = idx
    if best > 0:
        cut = flat[: best + 2]
    return cut, flat[len(cut):].strip()
