"""The free voice service drops a request now and then: narration tries again before it gives up."""
import sys
import types

import pytest
import tts


class NoAudioReceived(Exception):
    pass


def _service(monkeypatch, failures, error=NoAudioReceived):
    """A stand-in for edge_tts whose first `failures` requests bring nothing."""
    calls = []

    class Communicate:
        def __init__(self, text, **kw):
            calls.append(kw)

        async def stream(self):
            if len(calls) <= failures:
                yield {"type": "audio", "data": b"half a wo"}
                raise error("No audio was received")
            yield {"type": "audio", "data": b"all of it"}
            yield {"type": "WordBoundary", "offset": 0, "duration": 5_000_000, "text": "Hi"}

    monkeypatch.setitem(sys.modules, "edge_tts", types.SimpleNamespace(Communicate=Communicate))
    monkeypatch.setattr(tts.time, "sleep", lambda s: None)
    monkeypatch.setattr(tts, "to_wav", lambda mp3, wav: open(wav, "wb").write(open(mp3, "rb").read()))
    return calls


def test_a_dropped_request_is_tried_again_and_starts_over(monkeypatch, tmp_path):
    calls = _service(monkeypatch, failures=2)
    words = tts._edge("Hi", {"voice": "en-US-AvaNeural"}, str(tmp_path / "o.wav"))
    assert [w["text"] for w in words] == ["Hi"] and len(calls) == 3
    assert (tmp_path / "o.wav").read_bytes() == b"all of it", "nothing is kept of the attempts that failed"


@pytest.mark.parametrize("error, says", [(NoAudioReceived, "Pick another voice"), (OSError, "Check your internet")])
def test_what_stays_down_is_said_in_plain_words(monkeypatch, tmp_path, capsys, error, says):
    calls = _service(monkeypatch, failures=99, error=error)
    with pytest.raises(SystemExit) as stop:
        tts._edge("Hi", {"voice": "vi-VN-HoaiMyNeural"}, str(tmp_path / "o.wav"))
    assert len(calls) == tts.EDGE_TRIES and says in f"{stop.value} {capsys.readouterr().err}"
