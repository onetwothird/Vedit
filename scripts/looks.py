#!/usr/bin/env python3
"""The editor's looks: colour filters, transitions, effects and sounds, by name. The export (render.py) draws them with
ffmpeg and the app previews them from the same numbers, which it reads from app/src/edit/looks.json:

    python looks.py > ../app/src/edit/looks.json      # after a change here (tests/test_looks.py checks they match)

A colour filter is a 3x3 matrix on R, G and B, then per channel  out = gain * in^power + lift.  Both ffmpeg and an SVG
filter can do exactly that, so the preview and the export agree. Nothing here takes text from an edit into a filter
graph: names are looked up, numbers are formatted as numbers.
"""
from __future__ import annotations

import json
import math

LUMA = (0.2126, 0.7152, 0.0722)


def _sat(s: float, tint: tuple[float, float, float] = (1, 1, 1)) -> list[list[float]]:
    """Saturation `s` (0 is grey, 1 leaves colours alone), then each channel times `tint`."""
    return [[tint[r] * (LUMA[c] * (1 - s) + (s if r == c else 0)) for c in range(3)] for r in range(3)]


def _look(m, gain=(1, 1, 1), power=(1, 1, 1), lift=(0, 0, 0)) -> dict:
    three = [(v, v, v) if isinstance(v, (int, float)) else v for v in (gain, power, lift)]
    return {"m": [[round(x, 4) for x in row] for row in m],
            **{k: [float(x) for x in v] for k, v in zip(("gain", "power", "lift"), three)}}


FILTERS: dict[str, dict] = {
    "vivid": _look(_sat(1.35), 1.08, 1.0, -0.03),
    "punch": _look(_sat(1.25), 1.26, 1.0, -0.11),
    "crisp": _look(_sat(1.1, (0.99, 1.0, 1.03)), 1.16, 0.96, -0.05),
    "warm": _look(_sat(1.08, (1.09, 1.0, 0.88))),
    "golden": _look(_sat(1.15, (1.14, 1.02, 0.78)), 1.0, 0.94, 0.01),
    "sunset": _look(_sat(1.2, (1.16, 0.94, 0.9)), 1.04, 1.0, (0.01, -0.02, 0.03)),
    "cool": _look(_sat(1.02, (0.92, 1.0, 1.12))),
    "ice": _look(_sat(0.72, (0.9, 1.02, 1.16)), 1.08, 0.95, 0.0),
    "teal": _look([[1.22, -0.12, -0.1], [-0.02, 1.0, 0.02], [-0.12, 0.14, 0.98]], (1.06, 1.0, 0.94), 1.0, (-0.03, 0.01, 0.05)),
    "cinema": _look(_sat(0.84, (1.03, 1.0, 0.97)), 1.14, 1.05, (-0.04, -0.03, 0.0)),
    "moody": _look(_sat(0.68, (0.97, 1.0, 1.02)), 1.04, 1.28, -0.01),
    "fade": _look(_sat(0.8), 0.84, 1.0, 0.1),
    "vintage": _look(_sat(0.72, (1.08, 1.0, 0.84)), 0.9, 0.95, (0.06, 0.04, 0.05)),
    "retro": _look(_sat(1.1, (1.06, 0.98, 0.92)), (1.0, 0.94, 0.78), (0.92, 1.0, 1.05), (0.02, 0.03, 0.14)),
    "dreamy": _look(_sat(0.95, (1.07, 0.97, 1.06)), 0.9, 0.88, 0.05),
    "neon": _look([[1.2, -0.2, 0.18], [-0.12, 1.04, 0.1], [0.12, -0.02, 1.24]], 1.08, 1.08, (-0.02, -0.03, 0.02)),
    "sepia": _look([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]], 0.94),
    "mono": _look(_sat(0.0), 1.04, 1.0, -0.01),
    "noir": _look(_sat(0.0), 1.42, 1.1, -0.16),
    "silver": _look(_sat(0.12, (1.0, 1.0, 1.03)), 0.92, 0.88, 0.05),
}

