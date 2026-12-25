"""Word times follow the voice: a cut never slices a word, keeps no dead air, and a caption comes in with its word."""
import numpy as np
from transcribe import snap_words

SR = 16000


def _voice(spans, dur=6.0, room=0.0005, level=0.2):
    """Sound at the given (start, end) spans over a quiet room."""
    rng = np.random.default_rng(1)
    x = rng.normal(0, room, int(dur * SR))
    for a, b in spans:
        t = np.arange(int(a * SR), int(b * SR))
        x[t] += level * np.sin(2 * np.pi * 180 * t / SR)
    return x.astype(np.float32)


def _w(text, start, end):
    return {"text": text, "start": start, "end": end, "p": 0.9}


def _times(words):
    return [(w["start"], w["end"]) for w in words]


def _near(got, want, tol=0.021):
    assert all(abs(g - w) <= tol for a, b in zip(got, want) for g, w in zip(a, b)), got


def test_a_pause_is_moved_to_where_the_voice_stops_and_starts():
    x = _voice([(1.0, 2.0), (3.0, 4.0)])
    _near(_times(snap_words([_w("price.", 1.0, 1.8), _w("Stick", 2.55, 4.0)], x, SR)), [(1.0, 2.0), (3.0, 4.0)])


def test_a_pause_that_is_not_there_is_closed():
    (a, b) = snap_words([_w("Yes,", 1.0, 1.5), _w("and", 1.8, 2.6)], _voice([(1.0, 2.6)]), SR)
    assert a["end"] == b["start"] and 1.5 <= a["end"] <= 1.8


def test_the_first_and_last_word_lose_their_dead_air():
    _near(_times(snap_words([_w("Hello", 0.2, 1.6), _w("there", 1.6, 2.2)], _voice([(0.9, 2.5)]), SR)), [(0.9, 1.6), (1.6, 2.5)])


def test_a_short_stop_inside_a_word_is_not_taken_for_the_pause():
    """"eight-hundred": the voice stops for 90 ms inside the word after the pause."""
    x = _voice([(1.0, 1.5), (2.0, 2.3), (2.39, 3.0)])
    _near(_times(snap_words([_w("took", 1.0, 1.5), _w("800", 2.0, 3.0)], x, SR)), [(1.0, 1.5), (2.0, 3.0)])


def test_a_soft_speaker_is_not_measured_against_a_loud_one():
    """The guest's last word fades out 14 dB under the host's voice right after it: the fading part is still speech."""
    x = _voice([(0.5, 1.2), (2.2, 3.5)]) + _voice([(1.2, 1.45)], room=0, level=0.008) + _voice([(0.5, 1.2)], room=0, level=-0.16)
    _near(_times(snap_words([_w("price.", 0.5, 1.2), _w("Stick", 1.9, 3.5)], x, SR)), [(0.5, 1.45), (2.2, 3.5)])


def test_words_inside_a_sentence_keep_their_times():
    w = [_w("the", 1.0, 1.2), _w("new", 1.22, 1.5), _w("camera", 1.5, 2.0)]
    _near(_times(snap_words(w, _voice([(1.0, 2.0)]), SR)), _times(w))


def test_sound_that_never_gets_quiet_is_left_alone():
    """A game or music under the voice: its pauses cannot be heard."""
    w = [_w("go", 1.0, 1.4), _w("left", 2.0, 2.4)]
    assert _times(snap_words(w, _voice([(1.0, 1.4), (2.0, 2.4)], room=0.1), SR)) == _times(w)


def test_every_word_keeps_its_order_and_some_length():
    rng = np.random.default_rng(7)
    for _ in range(300):
        cuts = np.sort(rng.uniform(0.2, 5.8, 12))
        words = [_w("a," if k % 3 else "b", float(cuts[2 * k]), float(cuts[2 * k + 1])) for k in range(6)]
        real = np.sort(rng.uniform(0.2, 5.8, 8))
        got = snap_words(words, _voice(list(zip(real[::2], real[1::2]))), SR)
        assert [w["text"] for w in got] == [w["text"] for w in words]
        t = [v for w in got for v in (w["start"], w["end"])]
        assert all(b >= a - 1e-6 for a, b in zip(t, t[1:])), t


def test_nothing_to_measure_changes_nothing():
    w = [_w("hi", 0.1, 0.3)]
    assert snap_words(w, None) == w and snap_words([], _voice([])) == [] and snap_words(w, np.zeros(100, np.float32)) == w
