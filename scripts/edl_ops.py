"""Pure edit operations on an edl dict (cut / restore / trim words, caption fixes, section patches).

Every function deep-copies its input and returns a new dict. Only clips with a "words" range are touched by the word
operations; clips cut by time ("in"/"out") pass through unchanged.
"""
from __future__ import annotations

import sys
from copy import deepcopy
from pathlib import Path
from typing import Literal

sys.path.insert(0, str(Path(__file__).parent))
from autocut import make_edl  # noqa: E402
from captions import TEXT_FONTS  # noqa: E402
from common import load_json, parse_time  # noqa: E402
from edl import DEFAULT_PAD, MAX_ZOOM, RESOLUTIONS, SPEED_RANGE, clip_span, fades_of, parse_aspect, transition_of, word_range  # noqa: E402
from edl_check import CLIP_KEYS, COLOR, MAX_OVERLAYS  # noqa: E402
from highlights import Highlight  # noqa: E402
from looks import ANIMS, EFFECT_STRENGTH, EFFECTS, FILTERS, SOUNDS, TRANSITIONS  # noqa: E402
from presets import make_edl_kwargs  # noqa: E402

Section = Literal["captions", "audio", "clips", "color", "framing", "output", "overlays", "transition"]
OUTPUT_ASPECTS = ("9:16", "4:5", "1:1", "16:9")

# Overlays the editor places on its timeline: text, and b-roll (an image or a video). render.py draws them.
OVERLAY_TYPES = ("text", "image", "video", "effect", "sound")
TEXT_POSITIONS = ("top", "center", "bottom")
MEDIA_MODES = ("full", "pip", "insert")  # insert: full screen with its own sound, the main video waits and resumes
PIP_POSITIONS = ("top-right", "top-left", "bottom-left", "bottom-right", "center")
MAX_PIECES = 5000
MIN_PIECE = 0.05  # seconds of source
MAX_TEXT = 1000


def _number(v, what: str, lo: float, hi: float) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not (lo <= v <= hi):
        raise ValueError(f"{what} must be a number from {lo} to {hi}")
    return float(v)


def _overlay(item) -> dict:
    """One overlay, checked and reduced to the keys render.py reads. "at" is source time on the main video
    ({"src": "main", "t": seconds}), so an overlay stays on its moment when words before it are cut."""
    if not isinstance(item, dict):
        raise ValueError("each overlay must be an object")
    kind = item.get("type")
    if kind not in OVERLAY_TYPES:
        raise ValueError(f"overlay type must be one of {', '.join(OVERLAY_TYPES)}")
    at = item.get("at")
    if not isinstance(at, dict) or not isinstance(at.get("src"), str):
        raise ValueError("overlay 'at' must be {\"src\": alias, \"t\": seconds}")
    out: dict = {"type": kind, "at": {"src": at["src"], "t": _number(at.get("t"), "overlay time", 0, 86400)},
                 "duration": _number(item.get("duration"), "overlay duration", 0.1, 600)}
    if isinstance(item.get("id"), str):
        out["id"] = item["id"][:40]
    if kind == "text":
        if item.get("mode") == "insert":
            raise ValueError("only a picture or a video can be inserted")
        text = item.get("text")
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT:
            raise ValueError(f"overlay text must be 1 to {MAX_TEXT} characters")
        out["text"] = text
        pos = item.get("position", "top")
        if pos not in TEXT_POSITIONS:
            raise ValueError(f"text position must be one of {', '.join(TEXT_POSITIONS)}")
        out["position"] = pos
        if "size" in item:
            out["size"] = _number(item["size"], "text size", 0.2, 5)
        if "color" in item:
            if not isinstance(item["color"], str) or not COLOR.fullmatch(item["color"]):
                raise ValueError("text color must look like #FFD400")
            out["color"] = "#" + item["color"].lstrip("#").upper()
        if "font" in item:
            if item["font"] not in TEXT_FONTS:
                raise ValueError(f"text font must be one of {', '.join(TEXT_FONTS)}")
            out["font"] = item["font"]
        if item.get("box") is False:
            out["box"] = False
        if item.get("anim", "none") not in ANIMS:
            raise ValueError(f"text animation must be one of {', '.join(ANIMS)}")
        if item.get("anim", "none") != "none":
            out["anim"] = item["anim"]
    elif kind == "effect":
        if item.get("effect") not in EFFECTS:
            raise ValueError(f"effect must be one of {', '.join(EFFECTS)}")
        out["effect"] = item["effect"]
        out["strength"] = _number(item.get("strength", EFFECT_STRENGTH), "effect strength", 0, 1)
    elif kind == "sound":
        if item.get("sound") not in SOUNDS:
            raise ValueError(f"sound must be one of {', '.join(SOUNDS)}")
        out["sound"] = item["sound"]
        out["volume"] = _number(item.get("volume", 0.8), "sound volume", 0, 4)
    else:
        path = item.get("path")
        if not isinstance(path, str) or not path.strip():
            raise ValueError("b-roll needs a file path")
        out["path"] = path
        mode = item.get("mode", "full")
        if mode not in MEDIA_MODES:
            raise ValueError(f"b-roll mode must be one of {', '.join(MEDIA_MODES)}")
        out["mode"] = mode
        if mode == "pip":
            pos = item.get("position", "top-right")
            if pos not in PIP_POSITIONS:
                raise ValueError(f"picture-in-picture position must be one of {', '.join(PIP_POSITIONS)}")
            out["position"] = pos
            if "scale" in item:
                out["scale"] = _number(item["scale"], "picture-in-picture size", 0.05, 1)
        if mode != "insert" and "opacity" in item:
            out["opacity"] = _number(item["opacity"], "opacity", 0, 1)
        if kind == "video" and "src_in" in item:
            out["src_in"] = _number(item["src_in"], "b-roll start", 0, 86400)
    if kind == "text" or out.get("mode") == "pip":  # put anywhere: where its middle is, as a share of the frame
        for k in ("x", "y"):
            if item.get(k) is not None:
                out[k] = _number(item[k], f"layer {k}", 0, 1)
    return out