# name -> ffmpeg xfade transition. "whip" (a blurred slide, alternating sides) is drawn by render.join_graph.
XFADE: dict[str, str] = {
    "crossfade": "fade", "whip": "slideleft", "dissolve": "dissolve", "black": "fadeblack", "white": "fadewhite",
    "zoom": "zoomin", "blur": "hblur", "pixel": "pixelize",
    "slide_left": "slideleft", "slide_right": "slideright", "slide_up": "slideup", "slide_down": "slidedown",
    "wipe_left": "wipeleft", "wipe_right": "wiperight", "wipe_up": "wipeup", "wipe_down": "wipedown",
    "soft_left": "smoothleft", "soft_up": "smoothup", "cover": "coverleft", "reveal": "revealleft",
    "circle_open": "circleopen", "circle_close": "circleclose", "clock": "radial", "diagonal": "diagtl",
    "doors": "vertopen", "blinds": "hlslice", "squeeze": "squeezev",
}
TRANSITIONS = ("none", *XFADE)

EFFECTS = ("punch", "pulse", "push", "shake", "glitch", "rgb", "vhs", "grain", "flash", "strobe", "blur", "glow", "edges",
           "bars", "negative")
MOTION = ("punch", "pulse", "push", "shake")  # these move or resize the picture; render draws them in one zoompan
EFFECT_STRENGTH = 0.6

SOUNDS: dict[str, float] = {  # name -> seconds; sfx.py makes them from scratch
    "whoosh": 0.42, "pop": 0.12, "ding": 0.9, "click": 0.06, "shutter": 0.2, "hit": 0.5, "boom": 1.6, "riser": 1.8,
    "glitch": 0.45, "beep": 0.5,
}
ANIMS = ("none", "fade", "rise", "drop", "blink")  # how a text layer comes in
ANIM_TIME = 0.3


def _n(v: float) -> str:
    v = float(v)
    if not math.isfinite(v):
        raise ValueError("not a number")
    return f"{v:.5f}".rstrip("0").rstrip(".") or "0"


def _mix(a: float, b: float, s: float) -> float:
    return a + (b - a) * s


def color_look(name: str | None, strength: float = 1.0, warmth: float = 0.0) -> dict | None:
    """The filter at `strength` (0..1), after a warmth shift (-1 cool .. 1 warm); None when that changes nothing."""
    if name is not None and name not in FILTERS:
        raise ValueError(f"filter must be one of {', '.join(FILTERS)}")
    s = min(1.0, max(0.0, float(strength))) if name else 0.0
    w = min(1.0, max(-1.0, float(warmth)))
    if not s and not w:
        return None
    f = FILTERS[name] if name else _look(_sat(1.0))
    heat = (1 + 0.16 * w, 1.0, 1 - 0.16 * w)
    m = [[round(_mix(1.0 if r == c else 0.0, f["m"][r][c], s) * heat[c], 5) for c in range(3)] for r in range(3)]
    return {"m": m, "gain": [_mix(1, v, s) for v in f["gain"]], "power": [_mix(1, v, s) for v in f["power"]],
            "lift": [_mix(0, v, s) for v in f["lift"]]}


def color_look_filters(look: dict | None) -> list[str]:
    if look is None:
        return []
    mix = ":".join(f"{r}{c}={_n(look['m'][i][j])}" for i, r in enumerate("rgb") for j, c in enumerate("rgb"))
    out = ["format=gbrp", f"colorchannelmixer={mix}"]
    if any(look[k] != [d, d, d] for k, d in (("gain", 1), ("power", 1), ("lift", 0))):
        out.append("lutrgb=" + ":".join(
            f"{ch}='clip(255*({_n(look['gain'][i])}*pow(val/255,{_n(look['power'][i])})+{_n(look['lift'][i])}),0,255)'"
            for i, ch in enumerate("rgb")))
    return [*out, "format=yuv420p"]


