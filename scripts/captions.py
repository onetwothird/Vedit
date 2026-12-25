#!/usr/bin/env python3
r"""Build captions.ass (+ .srt) for the EDITED timeline from edl.json. render.py calls this automatically;
run it alone to inspect/tweak captions.

  python captions.py edl.json [--out captions.ass]

edl.json "captions" block (all optional):
  {"enabled": true, "style": "pop" | "box" | "clean" | "karaoke" | "emoji", "max_words": 3, "font": "Montserrat ExtraBold", "size": null,
   "color": "#FFFFFF", "highlight": "#FFD400", "uppercase": true, "position": "lower" | "middle" | "bottom",
   "hide_fillers": true, "srt": true, "replace": {"teh": "the"}, "min_show": 0.7,
   "edits": [{"words": [12, 13], "text": "Claude Code"}], "shift": -0.2,  <- text typed over words 12-13; captions 0.2 s earlier
   "speaker_colors": {"maria": "#FF6FB5", "narrator": "#FFD400"},   # skits: active word colored per speaker
   "emoji_font": "Segoe UI Emoji", "scale": 100, "outline_color": "#000000", "outline_scale": 100, "shadow": 1,
   "bold": null, "active_scale": 108}
scale: % of the style's default size (lines hold fewer words as it grows). outline_scale: % of the default outline
(0 = none). bold: null = bold unless the font has one weight only (SINGLE_WEIGHT, drawn as designed).
Fonts in fonts/ (Poppins, Montserrat ExtraBold, Anton, Bebas Neue, Bangers, Archivo Black, Permanent Marker,
Pacifico, DM Serif Display) look the same on every computer; other names need the font installed.
karaoke: the whole group shows and each word fills with the highlight colour while it is spoken (libass \kf).
emoji: pop captions with an emoji after keywords from EMOJI (English and Filipino).
Text overlays (titles, lower-thirds, callouts) come from edl.json "overlays" entries with "type": "text".
"""
from __future__ import annotations

import argparse
import functools
import sys
from bisect import bisect_right
from pathlib import Path
from typing import NamedTuple

sys.path.insert(0, str(Path(__file__).parent))
from common import hex_to_ass, is_word_char, norm_word  # noqa: E402
from edl import Timeline  # noqa: E402
from languages import is_rtl, join_words, text_width, typed_words, upper as capitals, whisper_code, word_gap  # noqa: E402


# the default caption font: heavy, rounded and readable at phone size, the usual Reels/TikTok caption look;
# bundled in fonts/, so every computer draws it the same
DEFAULT_FONT = "Montserrat ExtraBold"

# bundled display fonts that come in one weight: asking libass for bold would smear them with a fake bold
SINGLE_WEIGHT = {"Anton", "Bebas Neue", "Bangers", "Archivo Black", "Permanent Marker", "Pacifico", "DM Serif Display"}


TEXT_FONT = Path(__file__).resolve().parent.parent / "fonts" / "Poppins-Bold.ttf"  # the editor's text layers
TEXT_FONTS = {f: TEXT_FONT.with_name(name) for f, name in (  # the fonts a text layer can use, all in fonts/
    ("Poppins", "Poppins-Bold.ttf"), ("Montserrat ExtraBold", "Montserrat-ExtraBold.ttf"), ("Anton", "Anton-Regular.ttf"),
    ("Bebas Neue", "BebasNeue-Regular.ttf"), ("Archivo Black", "ArchivoBlack-Regular.ttf"), ("Bangers", "Bangers-Regular.ttf"),
    ("Permanent Marker", "PermanentMarker-Regular.ttf"), ("Pacifico", "Pacifico-Regular.ttf"),
    ("DM Serif Display", "DMSerifDisplay-Regular.ttf"))}


