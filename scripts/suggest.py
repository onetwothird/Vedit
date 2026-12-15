#!/usr/bin/env python3
"""Guess which home-menu category a video belongs to, so Pick can offer it when the chosen one found little.

Three numbers decide: how much of the video has speech, how fast the picture moves, and how often it cuts.
Mostly speech is a talk. Little speech and many cuts is an event or match (edited, many angles). Little speech and
fast motion is gameplay. The thresholds are starting values, tuned on real footage (see the plan, Task 8).
"""
from __future__ import annotations

import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from activity import motion_raw  # noqa: E402
from analyze import scenes  # noqa: E402
from categories import resolve  # noqa: E402
from common import ffprobe, load_json  # noqa: E402

SPEECH = 0.45         # share of seconds with spoken words at or above which the video is a talk
MOTION = 0.35         # motion_mean at or above which a video with little speech is gameplay
CUTS = 0.04           # scene cuts per second at or above which it is an event
MOTION_FULL = 6.0     # mean frame difference (0-255) that counts as motion_mean 1.0


def suggest_category(speech_ratio: float, motion_mean: float, cut_density: float) -> str:
    """talk, game or event. Cuts outrank motion: a montage is not gameplay."""
    if speech_ratio >= SPEECH:
        return "talk"
    if cut_density >= CUTS:
        return "event"
    if motion_mean >= MOTION:
        return "game"
    return "talk"


def _speech_ratio(wd: Path, duration: float) -> float:
    tp = wd / "transcript.main.json"
    if not tp.is_file() or duration <= 0:
        return 0.0
    words = load_json(tp).get("words") or []
    return len({int(float(w["start"])) for w in words}) / max(1.0, duration)


def _source(wd: Path) -> Path | None:
    ap = wd / "analysis.main.json"
    info = (load_json(ap).get("probe") or {}) if ap.is_file() else {}
    src = Path(info.get("path") or "")
    if not src.is_file() and (wd / "transcript.main.json").is_file():
        src = Path(load_json(wd / "transcript.main.json").get("source") or "")
    return src if src.is_file() else None


def suggestion_for(wd: Path | str, current: str) -> str | None:
    """The category to offer instead of `current`, or None when `current` already fits (or nothing can be told).
    Speech categories (talk, webinar, tutorial) all fit a talk; the picture is only measured when speech is scarce."""
    wd = Path(wd)
    src = _source(wd)
    if src is None:
        return None
    try:
        duration = float(ffprobe(src)["duration"])
        ratio = _speech_ratio(wd, duration)
        if ratio >= SPEECH:
            motion, cuts = 0.0, 0.0
        else:
            n = max(1, int(duration))
            motion = min(1.0, statistics.fmean(motion_raw(src, 1.0, n)) / MOTION_FULL)
            cuts = len(scenes(str(src), 0.3)) / max(1.0, duration)
    except (Exception, SystemExit):  # a video that cannot be measured is not second-guessed
        return None
    found = suggest_category(ratio, motion, cuts)
    return None if resolve(found)["mode"] == resolve(current)["mode"] else found
