"""Round 15: incoming documents (files) in Telegram chat -> read into context."""
from uny.channels.telegram import TelegramChannel
from uny.runner import build_agent, make_handler


def _ups(doc_extra=None):
    msg = {"chat": {"id": 55}, "message_id": 21,
           "document": {"file_id": "doc77", "file_name": "notes.txt"}}
    if doc_extra:
        msg.update(doc_extra)
    return [{"update_id": 21, "message": msg}]


def test_extract_messages_document_with_caption():
    out = TelegramChannel.extract_messages(_ups({"caption": "ye file padho"}))
    assert out == [(55, "__DOC_FILE__doc77|notes.txt|ye file padho", 21, 21, "")]


def test_extract_messages_document_no_caption():
    out = TelegramChannel.extract_messages(_ups())
    assert out == [(55, "__DOC_FILE__doc77|notes.txt", 21, 21, "")]


def test_extract_messages_text_message_not_swallowed():
    out = TelegramChannel.extract_messages(_ups({"text": "normal text", "caption": "cap"}))
    assert out[0][1] == "normal text"


def test_doc_path_downloads_and_captions(tmp_path, monkeypatch):
    def transport(url, payload):
        if "getFile" in url:
            return {"file_path": "documents/notes.txt"}
        raise AssertionError("unexpected call")

    tg = TelegramChannel("TOK", transport=transport)

    class FakeResp:
        def read(self):
            return b"hello doc"

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    import urllib.request
    monkeypatch.setattr(urllib.request, "urlopen", lambda req, timeout=None: FakeResp())
    out = tg._doc_path("__DOC_FILE__doc77|notes.txt|ye dekho")
    assert out.startswith("__DOC__/tmp/uny_tg_doc_")
    assert out.endswith("notes.txt [caption: ye dekho]")
    assert open(out[len("__DOC__"):].split(" [caption:")[0], "rb").read() == b"hello doc"


def _fake_llm(captured):
    class Fake:
        def chat(self, context, **kw):
            captured.append(list(context))
            return "theek hai, file padh li"

        def __call__(self, prompt, **kw):
            return "fact1"
    return Fake()


def test_handler_reads_text_file_into_context(tmp_path):
    f = tmp_path / "notes.txt"
    f.write_text("yeh hai secret note")
    captured = []
    agent = build_agent(tmp_path)
    handler = make_handler(agent, _fake_llm(captured))
    reply = handler(1, f"__DOC__{f} [caption: isme kya likha hai?]")
    assert reply == "theek hai, file padh li"
    sys_text = " ".join(m["content"] for m in captured[0] if m["role"] == "system")
    assert "yeh hai secret note" in sys_text
    assert str(f) in sys_text


def test_handler_missing_file_replies_error(tmp_path):
    agent = build_agent(tmp_path)
    handler = make_handler(agent, _fake_llm([]))
    reply = handler(1, "__DOC__/tmp/does_not_exist_9900.txt")
    assert "khol nahi paya" in reply
