#!/usr/bin/env python3
"""Render edl.json -> finished video.

  python render.py edl.json              # full quality
  python render.py edl.json --preview    # half-res, fast — use while iterating
  python render.py edl.json --clips 0-12 # only part of the timeline (quick checks)
  python render.py edl.json --formats 9:16,1:1   # same edit, extra aspect ratios (face-tracked crops)
  python render.py edl.json --crf 18     # higher quality final encode

Pass 1 renders every clip to a cached segment (re-renders only clips you changed).
Pass 2 joins them and applies overlays/b-roll, captions, music ducking, voice polish and loudness.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import captions as cap  # noqa: E402
import sfx  # noqa: E402
from common import even, ffmpeg_bin, ffprobe, filter_path, need, number, parse_time, plain_color, progress, ts  # noqa: E402
from captions import TEXT_FONT, TEXT_FONTS, text_font_has  # noqa: E402
from edl import Timeline, transition_of  # noqa: E402
from soundtracks import sound_in  # noqa: E402
from looks import ANIM_TIME, EFFECT_STRENGTH, EFFECTS, XFADE, color_look, color_look_filters, effect_graph  # noqa: E402



TEXT_Y = {"top": "h*0.12", "center": "(h-text_h)/2", "bottom": "h*0.70-text_h"}
TEXT_WIDTH = 0.88  # of the frame: the box, padding included, stays inside this (the preview's left/right 6%)


def wrap_text(text: str, fs: int, max_w: float, path: Path = TEXT_FONT) -> str:
    """Break text into lines that fit max_w pixels in the text font at size fs, at spaces (a word longer than a line
    gets a line of its own). Line breaks the user typed are kept. Without the font file or Pillow, one line."""
    try:
        from PIL import ImageFont
        font = ImageFont.truetype(str(path), fs)
    except Exception:
        return text
    out = []
    for para in text.split("\n"):
        line = ""
        for word in para.split():
            trial = f"{line} {word}" if line else word
            if line and font.getlength(trial) > max_w:
                out.append(line)
                line = word
            else:
                line = trial
        out.append(line)
    return "\n".join(out)


def _text_overlays(tl, fc: list[str], vlab: str, OW: int, OH: int) -> str:
    """The editor's text layers as drawtext filters, centred, at the top, middle or bottom: in the layer's font and colour, on a
    dark box or with a dark outline, coming in the way its "anim" says (the preview's overlayText does the same). The text
    goes through a file so nothing in it can break the filter graph; expansion is off so % is literal."""
    # the editor's text layers (they carry an id) whose letters the font has, see captions.text_font_has; hand-written text overlays go through the captions file instead
    items = [o for o in (tl.edl.get("overlays") or []) if o.get("type") == "text" and o.get("id")
             and text_font_has(str(o.get("text", "")))]
    if not items:
        return vlab
    cache = tl.dir / ".render_cache"
    cache.mkdir(parents=True, exist_ok=True)
    for k, ov in enumerate(items):
        face = TEXT_FONTS.get(str(ov.get("font")), TEXT_FONT)
        if not face.exists() or not text_font_has(str(ov.get("text", "")), face):  # a letter that font lacks: the plain one has it
            face = TEXT_FONT
        font = f":fontfile='{filter_path(face)}'" if face.exists() else ""
        at = tl.anchor(ov.get("at", 0))
        if at is None:
            print(f"[render] text overlay {k} anchored to a cut moment — skipped", file=sys.stderr)
            continue
        dur = float(ov.get("duration", 3))
        txt = cache / f"text{k}.txt"
        fs = max(12, round(OH * 0.05 * float(ov.get("size", 1))))
        pad = max(6, fs // 3)
        txt.write_text(wrap_text(str(ov.get("text", "")), fs, OW * TEXT_WIDTH - 2 * pad, face), encoding="utf-8")
        y = TEXT_Y.get(ov.get("position", "top"), TEXT_Y["top"])
        rgb = str(ov.get("color", "#FFFFFF")).lstrip("#")
        if not re.fullmatch(r"[0-9A-Fa-f]{6}", rgb):
            raise ValueError("text color must look like #FFD400")
        style = (f"borderw={max(2, round(fs / 14))}:bordercolor=black" if ov.get("box") is False
                 else f"box=1:boxcolor=black@0.55:boxborderw={pad}")
        anim, u, move = ov.get("anim", "none"), f"(t-{at:.3f})", ""
        if anim in ("fade", "rise", "drop"):
            style += f":alpha='min(1,max(0,min({u}/{ANIM_TIME},({at + dur:.3f}-t)/{ANIM_TIME})))'"
        elif anim == "blink":
            style += f":alpha='if(lt(mod({u},0.8),0.5),1,0)'"
        if anim in ("rise", "drop"):
            move = f"{'+' if anim == 'rise' else '-'}h*0.04*pow(1-min(1,max(0,{u}/{ANIM_TIME})),2)"
        fc.append(f"[{vlab}]drawtext=textfile='{filter_path(txt)}'{font}:expansion=none:fontsize={fs}:fontcolor=0x{rgb}:"
                  f"text_align=C:{style}:x=(w-text_w)/2:y='{y}{move}':"
                  f"enable='between(t,{at:.3f},{at + dur:.3f})'[vt{k}]")
        vlab = f"vt{k}"
    return vlab

def atempo_chain(speed: float) -> list[str]:
    """The filters that change the speed of 48 kHz sound and keep its pitch. Each atempo plays it 512 samples early, which
    slow motion makes long enough to notice, so the sound is held back by as much."""
    steps, s = [], speed
    while s > 2.0:
        steps.append(2.0)
        s /= 2.0
    while s < 0.5:
        steps.append(0.5)
        s /= 0.5
    if abs(s - 1.0) > 1e-3:
        steps.append(s)
    return [f for x in steps for f in ("adelay=delays=512S:all=1", f"atempo={x:.5f}")]


def color_filters(c: dict, d: str | Path) -> list[str]:
    f = color_look_filters(color_look(c.get("filter"), number(c.get("filter_strength", 1)), number(c.get("warmth", 0))))
    eq = {k: c[k] for k in ("brightness", "contrast", "saturation", "gamma") if k in c}
    if eq:
        f.append("eq=" + ":".join(f"{k}={number(v)}" for k, v in eq.items()))
    if c.get("lut"):
        lut = Path(c["lut"]) if Path(c["lut"]).is_absolute() else Path(d) / c["lut"]
        f.append(f"lut3d=file='{filter_path(lut)}'")
    if c.get("sharpen"):
        f.append("unsharp=5:5:0.6:5:5:0.0")
    if c.get("vignette"):
        f.append("vignette=PI/5")
    return f


# ---------- transitions ----------
# A transition is centred on the cut: the outgoing clip runs on for half its length past its out point and the incoming
# one starts half its length before its in point (handles, like any editor), so the timeline, the audio, the captions
# and every overlay keep their times. The audio stays a hard cut; only the picture blends.
WHIP_BLUR = 0.035  # of the output width: the directional blur's radius while the picture whips across


def plan_transitions(tl: Timeline) -> list[dict]:
    """Set each clip's video handles (c["head"], c["tail"], output seconds) and return one entry per cut that gets a
    transition: {"after": clip position, "at": cut time, "half": seconds each side, "type"}. A clip's own "transition" (into
    it) comes before the edit's. A transition is never longer than either clip it joins, and is snapped to whole frames; a hard cut (or a cut too short for one frame) gets nothing."""
    tr = getattr(tl, "transition", None) or {"type": "none", "duration": 0.0}
    F = tl.out["fps"]
    for c in tl.clips:
        c["head"] = c["tail"] = 0.0
    cuts = []
    for k in range(len(tl.clips) - 1):
        a, b = tl.clips[k], tl.clips[k + 1]
        x = transition_of(b) if b.get("transition") else tr
        if x["type"] == "none":
            continue
        frames = int(min(x["duration"] / 2, a["dur"] / 2, b["dur"] / 2) * F + 1e-6)
        if frames < 1:
            continue
        half = frames / F
        a["tail"], b["head"] = half, half
        cuts.append({"after": k, "at": a["t1"], "half": half, "type": x["type"]})
    return cuts


