"""Activity scoring for game and event footage: loud bursts, fast motion and scene cuts, with or without speech."""
import subprocess

import pytest

from activity import ACTIVITY_WEIGHTS, activity_profile, find_activity_highlights
from common import ffmpeg_bin, ffprobe, save_json


def make_clip(path, duration=60, bursts=(), motion=(), audio="quiet"):
    """A 320x240 test video. bursts/motion: [(start, end)] seconds of loud noise / a fast-moving box.
    audio: "quiet" (a faint tone), "loud" (constant noise) or None (no audio track at all)."""
    def inside(spans, t="t"):
        return "+".join(f"between({t},{a},{b})" for a, b in spans) or "0"

    # a checkerboard that flips every frame inside the motion spans, flat gray elsewhere
    video = (f"color=c=gray:s=320x240:r=15:d={duration},"
             f"geq=lum='128+110*({inside(motion, 'T')})*(mod(floor(X/40)+N,2)*2-1)':cb=128:cr=128")
    cmd = [ffmpeg_bin("ffmpeg"), "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", video]
    if audio:
        tone = "0.01*sin(2*PI*220*t)" if audio == "quiet" else "0.5*(random(0)-0.5)"
        expr = f"{tone}+({inside(bursts)})*(random(0)-0.5)*1.6"
        cmd += ["-f", "lavfi", "-i", f"aevalsrc='{expr}':s=16000:d={duration}", "-c:a", "aac"]
    cmd += ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-t", str(duration), str(path)]
    subprocess.run(cmd, check=True)
    return path


def workdir(tmp_path, video):
    wd = tmp_path / "wd"
    wd.mkdir(exist_ok=True)
    save_json({"name": "main", "probe": ffprobe(video), "silences": []}, wd / "analysis.main.json")
    return wd


@pytest.fixture(scope="module")
def bursts_clip(tmp_path_factory):
    d = tmp_path_factory.mktemp("bursts")
    return make_clip(d / "bursts.mp4", bursts=[(12, 14), (31, 33), (50, 52)]), d


def test_peaks_land_on_known_bursts(bursts_clip):
    video, d = bursts_clip
    hs, why = find_activity_highlights(workdir(d, video), "game", max_clips=3)
    assert why is None and len(hs) == 3
    for t in (13, 32, 51):
        assert sum(h["start"] <= t <= h["end"] for h in hs) == 1
    spans = sorted((h["start"], h["end"]) for h in hs)
    assert all(a[1] <= b[0] for a, b in zip(spans, spans[1:])), "clips must not overlap"


def test_clip_length_and_padding(bursts_clip):
    video, d = bursts_clip
    hs, _ = find_activity_highlights(workdir(d, video), "game", max_clips=3)
    for h in hs:
        assert 15 <= h["end"] - h["start"] <= 60
        assert h["id"].startswith("h") and 0 <= h["score"] <= 100 and h["title"].startswith("Peak at ")
        assert h["mode"] == "game", "the edit builder tells activity clips from speech clips by this key"
    burst = {13: 12, 32: 31, 51: 50}
    for t, b in burst.items():
        h = next(h for h in hs if h["start"] <= t <= h["end"])
        assert b - 8 <= h["start"] <= b - 2, "a clip starts about five seconds before its peak"


def test_no_audio_track_ranks_by_motion(tmp_path):
    video = make_clip(tmp_path / "screen.mp4", motion=[(20, 22), (44, 46)], audio=None)
    hs, why = find_activity_highlights(workdir(tmp_path, video), "game", max_clips=2)
    assert why is None
    for t in (21, 45):
        assert sum(h["start"] <= t <= h["end"] for h in hs) == 1


def test_short_video_is_one_clip(tmp_path):
    video = make_clip(tmp_path / "short.mp4", duration=10, bursts=[(4, 6)])
    hs, why = find_activity_highlights(workdir(tmp_path, video), "event")
    assert why is None and len(hs) == 1
    assert hs[0]["start"] == 0 and hs[0]["end"] == pytest.approx(10, abs=0.6)


@pytest.mark.parametrize("audio", ["quiet", "loud", None])
def test_flat_video_returns_no_activity(tmp_path, audio):
    video = make_clip(tmp_path / "flat.mp4", audio=audio)
    assert find_activity_highlights(workdir(tmp_path, video), "game") == ([], "no_activity")


def test_profile_is_normalised_and_cached(bursts_clip):
    video, d = bursts_clip
    wd = workdir(d, video)
    p = activity_profile(video, 1.0, wd)
    assert p["hop"] == 1.0 and p["duration"] == pytest.approx(60, abs=0.5)
    for key in ("loud", "motion", "cuts"):
        assert len(p[key]) == len(p["loud"]) and all(0 <= v <= 1 for v in p[key])
    assert max(p["loud"][12:14]) > 0.8 and max(p["loud"][20:28]) < 0.2
    assert (wd / "activity.main.json").is_file()
    assert activity_profile(video, 1.0, wd) == p


def test_game_favours_loudness_event_favours_cuts():
    g, e = ACTIVITY_WEIGHTS["game"], ACTIVITY_WEIGHTS["event"]
    assert g["loud"] > e["loud"] and g["motion"] > e["motion"]
    assert e["cuts"] > g["cuts"]
    with pytest.raises(ValueError):
        find_activity_highlights(None, "podcast")
