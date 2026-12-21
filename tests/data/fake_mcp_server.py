"""Fake MCP stdio server for tests: initialize, tools/list, tools/call echo."""
import json
import sys

for line in sys.stdin:
    try:
        msg = json.loads(line)
    except ValueError:
        continue
    rid = msg.get("id")
    method = msg.get("method")
    if rid is None:
        continue
    if method == "initialize":
        out = {"jsonrpc": "2.0", "id": rid, "result": {
            "protocolVersion": "2024-11-05",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "fake", "version": "0.1"}}}
    elif method == "tools/list":
        out = {"jsonrpc": "2.0", "id": rid, "result": {"tools": [
            {"name": "echo", "description": "wapas bol deta hai",
             "inputSchema": {"type": "object",
                             "properties": {"text": {"type": "string"}}}}]}}
    elif method == "tools/call":
        text = (msg.get("params", {}).get("arguments") or {}).get("text", "")
        out = {"jsonrpc": "2.0", "id": rid, "result": {
            "content": [{"type": "text", "text": "echo: " + text}]}}
    else:
        out = {"jsonrpc": "2.0", "id": rid, "error": {"code": -32601,
                                                      "message": "unknown"}}
    sys.stdout.write(json.dumps(out) + "\n")
    sys.stdout.flush()
