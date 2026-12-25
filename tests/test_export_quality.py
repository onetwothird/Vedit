"""What an export must keep of the original: its colours (phone HDR included), its smoothness and its bass."""
import subprocess
import sys
from pathlib import Path

import pytest
from common import ffmpeg_bin, ffprobe, output_fps, plain_color, save_json
from edl_ops import clip_edl
from proxy import make_proxy, needs_proxy, probe

ROOT = Path(__file__).resolve().parent.parent
BARS = ("0xB03A2E", "0x2E86C1", "0xD4AC0D", "0x1E8449")  # red, blue, yellow, green: 160 pixels each
TO_HDR = ("zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=2020:t={t}:m=2020_ncl:r=limited:npl=203,format=yuv420p10le")


def _ff(*args):
    subprocess.run([ffmpeg_bin("ffmpeg"), "-y", "-v", "error", *map(str, args)], check=True)


def _has_zscale():
    r = subprocess.run([ffmpeg_bin("ffmpeg"), "-hide_banner", "-filters"], capture_output=True, text=True)
    return " zscale " in r.stdout


zscale = pytest.mark.skipif(not _has_zscale(), reason="this ffmpeg has no zscale")


def _bars(path, *out, vf="null"):
    """One second of four colour bars, 640x360, in the kind of video `vf` and `out` make of it."""
    src = [a for c in BARS for a in ("-f", "lavfi", "-i", f"color=c={c}:s=160x360:r=30:d=1")]
    _ff(*src, "-filter_complex", "[0][1][2][3]hstack=4,format=gbrp,scale=out_color_matrix=bt709:out_range=tv,format=yuv444p,"
        f"setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,{vf}[v]", "-map", "[v]",
        "-c:v", "libx264", "-qp", 4, *out, path)
    return path


def _hdr(path, t):
    return _bars(path, "-color_primaries", "bt2020", "-color_trc", t, "-colorspace", "bt2020nc", vf=TO_HDR.format(t=t))


def _seen(path, x=0, w=1, at=0.5):
    """The four bars as a player that knows only ordinary colour shows them."""
    raw = subprocess.run([ffmpeg_bin("ffmpeg"), "-v", "error", "-ss", str(at), "-i", str(path), "-frames:v", "1", "-vf",
                          f"crop=iw*{w}:ih:iw*{x}:0,scale=64:36:in_color_matrix=bt709:in_range=tv:flags=accurate_rnd+full_chroma_int,format=rgb24", "-f", "rawvideo",
                          "-"], check=True, capture_output=True).stdout
    return [tuple(raw[(18 * 64 + 8 + 16 * k) * 3:][:3]) for k in range(4)]


def _off(seen):
    want = [tuple(int(c[i:i + 2], 16) for i in (2, 4, 6)) for c in BARS]
    return max(abs(a - b) for s, w in zip(seen, want) for a, b in zip(s, w))


