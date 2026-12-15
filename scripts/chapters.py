#!/usr/bin/env python3
"""Chapters for a long talk, class or tutorial, offline: split at the longest pauses, title each part by its keywords.

`suggest_chapters(words, duration)` returns edl "chapters" rows: [{"at": {"word": [src, N]}, "title": "..."}].
A talk under 6 minutes, or one with no real pauses, gets none rather than made-up ones.
"""
from __future__ import annotations

import math
import re
from collections import Counter

MIN_TALK = 360.0   # seconds: shorter videos need no chapters
PAUSE = 1.2        # seconds of silence that can start a new topic
STOP = set("""about above after again also always another because been before being between both but can could did does doing
down each even every from further get gets getting going gonna have having here how however into just kind know like
look make many more most much must need now only other our out over really right said say see should since some still
such take than that the their them then there these they thing things think this those through today very want was way
well were what when where which while who will with would yeah you your yung ang mga nga lang yan ito iyon kasi naman
para pero kung sila amin natin kayo siya sya may mayroon talaga parang tapos kaya po din rin ako ikaw mo ko""".split())


def _keywords(seg: list[dict], total: Counter, n_total: int, k: int = 3) -> list[str]:
    own = Counter(re.sub(r"[^a-z']", "", (w.get("text") or w.get("word") or "").lower()) for w in seg)
    scored = []
    for w, c in own.items():
        if len(w) < 4 or w in STOP:
            continue
        scored.append((c * math.log((n_total + 1) / (total[w] + 1) + 1), -len(w), w))
    scored.sort(reverse=True)
    return [w for _, _, w in scored[:k]]


def suggest_chapters(words: list[dict], duration: float, src: str = "main", min_len: float = 90.0) -> list[dict]:
    if not words or duration < MIN_TALK:
        return []
    n = max(2, min(15, round(duration / 180)))
    cands = []  # (pause length, word index) of the first word after a long pause
    for i in range(1, len(words)):
        gap = words[i]["start"] - words[i - 1]["end"]
        if gap >= PAUSE:
            cands.append((gap, i))
    min_len = max(min_len, duration / (2 * n))
    starts = [0]
    for gap, i in sorted(cands, reverse=True):
        t = words[i]["start"]
        if len(starts) >= n:
            break
        if t < min_len or duration - t < min_len / 2:
            continue
        if all(abs(t - words[j]["start"]) >= min_len for j in starts):
            starts.append(i)
    starts.sort()
    if len(starts) < 2:
        return []
    total = Counter(re.sub(r"[^a-z']", "", (w.get("text") or w.get("word") or "").lower()) for w in words)
    out = []
    for k, i in enumerate(starts):
        j = starts[k + 1] if k + 1 < len(starts) else len(words)
        kw = _keywords(words[i:j], total, len(words))
        title = ", ".join(w.capitalize() for w in kw) if kw else f"Part {k + 1}"
        out.append({"at": {"word": [src, i]}, "title": title})
    return out
