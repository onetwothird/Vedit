"""What each home-menu category runs: the project type, how highlights are found, and the cut preset.

  talk      a podcast, stream or interview: whole spoken sentences (the original behaviour)
  game      gameplay: loud, fast moments, no speech needed (activity.py)
  tutorial  a screen recording or course: the whole video, dead air and mistakes cut (the `tutorial` preset)
  webinar   a talk, class or sermon: spoken highlights
  event     a wedding, trip, match or party: scene-cut and loudness peaks (activity.py)
"""
from __future__ import annotations

from typing import TypedDict


class Category(TypedDict):
    type: str  # the project type: clip (many highlights) or vlog (the whole video)
    mode: str  # how highlights are found: speech, game or event (highlights.py --mode)
    preset: str | None  # the cut preset when it differs from the project type's default


CATEGORIES: dict[str, Category] = {
    "talk": {"type": "clip", "mode": "speech", "preset": None},
    "game": {"type": "clip", "mode": "game", "preset": None},
    "tutorial": {"type": "vlog", "mode": "speech", "preset": "tutorial"},
    "webinar": {"type": "clip", "mode": "speech", "preset": None},
    "event": {"type": "clip", "mode": "event", "preset": None},
}


def resolve(category: str | None) -> Category:
    """The entry for a category name; anything unknown or missing is `talk`."""
    return CATEGORIES.get(category, CATEGORIES["talk"]) if isinstance(category, str) else CATEGORIES["talk"]
