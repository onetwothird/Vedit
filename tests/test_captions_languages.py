"""Captions and text layers in any writing: spaces, line breaks, reading order, capitals and letters a font lacks."""
import json

import captions
import pytest
import transcribe
from test_studio_projects import make_tiny_video
from edl import Timeline


def _timeline(tmp_path, words, language, **caps):
    video = make_tiny_video(tmp_path / "v.mp4")
    step = 0.9 / len(words)
    timed = [{"start": 0.05 + i * step, "end": 0.05 + (i + 1) * step, "text": t, "p": 0.9} for i, t in enumerate(words)]
    (tmp_path / "transcript.main.json").write_text(json.dumps(transcribe.build(str(video), timed, language, "main", 1.0)), "utf-8")
    overlays = caps.pop("overlays", [])
    edl = {"sources": {"main": str(video)}, "clips": [{"src": "main", "in": 0, "out": 1}], "overlays": overlays,
           "output": {"path": "o.mp4", "width": 1080, "height": 1920}, "captions": {"min_show": 0, **caps}}
    (tmp_path / "edl.json").write_text(json.dumps(edl), "utf-8")
    return Timeline(tmp_path / "edl.json")


def _lines(ass):
    return [ln for ln in ass.splitlines() if ln.startswith("Dialogue:")]


def test_japanese_has_no_spaces_and_breaks_into_lines_that_fit(tmp_path):
    tl = _timeline(tmp_path, list("今日は東京に行きますとても楽しい一日"), "ja", style="clean", max_words=9)
    ass, srt, _ = captions.build(tl)
    text = _lines(ass)[0].split(",,", 1)[1].split(",,")[-1]
    assert " " not in text and r"\N" in text
    limit = captions._plan(tl)[1].line_chars
    assert all(captions.text_width(line) <= limit for line in text.split(r"\N"))
    assert " " not in srt[0][2] and r"\N" not in srt[0][2]
    words = captions.caption_events(tl)["events"][0]["words"]
    assert sum(1 for w in words if w.get("br")) == text.count(r"\N"), "the preview breaks where the export does"


def test_arabic_lets_libass_find_the_reading_order_and_english_is_untouched(tmp_path):
    def encoding(words, language):
        ass = captions.build(_timeline(tmp_path, words, language))[0]
        return next(ln for ln in ass.splitlines() if ln.startswith("Style: Cap")).rsplit(",", 1)[1]
    assert encoding(["مرحبا", "بكم"], "ar") == "-1"
    assert encoding(["Hello", "there"], "en") == "1"


@pytest.mark.parametrize("language, word, shown", [("tr", "istanbul", "İSTANBUL"), ("en", "istanbul", "ISTANBUL")])
def test_capitals_follow_the_language(tmp_path, language, word, shown):
    tl = _timeline(tmp_path, [word], language, style="pop")
    assert shown in captions.build(tl)[0]
    assert captions.caption_events(tl)["language"] == language


def test_georgian_is_never_put_in_capitals(tmp_path):
    tl = _timeline(tmp_path, ["გამარჯობა"], "ka", style="pop")
    assert "გამარჯობა" in captions.build(tl)[0] and captions.caption_events(tl)["uppercase"] is False


@pytest.mark.parametrize("text, has", [("Hello, José!", True), ("₱500", False), ("東京", False), ("مرحبا", False), ("Wow 😀", False)])
def test_the_text_font_is_only_used_for_letters_it_has(text, has):
    assert captions.text_font_has(text) is has


def test_a_text_layer_is_drawn_exactly_once(tmp_path):
    import render
    layer = {"id": "t1", "type": "text", "at": 0.1, "duration": 0.5, "position": "top"}
    for text, by_captions in (("Hello", False), ("₱500 lang", True)):
        tl = _timeline(tmp_path, ["hey"], "en", enabled=False, overlays=[{**layer, "text": text}])
        filters = []
        render._text_overlays(tl, filters, "v", 1080, 1920)
        assert (bool(_lines(captions.build(tl)[0])), bool(filters)) == (by_captions, not by_captions), text


def test_a_portuguese_um_is_kept_and_an_english_one_is_a_filler():
    def filler(language):
        words = [{"start": 0.0, "end": 0.3, "text": "um", "p": 0.9}]
        transcribe.mark_fillers(words, language)
        return words[0]["filler"]
    assert filler("pt") is None and filler("en") == "hard" and filler(None) == "hard"
