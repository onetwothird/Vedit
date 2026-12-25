"""The one strict check of a planned edit before the website renders it.

An edl's values end up inside ffmpeg filter strings, ffmpeg arguments and the captions file, so in the cloud nothing
gets there that is not listed here: every key is known, every number is finite and in range, every choice is one of a
fixed set, colours and font names match a pattern, and texts and lists are bounded. Unknown keys are refused.

check(edl) raises ValueError with a plain message, and removes keys set to null (they mean "not set" everywhere).
file_fields(edl) lists every place an edl can name a file, in every shape the renderer accepts.
"""
from __future__ import annotations

import re
from typing import Any, Callable, Iterator

from edl import MAX_FADE, MAX_ZOOM, RESOLUTIONS, SPEED_RANGE, TRANSITION_RANGE, parse_aspect
from looks import ANIMS, EFFECTS, FILTERS, SOUNDS, TRANSITIONS

MAX_CLIPS = 5000
MAX_OVERLAYS = 2000
MAX_CHAPTERS = 200
MAX_SOURCES = 1000  # a story has a voice file per line
MAX_TIME = 86400.0

ALIAS = re.compile(r"\w[\w .-]{0,59}")  # also names transcript.<alias>.json, so no separators
FONT = re.compile(r"\w[\w .&'+-]{0,59}")
FONT_WANTED = "Type one font name, like Anton or Montserrat ExtraBold"
COLOR = re.compile(r"#?[0-9A-Fa-f]{6}")
LAYER_ID = re.compile(r"[\w.-]{1,64}")
CLOCK = re.compile(r"[0-9]{1,6}(?::[0-9]{1,2}){0,2}(?:\.[0-9]{1,6})?")
CONTROL = re.compile(r"[\x00-\x1f\x7f\u0085\u2028\u2029]")

PRESETS = ("ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow")
FITS = ("crop", "blur", "pad")
STYLES = ("pop", "box", "clean", "karaoke", "emoji")
CAPTION_POSITIONS = ("lower", "middle", "bottom")
TEXT_POSITIONS = ("title", "top", "center", "bottom", "lower-third", "lower")
PIP_POSITIONS = ("top-right", "top-left", "bottom-left", "bottom-right", "center")

Rule = Callable[[Any, str], None]


def font_name(v: str) -> str:
    """The font a person means: the first of a list as web pages write it (`Anton, sans-serif`), without quotes."""
    return v.split(",")[0].strip().strip("'\"").strip()


def _bad(where: str, want: str) -> ValueError:
    return ValueError(f"This edit has a setting that is not allowed: {where} must be {want}")


def num(lo: float, hi: float, whole: bool = False) -> Rule:
    def rule(v, where):
        if isinstance(v, bool) or not isinstance(v, int if whole else (int, float)) \
                or not lo <= v <= hi:  # also refuses NaN, infinity and numbers too big for a float
            raise _bad(where, f"a {'whole ' if whole else ''}number from {lo:g} to {hi:g}")
    return rule


def one_of(*choices) -> Rule:
    def rule(v, where):
        if not isinstance(v, str) or v not in choices:
            raise _bad(where, "one of " + ", ".join(choices))
    return rule


def flag(v, where) -> None:
    if not isinstance(v, bool):
        raise _bad(where, "true or false")


def matching(pattern: re.Pattern, want: str) -> Rule:
    def rule(v, where):
        if not isinstance(v, str) or not pattern.fullmatch(v):
            raise _bad(where, want)
    return rule


def text(limit: int, lines: bool = False, empty: bool = False) -> Rule:
    def rule(v, where):
        if not isinstance(v, str) or len(v) > limit or not (v or empty):
            raise _bad(where, f"text of at most {limit} characters")
        if CONTROL.search(re.sub(r"\r?\n|\t", "", v) if lines else v):
            raise _bad(where, "text without control characters")
    return rule


def either(*rules: Rule, want: str) -> Rule:
    def rule(v, where):
        for r in rules:
            try:
                return r(v, where)
            except ValueError:
                continue
        raise _bad(where, want)
    return rule


