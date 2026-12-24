"""A picture that keeps its shape inside the frame (blurred or black behind it): gameplay starts that way, and its size
and place can be changed."""
import json
import math
import subprocess

import pytest
from common import ffmpeg_bin, save_json
from edl import Timeline
from edl_check import check, check_patch
from edl_ops import clip_edl, patch_section
from render import fit_box, video_chain

H = {"id": "h01", "start": 1.0, "end": 9.0, "w0": 0, "w1": 0, "score": 80, "title": "Peak", "features": {}}


def _workdir(tmp_path, face=0.863):
    save_json({"name": "main", "probe": {"path": "x.mp4", "duration": 20.0, "fps": 60}, "silences": []}, tmp_path / "analysis.main.json")
    save_json({"h01": {"crop_x": face, "face": True}}, tmp_path / "framing.json")
    return tmp_path


def test_gameplay_starts_with_the_whole_picture_and_ignores_faces(tmp_path):
    """An agent's face at the edge of the screen is not the subject: the crosshair is, in the middle."""
    e = clip_edl(_workdir(tmp_path), {**H, "mode": "game"}, "shorts", None, None)
    assert e["output"]["aspect"] == "9:16"
    assert e["fit"] == "blur" and [c["crop_x"] for c in e["clips"]] == [0.5]
    check(e)


def test_an_event_still_fills_the_frame_and_follows_a_face(tmp_path):
    e = clip_edl(_workdir(tmp_path), {**H, "mode": "event"}, "shorts", None, None)
    assert "fit" not in e and [c["crop_x"] for c in e["clips"]] == [0.863]


def test_framing_does_not_look_for_faces_in_gameplay(tmp_path, monkeypatch):
    import reframe
    from highlights import write_framing
    seen = []
    monkeypatch.setattr(reframe, "detect_crop_x", lambda src, a, b: seen.append(a) or (0.2, True))
    save_json({"source": "x.mp4", "highlights": [{**H, "mode": "game"}, {**H, "id": "h02", "mode": "event", "start": 3.0}]},
              tmp_path / "highlights.json")
    assert write_framing(tmp_path / "x.mp4", tmp_path) == {"h02": {"crop_x": 0.2, "face": True}}
    assert seen == [3.0] and json.loads((tmp_path / "framing.json").read_text()) == {"h02": {"crop_x": 0.2, "face": True}}


@pytest.mark.parametrize("size,x,y,box", [
    (0, 0.5, 0.5, (1080, 608, 0, 656)),       # the whole picture, in the middle
    (0, 0.5, 0, (1080, 608, 0, 0)),           # at the top
    (0, 0.5, 1, (1080, 608, 0, 1312)),        # at the bottom
    (0, 0, 0.5, (1080, 608, 0, 656)),         # as wide as the frame: nothing to move sideways
    (1, 0.5, 0.5, (3414, 1920, -1168, 0)),    # fills the frame
    (1, 0, 0.5, (3414, 1920, 0, 0)),          # and shows its left edge
    (1, 1, 0.5, (3414, 1920, -2334, 0)),      # and its right edge
])
def test_fit_box_places_a_wide_picture_in_a_tall_frame(size, x, y, box):
    assert fit_box(1920, 1080, 1080, 1920, size, x, y) == pytest.approx(box, abs=2)


def test_fit_box_places_a_tall_picture_in_a_wide_frame():
    assert fit_box(1080, 1920, 1920, 1080, 0, 0.5, 0.5) == pytest.approx((608, 1080, 656, 0), abs=2)
    assert fit_box(1080, 1920, 1920, 1080, 0, 1, 0.5) == pytest.approx((608, 1080, 1312, 0), abs=2)


def test_size_and_place_can_be_changed_and_undone():
    e = {"fit": "blur", "clips": [{"src": "main", "in": 0, "out": 2, "crop_x": 0.3}]}
    out = patch_section(e, "framing", {"fit_size": 0.4, "fit_x": 0.2, "fit_y": 0.1})
    assert (out["fit_size"], out["fit_x"], out["fit_y"]) == (0.4, 0.2, 0.1)
    assert out["clips"] == e["clips"]  # the clip's own crop is a different setting
    check_patch(out, "framing")
    assert patch_section(out, "framing", {"fit_size": None, "fit_x": None, "fit_y": None}) == e


@pytest.mark.parametrize("key", ["fit_size", "fit_x", "fit_y"])
@pytest.mark.parametrize("bad", [-0.1, 1.1, "0.5", True, math.nan, [0.5]])
def test_a_bad_size_or_place_is_refused(key, bad):
    with pytest.raises(ValueError):
        patch_section({"clips": []}, "framing", {key: bad})
    with pytest.raises(ValueError):
        check({"sources": {"main": "a.mp4"}, "clips": [{"src": "main", "in": 0, "out": 1}], key: bad})


@pytest.fixture(scope="module")
def stripes(tmp_path_factory):
    """A 1-second 640x360 video: red left third, green middle, blue right third."""
    p = tmp_path_factory.mktemp("fit") / "stripes.mp4"
    subprocess.run([ffmpeg_bin("ffmpeg"), "-v", "error", "-y", "-f", "lavfi", "-i", "color=red:s=640x360:r=10:d=1", "-vf",
                    "drawbox=x=213:w=214:h=360:color=lime:t=fill,drawbox=x=427:w=213:h=360:color=blue:t=fill",
                    "-pix_fmt", "yuv420p", str(p)], check=True)
    return p


def _frame(tmp_path, src, **edl):
    p = tmp_path / "e.json"
    save_json({"sources": {"main": str(src)}, "output": {"aspect": "9:16", "path": "o.mp4"},
               "clips": [{"src": "main", "in": 0, "out": 0.5}], **edl}, p)
    tl = Timeline(p)
    W, OH = tl.out["width"], tl.out["height"]
    raw = subprocess.run([ffmpeg_bin("ffmpeg"), "-v", "error", "-i", str(src), "-filter_complex", f"[0:v]{video_chain(tl, tl.clips[0])}[v]",
                          "-map", "[v]", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    assert len(raw) == W * OH * 3

    def at(x, y):
        i = (min(OH - 1, int(y * OH)) * W + min(W - 1, int(x * W))) * 3
        r, g, b = raw[i:i + 3]
        return "red" if r > 180 and g < 90 else "green" if g > 180 and r < 90 else "blue" if b > 180 and g < 90 else "black" if max(r, g, b) < 30 else "other"
    return at


@pytest.mark.parametrize("fit", ["blur", "pad"])
def test_the_whole_picture_is_in_the_export(tmp_path, stripes, fit):
    at = _frame(tmp_path, stripes, fit=fit)
    assert [at(x, 0.5) for x in (0.1, 0.5, 0.9)] == ["red", "green", "blue"]
    if fit == "pad":
        assert at(0.5, 0.1) == at(0.5, 0.9) == "black"


@pytest.mark.parametrize("fit", ["blur", "pad"])
def test_the_export_moves_and_enlarges_the_picture(tmp_path, stripes, fit):
    top = _frame(tmp_path, stripes, fit=fit, fit_y=0)
    assert [top(x, 0.02) for x in (0.1, 0.5, 0.9)] == ["red", "green", "blue"]
    full = _frame(tmp_path, stripes, fit=fit, fit_size=1)
    assert {full(x, y) for x in (0.1, 0.5, 0.9) for y in (0.05, 0.5, 0.95)} == {"green"}
    left = _frame(tmp_path, stripes, fit=fit, fit_size=1, fit_x=0)
    assert {left(x, y) for x in (0.1, 0.5, 0.9) for y in (0.05, 0.5, 0.95)} == {"red"}
