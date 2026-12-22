"""Round 25: standby/support server logic (network-free tests)."""
import http.server
import threading

from uny import standby


def _serve(content: bytes):
    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            self.send_response(200)
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *a):  # noqa: N802
            pass

    srv = http.server.HTTPServer(("127.0.0.1", 0), H)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, f"http://127.0.0.1:{srv.server_port}/api/status?token=x"


def test_peer_alive_true():
    srv, url = _serve(b'{"ok": true}')
    try:
        assert standby.peer_alive(url) is True
    finally:
        srv.shutdown()


def test_peer_alive_false_on_bad_port():
    assert standby.peer_alive("http://127.0.0.1:1/nope", timeout=1) is False


def test_takeover_after_consecutive_failures(monkeypatch, tmp_path):
    started = []
    monkeypatch.setattr(standby, "_start_runner", lambda: started.append(1) or True)
    monkeypatch.setattr(standby, "_runner_pids", lambda: [])
    state = standby.StandbyState(str(tmp_path / "st.json"))
    # TAKEOVER_AFTER baar lagatar fail -> takeover usi baar
    for i in range(standby.TAKEOVER_AFTER - 1):
        assert standby.decide(state, peer_up=False, runner_running=False) == "wait"
    assert not started
    assert standby.decide(state, peer_up=False, runner_running=False) == "takeover"
    assert started
    assert state.role == "active"


def test_stand_down_when_peer_returns(monkeypatch, tmp_path):
    stopped = []
    monkeypatch.setattr(standby, "_stop_runner", lambda: stopped.append(1) or True)
    state = standby.StandbyState(str(tmp_path / "st2.json"))
    # peer wapas aaya: STANDDOWN_AFTER baar dekhna padta hai
    for i in range(standby.STANDDOWN_AFTER - 1):
        assert standby.decide(state, peer_up=True, runner_running=True) == "wait"
        assert not stopped
    assert standby.decide(state, peer_up=True, runner_running=True) == "stand_down"
    assert stopped


def test_peer_ok_no_extra_kills(monkeypatch):
    monkeypatch.setattr(standby, "_stop_runner", lambda: (_ for _ in ()).throw(AssertionError))
    state = standby.StandbyState("/tmp/st_test3.json")
    assert standby.decide(state, peer_up=True, runner_running=False) == "wait"


def test_state_persists():
    s1 = standby.StandbyState("/tmp/st_test4.json")
    s1.peer_fail = 4
    s1.role = "active"
    s1.save()
    s2 = standby.StandbyState("/tmp/st_test4.json")
    assert s2.peer_fail == 4
    assert s2.role == "active"