def _check_inserts(overlays: list[dict]) -> None:
    """Inserts pause the main video one after another: two that claim the same stretch of it would need to play at once."""
    spans = sorted((o["at"]["t"], o["at"]["t"] + o["duration"]) for o in overlays if o.get("mode") == "insert")
    for (a0, a1), (b0, _b1) in zip(spans, spans[1:]):
        if b0 < a1:
            raise ValueError(f"two inserts overlap around {b0:.1f} s: move one so it starts after the other ends")


def clip_edl(wd: Path, h: Highlight, preset: str, language: str | None, brand: Path | None) -> dict:
    """An edl for one highlight: make_edl with the preset's settings, kept inside the highlight's range."""
    wd = Path(wd)
    activity = h.get("mode") in ("game", "event")  # a game or event clip keeps all its footage, speech or not
    edl, _ = make_edl(wd, "main", "silence" if activity else None, brand=brand, **make_edl_kwargs(preset))
    game = h.get("mode") == "game"
    if activity:
        clip = {"src": "main", "in": round(float(h["start"]), 3), "out": round(float(h["end"]), 3)}
        if game:  # the minimap and kill feed sit at the edges, so show all of it; filled, the crosshair is the subject
            edl["fit"], clip["crop_x"] = "blur", 0.5
        elif edl["output"].get("aspect") in ("9:16", "1:1", "4:5"):
            clip["crop_x"] = "auto"
        edl["clips"] = [clip]
        edl["audio"]["voice_polish"] = False  # shots, music and a crowd are the sound here: keep them as they are
    elif (wd / "transcript.main.json").exists():
        edl["clips"] = _clamp_words(edl["clips"], h["w0"], h["w1"])
    else:
        edl["clips"] = _clamp_time(edl["clips"], h["start"], h["end"])
    if not edl["clips"]:
        raise ValueError(f"highlight {h['id']} has no speech left after cuts")
    edl["output"]["path"] = ""
    if language is not None:
        edl["captions"]["language"] = language
    framing = wd / "framing.json"
    entry = load_json(framing).get(h["id"]) if framing.exists() and not game else None
    if entry and "crop_x" in entry:
        for c in edl["clips"]:
            c["crop_x"] = entry["crop_x"]
    return edl


def _clamp_words(clips: list[dict], w0: int, w1: int) -> list[dict]:
    out = []
    for c in clips:
        a, b = max(c["words"][0], w0), min(c["words"][1], w1)
        if a <= b:
            out.append({**c, "words": [a, b]})
    return out


