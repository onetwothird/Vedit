"""The size of the finished video: a shape (a preset or any W:H) at a chosen resolution."""

from edl import RESOLUTIONS, frame_size, parse_aspect


def test_presets_keep_their_usual_size():
    assert frame_size("9:16", 1080) == (1080, 1920)
    assert frame_size("16:9", 1080) == (1920, 1080)
    assert frame_size("1:1", 1080) == (1080, 1080)
    assert frame_size("4:5", 1080) == (1080, 1350)


def test_the_resolution_is_the_short_side_and_sizes_are_even():
    assert frame_size("16:9", 720) == (1280, 720)
    assert frame_size("9:16", 2160) == (2160, 3840)
    assert frame_size("21:9", 1080) == (2520, 1080)
    w, h = frame_size("3:4", 1000)
    assert w % 2 == 0 and h % 2 == 0 and (w, h) == (1000, 1332)


def test_parse_aspect_accepts_presets_and_custom_shapes_within_limits():
    assert parse_aspect("9:16") == (9, 16)
    assert parse_aspect("21:9") == (21, 9)
    for bad in ("5:1", "1:5", "0:9", "9x16", "a:b", "", None, 16, "9:16:1"):
        assert parse_aspect(bad) is None


def test_resolutions_are_named_by_their_short_side():
    assert RESOLUTIONS == {"480p": 480, "720p": 720, "1080p": 1080, "1440p": 1440, "2160p": 2160}


def test_a_timeline_uses_the_chosen_shape_and_resolution(pipeline_workdir):
    from common import load_json, save_json
    from edl import Timeline
    path = pipeline_workdir / "edl.json"
    e = load_json(path)
    e["output"] = {**(e.get("output") or {}), "aspect": "21:9", "resolution": "720p"}
    e["output"].pop("width", None)
    e["output"].pop("height", None)
    save_json(e, path)
    out = Timeline(path).out
    assert (out["width"], out["height"]) == (1680, 720)
    assert Timeline(path, aspect="9:16").out["width"] == 720  # another format of the same edit keeps the resolution
