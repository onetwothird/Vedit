"""The free voice service drops a request now and then, and does not speak every language: narration tries again, and
borrows the voice of a related language."""
import sys
import types

import pytest
import tts
import voices


class NoAudioReceived(Exception):
    pass


def _service(monkeypatch, failures=0, error=NoAudioReceived, says=("Hi",)):
    """A stand-in for edge_tts whose first `failures` requests bring nothing."""
    calls = []

    class Communicate:
        def __init__(self, text, **kw):
            calls.append(kw | {"text": text})

        async def stream(self):
            if len(calls) <= failures:
                yield {"type": "audio", "data": b"half a wo"}
                raise error("No audio was received")
            yield {"type": "audio", "data": b"all of it"}
            for i, word in enumerate(says):
                yield {"type": "WordBoundary", "offset": i * 10_000_000, "duration": 5_000_000, "text": word}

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


def test_a_borrowed_voice_reads_letters_it_knows_and_the_captions_keep_yours(monkeypatch, tmp_path):
    # Punjabi read by a Hindi voice: it is given Devanagari, and reports its words in Devanagari
    calls = _service(monkeypatch, says=("\u0938\u093e\u0930\u0947", "\u0932\u094b\u0915"))
    script = "\u0a38\u0a3e\u0a30\u0a47 \u0a32\u0a4b\u0a15."
    words = tts._edge(script, {"voice": "hi-IN-SwaraNeural@pa"}, str(tmp_path / "o.wav"))
    assert calls[0]["voice"] == "hi-IN-SwaraNeural" and calls[0]["text"] == "\u0938\u093e\u0930\u0947 \u0932\u094b\u0915."
    assert " ".join(w["text"] for w in words) == script and words[1]["start"] == 1.0


def test_words_that_cannot_be_matched_are_spread_over_the_sound(monkeypatch, tmp_path):
    _service(monkeypatch, says=("\u0938\u093e\u0930\u0947\u0932\u094b\u0915",))  # two words reported as one
    monkeypatch.setattr(tts, "estimate_words", lambda text, wav: [{"start": 0, "end": 1, "text": t} for t in text.split()])
    script = "\u0a38\u0a3e\u0a30\u0a47 \u0a32\u0a4b\u0a15."
    words = tts._edge(script, {"voice": "hi-IN-SwaraNeural@pa"}, str(tmp_path / "o.wav"))
    assert [w["text"] for w in words] == script.split(), "never the borrowed letters"


@pytest.mark.parametrize("voice", [v for v in voices.VOICES if "@" in v])
def test_respelling_keeps_the_words_one_for_one(voice):
    text = "\u0a38\u0a3e\u0a30\u0a47 \u0a09\u0a71\u0a24\u0a47, \u045e\u0441\u0456\u043c \u04a1\u044b\u04ab! \u09f0\u09f1 \u00fda\u0148y"
    service, say = voices.speech(voice, text)
    assert "@" not in service and len(say.split()) == len(text.split())
    assert service.split("-")[0] != voices.language_of(voice), "a language with its own voice does not borrow one"


def test_a_native_voice_is_given_the_script_as_it_is():
    assert voices.speech("uk-UA-OstapNeural", "\u0406 \u0456\u043d\u0448\u0456") == ("uk-UA-OstapNeural", "\u0406 \u0456\u043d\u0448\u0456")
