from uny.llm import LLMClient, LLMError


def _transport(codes):
    calls = {"n": 0}

    def t(url, payload):
        calls["n"] += 1
        code = codes[min(calls["n"] - 1, len(codes) - 1)]
        if code != 200:
            raise LLMError(f"llm http {code}: boom")
        return {"choices": [{"message": {"content": f"ok{calls['n']}"}}]}

    return t, calls


def test_rotates_on_429():
    t, calls = _transport([429, 200])
    c = LLMClient(api_key="k1", api_keys=["k2"], transport=t)
    assert c.chat([{"role": "user", "content": "hi"}]) == "ok2"
    assert calls["n"] == 2


def test_rotates_on_bad_key():
    t, calls = _transport([401, 401, 200])
    c = LLMClient(api_key="k1", api_keys=["k2", "k3"], transport=t)
    assert c.chat([{"role": "user", "content": "hi"}]) == "ok3"


def test_raises_after_all_keys_fail():
    t, calls = _transport([401])
    c = LLMClient(api_key="k1", api_keys=["k2"], transport=t)
    try:
        c.chat([{"role": "user", "content": "hi"}])
        raise AssertionError("should have raised")
    except LLMError as exc:
        assert "401" in str(exc)
    assert calls["n"] == 2


def test_add_key_dedupe_and_persist_shape():
    c = LLMClient(api_key="k1")
    assert c.add_key("k1") is False
    assert c.add_key("k2") is True
    assert c.api_keys == ["k1", "k2"] and c.api_key == "k2"
