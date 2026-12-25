"""Which sound tracks of a file make up its sound. Game recorders (OBS, ShadowPlay) can save the game and the microphone as
separate tracks, and players, FFmpeg included, take only the first: the voice would be missing. Others save the full mix
first and its parts after it, where playing them all would double the voice. So the tracks are listened to."""
from __future__ import annotations

import subprocess
from functools import lru_cache
from pathlib import Path

from common import ffmpeg_bin, need, run

MAX_TRACKS = 6
RATE = 8000  # enough to tell whether one track is inside another
SAMPLES = 8  # stretches listened to in a long file
STRETCH = 8.0  # seconds each


def _listen(path: str, n: int, duration: float):
    """The first n sound tracks as columns (mono, 8 kHz), from stretches spread over the file."""
    import numpy as np
    if duration <= SAMPLES * STRETCH * 1.5:
        spots = [(0.0, duration + 1)]
    else:
        spots = [(duration * (k + 0.5) / SAMPLES - STRETCH / 2, STRETCH) for k in range(SAMPLES)]
    fc = ";".join(f"[0:a:{k}]aresample={RATE},aformat=sample_fmts=flt:channel_layouts=mono,apad[x{k}]" for k in range(n))
    fc += ";" + "".join(f"[x{k}]" for k in range(n)) + f"amerge=inputs={n}[y]"
    out = []
    for at, length in spots:
        r = subprocess.run([ffmpeg_bin("ffmpeg"), "-v", "error", "-ss", f"{max(0.0, at):.3f}", "-t", f"{length:.3f}", "-i", path,
                            "-filter_complex", fc, "-map", "[y]", "-t", f"{length:.3f}", "-f", "f32le", "-"], capture_output=True)
        y = np.frombuffer(r.stdout[:len(r.stdout) // (4 * n) * 4 * n], "<f4").reshape(-1, n)
        out.append(y - y.mean(0) if len(y) else y)
    return np.concatenate(out).astype(np.float64)


def choose(y) -> tuple[int, ...]:
    """The columns that together are the whole sound, each part of it once."""
    power = (y ** 2).mean(0)
    heard = [k for k in range(y.shape[1]) if power[k] > 1e-9]  # -90 dB
    if not heard:
        return (0,)
    keep, unheard, mixed = [heard[0]], [k for k in range(y.shape[1]) if k not in heard], False
    for k in heard[1:]:
        base = y[:, keep].sum(1)
        both = float((base * y[:, k]).mean())
        inside = both / power[k]  # 1 when the tracks kept so far contain this one
        holds = both / max(float((base ** 2).mean()), 1e-12)  # 1 when this one contains them
        if inside > 0.5 or holds > 0.85:
            mixed = True
            if holds > 0.85 and abs(holds - 1) < abs(inside - 1) - 1e-6:
                keep = [k]
        else:
            keep.append(k)
    # a microphone nobody spoke into where we listened: keep it, unless this file has a full mix that already holds it
    return tuple(sorted(keep if mixed else keep + unheard))


@lru_cache(maxsize=256)
def _tracks(path: str, size: int, mtime: float) -> tuple[int, ...]:
    import json
    need("ffprobe")
    info = json.loads(run([ffmpeg_bin("ffprobe"), "-v", "error", "-print_format", "json", "-show_entries",
                           "format=duration:stream=index:stream_tags=language", "-select_streams", "a", path], capture=True).stdout)
    streams = info.get("streams", [])[:MAX_TRACKS]
    if len(streams) < 2:
        return (0,)
    spoken = [((s.get("tags") or {}).get("language") or "und").lower() for s in streams]
    if len(set(spoken)) > 1:  # the same film in several languages: one at a time
        return (0,)
    try:
        return choose(_listen(path, len(streams), float(info.get("format", {}).get("duration") or 0)))
    except (ImportError, ValueError, OSError):
        return (0,)


def sound_tracks(path: str | Path) -> tuple[int, ...]:
    """The numbers of the sound tracks to play together; (0,) for a file with one."""
    p = Path(path)
    if not p.is_file():
        return (0,)  # FFmpeg says what is wrong with it
    st = p.stat()
    return _tracks(str(p), st.st_size, st.st_mtime)


def sound_in(path: str | Path, i: int = 0) -> str:
    """The start of a filter chain that takes the whole sound of input `i`, the file at `path`. Write the filters after it."""
    t = sound_tracks(path)
    if len(t) == 1:
        return f"[{i}:a:{t[0]}]"
    return "".join(f"[{i}:a:{k}]" for k in t) + f"amix=inputs={len(t)}:normalize=0:duration=longest,"
