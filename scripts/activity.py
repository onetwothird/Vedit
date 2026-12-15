#!/usr/bin/env python3
"""Find the best 15-60 s moments in footage where speech is not the signal: gameplay, events, matches.

Used by `highlights.py --mode game|event`. Each second of the video gets four features, 0 to 1:

  loud    how far the audio rises above the video's usual level (gunfire, explosions, a crowd roar)
  motion  how much the picture changes between frames (fast action, flashes, camera whips)
  cuts    scene cuts in a short window around the second (an edited or fast-paced stretch)
  speech  words per second, when a transcript exists (a commentator getting excited)

A mode weights them (ACTIVITY_WEIGHTS), the weighted mean is smoothed over 5 s, and the highest peaks win, kept at
least `min_len` apart. Each clip starts about 5 s before its peak and runs on while the action lasts. Works offline,
for any game: it never reads the HUD or the kill feed.
"""
from __future__ import annotations

import math
import re
import statistics
from concurrent.futures import ThreadPoolExecutor
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from analyze import scenes  # noqa: E402
from common import ffmpeg_bin, ffprobe, load_json, progress, run, save_json  # noqa: E402
from highlights import Highlight, energy_profile  # noqa: E402

# mode -> feature -> weight. Game favours loudness and motion, an event favours cuts and loudness.
ACTIVITY_WEIGHTS: dict[str, dict[str, float]] = {
    "game": {"loud": 1.0, "motion": 0.9, "cuts": 0.3, "speech": 0.5},
    "event": {"loud": 0.7, "motion": 0.6, "cuts": 1.0, "speech": 0.3},
}
LEAD = 5.0          # seconds a clip starts before its peak
TAIL = 4.0          # seconds it runs after the peak, at least
FLOOR = 0.12        # a smoothed score below this is not a moment
ALIVE = 0.2         # a feature whose best second is below this carries no signal for this video
SMOOTH = 5          # seconds of the moving average
LOUD_SPREAD_DB = 6.0  # the least rise (dB) that counts as full loudness
MOTION_SPREAD = 2.0   # the least mean frame difference (0-255) that counts as full motion


def _norm(xs: list[float], spread: float) -> list[float]:
    """0..1 against the video's own usual level: median is 0, the 95th percentile (or median + spread) is 1."""
    if not xs:
        return []
    med = statistics.median(xs)
    s = sorted(xs)
    p95 = s[min(len(s) - 1, int(0.95 * (len(s) - 1) + 0.5))]
    hi = max(p95, med + spread)
    return [min(1.0, max(0.0, (x - med) / (hi - med))) for x in xs]


def _fit(xs: list[float], n: int) -> list[float]:
    return (list(xs) + [0.0] * n)[:n]


def _loud(video: Path, wd: Path, has_audio: bool, hop: float, n: int) -> list[float]:
    if not has_audio:
        return [0.0] * n
    try:
        db = energy_profile(video, 0.5, wd)  # the speech finder's cache, so the audio is measured once
    except (Exception, SystemExit):  # common.run() exits on an ffmpeg failure: score without audio instead
        return [0.0] * n
    per = max(1, round(hop / 0.5))
    groups = [max(db[i:i + per]) for i in range(0, len(db), per)] or [0.0]
    return _norm(_fit(groups, n), LOUD_SPREAD_DB)


def motion_raw(video: Path, hop: float, n: int) -> list[float]:
    """Mean absolute difference (0-255) between consecutive frames at 2 fps, 160 px wide, per `hop`: numbers, never frames."""
    vf = ("fps=2,scale=160:-2,format=gray,tblend=all_mode=difference,signalstats,"
          "metadata=mode=print:key=lavfi.signalstats.YAVG:file=-")
    try:
        res = run([ffmpeg_bin("ffmpeg"), "-hide_banner", "-nostats", "-v", "error", "-threads", "0", "-i", str(video), "-an",
                   "-vf", vf, "-f", "null", "-"], capture=True)
    except (Exception, SystemExit):
        return [0.0] * n
    sums, counts = [0.0] * n, [0] * n
    for m in re.finditer(r"pts_time:([\d.]+)\s+lavfi\.signalstats\.YAVG=([\d.]+)", res.stdout):
        i = min(n - 1, int(float(m.group(1)) / hop))
        sums[i] += float(m.group(2))
        counts[i] += 1
    return [s / c if c else 0.0 for s, c in zip(sums, counts)]


def _motion(video: Path, hop: float, n: int) -> list[float]:
    return _norm(motion_raw(video, hop, n), MOTION_SPREAD)