def _clamp_time(clips: list[dict], t0: float, t1: float) -> list[dict]:
    out = []
    for c in clips:
        a, b = max(c["in"], t0), min(c["out"], t1)
        if a < b:
            out.append({**c, "in": round(a, 3), "out": round(b, 3)})
    return out


def _split_words(clips: list[dict], w0: int, w1: int) -> list[dict]:
    """Remove words w0..w1 from every words clip (splitting a clip around the hole)."""
    out = []
    for c in clips:
        if "words" not in c:
            out.append(c)
            continue
        a, b = c["words"]
        if b < w0 or a > w1:
            out.append(c)
            continue
        if a < w0:
            out.append({**c, "words": [a, w0 - 1]})
        if b > w1:
            out.append({**c, "words": [w1 + 1, b]})
    return out


def _check_range(w0: int, w1: int) -> None:
    if w0 < 0 or w1 < 0 or w0 > w1:
        raise ValueError(f"invalid word range [{w0},{w1}]")


def cut_words(edl: dict, w0: int, w1: int) -> dict:
    """Remove words w0..w1 (inclusive) from the edit. Raises ValueError for a negative or reversed range."""
    _check_range(w0, w1)
    e = deepcopy(edl)
    e["clips"] = _split_words(e["clips"], w0, w1)
    return e


CLIP_WIDE = ("crop_x", "crop_y", "speed")  # set on every clip by the framing patch, so a restored piece takes them too


PIECE_KEYS = ("zoom", "punchin")  # what one piece can have that the piece beside it does not


def _pieces(clip: dict, pieces: list | None) -> list[dict]:
    """`clip` split again where the edit had separate pieces: [{"w": its first word, "zoom"?, "punchin"?}, ...]."""
    if not pieces:
        return [clip]
    if not isinstance(pieces, list) or len(pieces) > MAX_PIECES:
        raise ValueError(f"'pieces' must be a list of at most {MAX_PIECES}")
    lo, hi = clip["words"]
    at: dict[int, dict] = {}
    for p in pieces:
        w = p.get("w") if isinstance(p, dict) else None
        if isinstance(w, bool) or not isinstance(w, int):
            raise ValueError("each piece needs its first word, 'w'")
        keys = {}
        if "zoom" in p:
            keys["zoom"] = _number(p["zoom"], "zoom", 1, MAX_ZOOM)
        if "punchin" in p:
            if not isinstance(p["punchin"], bool):
                raise ValueError("'punchin' must be true or false")
            keys["punchin"] = p["punchin"]
        if lo <= w <= hi:
            at[w] = keys
    starts = sorted({lo, *at})
    out = []
    for a, b in zip(starts, [w - 1 for w in starts[1:]] + [hi]):
        piece = {**clip, "words": [a, b]}
        if a in at:
            piece = {k: v for k, v in piece.items() if k not in PIECE_KEYS} | at[a]
        out.append(piece)
    return out


def restore_words(edl: dict, w0: int, w1: int, pieces: list | None = None) -> dict:
    """Put words w0..w1 back as a words clip in source order, merging neighbours that become contiguous. `pieces` (an
    undo sends it) keeps apart the pieces that were apart, so the pause between them stays cut."""
    _check_range(w0, w1)
    e = deepcopy(edl)
    clips = e["clips"]
    words = [(i, c) for i, c in enumerate(clips) if "words" in c]
    if clips and not words:  # cut by time (a game or event clip): there are no words to put back
        raise ValueError("this clip is cut by time, not by words")
    src = words[0][1].get("src", "main") if words else "main"
    same = [(i, c) for i, c in words if c.get("src", "main") == src]
    touching = [(i, c) for i, c in same if c["words"][1] + 1 >= w0 and c["words"][0] - 1 <= w1]
    if touching:
        first = touching[0][1]
        lo = min([w0] + [c["words"][0] for _, c in touching])
        hi = max([w1] + [c["words"][1] for _, c in touching])
        new = {**first, "words": [lo, hi]}
        drop = {i for i, _ in touching}
        pos = touching[0][0]
    else:
        new = {"src": src, "words": [w0, w1]}
        # a clip-wide setting (framing, speed) carries over from the clip's other pieces
        for k in CLIP_WIDE:
            if same and k in same[0][1]:
                new[k] = deepcopy(same[0][1][k])
        drop = set()
        after = [i for i, c in same if c["words"][0] > w1]
        pos = after[0] if after else (same[-1][0] + 1 if same else len(clips))
    e["clips"] = [c for i, c in enumerate(clips[:pos]) if i not in drop] + _pieces(new, pieces) + \
                 [c for i, c in enumerate(clips[pos:], pos) if i not in drop]
    return e


