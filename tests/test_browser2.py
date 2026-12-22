"""Round 22: browser depth ops (tabs/eval/select/scroll/wait/fullshot/dl/close)."""
import pytest
from uny.browser import BrowserSession, BrowserError, parse_browser_spec


def test_parse_new_ops():
    assert parse_browser_spec("tab 2") == ("tab", ["2"])
    assert parse_browser_spec("tabnew example.com") == ("tabnew", ["example.com"])
    assert parse_browser_spec("eval 1+1") == ("eval", ["1+1"])
    assert parse_browser_spec("select 3 india") == ("select", ["3", "india"])
    assert parse_browser_spec("scroll down 500") == ("scroll", ["down", "500"])
    assert parse_browser_spec("scroll up") == ("scroll", ["up", "800"])
    assert parse_browser_spec("wait hello") == ("wait", ["hello"])
    assert parse_browser_spec("dl 4") == ("dl", ["4"])
    assert parse_browser_spec("close") == ("close", [])
    assert parse_browser_spec("fullshot") == ("fullshot", [""])


def test_parse_bad_new_ops():
    with pytest.raises(BrowserError):
        parse_browser_spec("tab x")
    with pytest.raises(BrowserError):
        parse_browser_spec("dl")
    with pytest.raises(BrowserError):
        parse_browser_spec("sideways")


class FakeLoc:
    def __init__(self, page):
        self.page = page

    def nth(self, n):
        return self

    def select_option(self, value, timeout=0):
        self.page.selected = value

    def evaluate(self, js, *a):
        return "https://example.com/file.pdf"

    def fill(self, text, timeout=0):
        pass

    def click(self, timeout=0):
        pass

    def press(self, key, timeout=0):
        pass


class FakePage:
    def __init__(self):
        self.url = "https://example.com/x"
        self.selected = None
        self.eval_js = None
        self.shots = []

    def is_closed(self):
        return False

    def title(self):
        return "Example"

    def inner_text(self, sel):
        return "body text"

    def evaluate(self, js, *a):
        self.eval_js = js
        if "querySelectorAll" in js:
            return []
        return "7" if "1+1" not in js else "2"

    def locator(self, sel):
        return FakeLoc(self)

    def screenshot(self, path, full_page=False):
        self.shots.append((path, full_page))
        with open(path, "wb") as fh:
            fh.write(b"png")

    def wait_for_timeout(self, ms):
        pass

    def wait_for_selector(self, sel, timeout=0):
        if "gone" in sel:
            raise RuntimeError("timeout")

    def scroll_by(self):
        pass

    def scrollBy(self):
        pass

    def bring_to_front(self):
        pass

    def go_back(self, timeout=0):
        pass

    keyboard = None


def make_session(fake_page):
    sess = BrowserSession()
    sess._page = fake_page
    return sess


def test_select_calls_select_option():
    fp = FakePage()
    sess = make_session(fp)
    sess._elements = [{"index": 1, "raw": 0, "tag": "select", "label": "country"}]
    sess.select(1, "india")
    assert fp.selected == "india"


def test_eval_returns_text():
    fp = FakePage()
    sess = make_session(fp)
    out = sess.eval("1+6")
    assert out == "7"


def test_wait_timeout_raises():
    fp = FakePage()
    sess = make_session(fp)
    with pytest.raises(BrowserError):
        sess.wait_for("gone", timeout_s=0.001)


def test_fullshot_saves():
    fp = FakePage()
    sess = make_session(fp)
    path = sess.fullshot("/tmp/uny_t_full.png")
    assert path == "/tmp/uny_t_full.png"
    assert fp.shots == [("/tmp/uny_t_full.png", True)]


def test_close_clears_state():
    sess = BrowserSession()
    assert "band" in sess.close()
