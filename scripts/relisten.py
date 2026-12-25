"""Reading a video again in another language: every edit of it keeps its cuts, on the words of the new transcript.

The new transcript is written beside the old one (transcript.<NAME>.json) and only takes its place once the whole job has
worked, so a try that fails or is stopped leaves the project exactly as it was."""
from __future__ import annotations

from bisect import bisect_left
from copy import deepcopy

from edl import DEFAULT_PAD, word_range
from highlights import make_title

NAME = "relisten"
REACH = 1.0  # seconds past its first and last word that a piece looks for words the old transcript missed
NOTHING_HEARD = "Nothing was heard in that language, so the captions were left as they were."


def _mid(w: dict) -> float:
    return (w["start"] + w["end"]) / 2


def _between(words: list[dict], lo: float, hi: float) -> tuple[int, int] | None:
    """The first and last word whose middle is in lo..hi."""
    mids = [_mid(w) for w in words]
    a, b = bisect_left(mids, lo), bisect_left(mids, hi) - 1
    return (a, b) if a <= b else None


def _reach(old: list[dict], a: int, b: int) -> tuple[float, float]:
    """The time words a..b stand for: halfway to the words beside them, so pieces side by side share it out."""
    lo, hi = old[a]["start"] - REACH, old[b]["end"] + REACH
    if a > 0:
        lo = max(lo, (old[a - 1]["end"] + old[a]["start"]) / 2)
    if b + 1 < len(old):
        hi = min(hi, (old[b]["end"] + old[b + 1]["start"]) / 2)
    return lo, hi


def moved(edl: dict, old: list[dict], new: list[dict], language: str | None) -> dict:
    """`edl` on the words of the new transcript. A piece where nothing is heard any more is kept by time instead."""
    e = deepcopy(edl)
    for c in e.get("clips") or []:
        if "words" not in c or c.get("src", "main") != "main":
            continue
        a, b = (int(x) for x in c["words"])
        pad = c.get("pad", e.get("pad", DEFAULT_PAD))
        tin, tout = word_range(old, a, b, pad)
        found = _between(new, *_reach(old, a, b))
        if found:
            c["words"] = list(found)
        else:
            del c["words"]
            c.pop("pad", None)
            c["in"], c["out"] = round(tin, 3), round(tout, 3)
    captions = e.setdefault("captions", {})
    for k in ("edits", "replace"):  # both correct words that are no longer there
        captions.pop(k, None)
    if language:
        captions["language"] = language
    return e


def _title(words: list[dict], sents: list[dict], a: int, b: int) -> str:
    """The title Vedit gives a clip of words a..b: its first sentence (see highlights.find_highlights)."""
    return make_title(words[a:min([b, *(s["w1"] for s in sents if s["w0"] <= a <= s["w1"])]) + 1])


def moved_highlight(h: dict, old: list[dict], new: list[dict], old_sents: list[dict] = (), new_sents: list[dict] = ()) -> dict:
    """A clip's place in the new transcript, and its title again when Vedit had made it from the old words."""
    out = dict(h)
    found = _between(new, float(h["start"]) - 0.2, float(h["end"]) + 0.2)
    if not found:
        at = min(bisect_left([_mid(w) for w in new], float(h["start"])), max(0, len(new) - 1))
        found = (at, at)
    out["w0"], out["w1"] = found
    w0, w1 = h.get("w0"), h.get("w1")
    if isinstance(w0, int) and isinstance(w1, int) and h.get("title") == _title(old, old_sents, w0, w1):
        out["title"] = _title(new, new_sents, *found) or h["title"]
    return out