def fit_box(sw: int, sh: int, W: int, H: int, size: float = 0.0, x: float = 0.5, y: float = 0.5) -> tuple[int, int, int, int]:
    """(w, h, left, top) of a picture that keeps its shape inside a W x H frame. size: 0 shows all of it, 1 fills the frame.
    x, y: 0 puts it against the left or top edge (or, where it is larger than the frame, shows that edge), 1 the other."""
    whole, fill = min(W / sw, H / sh), max(W / sw, H / sh)
    s = whole + (fill - whole) * size
    w, h = max(2, even(round(sw * s))), max(2, even(round(sh * s)))
    return w, h, round((W - w) * x), round((H - h) * y)


def video_chain(tl: Timeline, c: dict) -> str:
    s = tl.sources[c["src"]]
    plain = plain_color(s["info"])
    sw, sh = s["info"]["width"], s["info"]["height"]
    OW, OH, F = tl.out["width"], tl.out["height"], tl.out["fps"]
    r = OW / OH
    f = ["setpts=PTS-STARTPTS"]
    if c["speed"] != 1.0:
        f.append(f"setpts=PTS/{c['speed']}")
    f.append(f"fps={F}")
    short = head_short(tl, c)
    if short > 0:  # the source starts too soon for the whole head handle: hold its first frame
        f.append(f"tpad=start_mode=clone:start_duration={short:.4f}")
    if c.get("tail"):  # and the source may end inside the tail handle: hold its last frame
        f.append(f"tpad=stop_mode=clone:stop_duration={c['tail']:.4f}")
    fit = c.get("fit", tl.edl.get("fit", "crop"))
    z = c.get("zoom", 1.0)
    zfrom, zto = (number(z.get("from", 1.0)), number(z.get("to", 1.15))) if isinstance(z, dict) else (float(z), float(z))
    pan = isinstance(z, dict) and ("focus_from" in z or "focus_to" in z)
    animated = zfrom != zto or pan
    fitted = fit in ("pad", "blur") and abs(sw / sh - r) > 0.02
    if c.get("flip") and fitted:  # the picture keeps its place in the frame, mirrored
        f.append("hflip")
    if fitted:
        w, h, x, y = fit_box(sw, sh, OW, OH, number(tl.edl.get("fit_size", 0.0)), number(tl.edl.get("fit_x", 0.5)),
                             number(tl.edl.get("fit_y", 0.5)))
        fg = f"scale={w}:{h}:flags=lanczos"
        if fit == "pad":
            f += [fg, *plain, f"crop={min(w, OW)}:{min(h, OH)}:{max(0, -x)}:{max(0, -y)}",
                  f"pad={OW}:{OH}:{max(0, x)}:{max(0, y)}:black", "setsar=1"]
        else:  # blurred background fill
            # blurred at a quarter of the size and enlarged: it looks the same as blurring every pixel and takes a quarter of the time
            if plain:
                f += ([fg] if w * h < sw * sh else []) + plain
            pre, bw, bh = ",".join(f), even(OW / 4), even(OH / 4)
            return (f"{pre},split[ba][bb];[ba]scale={bw}:{bh}:force_original_aspect_ratio=increase:flags=area,"
                    f"crop={bw}:{bh},boxblur=8:2,eq=brightness=-0.08,scale={OW}:{OH}:flags=bicubic[bg];[bb]{fg}[fg];"
                    f"[bg][fg]overlay={x}:{y},setsar=1" + tail(tl, c))
    else:
        if sw / sh > r:
            cw, ch = sh * r, sh
        else:
            cw, ch = sw, sw / r
        cx_c = c.get("crop_x", 0.5)
        if cx_c == "auto":
            cx_c = 0.5
        cy_c = c.get("crop_y", 0.5)
        if not animated and zfrom > 1.0:
            fx, fy = c.get("focus", [cx_c, cy_c])
            cw, ch = cw / zfrom, ch / zfrom
            cx_c, cy_c = fx, fy
        cx = min(max(0, cx_c * sw - cw / 2), sw - cw)
        cy = min(max(0, cy_c * sh - ch / 2), sh - ch)
        f.append(f"crop={even(cw)}:{even(ch)}:{int(cx)}:{int(cy)}")
        if animated:
            n = max(1, round(c["dur"] * F))
            zm = max(1.0001, (zfrom + zto) / 2)
            if "focus" in c:  # subject point in SOURCE coords -> zoompan offset fraction inside the crop window
                ux = (c["focus"][0] * sw - cx) / cw
                uy = (c["focus"][1] * sh - cy) / ch
                conv = [min(1.0, max(0.0, (u - 1 / (2 * zm)) / (1 - 1 / zm))) for u in (ux, uy)]
            else:
                conv = [0.5, 0.5]
            f0 = z.get("focus_from", conv) if isinstance(z, dict) else conv
            f1 = z.get("focus_to", f0) if isinstance(z, dict) else f0
            f0, f1 = [number(v) for v in f0], [number(v) for v in f1]
            on = "on"
            if c.get("head") or c.get("tail"):  # the move runs over the clip itself; the handles hold its ends
                on = f"min(max(on-{round(c.get('head', 0) * F)},0),{n})"
            ease = f"(1-cos(PI*{on}/{n}))/2" if (isinstance(z, dict) and z.get("ease", True)) else f"{on}/{n}"
            fx = f"({f0[0]}+({f1[0]}-{f0[0]})*{ease})"
            fy = f"({f0[1]}+({f1[1]}-{f0[1]})*{ease})"
            f += [*plain, f"scale={OW * 2}:{OH * 2}:flags=lanczos",
                  f"zoompan=z='{zfrom}+({zto}-{zfrom})*{ease}':x='(iw-iw/zoom)*{fx}':y='(ih-ih/zoom)*{fy}'"
                  f":d=1:s={OW}x{OH}:fps={F}"]
        else:
            resize = [f"scale={OW}:{OH}:flags=lanczos"]
            f += resize + plain if cw * ch > OW * OH else plain + resize
        if c.get("flip"):  # mirrored after the crop, so what was in the frame stays in it
            f.append("hflip")
        f.append("setsar=1")
    return ",".join(f) + tail(tl, c)


