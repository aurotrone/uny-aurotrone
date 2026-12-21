"""Round 8: MCP stdio client against a fake local server."""
import json
import os
import pathlib

import pytest

from uny.mcp import MCPError, load_config, mcp_call, mcp_list

HERE = pathlib.Path(__file__).parent


@pytest.fixture()
def mcp_env(tmp_path, monkeypatch):
    cfg = {"servers": {"t1": {"command": ["python3",
                                          str(HERE / "data" / "fake_mcp_server.py")]}}}
    path = tmp_path / "mcp.json"
    path.write_text(json.dumps(cfg))
    monkeypatch.setenv("UNY_MCP_CONFIG", str(path))
    return path


def test_load_config(mcp_env):
    cfg = load_config()
    assert "t1" in cfg and cfg["t1"]["command"][0] == "python3"


def test_mcp_lists_tools(mcp_env):
    out = mcp_list()
    assert "t1:" in out and "echo" in out


def test_mcp_calls_tool(mcp_env):
    out = mcp_call("t1", "echo", {"text": "namaste uny"})
    assert out == "echo: namaste uny"


def test_mcp_unknown_server(mcp_env):
    with pytest.raises(MCPError):
        mcp_call("nahi_hai", "echo", {})


def test_mcp_list_no_config(tmp_path, monkeypatch):
    monkeypatch.setenv("UNY_MCP_CONFIG", str(tmp_path / "none.json"))
    out = mcp_list()
    assert "koi MCP server" in out