def clock(v, where) -> None:
    """Seconds, or "1:02.5"."""
    if isinstance(v, str):
        if not CLOCK.fullmatch(v):
            raise _bad(where, "a time in seconds or like 1:02.5")
    else:
        num(0, MAX_TIME)(v, where)


def pair(rule_: Rule) -> Rule:
    def rule(v, where):
        if not isinstance(v, list) or len(v) != 2:
            raise _bad(where, "two numbers")
        for x in v:
            rule_(x, where)
    return rule


def obj(keys: dict[str, Rule], need: tuple[str, ...] = ()) -> Rule:
    """An object with only these keys; a null value is dropped."""
    def rule(v, where):
        if not isinstance(v, dict):
            raise _bad(where, "an object")
        for k in [k for k, x in v.items() if x is None]:
            del v[k]
        for k, x in v.items():
            if k not in keys:
                raise ValueError(f"This edit has a setting the website does not know: {where}.{str(k)[:60]}")
            keys[k](x, f"{where}.{k}")
        for k in need:
            if k not in v:
                raise _bad(where, f"complete ({k} is missing)")
    return rule


def items(rule_: Rule, limit: int) -> Rule:
    def rule(v, where):
        if not isinstance(v, list) or len(v) > limit:
            raise _bad(where, f"a list of at most {limit}")
        for i, x in enumerate(v):
            rule_(x, f"{where}[{i}]")
    return rule


def mapping(key: Rule, value: Rule, limit: int) -> Rule:
    def rule(v, where):
        if not isinstance(v, dict) or len(v) > limit:
            raise _bad(where, f"an object with at most {limit} entries")
        for k, x in v.items():
            key(k, where)
            value(x, f"{where}.{k}")
    return rule


# ---- the pieces of an edl --------------------------------------------------------------------------------------

path = text(1000)  # that it may be read is check_inside_home's job (cloud_outputs)
alias = matching(ALIAS, "a plain name")
color = matching(COLOR, "a colour like #FFD400")
font = matching(FONT, "a font name")
unit = num(0, 1)
seconds = num(0, MAX_TIME)
fade = num(0, 60)
volume = num(0, 10)


def _word_anchor(v, where) -> None:
    if not isinstance(v, list) or len(v) != 2:
        raise _bad(where, "a source and a word number")
    alias(v[0], where)
    num(0, 10_000_000, whole=True)(v[1], where)


def anchor(v, where) -> None:
    if not isinstance(v, dict):
        return clock(v, where)
    if "clip" in v:
        return obj({"clip": num(0, MAX_CLIPS, whole=True), "t": num(-MAX_TIME, MAX_TIME)})(v, where)
    if "word" in v:
        return obj({"word": _word_anchor})(v, where)
    obj({"src": alias, "t": clock}, need=("src", "t"))(v, where)


def _aspect(v, where) -> None:
    if not isinstance(v, str) or not v.isascii() or not parse_aspect(v):
        raise _bad(where, "a shape from 1:3 to 3:1, like 9:16")


