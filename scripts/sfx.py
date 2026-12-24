#!/usr/bin/env python3
"""Generate royalty-free sound effects (whoosh, ding, pop, boom, riser ...), made from scratch with math, no samples.

    python sfx.py OUT_DIR        # writes OUT_DIR/whoosh.wav, ding.wav, pop.wav and the rest
"""
import wave
from pathlib import Path

import numpy as np

SR = 44100


def save(out, name, x, quiet=False):
    x = np.clip(x / (np.abs(x).max() + 1e-9) * 0.9, -1, 1)
    st = np.repeat((x * 32767).astype(np.int16)[:, None], 2, 1)
    with wave.open(str(out / name), "wb") as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(SR), w.writeframes(st.tobytes())
    if not quiet:
        print("wrote", out / name)


def whoosh(d=0.42):
    n = int(SR * d)
    t = np.arange(n) / SR
    rng = np.random.default_rng(7)
    noise = rng.standard_normal(n)
    fc = 300 + 4200 * np.sin(np.pi * t / d) ** 2
    a = np.exp(-2 * np.pi * fc / SR)
    y = np.zeros(n)
    lp = 0.0
    for i in range(n):
        lp = (1 - a[i]) * noise[i] + a[i] * lp
        y[i] = lp
    y -= np.convolve(y, np.ones(40) / 40, "same")
    env = np.sin(np.pi * np.clip(t / d, 0, 1)) ** 1.6
    return y * env


def ding(d=0.9):
    t = np.arange(int(SR * d)) / SR
    f = 1318.5
    y = sum(a * np.sin(2 * np.pi * f * m * t) * np.exp(-t * k) for a, m, k in [(1, 1, 5), (.45, 2.01, 8), (.2, 3.0, 12)])
    return y * np.minimum(1, t / 0.004)


def pop(d=0.12):
    t = np.arange(int(SR * d)) / SR
    f = 900 * np.exp(-t * 25) + 250
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 35) * np.minimum(1, t / 0.002)


def _t(d):
    return np.arange(int(SR * d)) / SR


def _noise(n, seed):
    return np.random.default_rng(seed).standard_normal(n)


def _sweep(f):
    """A sine whose pitch follows `f` (Hz, one value per sample)."""
    return np.sin(2 * np.pi * np.cumsum(f) / SR)


def click(d=0.06):
    t = _t(d)
    return (np.sin(2 * np.pi * 2400 * t) + 0.5 * _noise(len(t), 3)) * np.exp(-t * 160)


def shutter(d=0.2):
    t = _t(d)
    n = _noise(len(t), 11)
    second = np.where(t > 0.085, np.exp(-(t - 0.085) * 95), 0)
    return n * (np.exp(-t * 130) + 0.8 * second)


def hit(d=0.5):
    t = _t(d)
    return _sweep(55 + 190 * np.exp(-t * 30)) * np.exp(-t * 9) + 0.35 * _noise(len(t), 5) * np.exp(-t * 60)


def boom(d=1.6):
    t = _t(d)
    rumble = np.convolve(_noise(len(t), 9), np.ones(260) / 260, "same")
    y = _sweep(34 + 110 * np.exp(-t * 7)) * np.exp(-t * 2.6) + 2.2 * rumble * np.exp(-t * 3.2)
    return y * np.minimum(1, t / 0.004) * np.minimum(1, (d - t) / 0.2)


def riser(d=1.8):
    t = _t(d)
    k = t / d
    y = 0.5 * _sweep(180 * 6 ** k) + 0.45 * _noise(len(t), 13) * k
    return y * k ** 1.7 * np.minimum(1, (d - t) / 0.02)


def glitch(d=0.45):
    t = _t(d)
    step = (t / 0.03).astype(int)
    rng = np.random.default_rng(17)
    pitch, on = rng.uniform(150, 3200, step.max() + 1), rng.random(step.max() + 1) > 0.3
    return np.sign(_sweep(pitch[step])) * on[step] * np.minimum(1, (d - t) / 0.02)


def beep(d=0.5):
    t = _t(d)
    return np.sin(2 * np.pi * 1000 * t) * np.minimum(1, np.minimum(t, d - t) / 0.006)


SOUNDS = {"whoosh": whoosh, "pop": pop, "ding": ding, "click": click, "shutter": shutter, "hit": hit, "boom": boom,
          "riser": riser, "glitch": glitch, "beep": beep}


def sound_file(name, cache):
    """The path of a sound's wav, made in `cache` the first time. Raises ValueError for a name that is not one."""
    if name not in SOUNDS:
        raise ValueError(f"sound must be one of {', '.join(SOUNDS)}")
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    f = cache / f"sfx-{name}.wav"
    if not f.exists():
        save(cache, f.name, SOUNDS[name](), quiet=True)
    return f


def make_all(out, force=False):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for name, fn in SOUNDS.items():
        if force or not (out / f"{name}.wav").exists():
            save(out, f"{name}.wav", fn())


if __name__ == "__main__":
    import sys
    make_all(sys.argv[1] if len(sys.argv) > 1 else "sfx", force=True)