def trim(edl: dict, w_first: int, w_last: int) -> dict:
    """Keep only words w_first..w_last (inclusive). Raises ValueError for a negative or reversed range."""
    _check_range(w_first, w_last)
    e = deepcopy(edl)
    e["clips"] = [c for c in e["clips"] if "words" not in c or (c["words"][1] >= w_first and c["words"][0] <= w_last)]
    e["clips"] = [{**c, "words": [max(c["words"][0], w_first), min(c["words"][1], w_last)]} if "words" in c else c
                  for c in e["clips"]]
    return e


def fix_word(edl: dict, wrong: str, right: str) -> dict:
    """Spell `wrong` as `right` in the captions. `right == wrong` removes the replacement (the undo of a first fix)."""
    e = deepcopy(edl)
    rep = e.setdefault("captions", {}).setdefault("replace", {})
    if right == wrong:
        rep.pop(wrong, None)
    else:
        rep[wrong] = right
    return e


FIT_KEYS = ("fit", "fit_size", "fit_x", "fit_y")  # how the whole picture sits in the frame (render.fit_box)


def _clip_items(edl: dict, items) -> list[dict]:
    """The clip's pieces as the timeline left them (split, trimmed, deleted, copied, moved, sped up), each checked. A piece
    only plays a video the edit already has, and carries a colour look or a second sound only from a piece that had it."""
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_PIECES:
        raise ValueError(f"an edit needs 1 to {MAX_PIECES} pieces")
    before = edl["clips"]
    out = []
    for i, it in enumerate(items):
        if not isinstance(it, dict):
            raise ValueError("each piece must be an object")
        c = {k: deepcopy(v) for k, v in it.items() if v is not None}
        for k, v in c.items():
            if k not in CLIP_KEYS:
                raise ValueError(f"unknown piece setting: {k}")
            CLIP_KEYS[k](v, f"piece {i + 1} {k}")
        for k in ("color", "audio_src"):
            if k in c and not any(b.get(k) == c[k] for b in before):
                raise ValueError(f"a piece cannot be given a new {k}")
        if c.get("src", "main") not in (edl.get("sources") or {"main": ""}):
            raise ValueError("a piece must come from a video in this edit")
        if "words" in c:
            if c["words"][0] > c["words"][1]:
                raise ValueError(f"piece {i + 1} ends before it starts")
        elif "in" not in c or "out" not in c:
            raise ValueError(f"piece {i + 1} needs a start and an end")
        elif parse_time(c["out"]) - parse_time(c["in"]) < MIN_PIECE:
            raise ValueError(f"piece {i + 1} is too short")
        out.append(c)
    return out