def _cuts(video: Path, hop: float, n: int) -> list[float]:
    try:
        times = scenes(str(video), 0.3)
    except (Exception, SystemExit):
        return [0.0] * n
    counts = [0.0] * n
    for t in times:
        counts[min(n - 1, int(t / hop))] += 1
    w = max(1, round(SMOOTH / hop))
    return [min(1.0, sum(counts[max(0, i - w // 2):i + w // 2 + 1]) / 3) for i in range(n)]


def activity_profile(video: str | Path, hop: float = 1.0, wd: str | Path | None = None) -> dict:
    """{"hop", "duration", "loud", "motion", "cuts"}: each series one 0..1 value per `hop` seconds.
    Cached in <wd>/activity.main.json for the same source and hop."""
    video = Path(video)
    wd = Path(wd) if wd else video.with_suffix(".edit")
    wd.mkdir(parents=True, exist_ok=True)
    cache, key = wd / "activity.main.json", str(video.resolve())
    if cache.is_file():
        c = load_json(cache)
        if c.get("source") == key and c.get("hop") == hop:
            return c["profile"]
    info = ffprobe(video)
    duration = float(info["duration"])
    n = max(1, math.ceil(duration / hop))
    with ThreadPoolExecutor(max_workers=2) as pool:  # the two picture passes are ffmpeg processes: run them side by side
        motion, cuts = pool.submit(_motion, video, hop, n), pool.submit(_cuts, video, hop, n)
        loud = _loud(video, wd, bool(info.get("has_audio")), hop, n)
        prof = {"hop": hop, "duration": round(duration, 3), "loud": loud, "motion": motion.result(), "cuts": cuts.result()}
    for k in ("loud", "motion", "cuts"):
        prof[k] = [round(v, 3) for v in prof[k]]
    save_json({"source": key, "hop": hop, "profile": prof}, cache)
    return prof


def _speech(wd: Path, hop: float, n: int) -> list[float] | None:
    tp = wd / "transcript.main.json"
    if not tp.is_file():
        return None
    words = load_json(tp).get("words") or []
    if not words:
        return None
    counts = [0.0] * n
    for w in words:
        counts[min(n - 1, int(float(w["start"]) / hop))] += 1
    return _norm(counts, 2.0)


def _clock(sec: float) -> str:
    s = int(sec)
    h, rem = divmod(s, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def find_activity_highlights(wd: Path | str | None, mode: str, max_clips: int = 12, min_len: float = 15,
                             max_len: float = 60) -> tuple[list[Highlight], str | None]:
    """The best moments of a game or event video as highlights.json rows, or ([], "no_activity") when nothing in
    the video stands out from the rest (a static screen, a constant roar)."""
    if mode not in ACTIVITY_WEIGHTS:
        raise ValueError(f"mode must be one of {', '.join(ACTIVITY_WEIGHTS)}")
    wd = Path(wd)
    progress("highlights", 0, "Measuring loudness and motion")
    ana = load_json(wd / "analysis.main.json") if (wd / "analysis.main.json").is_file() else {}
    info = ana.get("probe") or ana.get("info") or {}
    src = Path(info.get("path") or "")
    if not src.is_file() and (wd / "transcript.main.json").is_file():
        src = Path(load_json(wd / "transcript.main.json").get("source") or "")
    if not src.is_file():
        return [], "no_video"
    prof = activity_profile(src, 1.0, wd)
    hop, duration = prof["hop"], float(prof["duration"])
    n = len(prof["loud"])
    series = {"loud": prof["loud"], "motion": prof["motion"], "cuts": prof["cuts"]}
    speech = _speech(wd, hop, n)
    if speech is not None:
        series["speech"] = speech
    weights = {k: w for k, w in ACTIVITY_WEIGHTS[mode].items() if k in series and max(series[k]) >= ALIVE}
    if not weights:
        progress("highlights", 100, "Nothing stands out")
        return [], "no_activity"
    total = sum(weights.values())
    raw = [sum(w * series[k][i] for k, w in weights.items()) / total for i in range(n)]
    half = SMOOTH // 2
    smooth = [sum(raw[max(0, i - half):i + half + 1]) / len(raw[max(0, i - half):i + half + 1]) for i in range(n)]
    progress("highlights", 70, "Picking the best moments")

    if duration < min_len:  # the whole video is shorter than one clip: it is the clip
        peaks = [max(range(n), key=lambda i: smooth[i])] if max(smooth) >= FLOOR else []
    else:
        peaks = []
        for i in sorted(range(n), key=lambda i: (-smooth[i], i)):
            if len(peaks) >= max_clips or smooth[i] < FLOOR:
                break
            if all(abs(i - j) * hop >= min_len for j in peaks):
                peaks.append(i)
    if not peaks:
        progress("highlights", 100, "Nothing stands out")
        return [], "no_activity"

    peaks.sort()
    out: list[Highlight] = []
    for k, i in enumerate(peaks):
        peak = (i + 0.5) * hop
        if duration < min_len:
            start, end = 0.0, duration
        else:
            start, end = max(0.0, peak - LEAD), peak + TAIL
            while end < start + max_len and end < duration and smooth[min(n - 1, int(end / hop))] >= 0.5 * smooth[i]:
                end += hop  # the action goes on: so does the clip
            end = max(end, start + min_len)
            if k + 1 < len(peaks):
                end = min(end, max(start, (peaks[k + 1] + 0.5) * hop - LEAD))
            end = min(end, duration, start + max_len)
            if end - start < min_len:
                start = max(0.0, end - min_len)
        out.append({"id": "", "mode": mode, "start": round(start, 3), "end": round(end, 3), "w0": 0, "w1": 0,
                    "score": int(max(0, min(100, round(100 * min(1.0, smooth[i] * 2))))),
                    "title": f"Peak at {_clock(peak)}",
                    "features": {k2: round(series[k2][i], 3) if k2 in series else 0.0 for k2 in ("loud", "motion", "cuts", "speech")}})
    out.sort(key=lambda h: (-h["score"], h["start"]))
    for n_, h in enumerate(out, 1):
        h["id"] = f"h{n_:02d}"
    progress("highlights", 100, f"{len(out)} highlights")
    return out, None
