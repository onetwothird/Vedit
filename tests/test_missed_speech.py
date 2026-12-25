"""The speech model sometimes jumps over a sentence. Where a voice is heard but no words were written down, it listens again."""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from transcribe import filled_in, listen_again, unheard  # noqa: E402


def _w(text, start, end, p=0.9):
    return {"text": text, "start": start, "end": end, "p": p}


def _said(start, end, step=0.5):
    """Someone speaking without a break from start to end."""
    return [_w("word", float(t), float(t) + step) for t in np.arange(start, end - 1e-6, step)]


def test_nothing_is_missed_when_every_voice_has_its_words():
    words = _said(0.2, 4.8) + _said(6.0, 9.0)
    assert unheard(words, [(0.0, 5.1), (5.7, 9.3)]) == []


def test_a_sentence_in_the_middle_the_start_or_the_end():
    voice = [(0.4, 4.0), (5.0, 8.0), (9.0, 12.0)]
    assert unheard(_said(0.4, 4.0) + _said(9.0, 12.0), voice) == [(5.0, 8.0)]
    assert unheard(_said(5.0, 12.0), voice) == [(0.4, 4.0)]
    assert unheard(_said(0.4, 8.0), voice) == [(9.0, 12.0)]


def test_one_letter_does_not_last_eight_seconds():
    """The Hindi test: the model wrote one letter over a whole sentence. The letter is heard again with the rest."""
    words = _said(12.7, 17.2) + [_w("\u092c", 21.4, 29.8)] + _said(31.0, 35.0)
    assert unheard(words, [(12.7, 17.4), (21.4, 22.0), (23.1, 26.0), (27.1, 29.8), (31.4, 35.4)]) == [(21.4, 29.8)]


def test_a_breath_a_short_word_and_a_silence_are_not_missed_speech():
    assert unheard(_said(0.0, 2.0) + _said(3.0, 5.0), [(0.0, 2.6), (2.7, 5.0)]) == []  # the times are only a bit off
    assert unheard(_said(0.0, 2.0) + _said(30.0, 32.0), [(0.0, 2.0), (30.0, 32.0)]) == []


def test_a_long_stretch_is_split_at_its_pauses():
    voice = [(float(t), t + 4.5) for t in range(0, 60, 5)]
    got = unheard([], voice)
    assert got[0][0] == 0.0 and got[-1][1] == 59.5 and all(b - a <= 25 for a, b in got)
    assert {a for a, _ in got} <= {a for a, _ in voice}
    assert all(b - a <= 25.01 for a, b in unheard([], [(0.0, 70.0)]))


def test_new_words_take_the_place_of_the_stretched_one_and_do_not_repeat_their_neighbours():
    words = [_w("before", 1.0, 1.5), _w("x", 2.0, 8.0), _w("after", 8.2, 8.6)]
    new = [_w("Before", 1.6, 1.9), _w("a", 2.0, 2.4), _w("whole", 2.5, 3.0), _w("sentence", 3.0, 4.0), _w("after", 7.8, 8.1)]
    assert [w["text"] for w in filled_in(words, (2.0, 8.0), new)] == ["before", "a", "whole", "sentence", "after"]
    assert filled_in(words, (2.0, 8.0), []) == words  # nothing better was heard


class _Seg:
    def __init__(self, words, logprob=-0.3, silent=0.1):
        self.words = [type("W", (), {"word": " " + t, "start": a, "end": b, "probability": p}) for t, a, b, p in words]
        self.avg_logprob, self.no_speech_prob, self.compression_ratio = logprob, silent, 1.2


def _model(*segs):
    asked = []

    class Model:
        def transcribe(self, audio, **kw):
            asked.append((len(audio) / 16000, kw))
            return iter(segs), None
    return Model(), asked


def test_only_the_missed_stretch_is_heard_again():
    audio = np.zeros(16000 * 12, np.float32)
    model, asked = _model(_Seg([("new", 0.2, 0.6, 0.9), ("words", 0.6, 1.2, 0.8)]))
    words = _said(0.0, 4.0) + _said(8.0, 12.0)
    got = listen_again(model, audio, words, [(0.0, 4.0), (5.0, 7.0), (8.0, 12.0)], "hi", None)
    assert len(asked) == 1 and 2.0 <= asked[0][0] <= 2.6 and asked[0][1]["language"] == "hi"
    new = [w for w in got if w["text"] in ("new", "words")]
    assert [round(w["start"], 1) for w in new] == [5.0, 5.4] and got == sorted(got, key=lambda w: w["start"])


def test_guesses_over_music_are_not_kept():
    audio = np.zeros(16000 * 12, np.float32)
    words, voice = _said(0.0, 4.0), [(0.0, 4.0), (5.0, 9.0)]
    for seg in (_Seg([("Thank", 0.1, 0.5, 0.1), ("you.", 0.5, 0.9, 0.2)]), _Seg([("La", 0.1, 0.5, 0.9)], logprob=-1.4),
                _Seg([("hello", 0.1, 0.5, 0.81)], logprob=-0.52, silent=0.95)):  # what it made of 0.3 s of silence
        assert listen_again(_model(seg)[0], audio, words, voice, "en", None) == words


def test_a_clear_sentence_is_kept_even_if_the_model_calls_it_silence():
    """Hindi and Thai: whole sentences, 97 % sure of every word, with a "silence" of 0.6 to 0.73."""
    seg = _Seg([("clear", 0.1, 0.5, 0.97), ("words", 0.5, 0.9, 0.97)], logprob=-0.06, silent=0.73)
    got = listen_again(_model(seg)[0], np.zeros(16000 * 12, np.float32), _said(0.0, 4.0), [(0.0, 4.0), (5.0, 9.0)], "hi", None)
    assert [w["text"] for w in got][-2:] == ["clear", "words"]


def test_a_recording_full_of_music_does_not_take_twice_as_long():
    """A game's own voices for ten minutes and no words: only a part is tried again."""
    audio = np.zeros(16000 * 600, np.float32)
    model, asked = _model()
    assert listen_again(model, audio, [], [(float(t), t + 9.0) for t in range(0, 600, 10)], "en", None) == []
    assert sum(s for s, _ in asked) <= 160