def patch_section(edl: dict, section: Section, patch: dict) -> dict:
    """Shallow-merge `patch` into a section. "framing" maps crop_x/zoom/speed onto every clip and FIT_KEYS onto the edl;
    "output" takes only the aspect (one of OUTPUT_ASPECTS), the shape the clip is previewed and saved in.
    "transition" takes type (one of looks.TRANSITIONS) and duration (seconds), the effect between kept segments, and
    fade_in and fade_out (seconds from and to black). "clips" takes items, the whole list of pieces.
    A null value removes the key (the undo of setting a key that was absent)."""
    e = deepcopy(edl)
    if section == "clips":
        if set(patch) != {"items"}:
            raise ValueError("a clips patch takes items, the whole list of pieces")
        e["clips"] = _clip_items(edl, patch["items"])
    elif section in ("captions", "audio", "color"):
        if section == "color" and patch.get("filter") is not None and patch["filter"] not in FILTERS:
            raise ValueError(f"filter must be one of {', '.join(FILTERS)}")
        sec = e.setdefault(section, {})
        for k, v in patch.items():
            if v is None:
                sec.pop(k, None)
            else:
                sec[k] = deepcopy(v)
    elif section == "framing":
        bad = set(patch) - {"crop_x", "crop_y", "zoom", "speed", *FIT_KEYS}
        if bad:
            raise ValueError(f"unknown framing keys: {sorted(bad)}")
        for k in ("crop_x", "crop_y", *FIT_KEYS[1:]):
            v = patch.get(k)
            if v is not None and not (v == "auto" and k == "crop_x") and (
                    isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 1):
                raise ValueError(f"{k} must be a number from 0 to 1")
        zm = patch.get("zoom")
        if isinstance(zm, (int, float)) and not isinstance(zm, bool) and not 1 <= zm <= MAX_ZOOM:
            raise ValueError(f"zoom must be from 1 to {MAX_ZOOM}")
        sp = patch.get("speed")
        if sp is not None and (isinstance(sp, bool) or not isinstance(sp, (int, float)) or not SPEED_RANGE[0] <= sp <= SPEED_RANGE[1]):
            raise ValueError(f"speed must be a number from {SPEED_RANGE[0]} to {SPEED_RANGE[1]}")
        for k in FIT_KEYS:
            if k in patch:
                if patch[k] is None:
                    e.pop(k, None)
                else:
                    e[k] = patch[k]
        for c in e["clips"]:
            for k, v in patch.items():
                if k in FIT_KEYS:
                    continue
                if v is None:
                    c.pop(k, None)
                else:
                    c[k] = v
            if "zoom" in patch:
                c["punchin"] = False  # a zoom you chose is kept as it is, never capped like an automatic punch-in
    elif section == "overlays":
        bad = set(patch) - {"items"}
        if bad:
            raise ValueError(f"unknown overlays keys: {sorted(bad)}")
        items = patch.get("items")
        if items is None:
            e.pop("overlays", None)
        else:
            if not isinstance(items, list) or len(items) > MAX_OVERLAYS:
                raise ValueError(f"overlays items must be a list of at most {MAX_OVERLAYS}")
            e["overlays"] = [_overlay(o) for o in items]
            _check_inserts(e["overlays"])
    elif section == "output":
        bad = set(patch) - {"aspect", "resolution"}
        if bad:
            raise ValueError(f"unknown output keys: {sorted(bad)}")
        out = e.setdefault("output", {})
        if "resolution" in patch:
            r = patch["resolution"]
            if r is None:
                out.pop("resolution", None)
            elif r in RESOLUTIONS:
                out["resolution"] = r
            else:
                raise ValueError(f"resolution must be one of {', '.join(RESOLUTIONS)}")
        if "aspect" in patch:
            a = patch["aspect"]
            if a is None:
                out.pop("aspect", None)
            elif parse_aspect(a):
                out["aspect"] = a
            else:
                raise ValueError("aspect must be W:H, a shape from 1:3 to 3:1 (for example 9:16 or 21:9)")
    elif section == "transition":
        bad = set(patch) - {"type", "duration", "fade_in", "fade_out"}
        if bad:
            raise ValueError(f"unknown transition keys: {sorted(bad)}")
        tr = dict(e.get("transition") or {})
        for k, v in patch.items():
            if v is None:
                tr.pop(k, None)
            else:
                tr[k] = v
        if "type" in tr and tr["type"] not in TRANSITIONS:
            raise ValueError(f"transition type must be one of {', '.join(TRANSITIONS)}")
        if "duration" in tr:  # checked even while the type is "none", so a later type change cannot fail on it
            transition_of({"transition": {**tr, "type": "crossfade"}})
        fades_of({"transition": tr})
        if tr:
            e["transition"] = tr
        else:
            e.pop("transition", None)
    else:
        raise ValueError(f"unknown section '{section}'")
    return e


def kept_ranges(edl: dict, transcript: dict) -> list[tuple[float, float]]:
    """Source-time (start, end) of each clip in play order, exactly as edl.Timeline resolves them (pad applied, clip
    length snapped to whole frames of edl["output"]["fps"], default 30). Raises ValueError where Timeline would die."""
    W = transcript.get("words")
    fps = (edl.get("output") or {}).get("fps", 30)
    out = []
    for c in edl.get("clips", []):
        if "words" in c:
            pad = tuple(c.get("pad", edl.get("pad", DEFAULT_PAD)))
            tin, tout = word_range(W, int(c["words"][0]), int(c["words"][1]), pad, c.get("src", "main"))
        else:
            tin = parse_time(c.get("in", 0))
            tout = parse_time(c["out"]) if "out" in c else float(transcript.get("duration", tin))
        out.append((tin, clip_span(tin, tout, float(c.get("speed", 1.0)), fps)[1]))
    return out
