"""An edit has no size limit: the filter graph goes to ffmpeg through a file (Windows refuses a command over 32,767
characters, which some sixty text layers fill), and videos that would all be open at once are joined in rounds."""
import json
import subprocess
from pathlib import Path

import numpy as np
import pytest

import render
from edl import Timeline
from test_transitions import fake_tl, frame, pcm, probe, run_script


@pytest.fixture(scope="module")
def film(tmp_path_factory):
    d = tmp_path_factory.mktemp("big")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=62", "-f", "lavfi", "-i", "sine=f=330:d=62",
                    "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", str(d / "src.mp4")], check=True)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=red:s=64x64:d=1", "-frames:v", "1", str(d / "pic.png")], check=True)
    return d


def export(film: Path, name: str, **edl) -> Path:
    e = {"sources": {"main": str(film / "src.mp4")}, "clips": [{"in": 0, "out": 6}], "captions": {"enabled": False}, "audio": {"normalize": False},
         "output": {"path": str(film / f"{name}.mp4"), "width": 90, "height": 160, "fps": 30, "preset": "ultrafast"}, **edl}
    (film / f"{name}.json").write_text(json.dumps(e), encoding="utf-8")
    run_script("render.py", film / f"{name}.json")
    return film / f"{name}.mp4"


def length(p: Path) -> float:
    return float(probe(p)["format"]["duration"])


def at(t: float) -> dict:
    return {"src": "main", "t": t}


def test_hundreds_of_layers_are_exported(film):
    layers = [{"id": f"t{i}", "type": "text", "text": f"Layer {i}", "at": at(6 * i / 120), "duration": 0.4, "anim": "rise"} for i in range(120)]
    layers += [{"id": f"s{i}", "type": "sound", "sound": "pop", "at": at(6 * i / 250), "duration": 0.4} for i in range(250)]
    layers += [{"id": f"p{i}", "type": "image", "path": str(film / "pic.png"), "mode": "pip", "position": "bottom-left", "fade": 0,
                "at": at(6 * i / 90), "duration": 6 / 90} for i in range(90)]
    out = export(film, "layers", overlays=layers)
    assert length(out) == pytest.approx(6, abs=0.05)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(out), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    spot = np.frombuffer(raw, np.uint8).reshape(-1, 160, 90, 3)[:, 145, 20].astype(int)
    red = (spot[:, 0] > 180) & (spot[:, 1] < 70)
    assert red.all(), f"the video shows through the picture layers on frames {np.flatnonzero(~red)[:9]}"  # one ends where the next begins


def test_many_transitions_join_in_rounds_and_nothing_moves(film):
    clips = [{"in": i * 1.2, "out": i * 1.2 + 0.6} for i in range(50)]
    plain = export(film, "plain", clips=clips)
    faded = export(film, "faded", clips=clips, transition={"type": "crossfade", "duration": 0.2})
    assert length(faded) == pytest.approx(length(plain), abs=0.05) and length(plain) == pytest.approx(30, abs=0.05)
    for k in (0, 23, 24, 25, 37, 49):  # the middle of a piece is that piece, however many rounds came before
        d = abs(frame(plain, k * 0.6 + 0.3, 90, 160) - frame(faded, k * 0.6 + 0.3, 90, 160)).mean()
        assert d < 8, f"piece {k} shows another moment ({d:.1f})"
    a, b = pcm(plain), pcm(faded)
    assert abs(len(a) - len(b)) < 800
    n = min(len(a), len(b))
    assert abs(a[:n] - b[:n]).mean() < 400


def test_pieces_with_a_hard_cut_between_them_share_one_input():
    tl = fake_tl([2.0, 3.0, 1.5, 1.0])
    cuts = [x for x in render.plan_transitions(tl) if x["after"] == 1]
    spans = render.spans_of(tl.clips, [Path(f"{i}.mkv") for i in range(4)], cuts)
    assert [[p.name for p in s["files"]] for s in spans] == [["0.mkv", "1.mkv"], ["2.mkv", "3.mkv"]]
    assert [s["dur"] for s in spans] == [5.0, 2.5]


@pytest.mark.parametrize("line, want", [
    ("ffmpeg version 6.1.1-essentials_build-www.gyan.dev Copyright", "-filter_complex_script"),
    ("ffmpeg version n4.4.2 Copyright", "-filter_complex_script"),
    ("ffmpeg version 7.0 Copyright", "-/filter_complex"),
    ("ffmpeg version 9.0.2-full_build-www.gyan.dev Copyright", "-/filter_complex"),
    ("ffmpeg version N-118000-g1234567 Copyright", "-/filter_complex")])
def test_the_graph_file_option_fits_the_ffmpeg_version(line, want):
    assert render.graph_option(line) == want


def test_a_sound_used_twice_is_read_once(film):
    sounds = [{"id": k, "type": "sound", "sound": "pop", "at": at(t), "duration": 0.3} for k, t in (("a", 0.5), ("b", 1))]
    (film / "twice.json").write_text(json.dumps({"sources": {"main": str(film / "src.mp4")}, "clips": [{"in": 0, "out": 2}], "output": {"path": "x.mp4"},
                                                 "overlays": sounds}), encoding="utf-8")
    inputs, graph, labels = render.sound_layers(Timeline(film / "twice.json"), 3)
    assert inputs.count("-i") == 1 and len(labels) == 2 and graph[0].startswith("[3:a]") and "asplit=2" in graph[0]
