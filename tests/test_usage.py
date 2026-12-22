"""Round 18: token/usage tracking (UsageTracker)."""
from uny.usage import UsageTracker


def test_record_and_report(tmp_path=""):
    import os
    path = os.path.join("/tmp", "uny_usage_test.json")
    try:
        os.remove(path)
    except OSError:
        pass
    t = UsageTracker(path)
    t.record(100, 40)
    t.record(50, 10)
    out = t.report()
    assert "150" in out and "50" in out       # prompt tokens today + total
    assert "3 calls" not in out               # only two calls made
    assert "2 calls" in out

    t2 = UsageTracker(path)                   # reload keeps the counts
    assert t2._data["total"]["calls"] == 2


def test_bad_values_clamped():
    import os
    path = "/tmp/uny_usage_clamp.json"
    try:
        os.remove(path)
    except OSError:
        pass
    t = UsageTracker(path)
    t.record(-5, None if False else 10)       # negative prompt clamps to 0
    assert t._data["total"]["prompt_tokens"] == 0
    assert t._data["total"]["completion_tokens"] == 10


def test_report_shape():
    import os
    path = "/tmp/uny_usage_shape.json"
    try:
        os.remove(path)
    except OSError:
        pass
    t = UsageTracker(path)
    t.record(12, 8)
    lines = t.report().splitlines()
    assert len(lines) == 3
    assert "aaj" in lines[0] and "kul" in lines[1] and "total tokens" in lines[2]
