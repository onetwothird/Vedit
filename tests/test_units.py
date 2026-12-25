import subprocess

import pytest

from captions import TEXT_FONT, ass_time, merge_fast, srt_time
from common import ffmpeg_bin, filter_path, hex_to_ass, parse_time, ts
from render import atempo_chain
from transcribe import build


def test_time_helpers():
    assert parse_time("1:02.5") == 62.5
    assert parse_time("01:00:01") == 3601
    assert parse_time(3) == 3.0
    assert ts(62.5) == "1:02.50"
    assert ass_time(3661.25) == "1:01:01.25"
    assert srt_time(1.5) == "00:00:01,500"


def test_colors_and_paths():
    assert hex_to_ass("#FFD400") == "&H0000D4FF"
    assert filter_path("C:/Users/me/look.cube") == "C\\:/Users/me/look.cube"


def test_atempo_chain_splits_extremes():
    assert atempo_chain(1.0) == []
    assert "atempo=2.0" in atempo_chain(3.0)[1]
    prod = 1.0
    for f in (f for f in atempo_chain(0.25) if f.startswith("atempo=")):
        v = float(f.split("=")[1])
        assert 0.5 <= v <= 2.0
        prod *= v
    assert abs(prod - 0.25) < 1e-6


def _words(text, start=0.0):
    out = []
    for i, w in enumerate(text.split()):
        out.append({"start": start + i * 0.3, "end": start + i * 0.3 + 0.25, "text": w, "p": 0.9})
    return out


def test_fillers_and_retakes_detected():
    w = _words("Um so the first step is easy.", 0) + _words("So the first step is really easy.", 5)
    d = build("x.mp4", w, "en", "main", 10)
    assert d["words"][0]["filler"] == "hard"
    assert d["words"][1]["filler"] == "soft"
    assert any("retake_of_later" in s for s in d["sentences"])


def test_a_quote_in_a_path_reaches_ffmpeg_whole(tmp_path):
    """"Lito's videos" is an ordinary folder name. ffmpeg is asked, because its quoting rules are its own."""
    d = tmp_path / "Lito's videos"
    d.mkdir()
    lut, txt = d / "look's.cube", d / "it's.txt"
    lut.write_text("LUT_3D_SIZE 2\n" + "".join(f"{r} {g} {b}\n" for b in (0, 1) for g in (0, 1) for r in (0, 1)))
    txt.write_text("hi")
    vf = (f"lut3d=file='{filter_path(lut)}',"
          f"drawtext=textfile='{filter_path(txt)}':fontfile='{filter_path(TEXT_FONT)}':fontsize=20,format=yuv420p")
    r = subprocess.run([ffmpeg_bin("ffmpeg"), "-v", "error", "-f", "lavfi", "-i", "color=red:s=64x64:d=0.1", "-vf", vf,
                        "-f", "null", "-"], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


@pytest.mark.parametrize("before", [[], ["sunrise."], ["We left before", "sunrise."]])
def test_a_short_last_caption_joins_the_one_before_it(before):
    """Every word is shown once: joining the last two captions must not touch the ones before them."""
    t, groups = 0.0, []
    for text in [*before, "The sea was calm", "all."]:
        words = text.split()
        step = (0.3 if text == "all." else 0.9) / len(words)
        groups.append([{"text": w, "ostart": t + k * step, "oend": t + (k + 1) * step, "clip": len(groups) if text in before else 9}
                       for k, w in enumerate(words)])
        t += 1.0 if text in before else 0.9
    joined = [" ".join(w["text"] for w in g) for g in merge_fast(groups, max_words=4, max_chars=20, min_show=0.7)]
    assert joined == [*before, "The sea was calm all."]
