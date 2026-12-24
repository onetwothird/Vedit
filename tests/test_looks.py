"""Filters, transitions, effects, sounds, text styles and pieces: the rules an edit must pass, and what the export draws."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import edl_check  # noqa: E402
import looks  # noqa: E402
import render  # noqa: E402
import sfx  # noqa: E402
from edl_ops import kept_ranges, patch_section  # noqa: E402

FF = shutil.which("ffmpeg")
needs_ffmpeg = pytest.mark.skipif(not FF, reason="ffmpeg is not installed")
EDL = {"sources": {"main": "a.mp4"}, "clips": [{"in": 0, "out": 3, "crop_x": 0.5}], "output": {"aspect": "9:16", "fps": 30}}


def pixel(vf: str, rgb: str, t: float = 0.0) -> tuple[int, ...]:
    """The middle pixel of a flat `rgb` picture after the filters `vf`, at `t` seconds."""
    r = subprocess.run([FF, "-v", "error", "-f", "lavfi", "-i", f"color=c=0x{rgb}:s=64x64:r=30:d={t + 0.2},format=gbrp", "-vf",
                        f"{vf},select='gte(t,{t})',format=rgb24,crop=1:1:32:32", "-frames:v", "1", "-f", "rawvideo", "-"],
                       capture_output=True, check=True)
    return tuple(r.stdout[:3])


def test_the_app_previews_the_same_numbers():
    saved = json.loads((ROOT / "app/src/edit/looks.json").read_text(encoding="utf-8"))
    assert saved == json.loads(json.dumps(looks.shared())), "run: python scripts/looks.py > app/src/edit/looks.json"


def test_every_sound_is_made_and_as_long_as_the_app_says(tmp_path):
    import wave
    assert set(sfx.SOUNDS) == set(looks.SOUNDS)
    for name, seconds in looks.SOUNDS.items():
        with wave.open(str(sfx.sound_file(name, tmp_path)), "rb") as w:
            assert w.getnframes() / w.getframerate() == pytest.approx(seconds, abs=0.01)
    with pytest.raises(ValueError):
        sfx.sound_file("../../secret", tmp_path)


def test_the_app_ships_every_sound_it_previews():
    import subprocess
    folder = ROOT / "app/public/sfx"
    assert {p.stem for p in folder.glob("*.mp3")} == set(looks.SOUNDS)
    ignored = subprocess.run(["git", "check-ignore", *(f"app/public/sfx/{n}.mp3" for n in looks.SOUNDS)],
                             cwd=ROOT, capture_output=True, text=True)
    assert ignored.stdout == ""  # *.mp3 is ignored elsewhere: left out of git, the app would be silent


# ---- the rules -------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("section, patch", [
    ("color", {"filter": "vivid,movie=/etc/passwd"}),
    ("transition", {"type": "fade:x=1"}), ("transition", {"fade_out": 60}),
    ("clips", {"items": []}), ("clips", {"items": [{"in": 0, "out": 1}], "extra": 1}),
    ("clips", {"items": [{"in": 0}]}), ("clips", {"items": [{"in": 2, "out": 2}]}), ("clips", {"items": [{"words": [3, 1]}]}),
    ("clips", {"items": [{"in": 0, "out": 1, "speed": 40}]}), ("clips", {"items": [{"in": 0, "out": 1, "src": "other"}]}),
    ("clips", {"items": [{"in": 0, "out": 1, "color": {"lut": "/etc/passwd"}}]}), ("clips", {"items": [{"in": 0, "out": 1, "vf": "x"}]}),
    ("clips", {"items": [{"in": 0, "out": 1, "transition": {"type": "bad"}}]}),
    ("overlays", {"items": [{"type": "effect", "effect": "movie=x", "at": {"src": "main", "t": 0}, "duration": 1}]}),
    ("overlays", {"items": [{"type": "effect", "effect": "shake", "strength": 9, "at": {"src": "main", "t": 0}, "duration": 1}]}),
    ("overlays", {"items": [{"type": "sound", "sound": "../x", "at": {"src": "main", "t": 0}, "duration": 1}]}),
    ("overlays", {"items": [{"type": "text", "text": "a", "color": "red:x", "at": {"src": "main", "t": 0}, "duration": 1}]}),
    ("overlays", {"items": [{"type": "text", "text": "a", "font": "C:/x.ttf", "at": {"src": "main", "t": 0}, "duration": 1}]}),
])
def test_a_bad_setting_is_refused(section, patch):
    with pytest.raises(ValueError):
        patch_section(EDL, section, patch)


def test_pieces_can_be_split_reordered_and_sped_up():
    items = [{"in": 1.5, "out": 3, "crop_x": 0.5, "speed": 0.5}, {"in": 0, "out": 1.5, "flip": True, "transition": {"type": "zoom", "duration": 0.4}}]
    e = patch_section(EDL, "clips", {"items": items})
    assert e["clips"] == items and EDL["clips"] == [{"in": 0, "out": 3, "crop_x": 0.5}]
    assert kept_ranges(e, {}) == [(1.5, 3.0), (0, 1.5)]
    edl_check.check(e)


def test_everything_the_editor_sends_also_passes_the_websites_check():
    e = EDL
    for section, patch in (
            ("color", {"filter": "teal", "filter_strength": 0.5, "warmth": 0.3}),
            ("transition", {"type": "circle_open", "duration": 0.4, "fade_in": 0.5, "fade_out": 1}),
            ("overlays", {"items": [
                {"type": "effect", "effect": "shake", "at": {"src": "main", "t": 1}, "duration": 1},
                {"type": "sound", "sound": "boom", "at": {"src": "main", "t": 1}, "duration": 1.6},
                {"id": "t1", "type": "text", "text": "ACE", "color": "ffd400", "font": "Anton", "box": False, "anim": "rise",
                 "at": {"src": "main", "t": 1}, "duration": 1}]})):
        e = patch_section(e, section, patch)
        edl_check.check_patch(e, section)
    edl_check.check(e)
    assert e["overlays"][2]["color"] == "#FFD400"


# ---- the export ------------------------------------------------------------------------------------------------

@needs_ffmpeg
@pytest.mark.parametrize("name", list(looks.FILTERS))
def test_a_filter_draws_the_formula_the_preview_uses(name):
    look, rgb = looks.color_look(name, 0.8, 0.25), (150, 96, 60)
    want = []
    for r in range(3):
        v = min(1.0, max(0.0, sum(look["m"][r][c] * rgb[c] / 255 for c in range(3))))
        want.append(round(255 * min(1.0, max(0.0, look["gain"][r] * v ** look["power"][r] + look["lift"][r]))))
    got = pixel(",".join(looks.color_look_filters(look)[:-1]), "%02x%02x%02x" % rgb)
    assert all(abs(a - b) <= 3 for a, b in zip(got, want)), f"{got} {want}"


def test_no_filter_or_none_of_it_changes_nothing():
    assert looks.color_look(None) is None and looks.color_look("noir", 0) is None
    assert render.color_filters({}, ".") == []


@needs_ffmpeg
def test_every_effect_runs_inside_its_span_and_leaves_the_rest_alone(tmp_path):
    src = "testsrc2=s=108x192:r=30:d=1.2,format=yuv420p"
    def frames(graph):
        r = subprocess.run([FF, "-v", "error", "-f", "lavfi", "-i", src, "-filter_complex", graph, "-map", "[o]", "-f", "framemd5", "-"],
                           capture_output=True, text=True)
        assert r.returncode == 0, r.stderr[-600:]
        return [ln.split(",")[-1].strip() for ln in r.stdout.splitlines() if ln and ln[0] != "#"]
    plain = frames("[0:v]format=yuv420p[o]")
    for name in looks.EFFECTS:
        lines, out = looks.effect_graph([{"effect": name, "a": 0.4, "b": 0.8, "s": 1.0}], "0:v", 108, 192, 30)
        got = frames(";".join([*lines, f"[{out}]null[o]"]))
        assert len(got) == len(plain), name
        assert any(got[i] != plain[i] for i in range(12, 24)), f"{name} does nothing"


@needs_ffmpeg
def test_every_transition_type_exists_in_ffmpeg():
    text = subprocess.run([FF, "-hide_banner", "-h", "filter=xfade"], capture_output=True, text=True).stdout
    assert [x for x in looks.XFADE.values() if f" {x} " not in text] == []


@needs_ffmpeg
def test_a_whole_edit_with_everything_on_it_exports_at_the_right_length(tmp_path):
    src = tmp_path / "game.mp4"
    subprocess.run([FF, "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4", "-f", "lavfi", "-i", "sine=f=300:d=4",
                    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(src)], check=True)
    at = lambda t: {"src": "main", "t": t}  # noqa: E731
    e = {"sources": {"main": str(src)}, "fit": "blur", "clips": [
            {"in": 2, "out": 3, "speed": 0.5}, {"in": 0, "out": 1, "transition": {"type": "zoom", "duration": 0.4}, "flip": True},
            {"in": 3, "out": 3.5, "transition": {"type": "none"}}, {"in": 1, "out": 2}],
         "output": {"aspect": "9:16", "fps": 30, "width": 180, "height": 320, "path": str(tmp_path / "out.mp4")},
         "captions": {"enabled": False, "style": "clean", "srt": False}, "color": {"filter": "neon", "warmth": 0.2},
         "transition": {"type": "whip", "duration": 0.3, "fade_in": 0.3, "fade_out": 0.4},
         "overlays": [{"type": "effect", "effect": fx, "at": at(2.2), "duration": 0.6} for fx in looks.EFFECTS]
         + [{"type": "sound", "sound": "boom", "at": at(0.5), "duration": 1.6, "volume": 1.2}]
         + [{"id": f"t{i}", "type": "text", "text": "ACE it's 100%", "at": at(2.1), "duration": 1, "anim": a, "box": i % 2 == 0,
             "color": "#FFD400", "font": "Anton"} for i, a in enumerate(looks.ANIMS)]}
    edl_check.check(e)
    f = tmp_path / "e.edl.json"
    f.write_text(json.dumps(e), encoding="utf-8")
    r = subprocess.run([sys.executable, str(ROOT / "scripts/render.py"), str(f)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr[-1500:]
    d = subprocess.run([FF.replace("ffmpeg", "ffprobe"), "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(tmp_path / "out.mp4")],
                       capture_output=True, text=True).stdout
    assert float(d) == pytest.approx(4.5, abs=0.1)
