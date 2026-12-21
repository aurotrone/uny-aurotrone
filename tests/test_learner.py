"""Round 10: chat se direct install / video learn / custom instructions."""
import os

from uny.learner import (classify_source, install_from_source, parse_vtt,
                         plugins_dir, skills_dir)
from uny.plugins import load_plugins
from uny.runner import build_agent, make_handler

PLUGIN = '''
def register():
    return {"actions": {"UNY_TESTP": lambda arg, chat_id: f"testp: {arg}"},
            "help": {"UNY_TESTP": "test plugin"}}
'''
SKILL = "# Test skill\nPehli line hi description hai.\n"


def test_classify_source():
    assert classify_source("https://github.com/x/y") == "repo"
    assert classify_source("https://github.com/x/y.git") == "repo"
    assert classify_source("https://raw.githubusercontent.com/x/y/main/p.py") == "plugin"
    assert classify_source("https://example.com/skill.md") == "skill"
    assert classify_source("https://example.com/page") == "page"
    assert classify_source("/tmp/nahi_hai_ye") == "unknown"
    assert classify_source("") == "unknown"


def test_install_local_plugin_and_skill(tmp_path, monkeypatch):
    pdir = tmp_path / "plugs"; pdir.mkdir()
    sdir = tmp_path / "skills"; sdir.mkdir()
    monkeypatch.setenv("UNY_PLUGINS", str(pdir))
    monkeypatch.setenv("UNY_SKILLS", str(sdir))
    psrc = tmp_path / "myplug.py"; psrc.write_text(PLUGIN)
    ssrc = tmp_path / "myskill.md"; ssrc.write_text(SKILL)
    out1 = install_from_source(str(psrc))
    out2 = install_from_source(str(ssrc))
    assert "install ho gaya" in out1 and "UNY_TESTP" in out1
    assert "install ho gayi" in out2
    assert "UNY_TESTP" in load_plugins(str(pdir))
    assert (sdir / "myskill.md").read_text().startswith("# Test skill")


def test_install_local_repo_autoinstalls(tmp_path, monkeypatch):
    import subprocess
    monkeypatch.setenv("UNY_PLUGINS", str(tmp_path / "plugs"))
    monkeypatch.setenv("UNY_SKILLS", str(tmp_path / "skills"))
    monkeypatch.setenv("UNY_REPOS", str(tmp_path / "repos"))
    repo = tmp_path / "coolrepo"; repo.mkdir()
    (repo / "plug.py").write_text(PLUGIN)
    (repo / "tools").mkdir()
    (repo / "tools" / "helper.md").write_text(SKILL)
    subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
    subprocess.run(["git", "add", "-A"], cwd=repo, check=True)
    subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t",
                    "commit", "-qm", "init"], cwd=repo, check=True)
    out = install_from_source(str(repo))
    assert "Auto-installed" in out and "plug.py" in out
    assert "UNY_TESTP" in load_plugins(str(tmp_path / "plugs"))


def test_install_rejects_non_plugin_py(tmp_path, monkeypatch):
    monkeypatch.setenv("UNY_PLUGINS", str(tmp_path / "plugs"))
    bad = tmp_path / "notplugin.py"
    bad.write_text("print('hello')\n")
    try:
        install_from_source(str(bad))
        assert False, "reject hona chahiye tha"
    except Exception as exc:
        assert "register" in str(exc)


def test_parse_vtt_dedups_and_strips():
    vtt = ("WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\n<b>Namaste</b> dosto\n\n"
           "2\n00:00:03.000 --> 00:00:05.000\nNamaste dosto\n\n"
           "3\n00:00:05.000 --> 00:00:07.000\naaj hum banayenge\n")
    out = parse_vtt(vtt)
    assert out.count("Namaste dosto") == 1
    assert "<b>" not in out
    assert "aaj hum banayenge" in out


def test_instruct_action_saves_and_loads(tmp_path, monkeypatch):
    monkeypatch.setenv("UNY_STATE", str(tmp_path / "state"))
    ipath = tmp_path / "instructions.md"
    monkeypatch.setenv("UNY_INSTRUCTIONS", str(ipath))

    class ActLLM:
        def __init__(self): self.rounds = 0
        def chat(self, context, max_tokens=512):
            self.rounds += 1
            if self.rounds == 1:
                return [c for c in context if c["role"] == "user"][-1]["content"]
            return context[-1]["content"]

    agent = build_agent(str(tmp_path))
    monkeypatch.setattr(agent.memory, "recall", lambda *a, **k: [])
    handler = make_handler(agent, ActLLM())
    out = handler(7581137308, "UNY_INSTRUCT: hamesha Hinglish me jawab do")
    assert "save ho gayi" in out
    assert "- hamesha Hinglish me jawab do" in ipath.read_text()

    class CapLLM:
        def __init__(self): self.context = None
        def chat(self, context, max_tokens=512):
            self.context = context
            return "theek hai"
    agent2 = build_agent(str(tmp_path))
    monkeypatch.setattr(agent2.memory, "recall", lambda *a, **k: [])
    cap = CapLLM()
    make_handler(agent2, cap)(7581137308, "hi")
    joined = " ".join(c["content"] for c in cap.context)
    assert "custom instructions" in joined and "Hinglish me jawab" in joined
