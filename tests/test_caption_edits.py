"""Captions a person corrected: text typed over one word or a phrase (captions.edits), hidden words, and captions moved
earlier or later (captions.shift). The words heard stay as they are, so cuts and timing never depend on the text."""
import copy
import json
from types import SimpleNamespace

import pytest

import edl_check
from captions import _plan, build, caption_events
from edl import Timeline
from languages import join_words, typed_words

SAID = "so I use cloud code and cloud every day".split()


def spoken(texts=SAID, length=0.4, skip=(), clip=lambda i: 0):
    """`texts` said one after another, without the ones an edit cut (`skip`)."""
    out, t = [], 0.0
    for i, x in enumerate(texts):
        if i in skip:
            continue
        out.append({"text": x, "start": i * length, "end": (i + 1) * length, "ostart": t, "oend": t + length, "clip": clip(i), "filler": None,
                    "speaker": None, "n": i, "of": "main"})
        t += length
    return out


def shown(words, **captions):
    """What the captions say, as one list of (text, start, end)."""
    tl = SimpleNamespace(edl={"captions": {"style": "clean", **captions}}, out={"width": 1080, "height": 1920}, ref="main", duration=60.0,
                         sources={"main": {"transcript": {"language": "en"}}}, clips=[{"t0": 0.0}], output_words=lambda: copy.deepcopy(words))
    return [(w["text"], round(w["start"], 2), round(w["end"], 2)) for e in _plan(tl)[0]["events"] for w in e["words"]]


def text(words, **captions):
    return " ".join(w for w, _, _ in shown(words, **captions))


def test_one_word_is_corrected_where_it_was_typed_and_nowhere_else():
    assert text(spoken(), edits=[{"words": [3, 3], "text": "Claude"}]) == "so I use Claude code and cloud every day"


def test_a_phrase_can_become_more_or_fewer_words_in_the_same_time():
    more = shown(spoken(), edits=[{"words": [3, 4], "text": "Claude Code itself"}])
    assert [w for w, _, _ in more[3:6]] == ["Claude", "Code", "itself"]
    assert more[3][1] == 1.2 and more[5][2] == 2.0  # where "cloud code" was said
    assert more[6] == ("and", 2.0, 2.4)
    assert text(spoken(), edits=[{"words": [3, 5], "text": "Claude"}]) == "so I use Claude cloud every day"


def test_a_missing_word_is_added_beside_the_one_it_follows():
    assert text(spoken(), edits=[{"words": [2, 2], "text": "always use"}]) == "so I always use cloud code and cloud every day"


def test_an_empty_text_hides_the_words_from_the_captions():
    assert text(spoken(), edits=[{"words": [3, 5], "text": ""}]) == "so I use cloud every day"
    assert text(spoken(), edits=[{"words": [3, 5], "text": "   "}]) == "so I use cloud every day"


def test_typed_text_is_final():
    """Neither a spelling fixed everywhere, nor the filler filter, nor the hyphen glue touches what a person typed."""
    assert text(spoken(), replace={"cloud": "Claude"}, edits=[{"words": [3, 3], "text": "cloud"}]) == "so I use cloud code and Claude every day"
    words = spoken()
    words[0]["filler"] = "hard"
    assert text(words).startswith("I use") and text(words, edits=[{"words": [0, 0], "text": "Um"}]).startswith("Um I use")
    assert text(spoken(), edits=[{"words": [4, 4], "text": "-ish"}]).startswith("so I use cloud -ish and")


def test_cut_words_take_no_time_and_a_phrase_cut_in_the_middle_still_reads():
    got = shown(spoken(skip=(4,)), edits=[{"words": [3, 5], "text": "Claude Code and"}])
    assert [w for w, _, _ in got[3:6]] == ["Claude", "Code", "and"] and got[3][1] == 1.2 and got[5][2] == 2.0
    assert text(spoken(skip=(3, 4, 5)), edits=[{"words": [3, 5], "text": "Claude Code and"}]) == "so I use cloud every day"


def test_a_piece_played_twice_shows_its_correction_twice():
    words = spoken()[:4]
    again = [{**w, "ostart": w["ostart"] + 1.6, "oend": w["oend"] + 1.6, "clip": 1} for w in words]
    assert text(words + again, edits=[{"words": [3, 3], "text": "Claude"}]) == "so I use Claude so I use Claude"


def test_an_edit_of_another_source_is_left_alone():
    assert text(spoken(), edits=[{"src": "cam2", "words": [3, 3], "text": "Claude"}]) == " ".join(SAID)


@pytest.mark.parametrize("typed, want", [
    ("Claude  Code\nitself", ["Claude", "Code", "itself"]), ("", []),
    ("これは新しいiPhoneです。", ["これは", "新しい", "iPhone", "です。"])])
def test_typed_text_is_split_the_way_it_is_written(typed, want):
    assert typed_words(typed) == want


def test_thai_and_hindi_letters_stay_with_their_marks():
    for sentence in ("สวัสดีครับยินดีที่ได้รู้จัก", "เขาไปโรงเรียนแล้วใช่ไหม"):
        words = typed_words(sentence)
        assert len(words) > 2 and join_words(words) == sentence
        assert not any(w[0] in "ะาำิีึืุู่้๊๋็์ั" or w[-1] in "เแโใไ" for w in words)
    assert typed_words("नमस्ते दुनिया") == ["नमस्ते", "दुनिया"]


def test_captions_move_earlier_or_later():
    assert shown(spoken(), shift=0.5)[0][1:] == (0.5, 0.9)
    early = shown(spoken(), shift=-0.6)
    assert early[0][0] == "I" and early[0][1] == 0.0 and early[1][1] == 0.2  # what would come before the video starts is dropped
    assert shown(spoken(), shift=0) == shown(spoken())
    assert shown(spoken(), shift=1000) == []


def test_the_exported_subtitles_and_the_preview_say_the_same(pipeline_workdir, tmp_path):
    e = json.loads((pipeline_workdir / "edl.json").read_text(encoding="utf-8"))
    first = next(c["words"][0] for c in e["clips"] if "words" in c)
    e["captions"] = {**(e.get("captions") or {}), "style": "clean", "edits": [{"words": [first, first + 1], "text": "Kumusta po kayong lahat"}]}
    p = pipeline_workdir / "typed.json"
    p.write_text(json.dumps(e), encoding="utf-8")
    try:
        tl = Timeline(p)
        assert [w["n"] for w in tl.output_words()][:2] == [first, first + 1]
        ass, srt, _ = build(tl)
        assert "Kumusta po kayong lahat" in " ".join(x[2] for x in srt).replace("\n", " ")
        assert "Kumusta" in ass and "Kumusta" in json.dumps(caption_events(tl))
    finally:
        p.unlink()


def test_the_website_checks_corrections_too():
    ok = {"sources": {"main": "a.mp4"}, "clips": [{"words": [0, 9]}], "captions": {"shift": -0.4, "edits": [{"words": [3, 4], "text": ""}, {"src": "main", "words": [5, 5], "text": "हाँ"}]}}
    edl_check.check(copy.deepcopy(ok))
    for bad in ({"edits": [{"words": [3, 4]}]}, {"edits": [{"words": [3], "text": "x"}]}, {"edits": [{"words": [0, 1], "text": "x\x00"}]},
                {"edits": [{"words": [0, 1], "text": "x", "path": "y"}]}, {"shift": 1e9}, {"shift": float("nan")}):
        with pytest.raises(ValueError):
            edl_check.check({**copy.deepcopy(ok), "captions": bad})