def tail(tl: Timeline, c: dict) -> str:
    f = color_filters({**(tl.edl.get("color") or {}), **(c.get("color") or {})}, tl.dir)
    h = c.get("head", 0.0)
    if c.get("fade_in"):
        f.append(f"fade=t=in:st={h:g}:d={number(c['fade_in'])}")
    if c.get("fade_out"):
        fo = number(c["fade_out"])
        f.append(f"fade=t=out:st={max(0, h + c['dur'] - fo):.3f}:d={fo}")
    f += ["format=yuv420p", f"trim=duration={seg_len(c):.4f}"]
    return "," + ",".join(f)


def seg_len(c: dict) -> float:
    """A segment's video length: the clip plus its transition handles."""
    return c.get("head", 0.0) + c["dur"] + c.get("tail", 0.0)


def head_src(tl: Timeline, c: dict) -> float:
    """Source seconds read before the clip's in point for its head handle (as much as the source has)."""
    if not c.get("head") or tl.sources[c["src"]].get("is_image"):
        return 0.0
    return min(c["head"] * c["speed"], c["vin"])


def head_short(tl: Timeline, c: dict) -> float:
    """Output seconds of head handle the source cannot supply (it starts too soon), held on the first frame."""
    if not c.get("head") or tl.sources[c["src"]].get("is_image"):
        return 0.0
    return max(0.0, c["head"] - head_src(tl, c) / c["speed"])


def audio_chain(c: dict) -> str:
    d = c["dur"]
    f = ["asetpts=PTS-STARTPTS", "aresample=48000"] + atempo_chain(c["speed"])
    if c.get("volume", 1.0) != 1.0:
        f.append(f"volume={number(c['volume'])}")
    f += ["aresample=48000", "aformat=sample_fmts=fltp:channel_layouts=stereo", "apad", f"atrim=0:{d:.4f}"]
    fi, fo = max(0.012, float(c.get("fade_in", 0))), max(0.012, float(c.get("fade_out", 0)))
    f += [f"afade=t=in:st=0:d={fi}", f"afade=t=out:st={max(0, d - fo):.4f}:d={fo}"]
    if c.get("head") or c.get("tail"):  # silence under the video handles; the final pass trims it off again
        f += [f"adelay=delays={round(c.get('head', 0) * 48000)}S:all=1", f"apad=whole_len={seg_samples(c)}"]
    return ",".join(f)


def seg_samples(c: dict) -> int:
    return round(seg_len(c) * 48000)


