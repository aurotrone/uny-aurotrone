"""Round 33: sandbox, vault/egress, nodes, deploy, channels, vedit, skill."""
import os
import shutil

import pytest

from uny.extras import (channels_action, deploy_action, egress_action,
                        node_action, sandbox_action, skill_action,
                        vedit_action, vault_action)


def test_sandbox_runs_python():
    out = sandbox_action("run print('sandbox-chal-gaya')")
    assert "sandbox-chal-gaya" in out and "pass ✅" in out


def test_sandbox_lang_prefix():
    out = sandbox_action("run bash: echo namaste-sandbox")
    assert "namaste-sandbox" in out and "pass ✅" in out


def test_sandbox_blocks_network():
    code = ("import urllib.request\n"
            "urllib.request.urlopen('http://example.com', timeout=5)\n"
            "print('NET-CHALA')")
    out = sandbox_action("run " + code)
    assert "NET-CHALA" not in out or "fail" in out


def test_lint_catches_syntax_error(tmp_path):
    bad = tmp_path / "bad.py"
    bad.write_text("def f(:\n  pass\n")
    out = sandbox_action(f"lint {bad}")
    assert "issues" in out
    good = tmp_path / "g.py"
    good.write_text("x = 1\n")
    assert sandbox_action(f"lint {good}").startswith("lint clean")


def test_repomap_lists_symbols(tmp_path):
    (tmp_path / "mod.py").write_text(
        "def hello():\n    pass\n\nclass Thing:\n    pass\n")
    out = sandbox_action(f"map {tmp_path}")
    assert "mod.py" in out and "hello()" in out and "Thing()" in out


def test_vault_encrypts_at_rest(tmp_path):
    path = str(tmp_path / "v.json")
    assert "save ho gaya" in vault_action(path, "set api_key super-secret-123")
    raw = open(path).read()
    assert "super-secret-123" not in raw
    assert vault_action(path, "get api_key") == "super-secret-123"
    assert "api_key" in vault_action(path, "list")
    vault_action(path, "del api_key")
    assert "nahi hai" in vault_action(path, "get api_key")


def test_egress_guard(tmp_path):
    path = str(tmp_path / "e.json")
    assert "added" in egress_action(path, "allow api.github.com")
    assert "ON" in egress_action(path, "on")
    assert "api.github.com" in egress_action(path, "status")
    from uny.vault import EgressGuard
    eg = EgressGuard(path)
    eg.enforce(True)
    assert eg.is_allowed("https://api.github.com/x")
    assert eg.is_allowed("sub.api.github.com")  # subdomain bhi allow
    assert not eg.is_allowed("raw.github.com")  # sibling domain allow nahi
    assert not eg.is_allowed("evil.example.com")
    eg.enforce(False)
    assert eg.is_allowed("evil.example.com")  # off par sab allowed


def test_nodes_pairing(tmp_path):
    path = str(tmp_path / "n.json")
    out = node_action(path, "pair laptop")
    code = out.split("pair code: ")[1].split(" ")[0]
    conf = node_action(path, f"confirm {code}")
    assert "paired" in conf
    node_id = conf.split("id ")[1].split(",")[0]
    assert node_id in node_action(path, "list")
    from uny.nodes import NodeHost
    nh = NodeHost(path)
    token = nh._read()["nodes"][node_id]["token"]
    assert nh.heartbeat(node_id, token) is True
    assert nh.heartbeat(node_id, "wrong") is False
    assert "hata diya" in node_action(path, f"remove {node_id}")


def test_deploy_queue(tmp_path):
    path = str(tmp_path / "d.json")
    assert "queue me" in deploy_action(path, "queue gpu python3 train.py",
                                       lambda c, t=60: "trained")
    assert "gpu" in deploy_action(path, "list")
    out = deploy_action(path, "tick", lambda c, t=60: "trained-ok")
    assert "done" in out and "trained-ok" in out
    assert "target samajh" in deploy_action(path, "queue mars ls", lambda c, t=60: "")
    deploy_action(path, "queue gpu badjob", lambda c, t=60: "")

    def boom(cmd, timeout=60):
        raise RuntimeError("crash")

    deploy_action(path, "tick", boom)   # pehli fail -> wapas queue me
    out2 = deploy_action(path, "tick", boom)  # doosri fail -> failed
    assert "failed" in out2


def test_channels_unconfigured(tmp_path, monkeypatch):
    for k in ("SLACK_WEBHOOK_URL", "DISCORD_WEBHOOK_URL", "SMTP_HOST",
              "SMTP_USER", "SMTP_PASS", "NOTION_TOKEN", "NOTION_PAGE_ID"):
        monkeypatch.delenv(k, raising=False)
    assert "config nahi" in channels_action("slack hello")
    assert "config nahi" in channels_action("discord hello")
    assert "config nahi" in channels_action("notion hello")
    assert "config nahi" in channels_action("mail a@b.c | s | b")
    assert "notion" in channels_action("status")


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg nahi hai")
def test_vedit_make_and_cut(tmp_path):
    from PIL import Image
    imgs = []
    for i in range(2):
        p = tmp_path / f"i{i}.png"
        Image.new("RGB", (64, 64), (i * 100, 100, 100)).save(p)
        imgs.append(str(p))
    out = str(tmp_path / "made.mp4")
    res = vedit_action(f"make {out} {imgs[0]} {imgs[1]}")
    assert "ban gaya" in res and os.path.isfile(out)
    cut = str(tmp_path / "cut.mp4")
    res2 = vedit_action(f"cut {out} 0 1 {cut}")
    assert "cut ho gaya" in res2 and os.path.isfile(cut)


def test_skill_action(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    out = skill_action("greet: user ko hamesha 'namaste' se greet karo")
    assert "save ho gayi" in out
    body = open(os.path.join(str(tmp_path), ".uny/skills/greet.md")).read()
    assert "namaste" in body


def test_handler_new_actions_smoke(tmp_path, monkeypatch):
    monkeypatch.setenv("UNY_STATE", str(tmp_path))
    from uny.llm import LLMClient
    from uny.runner import build_agent, make_handler

    # auto-extract band: wo alag LLM call khata hai aur scripted flow todta hai
    import time as _time
    import uny.runner as _runner_mod
    _runner_mod._EXTRACT_TS[55] = _time.time()
    replies = iter([
        "UNY_VAULT: set db_pass hunter2",
        "vault me save ho gaya bata diya",
        "UNY_GOALS: status dikhao",
        "abhi koi goal nahi chal raha",
        "UNY_NODE: pair laptop",
        "pair code bata diya",
        "UNY_EGRESS: allow api.github.com",
        "allowlist me daal diya",
    ])

    def transport(url, payload):
        return {"choices": [{"message": {"content": next(replies)}}]}

    llm = LLMClient(api_key="k", transport=transport)
    agent = build_agent(str(tmp_path))
    handler = make_handler(agent, llm)
    import json
    handler(55, "db pass save karo")
    vault_raw = open(os.path.join(str(tmp_path), "uny_vault.json")).read()
    assert "db_pass" in vault_raw and "hunter2" not in vault_raw
    r2 = handler(55, "goals?")
    assert r2 == "abhi koi goal nahi chal raha"
    handler(55, "laptop pair karo")
    nodes_raw = open(os.path.join(str(tmp_path), "uny_nodes.json")).read()
    assert "laptop" in nodes_raw
    handler(55, "github api allow karo")
    egress_raw = open(os.path.join(str(tmp_path), "uny_egress.json")).read()
    assert "api.github.com" in egress_raw