COLOR_KEYS: dict[str, Rule] = {
    "brightness": num(-1, 1), "contrast": num(0, 3), "saturation": num(0, 3), "gamma": num(0.1, 10),
    "lut": path, "sharpen": flag, "vignette": flag,
    "filter": one_of(*FILTERS), "filter_strength": unit, "warmth": num(-1, 1),
}
OUTPUT_KEYS: dict[str, Rule] = {
    "path": text(1000, empty=True), "aspect": _aspect, "resolution": one_of(*RESOLUTIONS), "fps": num(1, 60),
    "crf": num(10, 51, whole=True), "preset": one_of(*PRESETS), "width": num(16, 4096, whole=True),
    "height": num(16, 4096, whole=True),
}
CAPTION_KEYS: dict[str, Rule] = {
    "enabled": flag, "style": one_of(*STYLES), "uppercase": flag, "hide_fillers": flag, "srt": flag, "bold": flag,
    "scale": num(0, 300), "size": num(4, 1000), "max_words": num(1, 50, whole=True),
    "max_chars": num(1, 500, whole=True), "font": font, "emoji_font": font, "color": color, "highlight": color,
    "outline_color": color, "outline": num(0, 200), "outline_scale": num(0, 300), "shadow": num(0, 50),
    "active_scale": num(10, 300), "min_show": num(0, 30), "language": text(20),
    "position": either(one_of(*CAPTION_POSITIONS), unit, want="lower, middle, bottom or a number from 0 to 1"),
    "edits": items(obj({"src": alias, "words": pair(num(0, 10_000_000, whole=True)), "text": text(1000, empty=True)}, need=("words", "text")), MAX_CLIPS),
    "shift": num(-30, 30),
    "replace": mapping(text(200), text(200, empty=True), 2000), "speaker_colors": mapping(text(100), color, 100),
}
_MUSIC = obj({"path": path, "volume": volume, "fade_in": fade, "fade_out": fade, "duck": flag}, need=("path",))
AUDIO_KEYS: dict[str, Rule] = {
    "normalize": flag, "target_lufs": num(-70, -5), "voice_polish": flag, "denoise": flag,
    "music": either(path, _MUSIC, want="an audio file"),
}
_ZOOM = obj({"from": num(1, MAX_ZOOM), "to": num(1, MAX_ZOOM), "focus_from": pair(unit), "focus_to": pair(unit), "ease": flag})
CLIP_KEYS: dict[str, Rule] = {
    "src": alias, "words": pair(num(0, 10_000_000, whole=True)), "in": clock, "out": clock, "duration": seconds,
    "pad": pair(num(0, 60)), "speed": num(*SPEED_RANGE), "zoom_asked": num(1, MAX_ZOOM), "punchin": flag,
    "crop_x": lambda v, w: None if v == "auto" else unit(v, w), "crop_y": unit, "focus": pair(unit),
    "zoom": lambda v, w: _ZOOM(v, w) if isinstance(v, dict) else num(1, MAX_ZOOM)(v, w),
    "fit": one_of(*FITS), "audio_src": alias, "mute": flag, "volume": volume, "fade_in": fade, "fade_out": fade,
    "color": obj(COLOR_KEYS), "captions": flag, "note": text(500, lines=True, empty=True), "flip": flag,
    "transition": obj({"type": one_of(*TRANSITIONS), "duration": num(*TRANSITION_RANGE)}, need=("type",)),
}
_BUMPER = obj({"path": path, "in": clock, "out": clock, "duration": seconds, "fade_in": fade, "fade_out": fade,
               "note": text(500, empty=True)}, need=("path",))
_LAYER: dict[str, Rule] = {"id": matching(LAYER_ID, "a plain id"), "type": one_of("text", "image", "video", "audio", "effect", "sound"),
                           "at": anchor, "note": text(500, lines=True, empty=True)}
_LENGTH = num(0.01, MAX_TIME)
_MEDIA = {**_LAYER, "path": path, "duration": either(_LENGTH, one_of("full"), want="seconds or full"),
          "mode": one_of("full", "pip", "insert"), "position": one_of(*PIP_POSITIONS), "scale": num(0.02, 1),
          "fade": fade, "opacity": unit, "src_in": seconds, "x": unit, "y": unit}
OVERLAY_KEYS: dict[str, dict[str, Rule]] = {
    "layer": {**_LAYER, "text": text(1000, lines=True), "duration": _LENGTH, "size": num(0.1, 5),
              "position": one_of("top", "center", "bottom"), "color": color, "box": flag, "anim": one_of(*ANIMS),
              "font": font, "x": unit, "y": unit},
    "text": {**_LAYER, "text": text(1000, lines=True), "duration": _LENGTH, "size": num(4, 1000),
             "position": one_of(*TEXT_POSITIONS), "color": color},
    "image": _MEDIA, "video": _MEDIA,
    "audio": {**_LAYER, "path": path, "duration": _LENGTH, "src_in": seconds, "volume": volume},
    "effect": {**_LAYER, "effect": one_of(*EFFECTS), "duration": _LENGTH, "strength": unit},
    "sound": {**_LAYER, "sound": one_of(*SOUNDS), "duration": _LENGTH, "volume": num(0, 4)},
}


