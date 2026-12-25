"""A recording with the game and the microphone on separate tracks keeps both, and one with a full mix doubles nothing."""
import subprocess

import numpy as np
import pytest
from common import ffmpeg_bin
from proxy import make_proxy
from soundtracks import choose, sound_in, sound_tracks
from test_export_quality import _render

SR = 48000


def _ff(*args):
    subprocess.run([ffmpeg_bin("ffmpeg"), "-y", "-v", "error", *map(str, args)], check=True)


def _noise(seed, level=0.1, n=80000):
    return np.random.default_rng(seed).normal(0, level, n)


GAME, MIC, MUSIC, NONE = _noise(1), _noise(2, 0.01), _noise(3, 0.05), np.zeros(80000)


@pytest.mark.parametrize("tracks,want", [
    ([GAME, MIC], (0, 1)),                       # ShadowPlay: "separate both tracks"
    ([GAME + MIC, GAME, MIC], (0,)),             # OBS: the full mix, then its parts
    ([GAME, MIC, MUSIC], (0, 1, 2)),
    ([GAME, GAME + MIC], (1,)),                  # the full mix comes second
    ([GAME, GAME], (0,)),                        # the same twice
    ([GAME, GAME + 0.3 * MIC], (1,)),            # a very quiet microphone
    ([GAME, 0.3 * GAME], (0,)),
    ([NONE, MIC], (0, 1)),                       # no game sound: whatever is there is heard
    ([GAME, NONE], (0, 1)),                      # nobody spoke where we listened: keep the microphone
    ([GAME + MIC, GAME, NONE], (0,)),            # ...but not when the first track is the full mix
    ([NONE, NONE], (0,)),
])
def test_the_tracks_that_make_up_the_sound(tracks, want):
    assert choose(np.stack(tracks, 1)) == want