def seg_cmd(tl: Timeline, c: dict, out: Path, preview: bool) -> list[str]:
    s = tl.sources[c["src"]]
    span = c["dur"] * c["speed"] + 0.25
    hs = head_src(tl, c)
    vspan = span + hs + c.get("tail", 0.0) * c["speed"]
    if s.get("is_image"):
        vspan = seg_len(c) + 0.25
        cmd = [ffmpeg_bin("ffmpeg"), "-y", "-v", "error", "-loop", "1", "-framerate", str(tl.out["fps"]), "-t", f"{vspan:.4f}",
               "-i", s["path"]]
    else:
        cmd = [ffmpeg_bin("ffmpeg"), "-y", "-v", "error", "-ss", f"{c['vin'] - hs:.4f}", "-t", f"{vspan:.4f}", "-i", s["path"]]
    a = tl.sources[c["audio_alias"]]
    if a["info"]["has_audio"] and not c.get("mute"):
        cmd += ["-ss", f"{max(0.0, c['ain']):.4f}", "-t", f"{span:.4f}", "-i", a["path"]]
        heard = sound_in(a["path"], 1)
    else:
        cmd += ["-f", "lavfi", "-t", f"{span:.4f}", "-i", "anullsrc=r=48000:cl=stereo"]
        heard = "[1:a]"
    vc = video_chain(tl, c)
    fc = f"[0:v]{vc}[v];{heard}{audio_chain(c)}[a]"
    # segments are intermediates the final pass encodes again: near-lossless, so the export loses detail only once
    q = ["-preset", "ultrafast", "-crf", "26"] if preview else ["-preset", "veryfast", "-crf", "8"]
    return cmd + ["-filter_complex", fc, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", *q,
                  "-c:a", "pcm_f32le", "-t", f"{seg_len(c):.4f}", str(out)]  # not 16 bit: a piece made louder would clip


def render_segments(tl: Timeline, cache: Path, preview: bool, jobs: int) -> list[Path]:
    cache.mkdir(parents=True, exist_ok=True)
    from reframe import auto_crop_x
    for c in tl.clips:
        if c.get("crop_x") == "auto":
            s = tl.sources[c["src"]]
            c["crop_x"] = auto_crop_x(s["path"], c["vin"], c["vin"] + c["dur"] * c["speed"])
    work = []
    for c in tl.clips:
        tmp = cache / "x.mkv"
        key = json.dumps(seg_cmd(tl, c, tmp, preview) + [str(os.path.getmtime(tl.sources[c["src"]]["path"]))])
        out = cache / (hashlib.sha1(key.encode()).hexdigest()[:16] + ".mkv")
        work.append((c, out))
    todo = [(c, o) for c, o in work if not o.exists()]
    print(f"[render] {len(work)} clips ({len(work) - len(todo)} cached), output {tl.out['width']}x"
          f"{tl.out['height']} @ {tl.out['fps']}fps, duration {ts(tl.duration)}", file=sys.stderr)

    progress("render", 0, "Rendering clips")

    def one(item):
        c, o = item
        part = o.with_suffix(".part.mkv")
        r = subprocess.run(seg_cmd(tl, c, part, preview), capture_output=True, text=True)
        if r.returncode != 0:
            return f"clip {c['index']} ({c['src']} {ts(c['vin'])}): " + "\n".join(r.stderr.splitlines()[-8:])
        part.rename(o)
        return None

    done = 0
    with ThreadPoolExecutor(max_workers=jobs) as ex:
        for err in ex.map(one, todo):
            done += 1
            print(f"\r[render] segments {done}/{len(todo)}", end="", file=sys.stderr)
            progress("render", 90 * done / len(todo), f"Rendered clip {done} of {len(todo)}")
            if err:
                print(f"\nerror: {err}", file=sys.stderr)
                sys.exit(1)
    if todo:
        print(file=sys.stderr)
    progress("render", 90, "Joining clips")
    return [o for _, o in work]


def effect_spans(tl: Timeline) -> list[dict]:
    """The edit's effects in output time; one whose moment was cut is left out."""
    out = []
    for ov in tl.edl.get("overlays") or []:
        if ov.get("type") != "effect":
            continue
        at = tl.anchor(ov.get("at", 0))
        if at is None or ov.get("effect") not in EFFECTS:
            print(f"[render] effect {ov.get('effect')} skipped: its moment was cut", file=sys.stderr)
            continue
        out.append({"effect": ov["effect"], "a": at, "b": min(tl.duration, at + number(ov.get("duration", 1))),
                    "s": min(1.0, max(0.0, number(ov.get("strength", EFFECT_STRENGTH))))})
    return out


def join_graph(tl: Timeline, cuts: list[dict]) -> list[str]:
    """Filters that join the segments (inputs 0..n-1) into [vjoin] and [ajoin] with the transitions in `cuts`: the
    pictures overlap by each cut's handles through xfade; the audio drops its silent handles and is joined end to end."""
    whips = [x for x in cuts if x["type"] == "whip"]
    W, F = tl.out["width"], tl.out["fps"]
    fc = []
    for i, c in enumerate(tl.clips):  # a time base of one frame, so every offset below lands on a whole frame
        fc.append(f"[{i}:v]settb=1/{F},setpts=PTS-STARTPTS[s{i}]")
        h = round(c.get("head", 0) * 48000)
        fc.append(f"[{i}:a]atrim=start_sample={h}:end_sample={h + round(c['dur'] * 48000)},asetpts=PTS-STARTPTS[a{i}]")
    cur = "s0"
    for i in range(1, len(tl.clips)):
        x = next((x for x in cuts if x["after"] == i - 1), None)
        nxt = f"x{i}"
        if x is None:
            fc.append(f"[{cur}][s{i}]concat=n=2:v=1:a=0,settb=1/{F}[{nxt}]")  # concat resets the time base, and xfade needs both sides equal
        else:
            name = XFADE[x["type"]]
            if x in whips and whips.index(x) % 2:  # whips alternate direction, like a camera swung back and forth
                name = "slideright"
            fc.append(f"[{cur}][s{i}]xfade=transition={name}:duration={2 * x['half']:.6f}"
                      f":offset={x['at'] - x['half']:.6f}[{nxt}]")
        cur = nxt
    if whips:
        on = "+".join(f"between(t,{x['at'] - x['half']:.4f},{x['at'] + x['half']:.4f})" for x in whips)
        fc.append(f"[{cur}]dblur=angle=0:radius={max(2, round(W * WHIP_BLUR))}:enable='{on}'[vjoin]")
    else:
        fc.append(f"[{cur}]null[vjoin]")
    fc.append("".join(f"[a{i}]" for i in range(len(tl.clips))) + f"concat=n={len(tl.clips)}:v=0:a=1[ajoin]")
    return fc


