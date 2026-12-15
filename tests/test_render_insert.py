"""Insert mode: a b-roll layer marked "insert" plays full screen with its own sound, then the main video resumes from the
same moment. Nothing is removed from the main footage: the export is longer by the insert's length, and captions,
overlays and chapters after it move with the footage."""
import json
import re
import shutil
import subprocess

import numpy as np
import pytest

from conftest import probe, run_script
from edl import Timeline
from edl_ops import _overlay, patch_section

DUR = 2.0


def frame(path, t, w, h):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ss", f"{t:.3f}", "-frames:v", "1",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(h, w, 3).astype(int)


def is_red(img):
    """The middle of the frame is red (the insert is padded to the main video's shape, so its edges are black)."""
    h, w = img.shape[:2]
    px = img[h // 2, w // 2]
    return px[0] > 200 and px[1] < 70 and px[2] < 70


def duration(path):
    return float(probe(path)["format"]["duration"])


def insert_layer(at, path="ins.mp4", dur=DUR, **kw):
    return {"id": "i1", "type": "video", "at": {"src": "main", "t": at}, "duration": dur, "path": path, "mode": "insert", **kw}


@pytest.fixture(scope="module")
def work(pipeline_workdir_9x16, tmp_path_factory):
    d = tmp_path_factory.mktemp("insert")
    for f in pipeline_workdir_9x16.glob("*.json"):
        shutil.copy(f, d / f.name)
    # a red 2 s clip with a tone, and a red picture
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"color=c=red:s=320x240:r=30:d={DUR}",
                    "-f", "lavfi", "-i", f"sine=f=440:d={DUR}", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
                    "-shortest", str(d / "ins.mp4")], check=True)
    base = json.loads((d / "edl.json").read_text())
    base["output"] = {**base["output"], "path": str(d / "base.mp4")}
    base["captions"] = {**(base.get("captions") or {}), "style": "off", "srt": False}
    (d / "base.json").write_text(json.dumps(base))
    return d


def render(work, name, layers, captions=False):
    edl = json.loads((work / "base.json").read_text())
    edl["output"] = {**edl["output"], "path": str(work / f"{name}.mp4")}
    if captions:
        edl["captions"] = {**edl["captions"], "style": "clean", "srt": True}
    edl = patch_section(edl, "overlays", {"items": layers}) if layers else edl
    (work / f"{name}.json").write_text(json.dumps(edl))
    run_script("render.py", work / f"{name}.json")
    return work / f"{name}.mp4"


@pytest.fixture(scope="module")
def timeline(work):
    return Timeline(work / "base.json")


@pytest.fixture(scope="module")
def spot(timeline):
    """A moment inside the second clip: its source time, and where it falls in the output."""
    c = timeline.clips[1]
    src = round(c["tin"] + 0.4, 3)
    return src, timeline.map_time("main", src)


@pytest.fixture(scope="module")
def base_mp4(work):
    return render(work, "plain", [])


@pytest.fixture(scope="module")
def inserted(work, spot):
    return render(work, "inserted", [insert_layer(spot[0])])


def test_insert_lengthens_output_by_duration(base_mp4, inserted):
    assert duration(inserted) == pytest.approx(duration(base_mp4) + DUR, abs=0.35)


def test_the_insert_plays_at_the_moment_and_the_main_video_resumes_where_it_left_off(base_mp4, inserted, spot, timeline):
    t = spot[1]
    w, h = timeline.out["width"], timeline.out["height"]
    during = frame(inserted, t + 1.0, w, h)
    assert is_red(during), "the red insert is on screen"
    after, expected = frame(inserted, t + DUR + 0.5, w, h), frame(base_mp4, t + 0.5, w, h)
    assert np.abs(after - expected).mean() < 14, "the main footage continues from the same source time"
    before, same = frame(inserted, max(0.1, t - 0.4), w, h), frame(base_mp4, max(0.1, t - 0.4), w, h)
    assert np.abs(before - same).mean() < 14, "nothing before the insert changes"


def test_the_insert_has_its_own_sound(inserted, spot):
    t = spot[1]
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t + 0.3:.2f}", "-t", "1.2", "-i", str(inserted), "-vn",
                          "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], capture_output=True, check=True).stdout
    assert np.abs(np.frombuffer(pcm, np.int16)).mean() > 200, "the insert's tone is heard"


def test_captions_after_insert_shift(work, spot):
    plain = render(work, "cap_plain", [], captions=True).with_suffix(".srt")
    moved = render(work, "cap_ins", [insert_layer(spot[0])], captions=True).with_suffix(".srt")

    def starts(p):
        return [float(h) * 3600 + float(m) * 60 + float(s.replace(",", "."))
                for h, m, s in re.findall(r"(\d+):(\d+):([\d,]+) -->", p.read_text(encoding="utf-8"))]
    a, b = starts(plain), starts(moved)
    assert len(a) == len(b) and len(a) > 3
    t = spot[1]
    for x, y in zip(a, b):
        assert y == pytest.approx(x + (DUR if x >= t else 0), abs=0.05)


def test_overlays_after_insert_shift(work, spot, timeline):
    from PIL import Image
    Image.new("RGB", (320, 320), (0, 0, 255)).save(work / "blue.png")
    late = round(timeline.clips[2]["tin"] + 0.3, 3)
    pip = {"id": "p", "type": "image", "at": {"src": "main", "t": late}, "duration": 0.8, "path": "blue.png",
           "mode": "pip", "position": "center"}
    out = render(work, "late", [insert_layer(spot[0]), pip])
    t_late = timeline.map_time("main", late) + DUR
    w, h = timeline.out["width"], timeline.out["height"]
    px = frame(out, t_late + 0.3, w, h)[h // 2, w // 2]
    assert px[2] > 150 and px[0] < 90, "the picture-in-picture is at its shifted time"


def test_two_overlapping_inserts_are_rejected(base_mp4, spot):
    edl = json.loads((base_mp4.parent / "base.json").read_text())
    with pytest.raises(ValueError, match="overlap"):
        patch_section(edl, "overlays", {"items": [insert_layer(10.0, dur=3.0), {**insert_layer(11.0, dur=3.0), "id": "i2"}]})


def test_an_insert_inside_a_cut_gap_goes_to_the_next_kept_moment(work, timeline, base_mp4):
    gap = next((a["tout"], b["tin"], b["t0"]) for a, b in zip(timeline.clips, timeline.clips[1:]) if b["tin"] - a["tout"] > 0.12)
    mid = round((gap[0] + gap[1]) / 2, 3)
    out = render(work, "gap", [insert_layer(mid)])
    assert duration(out) == pytest.approx(duration(base_mp4) + DUR, abs=0.35)
    w, h = timeline.out["width"], timeline.out["height"]
    assert is_red(frame(out, gap[2] + 1.0, w, h))


def test_overlay_accepts_insert_for_video_and_images_but_not_for_text():
    assert _overlay(insert_layer(5.0))["mode"] == "insert"
    assert _overlay({**insert_layer(5.0), "type": "image", "path": "a.png"})["mode"] == "insert"
    with pytest.raises(ValueError):
        _overlay({"type": "text", "at": {"src": "main", "t": 1}, "duration": 2, "text": "hi", "mode": "insert"})
