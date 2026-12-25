"""What is laid over a clip is heard in the export: every sound effect at its moment, an added sound from its chosen part,
and music that steps back for a voice, comes back after it and lasts to the end."""
import subprocess

import numpy as np
import pytest
import sfx
from common import ffmpeg_bin
from looks import SOUNDS
from test_export_quality import _render

SR = 48000
RAW = {"voice_polish": False, "normalize": False}


def _ff(*args):
    subprocess.run([ffmpeg_bin("ffmpeg"), "-y", "-v", "error", *map(str, args)], check=True)


def _samples(path):
    raw = subprocess.run([ffmpeg_bin("ffmpeg"), "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], check=True, capture_output=True).stdout
    return np.frombuffer(raw, "<f4").astype(np.float64)


def _clip(path, seconds, sound=None):
    a = ["-f", "lavfi", "-i", f"{sound}:d={seconds}:s={SR}"] if sound else []
    _ff("-f", "lavfi", "-i", f"color=c=gray:s=160x90:r=30:d={seconds}", *a, "-pix_fmt", "yuv420p", *(["-c:a", "pcm_s16le"] if sound else []), path)
    return str(path)


def _level(y, a, b, hz=None):
    part = y[int(a * SR):int(b * SR)]
    if hz:
        f = np.abs(np.fft.rfft(part * np.hanning(len(part)))) / len(part) * 4
        k = round(hz * len(part) / SR)
        return 20 * np.log10(f[k - 3:k + 4].max() + 1e-9)
    return 20 * np.log10(np.sqrt((part ** 2).mean()) + 1e-9)


def test_every_sound_effect_is_heard_at_its_moment(tmp_path):
    at, t = {}, 0.5
    for name, seconds in SOUNDS.items():
        at[name] = round(t, 2)
        t += seconds + 0.4
    src = _clip(tmp_path / "a.mkv", int(t) + 1)
    out = _render(tmp_path, sources={"main": src}, clips=[{"src": "main", "in": 0, "out": int(t) + 1}], audio=RAW,
                  overlays=[{"type": "sound", "sound": n, "at": s, "duration": SOUNDS[n], "volume": 0.8} for n, s in at.items()])
    y = _samples(out)
    for name, start in at.items():
        want = _samples(sfx.sound_file(name, tmp_path / "cache"))
        got = y[int((start - 0.2) * SR):int((start - 0.2) * SR) + len(want) + int(0.4 * SR)]
        n = 1 << (len(got) + len(want)).bit_length()
        match = np.fft.irfft(np.fft.rfft(got, n) * np.conj(np.fft.rfft(want, n)), n)[:int(0.4 * SR)]
        late = (int(np.argmax(match)) / SR - 0.2) * 1000
        loud = float(match.max() / (want ** 2).sum())
        assert abs(late) < 2, (name, late)
        assert 0.7 < loud < 0.9, (name, loud)  # its volume, 0.8


def test_a_sound_effect_on_a_short_silent_or_muted_clip(tmp_path):
    src = _clip(tmp_path / "a.mkv", 2, "aevalsrc=0.3*sin(2*PI*440*t)")
    out = _render(tmp_path, sources={"main": src}, clips=[{"src": "main", "in": 0, "out": 2, "mute": True}],
                  overlays=[{"type": "sound", "sound": "hit", "at": 1, "duration": SOUNDS["hit"]}])
    y = _samples(out)
    assert _level(y, 1.0, 1.2) > -30 and _level(y, 0.2, 0.9) < -60


def test_an_added_sound_plays_the_part_that_was_chosen(tmp_path):
    _ff("-f", "lavfi", "-i", "sine=f=500:d=2", "-f", "lavfi", "-i", "sine=f=2000:d=2", "-filter_complex", "concat=n=2:v=0:a=1", tmp_path / "s.wav")
    out = _render(tmp_path, sources={"main": _clip(tmp_path / "a.mkv", 6)}, clips=[{"src": "main", "in": 0, "out": 6}], audio=RAW,
                  overlays=[{"type": "audio", "path": str(tmp_path / "s.wav"), "at": 2, "duration": 1, "src_in": 2.5, "volume": 1}])
    y = _samples(out)
    assert _level(y, 2.1, 2.9, 2000) > -30 and _level(y, 2.1, 2.9, 500) < -60
    assert _level(y, 0.5, 1.9) < -70 and _level(y, 3.1, 5.5) < -70


@pytest.mark.parametrize("volume", [0.18, 0.5])
def test_music_steps_back_for_a_voice_and_lasts_to_the_end(tmp_path, volume):
    """A voice (300 Hz) from second 3 to 6 over a 1.5 s piece of music (1000 Hz) that has to repeat."""
    src = _clip(tmp_path / "a.mkv", 12, "aevalsrc=0.35*sin(2*PI*300*t)*between(t\\,3\\,6)")
    _ff("-f", "lavfi", "-i", f"aevalsrc=0.6*sin(2*PI*1000*t):d=1.5:s={SR}", tmp_path / "m.wav")
    out = _render(tmp_path, sources={"main": src}, clips=[{"src": "main", "in": 0, "out": 12}],
                  audio={**RAW, "music": {"path": str(tmp_path / "m.wav"), "volume": volume, "duck": True, "fade_in": 0.5, "fade_out": 1}})
    y = _samples(out)
    before, under, after, late = (_level(y, a, b, 1000) for a, b in ((1.5, 2.5), (4, 5.5), (7.5, 8.5), (10, 10.8)))
    assert under < before - 9, (before, under)
    assert abs(after - before) < 1 and abs(late - before) < 1, (before, after, late)
    assert _level(y, 4, 5.5, 300) - under > 15  # the voice stays well above it
    assert _level(y, 11.9, 12) < before - 15  # and it ends softly