def overlay_color(ov: dict, p: Path) -> str:
    """The filters (each followed by a comma) that give a picture or video laid over the edit the edit's own kind of colour."""
    try:
        info = ffprobe(p)
    except (Exception, SystemExit):
        return ""  # ffmpeg says what is wrong with the file
    # a picture keeps its see-through parts; its own format, not its tags, says how its colours are stored
    f = plain_color({"color_space": "gbr"}, "yuva420p") if ov["type"] == "image" else plain_color(info)
    return "".join(x + "," for x in f)


def loudness(lufs: float, seconds: float) -> str:
    """Bring sound to a loudness. loudnorm needs 3 seconds to work in: given less, silence becomes a sound no encoder takes
    and faint noise is raised to full volume, so a shorter sound gets silence after it (the caller cuts it off again)."""
    return (f"apad=whole_dur={max(3.2, seconds):.3f}," if seconds < 3.2 else "") + f"loudnorm=I={lufs}:TP=-1.5:LRA=11,aresample=48000"


def final_pass(tl: Timeline, segs: list[Path], ass: Path | None, out: Path, preview: bool):
    wd = tl.dir
    cuts = getattr(tl, "cuts", None) or []  # set by plan_transitions
    OW, OH, D = tl.out["width"], tl.out["height"], tl.duration
    if cuts:  # transitions overlap the segments, so each is its own input
        inputs = [a for p in segs for a in ("-i", str(p))]
        fc, vlab, alab0, n_in = join_graph(tl, cuts), "vjoin", "ajoin", len(segs)
    else:
        lst = wd / ".render_cache" / "concat.txt"
        names = (p.as_posix().replace("'", "'\\''") for p in segs)  # a quote in a folder's name would end the line's own
        lst.write_text("".join(f"file '{n}'\n" for n in names), encoding="utf-8")
        inputs = ["-f", "concat", "-safe", "0", "-i", str(lst)]
        fc, vlab, alab0, n_in = [], "0:v", "0:a", 1

    lines, vlab = effect_graph(effect_spans(tl), vlab, OW, OH, tl.out["fps"])  # under b-roll, text and captions
    fc += lines

    for k, ov in enumerate(o for o in (tl.edl.get("overlays") or [])
                           if o.get("type") in ("image", "video") and o.get("mode") != "insert"):  # inserts are spliced in after
        at = tl.anchor(ov.get("at", 0))
        if at is None:
            print(f"[render] overlay {ov.get('path')} anchored to a cut word — skipped", file=sys.stderr)
            continue
        dur = D - at if ov.get("duration") == "full" else float(ov.get("duration", 3))
        p = Path(ov["path"]) if Path(ov["path"]).is_absolute() else wd / ov["path"]
        if ov["type"] == "image":
            inputs += ["-loop", "1", "-t", f"{dur:.3f}", "-i", str(p)]
        else:
            inputs += ["-ss", str(number(parse_time(ov.get("src_in", 0)))), "-t", f"{dur:.3f}", "-i", str(p)]
        mode = ov.get("mode", "full")
        if mode == "full":
            sc = f"scale={OW}:{OH}:force_original_aspect_ratio=increase,crop={OW}:{OH}"
            xy = "0:0"
        else:
            pw = even(OW * float(ov.get("scale", 0.35)))
            sc = f"scale={pw}:-2"
            m = round(OW * 0.04)
            xy = {"top-right": f"W-w-{m}:{m}", "top-left": f"{m}:{m}", "bottom-left": f"{m}:H-h-{m}",
                  "bottom-right": f"W-w-{m}:H-h-{m}", "center": "(W-w)/2:(H-h)/2"}[ov.get("position", "top-right")]
        fade = float(ov.get("fade", 0.25))
        op = float(ov.get("opacity", 1.0))
        ch = f"[{n_in}:v]{sc},{overlay_color(ov, p)}setsar=1,format=yuva420p"
        if op < 1:
            ch += f",colorchannelmixer=aa={op}"
        if fade > 0:
            ch += f",fade=t=in:st=0:d={fade}:alpha=1,fade=t=out:st={max(0, dur - fade):.3f}:d={fade}:alpha=1"
        fc.append(f"{ch},setpts=PTS-STARTPTS+{at:.3f}/TB[ov{k}]")
        fc.append(f"[{vlab}][ov{k}]overlay={xy}:enable='between(t,{at:.3f},{at + dur:.3f})':eof_action=pass[vo{k}]")
        vlab = f"vo{k}"
        n_in += 1

    vlab = _text_overlays(tl, fc, vlab, OW, OH)

    if ass:
        fonts = Path(__file__).resolve().parent.parent / "fonts"
        fd = f":fontsdir='{filter_path(fonts)}'" if fonts.exists() else ""
        fc.append(f"[{vlab}]ass='{ass.name}'{fd}[vcap]")
        vlab = "vcap"
    fade_in, fade_out = getattr(tl, "fades", (0.0, 0.0))
    ends = [f"fade=t=in:st=0:d={fade_in:g}"] if fade_in else []
    ends += [f"fade=t=out:st={max(0.0, D - fade_out):.3f}:d={fade_out:g}"] if fade_out else []
    fc.append(f"[{vlab}]{','.join([*ends, 'format=yuv420p'])}[vout]")

    au = {"normalize": True, "target_lufs": -14, "voice_polish": True, "denoise": False,
          **(tl.edl.get("audio") or {})}
    # rumble under a voice is cut only when the voice is what is being cleaned: in a game or a song it is the bass
    af = ["highpass=f=70"] if au.get("denoise") or au.get("voice_polish") else ["anull"]
    if au.get("denoise"):
        af.append("afftdn=nf=-25:tn=1")
    if au.get("voice_polish"):
        # first bring a quiet speaker up to a loud one, over about a second; what is under -38 dB (the room) stays down
        af += ["dynaudnorm=f=150:g=7:p=0.8:m=5:r=0.12:t=0.012", "acompressor=threshold=-21dB:ratio=3:attack=5:release=150:makeup=2",
               "equalizer=f=3500:t=q:w=1.2:g=2"]
    fc.append(f"[{alab0}]{','.join(af)}[voice0]")
    added = []
    for k, ov in enumerate(o for o in (tl.edl.get("overlays") or []) if o.get("type") == "audio"):
        at = tl.anchor(ov.get("at", 0))
        if at is None:
            continue
        p = Path(ov["path"]) if Path(ov["path"]).is_absolute() else wd / ov["path"]
        inputs += (["-ss", str(number(parse_time(ov.get("src_in", 0))))] + (["-t", str(number(parse_time(ov["duration"])))] if "duration" in ov else [])
                   + ["-i", str(p)])
        ms = int(round(at * 1000))
        fc.append(f"[{n_in}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                  f"volume={number(ov.get('volume', 0.8))},adelay={ms}|{ms}[sfx{k}]")
        added.append(f"[sfx{k}]")
        n_in += 1
    for k, ov in enumerate(o for o in (tl.edl.get("overlays") or []) if o.get("type") == "sound"):
        at = tl.anchor(ov.get("at", 0))
        if at is None:
            continue
        inputs += ["-i", str(sfx.sound_file(ov["sound"], wd / ".render_cache"))]
        ms = int(round(at * 1000))
        fc.append(f"[{n_in}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                  f"volume={number(ov.get('volume', 0.8))},adelay={ms}|{ms}[snd{k}]")
        added.append(f"[snd{k}]")
        n_in += 1
    if added:
        fc.append(f"[voice0]{''.join(added)}amix=inputs={len(added) + 1}:normalize=0:duration=first[voice]")
    else:
        fc.append("[voice0]anull[voice]")
    alab = "voice"
    mus = au.get("music")
    if mus:
        mus = {"path": mus} if isinstance(mus, str) else mus
        mp = Path(mus["path"]) if Path(mus["path"]).is_absolute() else wd / mus["path"]
        inputs += ["-stream_loop", "-1", "-i", str(mp)]
        fi, fo, vol = (number(mus.get(k, d)) for k, d in (("fade_in", 1.0), ("fade_out", 2.5), ("volume", 0.18)))
        fc.append(f"[{n_in}:a]atrim=0:{D:.3f},asetpts=PTS-STARTPTS,aresample=48000,"
                  f"aformat=sample_fmts=fltp:channel_layouts=stereo,volume={vol},afade=t=in:st=0:d={fi},"
                  f"afade=t=out:st={max(0, D - fo):.3f}:d={fo}[mus]")
        if mus.get("duck", True):
            fc.append("[voice]asplit[v1][v2]")
            fc.append("[mus][v2]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350[duck]")
            fc.append("[v1][duck]amix=inputs=2:normalize=0:duration=first[mix]")
        else:
            fc.append("[voice][mus]amix=inputs=2:normalize=0:duration=first[mix]")
        alab = "mix"
        n_in += 1
    if ends:
        af = ([f"afade=t=in:st=0:d={fade_in:g}"] if fade_in else []) + (
            [f"afade=t=out:st={max(0.0, D - fade_out):.3f}:d={fade_out:g}"] if fade_out else [])
        fc.append(f"[{alab}]{','.join(af)}[faded]")
        alab = "faded"
    if au.get("normalize", True):
        fc.append(f"[{alab}]{loudness(number(au.get('target_lufs', -14)), D)}[aout]")
    else:
        fc.append(f"[{alab}]anull[aout]")

    q = ["-preset", "veryfast", "-crf", "26"] if preview else ["-preset", tl.out["preset"], "-crf", str(number(tl.out["crf"]))]
    cmd = [ffmpeg_bin("ffmpeg"), "-y", "-v", "error", "-stats", *inputs, "-filter_complex", ";".join(fc),
           "-map", "[vout]", "-map", "[aout]", "-c:v", "libx264", *q, "-pix_fmt", "yuv420p",
           "-r", str(tl.out["fps"]), "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
           "-t", f"{D:.3f}", str(out)]
    (wd / ".render_cache" / "last_final_cmd.txt").write_text(" ".join(cmd), encoding="utf-8")
    r = subprocess.run(cmd, cwd=wd, stderr=subprocess.PIPE, text=True)
    if r.returncode != 0:
        print("\n".join(r.stderr.splitlines()[-20:]), file=sys.stderr)
        sys.exit("error: final render failed (full command in .render_cache/last_final_cmd.txt)")


def insert_plan(tl: Timeline, probe=None, strict: bool = False) -> list[dict]:
    """The inserts, in output order: {"t": output second the main video pauses at, "dur", "path", "image"}.
    An insert anchored in a cut stretch goes to the next kept moment; after the last kept moment, to the end.
    `strict` (cloud): a video that cannot be read is a ValueError, not an insert left out of a paid export."""
    plan = []
    for ov in tl.edl.get("overlays") or []:
        if ov.get("type") not in ("image", "video") or ov.get("mode") != "insert":
            continue
        spec = ov.get("at", 0)
        t = tl.anchor(spec)
        if t is None and isinstance(spec, dict) and "t" in spec:
            later = [c for c in tl.clips if c["tin"] >= float(spec["t"]) - 1e-3]
            t = min(later, key=lambda c: c["t0"])["t0"] if later else tl.duration
        if t is None:
            print(f"[render] insert {ov.get('path')} anchored to a cut word — skipped", file=sys.stderr)
            continue
        p = Path(ov["path"]) if Path(ov["path"]).is_absolute() else tl.dir / ov["path"]
        dur = float(ov["duration"])
        if ov["type"] == "video":
            try:
                dur = min(dur, float((probe or ffprobe)(p)["duration"]) - float(ov.get("src_in", 0)))
            except (Exception, SystemExit):
                if strict:
                    raise ValueError(f"The inserted video {p.name} could not be read. Remove it or choose another "
                                     "file.") from None
                print(f"[render] insert {p} unreadable — skipped", file=sys.stderr)
                continue
        if dur < 0.1:
            continue
        plan.append({"t": min(max(t, 0.0), tl.duration), "dur": dur, "path": p, "image": ov["type"] == "image",
                     "src_in": float(ov.get("src_in", 0))})
    plan.sort(key=lambda x: x["t"])
    return plan


def shift_by_inserts(plan: list[dict], t: float) -> float:
    """An output time before inserts -> the same moment after them."""
    return t + sum(p["dur"] for p in plan if t >= p["t"] - 1e-6)


def splice_inserts(tl: Timeline, out: Path, plan: list[dict], preview: bool) -> None:
    """Cut the finished video at each insert point and play the insert there (full screen, its own sound, its own
    loudness). The picture and sound of everything after it, captions and overlays included, move later as one."""
    W, H, F = tl.out["width"], tl.out["height"], tl.out["fps"]
    total = tl.duration
    inputs, fc, parts = ["-i", str(out)], [], []
    cursor, k = 0.0, 0
    for i, p in enumerate(plan):
        if p["t"] - cursor > 0.02:
            a, b = cursor, p["t"]
            fc.append(f"[0:v]trim=start={a:.4f}:end={b:.4f},setpts=PTS-STARTPTS[mv{k}]")
            fc.append(f"[0:a]atrim=start={a:.4f}:end={b:.4f},asetpts=PTS-STARTPTS[ma{k}]")
            parts.append(f"[mv{k}][ma{k}]")
            k += 1
        cursor = max(cursor, p["t"])
        n = i + 1
        d = p["dur"]
        if p["image"]:
            inputs += ["-loop", "1", "-t", f"{d:.3f}", "-i", str(p["path"])]
        else:
            inputs += ["-ss", f"{p['src_in']:.3f}", "-t", f"{d:.3f}", "-i", str(p["path"])]
        src = n  # this insert's input index: the main video is input 0, the inserts follow in order
        plain = overlay_color({"type": "image" if p["image"] else "video"}, p["path"])
        fc.append(f"[{src}:v]scale={W}:{H}:force_original_aspect_ratio=decrease,{plain}pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:black,"
                  f"setsar=1,fps={F},format=yuv420p,trim=duration={d:.4f},setpts=PTS-STARTPTS[iv{i}]")
        has_audio = False
        if not p["image"]:
            try:
                has_audio = bool(ffprobe(p["path"]).get("has_audio"))
            except (Exception, SystemExit):
                has_audio = False
        if has_audio:
            fc.append(f"{sound_in(p['path'], src)}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                      f"{loudness(-14, d)},atrim=duration={d:.4f},apad=whole_dur={d:.4f},"
                      f"asetpts=PTS-STARTPTS[ia{i}]")
        else:
            fc.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={d:.4f},asetpts=PTS-STARTPTS[ia{i}]")
        parts.append(f"[iv{i}][ia{i}]")
    if total - cursor > 0.02:
        fc.append(f"[0:v]trim=start={cursor:.4f},setpts=PTS-STARTPTS[mv{k}]")
        fc.append(f"[0:a]atrim=start={cursor:.4f},asetpts=PTS-STARTPTS[ma{k}]")
        parts.append(f"[mv{k}][ma{k}]")
    fc.append("".join(parts) + f"concat=n={len(parts)}:v=1:a=1[vout][aout]")
    tmp = out.with_name(out.stem + ".spliced" + out.suffix)
    q = ["-preset", "veryfast", "-crf", "26"] if preview else ["-preset", tl.out["preset"], "-crf", str(number(tl.out["crf"]))]
    cmd = [ffmpeg_bin("ffmpeg"), "-y", "-v", "error", *inputs, "-filter_complex", ";".join(fc), "-map", "[vout]",
           "-map", "[aout]", "-c:v", "libx264", *q, "-pix_fmt", "yuv420p", "-r", str(F), "-c:a", "aac", "-b:a", "192k",
           "-movflags", "+faststart", str(tmp)]
    r = subprocess.run(cmd, cwd=tl.dir, stderr=subprocess.PIPE, text=True)
    if r.returncode != 0:
        print("\n".join(r.stderr.splitlines()[-20:]), file=sys.stderr)
        tmp.unlink(missing_ok=True)
        sys.exit("error: placing the inserts failed")
    tmp.replace(out)


def shift_srt(srt: Path, plan: list[dict]) -> None:
    """Move subtitle times after each insert later by its length (a cue that spans an insert is stretched across it)."""
    if not srt.is_file():
        return

    def to_s(m):
        return int(m[0]) * 3600 + int(m[1]) * 60 + int(m[2]) + int(m[3]) / 1000

    def to_t(x):
        ms = int(round(x * 1000))
        return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"
    pat = re.compile(r"(\d+):(\d+):(\d+),(\d+) --> (\d+):(\d+):(\d+),(\d+)")

    def fix(m):
        s, e = to_s(m.groups()[:4]), to_s(m.groups()[4:])
        return f"{to_t(shift_by_inserts(plan, s))} --> {to_t(shift_by_inserts(plan, e - 1e-4) + 1e-4)}"
    srt.write_text(pat.sub(fix, srt.read_text(encoding="utf-8")), encoding="utf-8")


def write_chapters(tl: Timeline, out: Path, shift=lambda t: t) -> Path | None:
    """YouTube chapters from edl "chapters": [{"at": anchor, "title": "..."}]. First chapter forced to 0:00."""
    rows = []
    for ch in tl.edl.get("chapters") or []:
        t = tl.anchor(ch.get("at", 0))
        if t is not None:
            rows.append((shift(t), ch["title"]))
    if not rows:
        return None
    rows.sort()
    rows[0] = (0.0, rows[0][1])
    rows = [r for i, r in enumerate(rows) if i == 0 or r[0] - rows[i - 1][0] >= 10]  # YouTube: >=10 s apart

    def yt(t):
        m, s = divmod(int(t), 60)
        h, m = divmod(m, 60)
        return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"
    p = out.with_suffix(".chapters.txt")
    p.write_text("\n".join(f"{yt(t)} {title}" for t, title in rows) + "\n", encoding="utf-8")
    return p


def render_one(edl: str, aspect: str | None, a) -> Path:
    tl = Timeline(edl, aspect=aspect)
    if getattr(a, "crf", None) is not None:
        tl.out["crf"] = a.crf
    if a.preview:
        tl.out["width"], tl.out["height"] = even(tl.out["width"] / 2), even(tl.out["height"] / 2)
    if a.clips:
        lo, hi = (int(x) for x in a.clips.split("-"))
        tl.clips = tl.clips[lo:hi + 1]
        t = 0.0
        for c in tl.clips:
            c["t0"], t = t, t + c["dur"]
            c["t1"] = t
        tl.duration = t
    out = Path(a.out) if (a.out and not aspect) else Path(tl.out["path"])
    if a.preview and not a.out:
        out = out.with_name(out.stem + "_preview" + out.suffix)
    if a.clips:
        out = out.with_name(out.stem + f"_clips{a.clips}" + out.suffix)
    out.parent.mkdir(parents=True, exist_ok=True)
    tl.out["path"] = str(out)

    tl.cuts = cuts = plan_transitions(tl)
    if cuts:
        print(f"[render] {len(cuts)} transition(s)", file=sys.stderr)
    segs = render_segments(tl, tl.dir / ".render_cache", a.preview, a.jobs)
    ass, n = cap.write(tl, tl.dir / ("captions.ass" if not aspect else f"captions_{aspect.replace(':', 'x')}.ass"))
    if ass:
        print(f"[render] {n} caption/text events", file=sys.stderr)
    final_pass(tl, segs, ass, out, a.preview)
    try:
        plan = insert_plan(tl, strict=a.strict)
    except ValueError as e:
        sys.exit(f"error: {e}")
    if plan:
        progress("render", 95, "Placing inserts")
        splice_inserts(tl, out, plan, a.preview)
        shift_srt(Path(out).with_suffix(".srt"), plan)
        print(f"[render] {len(plan)} insert(s), +{sum(p['dur'] for p in plan):.1f} s", file=sys.stderr)
    chap = write_chapters(tl, out, lambda t: shift_by_inserts(plan, t))
    progress("render", 100, "Done")
    shown = tl.duration + sum(p["dur"] for p in plan)
    print(f"\n[render] done -> {out}  ({ts(shown)}, {tl.out['width']}x{tl.out['height']})")
    if Path(out).with_suffix(".srt").exists():
        print(f"[render] subtitles -> {Path(out).with_suffix('.srt')}")
    if chap:
        print(f"[render] chapters  -> {chap}")
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("edl")
    ap.add_argument("--preview", action="store_true", help="half resolution, fast encode")
    ap.add_argument("--clips", help="render only a clip range, e.g. 0-12")
    ap.add_argument("--formats", help="also export other aspect ratios from the same edit, e.g. 9:16,1:1")
    ap.add_argument("--out", help="override output path")
    ap.add_argument("--crf", type=int, default=None, help="final x264 quality (lower = better; default from the edl, 18)")
    ap.add_argument("--strict", action="store_true", help="fail when an insert cannot be read, instead of skipping it")
    ap.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    a = ap.parse_args()
    need("ffmpeg")
    outs = [render_one(a.edl, None, a)]
    for asp in [x.strip() for x in (a.formats or "").split(",") if x.strip()]:
        outs.append(render_one(a.edl, asp, a))
    print(f"[render] check it: python {Path(__file__).parent / 'frames.py'} \"{outs[0]}\" --count 12")


if __name__ == "__main__":
    main()