def effect_graph(effects: list[dict], label: str, W: int, H: int, fps: float) -> tuple[list[str], str]:
    """Filter graph lines drawing `effects` ({"effect", "a", "b" seconds, "s" 0..1}) on [label]; returns (lines, label out).
    The same formulas, in seconds since the effect began, are in app/src/preview/effects.ts."""
    fc: list[str] = []
    zoom, dx, dy = [], [], []
    for e in effects:
        if e["effect"] not in MOTION:
            continue
        a, s = _n(e["a"]), e["s"]
        on, u = f"between(it,{a},{_n(e['b'])})", f"(it-{a})"
        if e["effect"] == "punch":
            zoom.append(f"if({on},1+{_n(0.35 * s)}*exp(-5*{u}),1)")
        elif e["effect"] == "pulse":
            zoom.append(f"if({on},1+{_n(0.18 * s)}*exp(-6*mod({u},0.5)),1)")
        elif e["effect"] == "push":
            zoom.append(f"if({on},1+{_n(0.4 * s)}*{u}/{_n(max(0.1, e['b'] - e['a']))},1)")
        else:
            zoom.append(f"if({on},{_n(1 + 0.1 * s)},1)")
            dx.append(f"if({on},{_n(0.045 * s)}*sin(47*{u}),0)")
            dy.append(f"if({on},{_n(0.045 * s)}*sin(61*{u}+1),0)")
    if zoom:
        big = 2 if any(e["effect"] == "push" for e in effects) else 1  # a slow move steps whole pixels: give it smaller ones
        pre = f"scale={W * big}:{H * big}:flags=lanczos," if big > 1 else ""
        fc.append(f"[{label}]{pre}zoompan=z='{'*'.join(zoom)}':x='iw/2-iw/2/zoom-({'+'.join(dx) or '0'})*iw/zoom'"
                  f":y='ih/2-ih/2/zoom-({'+'.join(dy) or '0'})*ih/zoom':d=1:s={W}x{H}:fps={_n(fps)},setsar=1[fxm]")
        label = "fxm"
    for i, e in enumerate(x for x in effects if x["effect"] not in MOTION):
        a, b, s, kind = _n(e["a"]), _n(e["b"]), e["s"], e["effect"]
        on, u = f"between(t,{a},{b})", f"(t-{a})"
        if kind == "glow":
            fc.append(f"[{label}]format=gbrp,split[g{i}a][g{i}b];[g{i}b]gblur=sigma={_n(W * 0.02)}:enable='{on}'[g{i}c];"
                      f"[g{i}a][g{i}c]blend=all_mode=screen:all_opacity={_n(0.75 * s)}:enable='{on}',format=yuv420p[fx{i}]")
            label = f"fx{i}"
            continue
        if kind == "glitch":
            k, beat = max(2, round(W * 0.02 * (0.3 + s))), f"mod({u},0.6)"
            f = [f"rgbashift=rh={-k}:bh={k}:gv={k // 3}:enable='{on}*lt({beat},0.12)'",
                 f"rgbashift=rh={k}:bh={-k}:enable='{on}*gte({beat},0.12)*lt({beat},0.2)'"]
        elif kind == "rgb":
            k = max(1, round(W * 0.012 * s))
            f = [f"rgbashift=rh={-k}:bh={k}:enable='{on}'"]
        elif kind == "vhs":
            k, line = max(1, round(W * 0.006 * s)), max(3, round(H / 270))
            f = [f"rgbashift=rh={-k}:bh={k}:enable='{on}'", f"eq=saturation={_n(1 - 0.35 * s)}:enable='{on}'",
                 f"noise=alls={round(6 + 14 * s)}:allf=t:enable='{on}'",
                 f"drawgrid=w=0:h={line}:t={max(1, line // 3)}:c=black@{_n(0.3 * s)}:enable='{on}'"]
        elif kind == "grain":
            f = [f"noise=alls={round(8 + 34 * s)}:allf=t:enable='{on}'"]
        elif kind == "flash":
            f = [f"eq=brightness='if({on},{_n(s)}*exp(-7*{u}),0)':eval=frame"]
        elif kind == "strobe":  # under three flashes a second, the limit for people with photosensitive epilepsy
            f = [f"eq=brightness='if({on}*lt(mod({u},0.4),0.07),{_n(0.7 * s)},0)':eval=frame"]
        elif kind == "blur":
            f = [f"gblur=sigma={_n(max(0.5, W * 0.014 * s))}:enable='{on}'"]
        elif kind == "edges":
            f = [f"vignette=angle={_n(0.35 + 0.65 * s)}:enable='{on}'"]
        elif kind == "bars":
            h = round(H * 0.15 * s)
            f = [f"drawbox=x=0:y=0:w=iw:h={h}:color=black:t=fill:enable='{on}'",
                 f"drawbox=x=0:y=ih-{h}:w=iw:h={h}:color=black:t=fill:enable='{on}'"]
        elif kind == "negative":
            f = [f"negate=enable='{on}'"]
        else:
            raise ValueError(f"effect must be one of {', '.join(EFFECTS)}")
        fc.append(f"[{label}]{','.join(f)},format=yuv420p[fx{i}]")
        label = f"fx{i}"
    return fc, label


def shared() -> dict:
    """What the app needs to preview all of this."""
    return {"filters": FILTERS, "transitions": list(XFADE), "effects": list(EFFECTS), "sounds": SOUNDS, "anims": list(ANIMS)}


if __name__ == "__main__":
    print(json.dumps(shared(), indent=1))
