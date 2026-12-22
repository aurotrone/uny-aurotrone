"""Round 17: multi-provider LLM rotation with per-provider cooldown."""
from uny.llm import LLMClient, LLMError, Provider, providers_from_config, save_providers


def _ok_transport(body):
    def transport(url, payload):
        return body
    return transport


def _fail_transport(code=503):
    def transport(url, payload):
        raise LLMError(f"llm http {code}: down")
    return transport


def test_provider_fallthrough_on_dead_endpoint():
    dead = Provider("https://dead.example/v1", "m1", ["k1"], name="dead")
    live = Provider("https://live.example/v1", "m2", ["k2"], name="live")

    def transport(url, payload):
        if "dead.example" in url:  # first provider down, second serves the call
            raise LLMError("llm http 503: down")
        return {"choices": [{"message": {"content": "hi"}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5}}

    llm = LLMClient(providers=[dead, live], transport=transport)
    assert llm.chat([{"role": "user", "content": "x"}]) == "hi"
    assert llm.provider.name == "live"


def test_cooldown_after_three_fail_cycles():
    p = Provider("https://x/v1", "m", ["k"], name="x")
    llm = LLMClient(providers=[p], transport=_fail_transport(503))
    for _ in range(3):
        try:
            llm.chat([{"role": "user", "content": "x"}])
        except LLMError:
            pass
    assert p.cooling() is True
    assert p.cooldown_until > 0


def test_all_providers_fail_raises_last_error():
    a = Provider("https://a/v1", "m", ["ka"], name="a")
    b = Provider("https://b/v1", "m", ["kb"], name="b")
    llm = LLMClient(providers=[a, b], transport=_fail_transport(503))
    try:
        llm.chat([{"role": "user", "content": "x"}])
        raise AssertionError("should raise")
    except LLMError as exc:
        assert "http 503" in str(exc)


def test_no_keys_anywhere_raises_old_message():
    llm = LLMClient(api_key="", transport=_ok_transport({}))
    try:
        llm.chat([{"role": "user", "content": "x"}])
        raise AssertionError("should raise")
    except LLMError as exc:
        assert "no api key" in str(exc)


def test_key_rotation_within_provider():
    calls = []

    def transport(url, payload):
        calls.append(payload["Authorization"] if "Authorization" in payload else None)
        if len(calls) == 1:
            raise LLMError("llm http 429: rate limit")
        return {"choices": [{"message": {"content": "ok"}}]}

    def transport2(url, payload):
        calls.append(url)
        if len([c for c in calls if isinstance(c, str)]) == 1:
            raise LLMError("llm http 429: rate limit")
        return {"choices": [{"message": {"content": "ok"}}]}

    p = Provider("https://x/v1", "m", ["k1", "k2"], name="x")
    llm = LLMClient(providers=[p], transport=transport2)
    assert llm.chat([{"role": "user", "content": "x"}]) == "ok"


def test_usage_hook_called_with_real_numbers():
    seen = []

    llm = LLMClient(providers=[Provider("https://x/v1", "m", ["k"], name="x")],
                    transport=_ok_transport({"choices": [{"message": {"content": "hi"}}],
                                             "usage": {"prompt_tokens": 12, "completion_tokens": 7}}),
                    on_usage=lambda pt, ct: seen.append((pt, ct)))
    llm.chat([{"role": "user", "content": "x"}])
    assert seen == [(12, 7)]


def test_usage_hook_estimate_without_usage_field():
    seen = []
    llm = LLMClient(providers=[Provider("https://x/v1", "m", ["k"], name="x")],
                    transport=_ok_transport({"choices": [{"message": {"content": "hey there"}}]}),
                    on_usage=lambda pt, ct: seen.append((pt, ct)))
    llm.chat([{"role": "user", "content": "hello world"}])
    pt, ct = seen[0]
    assert pt > 0 and ct == len("hey there") // 4


def test_config_roundtrip():
    path = "/tmp/uny_test_providers.json"
    import os
    try:
        os.remove(path)
    except OSError:
        pass
    assert providers_from_config(path) == []
    provs = [Provider("https://a/v1", "ma", ["k1"], name="a"),
             Provider("https://b/v1", "mb", ["k2"], name="b")]
    assert save_providers(path, provs) is True
    loaded = providers_from_config(path)
    assert [p.name for p in loaded] == ["a", "b"]
    assert loaded[0].api_keys == ["k1"] and loaded[1].model == "mb"


def test_backcompat_api_keys_add_key():
    c = LLMClient(api_key="k1")
    assert c.add_key("k1") is False
    assert c.add_key("k2") is True
    assert c.api_keys == ["k1", "k2"] and c.api_key == "k2"
