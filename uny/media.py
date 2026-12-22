"""Video/audio media samajhna: frames nikaalo, ek montage dekho, audio bhi suno.

Telegram pe aayi video/video-note/animation aur WhatsApp pe aaya video dono
is pipeline se aate hain: ffmpeg se evenly-spaced frames nikalte hain, sab
frames ek contact-sheet me tile ho jaate hain (ek hi vision call, fast), aur
audio track ko whisper se transcribe karke jawab me jodte hain.
"""

from __future__ import annotations

import os
import subprocess
import time
from typing import Any

_FRAMES = 6


class MediaError(Exception):
    """Video/audio analysis fail."""


def _run(cmd: list[str]) -> str:
    out = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if out.returncode != 0:
        raise MediaError((out.stderr or "").strip()[-300:] or "ffmpeg fail")
    return out.stdout


def probe_duration(path: str) -> float:
    """ffprobe se video/audio ki lambai (seconds), na mile to 0.0."""
    try:
        out = _run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                    "-of", "default=noprint_wrappers=1:nokey=1", path])
        return float(out.strip())
    except Exception:  # noqa: BLE001 - probe fail ho to analysis na ruke
        return 0.0


def extract_frames(path: str, n: int = _FRAMES) -> list[str]:
    """Video ke n evenly-spaced frames /tmp me jpg ke roop me nikalo."""
    dur = probe_duration(path) or 10.0
    ts = int(time.time() * 1000)
    frames: list[str] = []
    for i in range(n):
        at = dur * (i + 0.5) / n
        out = f"/tmp/uny_vid_{ts}_{i}.jpg"
        try:
            _run(["ffmpeg", "-y", "-ss", f"{at:.2f}", "-i", path,
                  "-frames:v", "1", "-vf", "scale=640:-2", out])
            if os.path.exists(out) and os.path.getsize(out) > 0:
                frames.append(out)
        except Exception:  # noqa: BLE001 - ek frame miss ho to baaki chalate raho
            continue
    return frames


def montage(frames: list[str], dest: str) -> str:
    """Frames ko 3-column contact sheet me tile karo (ek hi vision call ke liye)."""
    from PIL import Image

    imgs = [Image.open(f).convert("RGB") for f in frames]
    w = max(im.width for im in imgs)
    h = max(im.height for im in imgs)
    cols = 3
    rows = (len(imgs) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * w, rows * h), "black")
    for idx, im in enumerate(imgs):
        sheet.paste(im, ((idx % cols) * w, (idx // cols) * h))
    sheet.save(dest, quality=80)
    return dest


def extract_audio(path: str) -> str:
    """Video ka audio track 16k mono wav me nikalo, na bane to khali string."""
    out = path.rsplit(".", 1)[0] + "_a.wav"
    try:
        _run(["ffmpeg", "-y", "-i", path, "-vn", "-ac", "1", "-ar", "16000", out])
        if os.path.exists(out) and os.path.getsize(out) > 1000:
            return out
    except Exception:  # noqa: BLE001 - audio na ho to sirf frames se kaam chalao
        pass
    return ""


def analyze_video(path: str, question: str, llm: Any) -> str:
    """Video dekho: frames + transcript, phir LLM se sawal ka jawab banao."""
    if not path or not os.path.exists(path):
        raise MediaError("video file nahi mili")
    dur = probe_duration(path)
    frames = extract_frames(path)
    vision_note = ""
    if frames:
        from .vision import describe_image

        sheet = montage(frames, path.rsplit(".", 1)[0] + "_sheet.jpg")
        q = (question or "").strip() or "Is video me kya ho raha hai?"
        prompt = (
            f"Ye ek video ke {len(frames)} frames ki grid hain (3 columns, "
            "left-to-right, top-to-bottom, time ke order me). "
            f"{q} Frames mila ke poori baat batao, har frame ka ek line.")
        vision_note = (describe_image(sheet, prompt, llm) or "").strip()
    heard = ""
    aud = extract_audio(path)
    if aud:
        try:
            from .voice import transcribe_audio

            heard = (transcribe_audio(aud) or "").strip()
        except Exception:  # noqa: BLE001 - transcript optional hai
            heard = ""
    parts = [f"Video: {os.path.basename(path)} ({dur:.1f}s)"]
    if vision_note:
        parts.append("Frames: " + vision_note)
    if heard:
        parts.append("Audio transcript: " + heard[:2000])
    if not vision_note and not heard:
        parts.append("frames ya audio nahi nikal paaye, file kharab lag rahi hai")
    context = "\n".join(parts)
    q = (question or "").strip() or "is video me kya ho raha hai? short me batao"
    try:
        answer = (llm.chat([
            {"role": "system", "content":
                "Tum video analysis ka jawab dete ho: frames aur transcript "
                "ke aad par user ke sawal ka seedha, short Hinglish jawab do."},
            {"role": "user", "content": f"{context}\n\nUser ka sawal: {q}\nJawab:"},
        ], max_tokens=400) or "").strip()
        return answer or context
    except Exception:  # noqa: BLE001 - LLM fail to raw analysis hi bhejo
        return context


def analyze_audio(path: str, llm: Any) -> str:
    """Audio file ka transcript + lambai; llm se short jawab."""
    if not path or not os.path.exists(path):
        raise MediaError("audio file nahi mili")
    dur = probe_duration(path)
    heard = ""
    try:
        from .voice import transcribe_audio

        heard = (transcribe_audio(path) or "").strip()
    except Exception:  # noqa: BLE001
        heard = ""
    base = f"Audio: {os.path.basename(path)} ({dur:.1f}s)"
    if not heard:
        return base + " (peechhe ki awaaz samajh nahi aayi)"
    q = "ye audio kya kehraha hai? short me batao"
    try:
        answer = (llm.chat([
            {"role": "user", "content":
                f"{base}\nTranscript: {heard[:3000]}\n\nSawal: {q}\nJawab:"},
        ], max_tokens=300) or "").strip()
        return answer or f"{base}\nTranscript: {heard[:3000]}"
    except Exception:  # noqa: BLE001
        return f"{base}\nTranscript: {heard[:3000]}"
