"""Round 7: plugin loader + owner-gated plugin dispatch."""
import os

from uny.plugins import load_plugins
from uny.runner import build_agent, make_handler

PLUGIN_SRC = '''
def register():
    return {
        "actions": {"UNY_ECHO": lambda arg, chat_id: f"echo: {arg}"},
        "help": {"UNY_ECHO": "jo bola wapas bolta hai"},
    }
'''


def test_load_plugins_valid_and_broken(tmp_path):
    good = tmp_path / "echo_plugin.py"
    good.write_text(PLUGIN_SRC)
    bad = tmp_path / "broken.py"
    bad.write_text("def register():\n    return 1 / 0\n")
    underscore = tmp_path / "_hidden.py"
    underscore.write_text(PLUGIN_SRC)
    notpy = tmp_path / "readme.txt"
    notpy.write_text("nope")
    plugins = load_plugins(str(tmp_path))
    assert "UNY_ECHO" in plugins
    assert callable(plugins["UNY_ECHO"]["actions"]["UNY_ECHO"])


def test_load_plugins_empty_dir(tmp_path):
    assert load_plugins(str(tmp_path / "nahi_hai")) == {}


def test_handler_runs_plugin_action(tmp_path, monkeypatch):
    pdir = tmp_path / "plugs"
    pdir.mkdir()
    (pdir / "echo_plugin.py").write_text(PLUGIN_SRC)
    monkeypatch.setenv("UNY_PLUGINS", str(pdir))
    monkeypatch.delenv("UNY_OWNERS", raising=False)
    monkeypatch.setenv("UNY_STATE", str(tmp_path / "state"))
    handler = make_handler(build_agent(str(tmp_path)), _ReplyLLM("ho gaya"))
    out = handler(55, "UNY_ECHO: namaste duniya")
    assert "echo: namaste duniya" in out


def test_plugin_blocked_for_non_owner(tmp_path, monkeypatch):
    pdir = tmp_path / "plugs"
    pdir.mkdir()
    (pdir / "echo_plugin.py").write_text(PLUGIN_SRC)
    monkeypatch.setenv("UNY_PLUGINS", str(pdir))
    monkeypatch.setenv("UNY_OWNERS", "7581137308")
    monkeypatch.setenv("UNY_STATE", str(tmp_path / "state"))
    handler = make_handler(build_agent(str(tmp_path)), _ReplyLLM("ho gaya"))
    out = handler(999, "UNY_ECHO: hi")
    assert "owner" in out


class _ReplyLLM:
    """Round 1: user ke action line ko wapas emit karo; round 2+: final reply."""

    def __init__(self, reply):
        self.reply = reply
        self.rounds = 0

    def chat(self, context, max_tokens=512):
        self.rounds += 1
        if self.rounds == 1:
            last_user = [c for c in context if c["role"] == "user"][-1]
            return last_user["content"]
        # round 2+: action ka result hi final jawab bana do (test ke liye)
        return context[-1]["content"] if context else self.reply
