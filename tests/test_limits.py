"""How far an edit can go. The engine, the editor's operations and the website's check allow the same things, and a layer
can be put anywhere in the frame at any size."""
import copy
import json
import subprocess

import numpy as np
import pytest
from test_big_edits import at, export, film  # noqa: F401
from test_transitions import frame, probe

import edl_check
import edl_ops
import studio_server
import studio_stories
from edl import MAX_FADE, TRANSITION_RANGE

BASE = {"sources": {"main": "a.mp4"}, "clips": [{"in": 0, "out": 6}]}


def both(edl: dict) -> None:
    edl_check.check(copy.deepcopy(edl))


def layers(*items) -> dict:
    e = edl_ops.patch_section(BASE, "overlays", {"items": list(items)})
    both(e)
    return e["overlays"]


def text(i=0, **k):
    return {"id": f"t{i}", "type": "text", "text": "Hi", "at": at(1), "duration": 1, **k}


def test_an_edit_can_have_thousands_of_layers_and_pieces():
    assert len(layers(*[text(i) for i in range(2000)])) == 2000
    with pytest.raises(ValueError, match="at most 2000"):
        edl_ops.patch_section(BASE, "overlays", {"items": [text(i) for i in range(2001)]})
    assert edl_check.MAX_OVERLAYS == edl_ops.MAX_OVERLAYS and edl_check.MAX_CLIPS == edl_ops.MAX_PIECES == 5000
    pieces = [{"in": i, "out": i + 0.5} for i in range(3000)]
    both(edl_ops.patch_section(BASE, "clips", {"items": pieces}))


@pytest.mark.parametrize("speed", [0.1, 8, 16])
def test_speed_goes_from_a_tenth_to_sixteen_times(speed):
    both(edl_ops.patch_section(BASE, "framing", {"speed": speed}))
    both(edl_ops.patch_section(BASE, "clips", {"items": [{"in": 0, "out": 6, "speed": speed}]}))


@pytest.mark.parametrize("speed", [0.09, 16.5])
def test_speed_past_that_is_refused(speed):
    with pytest.raises(ValueError):
        edl_ops.patch_section(BASE, "framing", {"speed": speed})
    with pytest.raises(ValueError):
        both({**BASE, "clips": [{"in": 0, "out": 6, "speed": speed}]})


def test_zoom_text_sound_transitions_and_fades_go_further():
    both(edl_ops.patch_section(BASE, "framing", {"zoom": 10}))
    layers(text(text="long " * 199, size=5))
    layers({"id": "s", "type": "sound", "sound": "pop", "at": at(1), "duration": 1, "volume": 4})
    assert TRANSITION_RANGE == (0.1, 3.0) and MAX_FADE == 10
    both(edl_ops.patch_section(BASE, "transition", {"type": "crossfade", "duration": 3, "fade_in": 10, "fade_out": 10}))


def test_more_clips_videos_and_scenes():
    assert studio_server.AnalyzeBody(max_clips=200).max_clips == 200
    assert studio_stories.MAX_SCENES == 500 and studio_stories.MAX_TEXT == 5000


def test_a_layer_can_be_put_anywhere():
    [t, p] = layers(text(x=0.25, y=0.8), {"id": "p", "type": "image", "path": "p.png", "mode": "pip", "at": at(1), "duration": 1,
                                          "x": 0.5, "y": 0.1, "scale": 0.9, "opacity": 0.4})
    assert (t["x"], t["y"]) == (0.25, 0.8) and (p["x"], p["y"], p["scale"], p["opacity"]) == (0.5, 0.1, 0.9, 0.4)
    for bad in ({"x": 1.2}, {"y": -0.1}, {"x": "left"}, {"y": True}, {"x": float("nan")}):
        with pytest.raises(ValueError):
            edl_ops.patch_section(BASE, "overlays", {"items": [text(**bad)]})
        with pytest.raises(ValueError):
            both({**BASE, "overlays": [text(**bad)]})


def spot(f: np.ndarray, x: float, y: float) -> tuple[int, ...]:
    return tuple(int(v) for v in f[int(y * f.shape[0]), int(x * f.shape[1])])


def test_the_export_draws_a_layer_where_it_was_put(film):  # noqa: F811
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=blue:s=320x180:r=30:d=3", "-f", "lavfi", "-i", "sine=d=3",
                    "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", str(film / "blue.mp4")], check=True)
    pic = {"id": "p", "type": "image", "path": str(film / "pic.png"), "mode": "pip", "fade": 0, "at": at(0), "duration": 2, "x": 0.75, "y": 0.25, "scale": 0.3}
    words = {"id": "t", "type": "text", "text": "IIIIII", "at": at(0), "duration": 2, "x": 0.3, "y": 0.8, "color": "#FFFFFF"}
    f = frame(export(film, "placed", sources={"main": str(film / "blue.mp4")}, clips=[{"in": 0, "out": 2}], overlays=[pic, words]), 1, 90, 160)
    assert spot(f, 0.75, 0.25)[0] > 180 and spot(f, 0.55, 0.25)[0] < 80 and spot(f, 0.75, 0.45)[0] < 80
    white = np.argwhere((f > 150).all(axis=2))
    assert len(white) and abs(white[:, 1].mean() / 90 - 0.3) < 0.04 and abs(white[:, 0].mean() / 160 - 0.8) < 0.03


def test_the_fastest_and_slowest_speeds_export(film):  # noqa: F811
    for speed, seconds in ((16, 60 / 16), (0.1, 5)):
        out = export(film, f"speed{speed}", clips=[{"in": 0, "out": seconds * speed, "speed": speed}])
        got = probe(out)
        assert float(got["format"]["duration"]) == pytest.approx(seconds, abs=0.08), json.dumps(got["format"])