def _recording(path, *hz, lang=()):
    """Two seconds of video with one sound track per tone."""
    a = [x for f in hz for x in ("-f", "lavfi", "-i", f"sine=f={f}:d=2:r=48000")]
    tags = [x for k, code in enumerate(lang) for x in (f"-metadata:s:a:{k}", f"language={code}")]
    _ff("-f", "lavfi", "-i", "testsrc=s=320x180:r=30:d=2", *a, "-map", "0:v", *[x for k in range(len(hz)) for x in ("-map", f"{k + 1}:a")],
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", *tags, path)
    return path


def _tones(path, *hz):
    """How loud each tone is in the first sound track, against the loudest one."""
    raw = subprocess.run([ffmpeg_bin("ffmpeg"), "-v", "error", "-i", str(path), "-map", "0:a:0", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                         check=True, capture_output=True).stdout
    y = np.frombuffer(raw, "<f4")[SR // 2:SR // 2 + SR]
    f = np.abs(np.fft.rfft(y * np.hanning(len(y))))
    p = [f[h - 3:h + 4].max() for h in hz]
    return [float(v / max(f.max(), 1e-9)) for v in p]


def test_the_microphone_is_in_the_export_and_in_the_preview(tmp_path):
    src = _recording(tmp_path / "ranked.mp4", 440, 1000)
    assert sound_tracks(src) == (0, 1)
    assert min(_tones(src, 440, 1000)) < 0.01  # the problem itself: a player hears only the first
    out = _render(tmp_path, sources={"main": str(src)}, clips=[{"src": "main", "in": 0, "out": 2}], audio={"voice_polish": False})
    assert min(_tones(out, 440, 1000)) > 0.5
    p = make_proxy(src, tmp_path / "wd")
    assert p != src and min(_tones(p, 440, 1000)) > 0.5
    assert make_proxy(src, tmp_path / "wd") == p


def test_a_film_in_two_languages_plays_one(tmp_path):
    assert sound_tracks(_recording(tmp_path / "film.mp4", 440, 1000, lang=("eng", "fil"))) == (0,)


def test_an_ordinary_video_is_read_as_before(tmp_path):
    src = _recording(tmp_path / "a.mp4", 440)
    assert sound_tracks(src) == (0,) and sound_in(src, 1) == "[1:a:0]" and make_proxy(src, tmp_path / "wd") == src


def _samples(path):
    raw = subprocess.run([ffmpeg_bin("ffmpeg"), "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], check=True, capture_output=True).stdout
    return np.frombuffer(raw, "<f4")


def test_a_piece_made_louder_does_not_distort(tmp_path):
    src = tmp_path / "a.mkv"
    _ff("-f", "lavfi", "-i", "color=c=gray:s=320x180:r=30:d=4", "-f", "lavfi", "-i", "aevalsrc=0.8*sin(2*PI*1000*t):d=4:s=48000", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", src)
    out = _render(tmp_path, sources={"main": str(src)}, clips=[{"src": "main", "in": 0, "out": 4, "volume": 2}], audio={"voice_polish": False})
    y = _samples(out)[SR:SR * 3]
    f = np.abs(np.fft.rfft(y * np.hanning(len(y)))) ** 2
    main = f[2 * 1000 - 20:2 * 1000 + 21].sum()
    assert (f[100:].sum() - main) / main < 1e-3


@pytest.mark.parametrize("speed", [0.25, 0.5, 0.75, 1.5, 2, 4])
def test_the_sound_of_a_faster_or_slower_piece_stays_with_its_picture(tmp_path, speed):
    """A click every second must be heard where its picture is: within 12 ms, a third of a frame."""
    src = tmp_path / "a.mkv"
    n = 8 if speed > 1 else 4
    _ff("-f", "lavfi", "-i", f"color=c=gray:s=320x180:r=30:d={n}", "-f", "lavfi", "-i", f"aevalsrc=if(lt(mod(t\\,1)\\,0.03)\\,0.5*sin(2*PI*1000*t)\\,0):d={n}:s=48000",
        "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", src)
    y = np.abs(_samples(_render(tmp_path, sources={"main": str(src)}, clips=[{"src": "main", "in": 0, "out": n, "speed": speed}], audio={"voice_polish": False, "normalize": False})))
    off = []
    for k in range(1, n - 1):
        want = (k + 0.015) / speed
        a = int((want - 0.4 / speed) * SR)
        part = y[a:int((want + 0.4 / speed) * SR)]
        off.append((float((part * np.arange(len(part))).sum() / part.sum()) + a) / SR - want)
    assert abs(np.mean(off)) < 0.012, off


def test_a_quiet_speaker_is_brought_up_to_a_loud_one(tmp_path):
    """Two people taking turns, one 14 dB quieter (tones that rise and fall like syllables), over a quiet room."""
    src = tmp_path / "a.mkv"
    talk = "(0.55+0.45*sin(2*PI*4*t))*sin(2*PI*300*t)*if(lt(mod(t\\,6)\\,3)\\,0.4\\,0.08)*lt(mod(t\\,3)\\,2.4)"
    _ff("-f", "lavfi", "-i", "color=c=gray:s=320x180:r=30:d=18", "-f", "lavfi", "-i", f"aevalsrc={talk}+0.001*(random(0)-0.5):d=18:s=48000", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", src)
    y = _samples(_render(tmp_path, sources={"main": str(src)}, clips=[{"src": "main", "in": 0, "out": 18}]))
    level = lambda a, b: 20 * np.log10(np.sqrt((y[int(a * SR):int(b * SR)] ** 2).mean()) + 1e-9)  # noqa: E731
    loud, soft, room = (np.mean([level(t + a, t + b) for t in (6,)]) for a, b in ((0.4, 2.2), (3.4, 5.2), (2.6, 2.9)))
    assert abs(loud - soft) < 4, (loud, soft)
    assert loud - room > 30, (loud, room)


def test_a_missing_microphone_track_is_heard_by_the_transcriber(tmp_path):
    from transcribe import extract_audio
    extract_audio(str(_recording(tmp_path / "a.mp4", 440, 1000)), str(tmp_path / "a.wav"))
    assert min(_tones(tmp_path / "a.wav", 440, 1000)) > 0.5
