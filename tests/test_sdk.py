"""Round 21: plugin SDK contract (PluginContext + new-style register)."""
import os
from uny.sdk import PluginContext, SDK_VERSION
from uny.plugins import load_plugins


def test_context_run_read_write():
    ctx = PluginContext(state_dir="/tmp")
    out = ctx.run("echo hello-sdk")
    assert "hello-sdk" in out
    msg = ctx.write("/tmp/uny_sdk_test.txt", "body-123")
    assert "ban gayi" in msg
    assert ctx.read("/tmp/uny_sdk_test.txt") == "body-123"
    assert "read fail" in ctx.read("/tmp/uny_sdk_missing.txt")


def test_context_remember_and_audit_nullsafe():
    ctx = PluginContext(agent=None, plugin_name="t")
    assert ctx.remember("x") is False       # agent None -> False, no crash
    ctx.audit("e", {"a": 1})                # no crash
    assert ctx.sdk_version == SDK_VERSION


def test_new_style_register_gets_ctx():
    path = "/tmp/uny_plugins_sdk"
    os.makedirs(path, exist_ok=True)
    with open(os.path.join(path, "sdkplug.py"), "w") as fh:
        fh.write('''
import inspect
def register(ctx):
    def act(arg, chat_id):
        return f"ctx={type(ctx).__name__} ver={ctx.sdk_version} arg={arg}"
    return {"actions": {"UNY_SDKACT": act}, "help": {"UNY_SDKACT": "sdk test"}}
''')
    plugins = load_plugins(path, ctx=PluginContext(state_dir="/tmp"))
    assert "UNY_SDKACT" in plugins
    fn = plugins["UNY_SDKACT"]["actions"]["UNY_SDKACT"]
    assert fn("yo", 1) == "ctx=PluginContext ver=1 arg=yo"


def test_old_style_register_still_works():
    path = "/tmp/uny_plugins_old"
    os.makedirs(path, exist_ok=True)
    with open(os.path.join(path, "oldplug.py"), "w") as fh:
        fh.write('''
def register():
    def act(arg, chat_id):
        return "old-style " + (arg or "")
    return {"actions": {"UNY_OLDACT": act}}
''')
    plugins = load_plugins(path, ctx=PluginContext(state_dir="/tmp"))
    assert plugins["UNY_OLDACT"]["actions"]["UNY_OLDACT"]("x", 1) == "old-style x"


def test_broken_plugin_skipped():
    path = "/tmp/uny_plugins_broken"
    os.makedirs(path, exist_ok=True)
    with open(os.path.join(path, "bad.py"), "w") as fh:
        fh.write("raise RuntimeError('kharab')\n")
    plugins = load_plugins(path, ctx=PluginContext(state_dir="/tmp"))
    assert plugins == {}
