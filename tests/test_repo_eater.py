"""Round 9: repo eater clones/reads a repo and builds an absorb plan."""
import subprocess

from uny.repo_eater import absorb_repo, format_repo_report


def _mini_repo(tmp_path):
    repo = tmp_path / "minirepo"
    repo.mkdir()
    (repo / "README.md").write_text("# MiniRepo\nEk chhota agent demo.\n")
    (repo / "agent.py").write_text("import playwright\n# uses headless chromium\n")
    (repo / "memory.py").write_text("class Memory:\n    def recall(self, q):\n        return []\n")
    (repo / "package.json").write_text('{"name": "minirepo", "scripts": {"start": "node index.js"}}')
    subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
    subprocess.run(["git", "add", "-A"], cwd=repo, check=True)
    subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t",
                    "commit", "-qm", "init"], cwd=repo, check=True)
    return repo


def test_absorb_local_repo(tmp_path):
    repo = _mini_repo(tmp_path)
    d = absorb_repo(str(repo), workroot=str(tmp_path))
    assert d["name"] == "minirepo"
    assert d["file_count"] >= 4
    assert d["languages"]["python"] == 2
    assert "browser" in d["signals"]
    assert d["manifests"]["package.json"].startswith('{"name": "minirepo"')
    assert "MiniRepo" in d["readme"]


def test_absorb_missing_path(tmp_path):
    try:
        absorb_repo(str(tmp_path / "nahi"))
        assert False
    except RuntimeError as exc:
        assert "nahi mila" in str(exc)


def test_format_report(tmp_path):
    repo = _mini_repo(tmp_path)
    report = format_repo_report(absorb_repo(str(repo), workroot=str(tmp_path)))
    assert f"-> {repo}" in report
    assert "Agent-signals" in report
    assert "Absorption plan" in report