@functools.lru_cache(maxsize=256)
def text_font_has(text: str, path: Path = TEXT_FONT) -> bool:
    """The text layers' font has every letter of `text`. render.py draws such a layer with ffmpeg's drawtext, which knows
    only one font and shows an empty box for a letter it lacks (₱, Japanese, Arabic, an emoji); any other layer is
    drawn here, where libass finds a font for each letter. True when it cannot be told (no Pillow, no font file)."""
    try:
        from PIL import ImageFont
        font = ImageFont.truetype(str(path), 40)
        missing = bytes(font.getmask("\U0010ffff"))
        return not is_rtl(text) and all(bytes(font.getmask(c)) != missing for c in set(text) if not c.isspace())
    except Exception:
        return True


def _layer_metrics(fs: int) -> int:
    """libass sizes a font by its line height, drawtext by its em: the libass size that draws letters as big."""
    try:
        from PIL import ImageFont
        return round(sum(ImageFont.truetype(str(TEXT_FONT), fs).getmetrics()))
    except Exception:
        return round(fs * 1.4)


def wrap_unspaced(text: str, width: int) -> str:
    """Line breaks (\\N) for writing without spaces, which libass never breaks itself."""
    out = []
    for para in text.split("\n"):
        line = ""
        for c in para:
            if line and text_width(line + c) > width and word_gap(line, c) == "" and c not in PAUSES + "」』）)":
                out.append(line)
                line = ""
            line += c
        out.append(line)
    return "\n".join(out)


def _pct(v, default: float = 100.0, lo: float = 0.0, hi: float = 300.0) -> float:
    """A percentage setting from edl.json, clamped; anything that is not a number is the default."""
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return default
    return min(hi, max(lo, float(v)))


# keyword (as norm_word spells it) -> emoji shown after it by the "emoji" style. English and Filipino/Taglish.
EMOJI = {
    # greetings, thanks
    "hello": "👋", "hi": "👋", "hey": "👋", "bye": "👋", "welcome": "🙌", "thanks": "🙏", "thank": "🙏",
    "salamat": "🙏", "kumusta": "👋", "mabuhay": "🙌", "paalam": "👋",
    # feelings
    "love": "❤️", "mahal": "❤️", "happy": "😊", "masaya": "😊", "sad": "😢", "malungkot": "😢", "funny": "😂",
    "nakakatawa": "😂", "haha": "😂", "lol": "😂", "angry": "😠", "galit": "😠", "scared": "😱", "takot": "😱",
    "wow": "😮", "grabe": "😮", "omg": "😱", "sorry": "🙏", "tired": "😴", "pagod": "😴", "sleep": "😴",
    "tulog": "😴", "kilig": "🥰", "cute": "🥰",
    # praise, hype
    "amazing": "🔥", "awesome": "🔥", "fire": "🔥", "hot": "🔥", "galing": "🔥", "astig": "😎", "cool": "😎",
    "best": "🏆", "win": "🏆", "panalo": "🏆", "perfect": "💯", "sure": "💯", "totoo": "💯", "yes": "✅",
    "oo": "✅", "no": "❌", "nobody": "🙅", "wala": "🙅", "hindi": "❌", "wrong": "❌", "mali": "❌", "tama": "✅", "right": "✅",
    "beautiful": "✨", "maganda": "✨", "ganda": "✨", "pogi": "😎", "new": "✨", "bago": "✨",
    # things, actions
    "money": "💰", "pera": "💰", "food": "🍜", "pagkain": "🍜", "kain": "🍜", "eat": "🍜", "coffee": "☕",
    "kape": "☕", "music": "🎵", "kanta": "🎵", "song": "🎵", "video": "🎬", "phone": "📱", "cellphone": "📱",
    "home": "🏠", "bahay": "🏠", "car": "🚗", "kotse": "🚗", "travel": "✈️", "beach": "🏖️", "dagat": "🌊",
    "sun": "☀️", "araw": "☀️", "rain": "🌧️", "ulan": "🌧️", "time": "⏰", "oras": "⏰", "idea": "💡",
    "think": "🤔", "isip": "🤔", "why": "🤔", "bakit": "🤔", "question": "❓", "secret": "🤫", "sikreto": "🤫",
    "work": "💼", "trabaho": "💼", "school": "🏫", "eskwela": "🏫", "book": "📚", "libro": "📚", "gym": "💪",
    "strong": "💪", "lakas": "💪", "family": "👨‍👩‍👧", "pamilya": "👨‍👩‍👧", "friend": "🤝", "kaibigan": "🤝",
    "tropa": "🤝", "watching": "👀", "watch": "👀", "look": "👀", "tingnan": "👀", "subscribe": "🔔",
    "like": "👍", "share": "📤", "build": "🛠️", "editor": "🎬", "first": "1️⃣", "goal": "🎯", "birthday": "🎂",
    "party": "🎉", "congrats": "🎉", "congratulations": "🎉", "christmas": "🎄", "pasko": "🎄",
}


