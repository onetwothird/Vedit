"""Listening to a video again in another language: the edits keep their cuts, moved onto the words of the new transcript."""
import copy

import relisten
from common import load_json


def words(*spans):
    return [{"text": t, "start": a, "end": b, "p": 0.9, "filler": None} for t, a, b in spans]


OLD = words(("come", 1.0, 1.4), ("star", 1.5, 1.9), ("tapes", 2.0, 2.4), ("low", 2.5, 2.9), ("salad", 5.0, 5.4), ("math", 5.5, 5.9), ("po", 9.0, 9.4))
NEW = words(("Kumusta", 0.95, 1.8), ("po", 1.85, 2.0), ("kayo", 2.05, 2.8), ("salamat", 5.05, 5.85), ("po", 9.0, 9.4))


def test_a_piece_moves_to_the_words_said_in_the_same_time():
    e = {"clips": [{"src": "main", "words": [0, 3], "zoom": 1.2}, {"words": [4, 5], "speed": 2}], "captions": {}}
    got = relisten.moved(e, OLD, NEW, "tl")
    assert got["clips"] == [{"src": "main", "words": [0, 2], "zoom": 1.2}, {"words": [3, 3], "speed": 2}]
    assert e["clips"][0]["words"] == [0, 3]  # the edit given is not changed


def test_what_was_cut_stays_cut():
    e = {"clips": [{"words": [0, 1]}, {"words": [6, 6]}], "captions": {}}
    assert [c["words"] for c in relisten.moved(e, OLD, NEW, "tl")["clips"]] == [[0, 1], [4, 4]]  # "salamat" was cut


def test_two_pieces_side_by_side_share_no_word_and_lose_none():
    e = {"clips": [{"words": [0, 1]}, {"words": [2, 3]}], "captions": {}}
    a, b = (c["words"] for c in relisten.moved(e, OLD, NEW, "tl")["clips"])
    assert a[0] == 0 and b[1] == 2 and b[0] == a[1] + 1


def test_a_piece_where_nothing_is_heard_any_more_keeps_its_picture():
    e = {"clips": [{"words": [0, 3]}, {"words": [4, 5], "zoom": 1.1, "pad": [0.1, 0.1]}], "captions": {}, "pad": [0.05, 0.2]}
    [_, c] = relisten.moved(e, OLD, NEW[:3], "tl")["clips"]
    assert c == {"in": 4.9, "out": 6.0, "zoom": 1.1}


def test_time_pieces_other_videos_and_layers_are_left_alone():
    over = [{"id": "t", "type": "text", "text": "Hi", "at": {"src": "main", "t": 2}, "duration": 1}]
    e = {"clips": [{"in": 3, "out": 4}, {"src": "cam2", "words": [1, 2]}], "captions": {}, "overlays": over}
    got = relisten.moved(e, OLD, NEW, "tl")
    assert got["clips"] == e["clips"] and got["overlays"] == over


def test_captions_take_the_language_and_drop_corrections_of_the_old_words():
    e = {"clips": [{"words": [0, 3]}], "captions": {"language": "en", "style": "pop", "edits": [{"words": [0, 0], "text": "x"}], "replace": {"math": "meth"}, "shift": 0.2}}
    assert relisten.moved(e, OLD, NEW, "tl")["captions"] == {"language": "tl", "style": "pop", "shift": 0.2}


def test_a_highlight_covers_the_new_words_and_a_title_made_from_the_old_ones_is_made_again():
    h = {"id": "h01", "start": 1.0, "end": 2.9, "w0": 0, "w1": 3, "title": "Come star tapes low", "score": 80}
    got = relisten.moved_highlight(h, OLD, NEW)
    assert (got["w0"], got["w1"], got["title"], got["score"], got["start"]) == (0, 2, "Kumusta po kayo", 80, 1.0)
    assert relisten.moved_highlight({**h, "title": "My own title"}, OLD, NEW)["title"] == "My own title"
    first = [{"w0": 0, "w1": 1}, {"w0": 2, "w1": 9}]  # the title is the first sentence only
    got = relisten.moved_highlight({**h, "title": relisten.make_title(OLD[0:2])}, OLD, NEW, first, first)
    assert got["title"] == relisten.make_title(NEW[0:2]) != relisten.make_title(NEW[0:3])
    quiet = relisten.moved_highlight({**h, "start": 6.5, "end": 8, "w0": 5, "w1": 5}, OLD, NEW)
    assert 0 <= quiet["w0"] <= quiet["w1"] < len(NEW)


def test_moving_an_edit_never_breaks_it(pipeline_workdir):
    e = load_json(pipeline_workdir / "edl.json")
    old = load_json(pipeline_workdir / "transcript.main.json")["words"]
    for new in (old, old[::3], [{**w, "start": w["start"] + 0.07, "end": w["end"] + 0.07} for w in old]):
        got = relisten.moved(copy.deepcopy(e), old, new, "en")
        ranges = [tuple(c["words"]) for c in got["clips"] if "words" in c]
        assert ranges == sorted(ranges) and all(0 <= a <= b < len(new) for a, b in ranges)
        assert len(got["clips"]) == len(e["clips"])