def overlay(v, where) -> None:
    if not isinstance(v, dict):
        raise _bad(where, "an object")
    kind = v.get("type")
    _LAYER["type"](kind, f"{where}.type")
    need = {"text": ("text",), "effect": ("effect",), "sound": ("sound",)}.get(kind, ("path",))
    if v.get("mode") == "insert":
        need += ("duration",)
        if v.get("duration") == "full":
            raise _bad(f"{where}.duration", "seconds")
    obj(OVERLAY_KEYS["layer" if kind == "text" and v.get("id") else kind], need)(v, where)


def _transition(v, where) -> None:
    one = one_of(*TRANSITIONS)
    if isinstance(v, str):
        return one(v, where)
    obj({"type": one, "duration": num(*TRANSITION_RANGE), "fade_in": num(0, MAX_FADE), "fade_out": num(0, MAX_FADE)})(v, where)


def _source(v, where) -> None:
    if isinstance(v, str):
        return path(v, where)
    obj({"path": path, "offset": num(-MAX_TIME, MAX_TIME), "transcript": path, "audio": one_of("ref", "own")},
        need=("path",))(v, where)


EDL_KEYS: dict[str, Rule] = {
    "sources": mapping(alias, _source, MAX_SOURCES), "output": obj(OUTPUT_KEYS),
    "clips": items(obj(CLIP_KEYS), MAX_CLIPS), "captions": obj(CAPTION_KEYS), "audio": obj(AUDIO_KEYS),
    "color": obj(COLOR_KEYS), "overlays": items(overlay, MAX_OVERLAYS), "transition": _transition,
    "fit": one_of(*FITS), "fit_size": unit, "fit_x": unit, "fit_y": unit,
    "pad": pair(num(0, 60)), "intro": either(path, _BUMPER, want="a video file"),
    "outro": either(path, _BUMPER, want="a video file"), "brand": path, "note": text(500, empty=True),
    "chapters": items(obj({"at": anchor, "title": text(200)}, need=("title",)), MAX_CHAPTERS),
}


def check(edl: dict) -> None:
    """Refuse (ValueError) an edl with anything that is not known, finite, bounded and well formed."""
    obj(EDL_KEYS, need=("sources", "clips"))(edl, "edit")
    if not edl["sources"] or not (edl["clips"] or edl.get("intro") or edl.get("outro")):
        raise ValueError("This edit is empty")


def check_patch(edl: dict, section: str) -> None:
    """The settings one PATCH changed, so a bad value is refused when it is made and never blocks other edits."""
    keys = {"framing": ("clips", "fit", "fit_size", "fit_x", "fit_y")}.get(section, (section,))
    for k in keys:
        if edl.get(k) is not None:
            EDL_KEYS[k](edl[k], k)


# ---- files -----------------------------------------------------------------------------------------------------

def file_fields(edl: dict) -> Iterator[tuple[dict, str, str]]:
    """(container, key, what it is) of every file an edl names: the value is container[key], a string."""
    def at(box, key, what):
        if isinstance(box, dict) and box.get(key) is not None:
            yield box, key, what

    def file(box, key, what):  # "path" or {"path": ...}
        if isinstance(box, dict) and isinstance(box.get(key), dict):
            yield from at(box[key], "path", what)
        else:
            yield from at(box, key, what)

    sources = edl.get("sources")
    for name in sources if isinstance(sources, dict) else ():
        yield from file(sources, name, "video")
        yield from at(sources[name], "transcript", "transcript")
    yield from file(edl, "intro", "intro")
    yield from file(edl, "outro", "outro")
    yield from file(edl.get("audio"), "music", "music")
    yield from at(edl.get("color"), "lut", "colour look")
    for c in edl.get("clips") or ():
        yield from at(c.get("color") if isinstance(c, dict) else None, "lut", "colour look")
    for o in edl.get("overlays") or ():
        yield from at(o, "path", "b-roll" if isinstance(o, dict) and o.get("type") != "audio" else "sound")