def emoji_for(text: str) -> str | None:
    """The emoji that follows `text` in the emoji style, if it is one of the keywords."""
    return EMOJI.get(norm_word(text))


def ass_time(t: float) -> str:
    t = max(0.0, t)
    cs = int(round(t * 100))
    h, cs = divmod(cs, 360000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def srt_time(t: float) -> str:
    ms = int(round(max(0.0, t) * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def esc(s: str) -> str:
    return s.replace("\\", "/").replace("{", "(").replace("}", ")").replace("\n", r"\N")


# after one of these a caption may end: also Chinese and Japanese, Arabic, Hindi and Burmese marks
PAUSES = ".?!,;:。？！，、；：…؟،؛۔।။"


def line_width(words) -> int:
    return text_width(join_words([w["text"] for w in words]))


def line_breaks(g, max_chars: int) -> set[int]:
    """The words of a caption that start a new line, for writing without spaces: libass only breaks a line at a space, so
    a long Japanese or Thai caption would run off the frame. Lines come out about equally long. Writing with spaces needs
    none of this and gets an empty set."""
    if not any(word_gap(a["text"], b["text"]) == "" for a, b in zip(g, g[1:])) or line_width(g) <= max_chars:
        return set()
    aim = line_width(g) / -(-line_width(g) // max_chars)
    out, line = set(), [g[0]]
    for k, w in enumerate(g[1:], 1):
        if line_width([*line, w]) > max_chars or line_width(line) >= aim:
            out.add(k)
            line = []
        line.append(w)
    return out


def group_words(words, max_words: int, max_chars: int, gap: float = 0.45):
    groups, cur = [], []
    for w in words:
        if cur:
            prev = cur[-1]
            text_len = line_width([*cur, w])
            if (len(cur) >= max_words or text_len > max_chars or w["clip"] != prev["clip"]
                    or w.get("speaker") != prev.get("speaker")
                    or w["ostart"] - prev["oend"] > gap or prev["text"][-1:] in PAUSES):
                groups.append(cur)
                cur = []
        cur.append(w)
    if cur:
        groups.append(cur)
    return groups


def merge_fast(groups, max_words: int, max_chars: int, min_show: float, gap: float = 0.45):
    """Fast talkers make 1-3 word groups that flash by too quickly to read. Join a group that would be on
    screen less than `min_show` seconds with its neighbour, up to two lines (2x the word/char limits).
    Never joins across a pause, a cut or a speaker change."""
    def dur(g):
        return g[-1]["oend"] - g[0]["ostart"]

    def can_join(a, b):
        return (a[-1]["clip"] == b[0]["clip"] and a[-1].get("speaker") == b[0].get("speaker")
                and b[0]["ostart"] - a[-1]["oend"] <= gap
                and len(a) + len(b) <= 2 * max_words
                and sum(len(x["text"]) + 1 for x in a + b) - 1 <= 2 * max_chars)

    out = []
    for g in groups:
        if out and dur(out[-1]) < min_show and can_join(out[-1], g):
            out[-1] = out[-1] + g
        else:
            out.append(list(g))
    if len(out) > 1 and dur(out[-1]) < min_show and can_join(out[-2], out[-1]):
        last = out.pop()
        out[-1] = out[-1] + last
    return out


def join_hyphen_pieces(words):
    """Whisper splits Taglish words like "nag-agree" into "nag" + "-agree". Glue them back into one word."""
    out = []
    for w in words:
        if out and not w.get("typed") and w["text"].startswith("-") and len(w["text"]) > 1 and w["clip"] == out[-1]["clip"] \
                and out[-1]["text"][-1:] not in PAUSES:
            out[-1] = {**out[-1], "text": out[-1]["text"] + w["text"], "oend": w["oend"]}
        else:
            out.append(w)
    return out


def apply_replacements(words, repl: dict):
    if not repl:
        return
    for w in words:
        if w.get("typed"):
            continue
        key = norm_word(w["text"])
        for k, v in repl.items():
            if key == norm_word(k):
                word = len(w["text"])
                while word and not is_word_char(w["text"][word - 1]):
                    word -= 1
                trail = w["text"][word:]
                w["text"] = v + trail


def typed_over(words, edits, ref: str):
    """Put the text a person typed in place of the words they typed it on. `edits` are {"words": [first, last], "text",
    "src"?} by word number in the transcript of `src` (the main video's when absent). However many words the text has, they
    share the time of the ones they replace that the edit kept; an empty text leaves those words out of the captions."""
    spans: dict[str, list] = {}
    for e in sorted(edits or [], key=lambda e: e["words"][0]):
        spans.setdefault(e.get("src", ref), []).append((e["words"][0], e["words"][1], str(e.get("text") or "")))
    if not spans:
        return words
    starts = {src: [a for a, _, _ in found] for src, found in spans.items()}

    def edit_of(w):
        src = w.get("of", ref)
        k = bisect_right(starts.get(src, ()), w["n"]) - 1
        return (src, k) if k >= 0 and w["n"] <= spans[src][k][1] else None

    out, run, cur = [], [], None

    def close():
        if not run:
            return
        texts = typed_words(spans[cur[0]][cur[1]][2])
        room = [max(1, text_width(x)) for x in texts]
        t, each, k = run[0]["ostart"], (run[-1]["oend"] - run[0]["ostart"]) / max(1, sum(room)), 0
        for x, n in zip(texts, room):
            while k + 1 < len(run) and run[k + 1]["ostart"] <= t + 1e-6:
                k += 1  # the word it is shown on says which piece and speaker it belongs to
            out.append({**run[k], "text": x, "ostart": t, "oend": t + n * each, "filler": None, "typed": True})
            t += n * each

    for w in words:
        found = edit_of(w)
        if found is None or found != cur or w["n"] <= run[-1]["n"]:  # the same words again: the piece is played twice
            close()
            run, cur = [], found
        if found is None:
            out.append(w)
        else:
            run.append(w)
    close()
    return out


def moved(words, by: float, end: float):
    """The words `by` seconds later (earlier when negative); what would fall outside the video is left out."""
    if not by:
        return words
    return [{**w, "ostart": max(0.0, w["ostart"] + by), "oend": min(end, w["oend"] + by)} for w in words
            if w["oend"] + by > 0.05 and w["ostart"] + by < end - 0.05]


def _hex(color, default: str = "#FFFFFF") -> str:
    """Normalise to uppercase #RRGGBB (same fallback as hex_to_ass for malformed values)."""
    c = str(color).lstrip("#") if color else ""
    return "#" + (c if len(c) == 6 else default.lstrip("#")).upper()


class _Plan(NamedTuple):
    cfg: dict
    W: int
    H: int
    style: str
    upper: bool
    language: str | None
    line_chars: int  # what fits on one line, in ordinary letters
    size: int
    margin_v: float
    font: str
    outline: float
    act: int
    bold: bool
    base_size: int  # before "scale": titles and lower thirds use it
    base_outline: float
    groups: list  # [(words, group_end_seconds)]


def _plan(tl: Timeline):
    """Single source of truth for caption look + grouping. Returns (public caption_events dict, _Plan)."""
    cfg = {"enabled": True, "style": "pop", "uppercase": None, "hide_fillers": True, "srt": True,
           **(tl.edl.get("captions") or {})}
    W, H = tl.out["width"], tl.out["height"]
    vertical = H > W
    style = cfg["style"]
    upper = cfg["uppercase"] if cfg["uppercase"] is not None else style in ("pop", "box", "karaoke", "emoji")
    scale = _pct(cfg.get("scale"), lo=40) / 100
    if style == "clean":
        size = cfg.get("size") or round((W * 0.058) if vertical else (H * 0.056))
        max_words, max_chars = cfg.get("max_words", 10), cfg.get("max_chars", 22 if vertical else 42)
    else:
        size = cfg.get("size") or round((W * 0.085) if vertical else (H * 0.075))
        max_words, max_chars = cfg.get("max_words", 3), cfg.get("max_chars", 16 if vertical else 24)
    base_size, size = size, max(8, round(size * scale))
    max_chars = line_chars = max(6, round(max_chars / scale))  # bigger letters, fewer per line, so a line still fits the frame
    # max_words chosen in edl.json (the editor's "Words at a time") is exact: never more words on screen, and a group
    # may wrap to a second line instead of splitting early. Unset: the style's default, and fast speech may join two.
    exact = "max_words" in (tl.edl.get("captions") or {})
    if exact:
        max_words, max_chars = max(1, int(max_words)), max_chars * 2
    pos = cfg.get("position") or ("lower" if style != "clean" else "bottom")
    # position: preset name, or a number = distance of the caption baseline from the bottom (fraction of height)
    margin_v = pos if isinstance(pos, (int, float)) else \
        {"bottom": 0.07, "lower": 0.24 if vertical else 0.14, "middle": 0.45}.get(pos, 0.14)
    font = str(cfg.get("font") or DEFAULT_FONT).replace(",", " ").strip() or DEFAULT_FONT  # a comma would break the ASS style
    bold = cfg["bold"] if isinstance(cfg.get("bold"), bool) else font not in SINGLE_WEIGHT
    outline = cfg.get("outline") or max(2, round(size * (0.07 if style != "clean" else 0.06)))
    base_outline = outline
    if _pct(cfg.get("outline_scale")) != 100:
        outline = round(outline * _pct(cfg.get("outline_scale")) / 100, 2)
    act = int(cfg.get("active_scale", 108))  # % size of the word being spoken (100 = no jump)

    groups = []
    if cfg.get("enabled", True):
        words = typed_over(tl.output_words(), cfg.get("edits"), tl.ref)
        words = [w for w in words if not (cfg["hide_fillers"] and w["filler"] == "hard")]
        words = moved(join_hyphen_pieces(words), float(cfg.get("shift") or 0), tl.duration)
        apply_replacements(words, cfg.get("replace") or {})
        min_show = float(cfg.get("min_show", 0.7))  # seconds a caption must stay up to be readable
        raw = group_words(words, max_words, max_chars)
        if not exact:
            raw = merge_fast(raw, max_words, max_chars, min_show)
        for gi, g in enumerate(raw):
            g_end = max(g[-1]["oend"] + 0.15, g[0]["ostart"] + min_show)  # hold short ones, if there is room
            if gi + 1 < len(raw):
                g_end = min(g_end, raw[gi + 1][0]["ostart"])
            groups.append((g, g_end))

    # the language decides the capitals: the one the edit was made in, else the transcript's own
    language = whisper_code(cfg.get("language")) or (tl.sources[tl.ref]["transcript"] or {}).get("language")
    if any("\u10d0" <= c <= "\u10ff" for g, _ in groups for w in g for c in w["text"]):
        upper = False  # Georgian is not written in capitals, and most fonts have none
    box = style == "box"
    emoji = style == "emoji"
    spk = {k: _hex(v) for k, v in (cfg.get("speaker_colors") or {}).items()}
    events = []
    for g, g_end in groups:
        words = []
        breaks = line_breaks(g, line_chars)
        for k, w in enumerate(g):
            # highlight window = the ASS per-word event: first word from group start, each word until the next
            # word starts, the last until the group ends
            words.append({"text": w["text"], "start": w["ostart"], "end": w["oend"],
                          "hl_start": g[0]["ostart"] if k == 0 else w["ostart"],
                          "hl_end": g[k + 1]["ostart"] if k + 1 < len(g) else g_end,
                          "speaker": w.get("speaker")})
            if k in breaks:
                words[-1]["br"] = True
            if emoji and emoji_for(w["text"]):
                words[-1]["emoji"] = emoji_for(w["text"])
        events.append({"start": g[0]["ostart"], "end": g_end, "words": words})
    # output time at which the edited clips begin: an intro bumper pushes every caption time (and the whole timeline)
    # later by its length, but the live preview skips bumpers, so it subtracts this
    lead_in = next((c["t0"] for c in tl.clips if not c.get("_bumper")), 0.0)
    public = {
        "style": style, "font": font, "bold": bold, "size_frac": size / H, "baseline_frac": margin_v, "uppercase": bool(upper),
        "language": language,
        "color": _hex(cfg.get("color", "#FFFFFF")), "highlight": _hex(cfg.get("highlight", "#FFD400")),
        "outline_frac": outline / H, "active_scale": act,
        "outline_color": _hex(cfg.get("outline_color"), "#000000"),
        "shadow": cfg.get("shadow", 0 if box else 1),
        "back_color": "#000000" if box else None,
        "back_alpha": round(1 - 0x70 / 255, 4) if box else None,  # ASS &H70 = 44% transparent
        "speaker_colors": spk,
        "lead_in": round(lead_in, 4),
        "events": events,
    }
    return public, _Plan(cfg, W, H, style, bool(upper), language, line_chars, size, margin_v, font, outline, act, bold,
                         base_size, base_outline, groups)


def karaoke_text(g, texts, gaps, g_end, hi: str, col: str, spk_colors: dict) -> str:
    r"""One line for the whole group: words wait in the base colour (SecondaryColour while karaoke runs) and each fills
    left to right with the highlight (PrimaryColour) over the time it is spoken (\kf); pauses between words are
    empty \k syllables so the next word starts filling exactly when it is said. Times are centiseconds from the group
    start, rounded from absolute times so they never drift."""
    t0 = g[0]["ostart"]

    def cs(t):
        return max(0, round((t - t0) * 100))

    out, cur = [r"{\1c" + hi + r"\2c" + col + "}"], 0
    for k, (w, t) in enumerate(zip(g, texts)):
        s = max(cur, cs(w["ostart"]))
        e = max(s + 1, cs(min(w["oend"], g_end)))
        tag = (rf"\k{s - cur}" if s > cur else "") + rf"\kf{e - s}"
        sc = spk_colors.get(w.get("speaker"))
        if sc:
            tag += r"\1c" + sc
        out.append(("{" + tag + "}") + gaps[k] + t)
        cur = e
    return "".join(out)


def caption_events(tl: Timeline) -> dict:
    """Caption groups + look for the live preview, on the output timeline. Same grouping/timing build() uses."""
    return _plan(tl)[0]


def build(tl: Timeline):
    _, x = _plan(tl)
    cfg, W, H, style, upper, size = x.cfg, x.W, x.H, x.style, x.upper, x.size
    margin_v, font, outline, act = x.margin_v, x.font, x.outline, x.act
    b = -1 if x.bold else 0
    # titles and lower thirds share the font, not the caption's size and outline settings
    tsize, tout = x.base_size, x.base_outline
    col, hi = hex_to_ass(cfg.get("color", "#FFFFFF")), hex_to_ass(cfg.get("highlight", "#FFD400"))
    oc = hex_to_ass(cfg["outline_color"]) if cfg.get("outline_color") else "&H00000000"
    shadow = cfg.get("shadow", 1 if style != "box" else 0)
    # -1: libass works out the reading direction itself, so Arabic or Hebrew words keep their order around a highlight
    shown = [w["text"] for g, _ in x.groups for w in g] + [str(o.get("text", "")) for o in tl.edl.get("overlays") or []]
    enc = -1 if any(map(is_rtl, shown)) else 1
    layers = [o for o in tl.edl.get("overlays") or []
              if o.get("type") == "text" and o.get("id") and not text_font_has(str(o.get("text", "")))]
    layer_style = (f"Style: Layer,Poppins,40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H73000000,-1,0,0,0,100,100,0,0,4,0,12,8,{round(W * 0.08)},{round(W * 0.08)},{round(H * 0.12)},{enc}\n"
                   if layers else "")
    border_style, back = (3, "&H70000000") if style == "box" else (1, "&H80000000")

    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,{font},{size},{col},{hi},{oc},{back},{b},0,0,0,100,100,0,0,{border_style},{outline},{shadow},2,{round(W * 0.06)},{round(W * 0.06)},{round(H * margin_v)},{enc}
Style: Title,{font},{round(tsize * 1.15)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H90000000,{b},0,0,0,100,100,0,0,1,{tout},2,8,{round(W * 0.05)},{round(W * 0.05)},{round(H * 0.08)},{enc}
Style: Lower,{font},{round(tsize * 0.75)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H90000000,{b},0,0,0,100,100,0,0,3,{round(tout * 1.5)},0,1,{round(W * 0.05)},{round(W * 0.05)},{round(H * 0.12)},{enc}
{layer_style}
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    spk_colors = {k: hex_to_ass(v) for k, v in (cfg.get("speaker_colors") or {}).items()}
    emoji_font = cfg.get("emoji_font") or ("Segoe UI Emoji" if sys.platform == "win32" else "Noto Emoji")
    events, srt = [], []
    for g, g_end in x.groups:
        texts = [esc(capitals(w["text"], x.language) if upper else w["text"]) for w in g]
        breaks = line_breaks(g, x.line_chars)
        # what stands before each word: nothing, a space, or a line break
        gaps = ["" if k == 0 else r"\N" if k in breaks else word_gap(g[k - 1]["text"], w["text"]) for k, w in enumerate(g)]
        emojis = [emoji_for(w["text"]) if style == "emoji" else None for w in g]
        srt.append((g[0]["ostart"], g_end, "".join(gap.replace(r"\N", "") + t + (" " + e if e else "")
                                                   for gap, t, e in zip(gaps, texts, emojis))))
        plain = "".join(gap + t for gap, t in zip(gaps, texts))
        if style == "karaoke":
            if g_end > g[0]["ostart"]:  # like pop, a group with no time on screen (a cut retake) draws nothing
                events.append(f"Dialogue: 0,{ass_time(g[0]['ostart'])},{ass_time(g_end)},Cap,,0,0,0,,"
                              + karaoke_text(g, texts, gaps, g_end, hi, col, spk_colors))
            continue
        if style == "clean":
            sc = spk_colors.get(g[0].get("speaker"))
            tag = (r"{\c" + sc + "}") if sc else ""
            events.append(f"Dialogue: 0,{ass_time(g[0]['ostart'])},{ass_time(g_end)},Cap,,0,0,0,,{tag}{plain}")
            continue
        for k, w in enumerate(g):  # one event per active word, active word highlighted + popped
            s = w["ostart"] if k else g[0]["ostart"]
            e = g[k + 1]["ostart"] if k + 1 < len(g) else g_end
            if e <= s:
                continue
            parts = []
            for j, t in enumerate(texts):
                if j == k:
                    h = spk_colors.get(w.get("speaker"), hi)
                    parts.append(r"{\c" + h + rf"\fscx{act}\fscy{act}}}" + t + r"{\c" + col + r"\fscx100\fscy100}")
                else:
                    parts.append(t)
                if emojis[j]:  # drawn in the base colour, unscaled, in a font that has the glyph
                    parts[-1] += r" {\fn" + emoji_font + "}" + emojis[j] + r"{\fn" + font + "}"
            pop = r"{\fad(0,0)}" if k else r"{\fscx90\fscy90\t(0,80,\fscx100\fscy100)}"
            events.append(f"Dialogue: 0,{ass_time(s)},{ass_time(e)},Cap,,0,0,0,,{pop}{''.join(gap + p for gap, p in zip(gaps, parts))}")

    for ov in tl.edl.get("overlays") or []:
        # layers made in the editor carry an id and are drawn by render.py (drawtext, matching the preview), or here when
        # its font lacks a letter; the others are the hand-written ones (titles, lower-thirds) from edl.json
        if ov.get("type") != "text":
            continue
        if ov.get("id"):
            if ov in layers and (at := tl.anchor(ov.get("at", 0))) is not None:
                fs = max(12, round(H * 0.05 * float(ov.get("size", 1))))
                pad = max(6, fs // 3)
                an, my = {"center": (5, 0), "bottom": (2, round(H * 0.30))}.get(ov.get("position", "top"), (8, round(H * 0.12)))
                text = esc(wrap_unspaced(str(ov["text"]), int((W * 0.88 - 2 * pad) / (fs * 0.5))))
                events.append(f"Dialogue: 2,{ass_time(at)},{ass_time(at + float(ov.get('duration', 3)))},Layer,,0,0,{my},,"
                              rf"{{\an{an}\fs{_layer_metrics(fs)}\shad{pad}}}{text}")
            continue
        start = tl.anchor(ov.get("at", 0))
        if start is None:
            print(f"[captions] overlay '{ov.get('text', '')[:30]}' anchored to a cut word — skipped", file=sys.stderr)
            continue
        end = start + float(ov.get("duration", 3))
        st = {"title": "Title", "top": "Title", "lower-third": "Lower", "lower": "Lower"}.get(ov.get("position", "top"),
                                                                                               "Title")
        tags = r"{\fad(200,200)"
        if ov.get("position") == "center":
            tags += r"\an5\pos(" + f"{W // 2},{H // 2}" + ")"
        if ov.get("color"):
            tags += r"\c" + hex_to_ass(ov["color"])
        if ov.get("size"):
            tags += r"\fs" + str(int(ov["size"]))
        tags += "}"
        events.append(f"Dialogue: 1,{ass_time(start)},{ass_time(end)},{st},,0,0,0,,{tags}{esc(ov['text'])}")
    return head + "\n".join(events) + "\n", srt, cfg


def write(tl: Timeline, ass_path: Path) -> tuple[Path | None, int]:
    ass, srt, cfg = build(tl)
    n = ass.count("\nDialogue:")
    if n == 0:
        return None, 0
    ass_path.write_text(ass, encoding="utf-8")
    if cfg.get("srt") and srt:
        lines = [f"{i}\n{srt_time(s)} --> {srt_time(e)}\n{t}\n" for i, (s, e, t) in enumerate(srt, 1)]
        Path(tl.out["path"]).with_suffix(".srt").write_text("\n".join(lines), encoding="utf-8")
    return ass_path, n


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("edl")
    ap.add_argument("--out")
    a = ap.parse_args()
    tl = Timeline(a.edl)
    p, n = write(tl, Path(a.out) if a.out else tl.dir / "captions.ass")
    print(f"{n} caption/text events -> {p}")


if __name__ == "__main__":
    main()