def _render(tmp_path, **edl):
    out = tmp_path / "out.mp4"
    e = {"captions": {"enabled": False}, "output": {"path": str(out), "width": 640, "height": 360, "fps": 30}, **edl}
    save_json(e, tmp_path / "edl.json")
    r = subprocess.run([sys.executable, str(ROOT / "scripts" / "render.py"), str(tmp_path / "edl.json")], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr[-1500:]
    return out


def _one(src):
    return {"sources": {"main": str(src)}, "clips": [{"src": "main", "in": 0, "out": 1}]}


@zscale
@pytest.mark.parametrize("t", ["arib-std-b67", "smpte2084"])
@pytest.mark.parametrize("fit", ["crop", "blur", "pad"])
def test_phone_hdr_keeps_its_colours(tmp_path, t, fit):
    src = _hdr(tmp_path / "phone.mp4", t)
    assert _off(_seen(src)) > 40  # the problem itself: read as ordinary video, it is washed out
    e = {**_one(src), "fit": fit}
    if fit != "crop":  # a wide video in a square: the picture keeps its place across the frame
        e["output"] = {"path": str(tmp_path / "out.mp4"), "width": 640, "height": 640, "fps": 30}
    out = _render(tmp_path, **e)
    assert _off(_seen(out)) <= 22
    v = probe(out)["streams"][0]
    assert (v["color_transfer"], v["color_space"], v["pix_fmt"]) == ("bt709", "bt709", "yuv420p")


@zscale
def test_an_hdr_zoom_keeps_its_colours(tmp_path):
    e = _one(_hdr(tmp_path / "phone.mp4", "arib-std-b67"))
    e["clips"][0]["zoom"] = {"from": 1.0, "to": 1.02}
    assert _off(_seen(_render(tmp_path, **e))) <= 22


@zscale
@pytest.mark.parametrize("mode", ["full", "insert"])
def test_an_hdr_video_laid_over_an_ordinary_one_keeps_its_colours(tmp_path, mode):
    _ff("-f", "lavfi", "-i", "color=c=gray:s=640x360:r=30:d=2", "-pix_fmt", "yuv420p", tmp_path / "main.mp4")
    ov = {"type": "video", "path": str(_hdr(tmp_path / "phone.mp4", "arib-std-b67")), "at": 0.5, "duration": 1, "mode": mode, "fade": 0}
    out = _render(tmp_path, sources={"main": str(tmp_path / "main.mp4")}, clips=[{"src": "main", "in": 0, "out": 2}], overlays=[ov])
    assert _off(_seen(out, at=1.0)) <= 22


@pytest.mark.parametrize("kind", ["full range", "bt601", "photo", "png"])
def test_other_kinds_of_colour_become_ordinary_ones(tmp_path, kind):
    """Clips are joined end to end, so each must be stored the same way or one of them plays in the wrong colours."""
    if kind == "full range":
        src = _bars(tmp_path / "a.mp4", "-color_range", "pc", vf="scale=out_range=pc,format=yuvj420p")
    elif kind == "bt601":
        src = _bars(tmp_path / "a.mp4", "-colorspace", "smpte170m", vf="scale=out_color_matrix=bt601,format=yuv420p")
    else:
        src = tmp_path / "a.png"
        _ff("-i", _bars(tmp_path / "b.mp4"), "-frames:v", 1, src)
        if kind == "photo":  # a JPEG holds its colours the older way, in full range
            _ff("-i", src, "-vf", "scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p", "-q:v", 1, tmp_path / "a.jpg")
            src = tmp_path / "a.jpg"
    out = _render(tmp_path, **_one(src))
    v = probe(out)["streams"][0]
    assert (v["color_space"], v.get("color_range"), v["pix_fmt"]) == ("bt709", "tv", "yuv420p")
    assert _off(_seen(out)) <= 8


def test_ordinary_video_is_left_alone():
    assert plain_color({"color_transfer": "bt709", "color_space": "bt709", "color_range": "tv"}) == []
    assert plain_color({}) == []


@zscale
def test_the_preview_shows_hdr_in_its_colours_too(tmp_path):
    src = _hdr(tmp_path / "phone.mp4", "arib-std-b67")
    assert needs_proxy(probe(src))
    assert _off(_seen(make_proxy(src, tmp_path / "wd"))) <= 26


@pytest.mark.parametrize("average,real,want", [
    (30, 30, 30), (29.97, 29.97, 30), (59.94, 59.94, 60), (23.976, 23.976, 24), (25, 25, 25), (15, 15, 15), (144, 144, 60),
    (29.87, 30, 30), (23.4, 30, 30), (47.2, 60, 60), (22, 60, 60),  # uneven: pictures are missing, the rate is the real one
    (28.6, 120, 30), (24.4, 90000, 30), (41, 1000, 60),              # uneven, and the file names no usable rate
])
def test_an_uneven_frame_rate_is_not_rounded_down(average, real, want):
    assert output_fps({"fps": average, "rate": real}) == want


def test_a_file_says_both_its_frame_rates(tmp_path):
    _ff("-f", "lavfi", "-i", "testsrc=s=160x90:r=30:d=4", "-vf", "select='mod(n,4)'", "-fps_mode", "vfr", tmp_path / "a.mp4")
    i = ffprobe(tmp_path / "a.mp4")
    assert i["fps"] < 24 and i["rate"] == 30 and output_fps(i) == 30


H = {"id": "h01", "start": 1.0, "end": 9.0, "w0": 0, "w1": 0, "score": 80, "title": "Peak", "features": {}}


@pytest.mark.parametrize("mode,voice", [("game", False), ("event", False), ("speech", True)])
def test_only_speech_gets_the_voice_clean_up(tmp_path, mode, voice):
    save_json({"name": "main", "probe": {"path": "x.mp4", "duration": 20.0, "fps": 60, "rate": 60}, "silences": []},
              tmp_path / "analysis.main.json")
    assert clip_edl(tmp_path, {**H, "mode": mode}, "shorts", None, None)["audio"]["voice_polish"] is voice


def _level(path, hz):
    r = subprocess.run([ffmpeg_bin("ffmpeg"), "-hide_banner", "-i", str(path), "-af",
                        f"bandpass=f={hz}:t=q:w=8,bandpass=f={hz}:t=q:w=8,atrim=1:3,volumedetect", "-f", "null", "-"], capture_output=True, text=True)
    return float(r.stderr.split("mean_volume:")[1].split()[0])


@pytest.mark.parametrize("voice", [False, True])
def test_bass_stays_unless_the_voice_is_cleaned_up(tmp_path, voice):
    _ff("-f", "lavfi", "-i", "color=c=gray:s=640x360:r=30:d=4", "-f", "lavfi", "-i", "sine=f=40:d=4", "-f", "lavfi", "-i", "sine=f=1000:d=4",
        "-filter_complex", "[1][2]amix=2[a]", "-map", "0:v", "-map", "[a]", "-pix_fmt", "yuv420p", tmp_path / "a.mp4")
    out = _render(tmp_path, sources={"main": str(tmp_path / "a.mp4")}, clips=[{"src": "main", "in": 0, "out": 4}],
                  audio={"voice_polish": voice})
    before, after = (_level(f, 40) - _level(f, 1000) for f in (tmp_path / "a.mp4", out))
    assert (abs(after - before) < 1.5) is not voice, (before, after)


@pytest.mark.parametrize("edit", [
    {"clips": [{"src": "main", "in": 0, "out": 2}]}, {"clips": [{"src": "main", "in": 0, "out": 0.5}]},
    {"clips": [{"src": "sound", "in": 0, "out": 2, "mute": True}]}, {"clips": [{"src": "sound", "in": 0, "out": 2, "volume": 0}]},
    {"clips": [{"src": "sound", "in": 0, "out": 4}], "overlays": [{"type": "video", "path": "silent.mp4", "at": 1, "duration": 2, "mode": "insert"}]},
], ids=["no sound", "half a second", "muted", "volume 0", "silent insert"])
def test_a_short_silent_clip_can_be_exported(tmp_path, edit):
    pic = ("-f", "lavfi", "-i", "color=c=gray:s=640x360:r=30:d=4")
    _ff(*pic, "-pix_fmt", "yuv420p", tmp_path / "main.mp4")
    _ff(*pic, "-f", "lavfi", "-i", "sine=d=4", "-pix_fmt", "yuv420p", tmp_path / "sound.mp4")
    _ff(*pic, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=4", "-shortest", "-pix_fmt", "yuv420p", tmp_path / "silent.mp4")
    out = _render(tmp_path, sources={"main": str(tmp_path / "main.mp4"), "sound": str(tmp_path / "sound.mp4")}, **edit)
    want = sum(c["out"] - c["in"] for c in edit["clips"]) + sum(o["duration"] for o in edit.get("overlays", []))
    assert abs(ffprobe(out)["duration"] - want) < 0.07


def test_faint_noise_in_a_short_clip_is_not_raised_to_full_volume(tmp_path):
    _ff("-f", "lavfi", "-i", "color=c=gray:s=640x360:r=30:d=4", "-f", "lavfi", "-i", "anoisesrc=d=4:c=pink:a=0.5,volume=-60dB",
        "-pix_fmt", "yuv420p", "-c:a", "pcm_s24le", tmp_path / "a.mkv")
    out = _render(tmp_path, sources={"main": str(tmp_path / "a.mkv")}, clips=[{"src": "main", "in": 0, "out": 2}])
    r = subprocess.run([ffmpeg_bin("ffmpeg"), "-hide_banner", "-i", str(out), "-af", "volumedetect", "-vn", "-f", "null", "-"], capture_output=True, text=True)
    assert float(r.stderr.split("mean_volume:")[1].split()[0]) < -60
