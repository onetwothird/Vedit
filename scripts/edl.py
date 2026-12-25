"""Load + resolve an edit decision list (edl.json) into a concrete timeline.

Time-base rule:
  * Unsynced source (no "offset"): clip in/out/words are in THAT source's own time + transcript.
  * Synced source (has "offset", e.g. a 2nd camera): in/out/words are in the REFERENCE ("main") time base
    and use main's transcript; the renderer adds the offset. Its audio defaults to main's audio.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import die, even, ffprobe, load_json, number, output_fps, parse_time  # noqa: E402
from looks import TRANSITIONS  # noqa: E402

ASPECTS = {"16:9": (1920, 1080), "9:16": (1080, 1920), "1:1": (1080, 1080), "4:5": (1080, 1350)}
RESOLUTIONS = {"480p": 480, "720p": 720, "1080p": 1080, "1440p": 1440, "2160p": 2160}  # named by the short side
MAX_SHAPE = 3.0  # the longest side may be at most this many times the shortest: 3:1 to 1:3


def parse_aspect(a) -> tuple[int, int] | None:
    """(w, h) of a shape "W:H" (a preset or any whole-number shape within 1:3 to 3:1), else None."""
    if not isinstance(a, str):
        return None
    parts = a.split(":")
    if len(parts) != 2 or not all(p.isdigit() and len(p) <= 3 for p in parts):
        return None
    w, h = int(parts[0]), int(parts[1])
    if w < 1 or h < 1 or max(w, h) / min(w, h) > MAX_SHAPE:
        return None
    return w, h


def frame_size(aspect: str, short: int) -> tuple[int, int]:
    """Pixel size of shape `aspect` whose shorter side is `short`, both sides even."""
    w, h = parse_aspect(aspect)  # type: ignore[misc]
    if w >= h:
        return even(short * w / h), even(short)
    return even(short), even(short * h / w)
DEFAULT_PAD = (0.10, 0.18)
TRANSITION_DURATION = 0.4  # seconds, when the edl names a type but no duration
TRANSITION_RANGE = (0.1, 3.0)
MAX_FADE = 10
SPEED_RANGE = (0.1, 16)  # times as fast
MAX_ZOOM = 10
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff", ".gif", ".heic"}


def is_image(path: str, info: dict) -> bool:
    return Path(path).suffix.lower() in IMAGE_EXT or (info.get("vcodec") in ("png", "mjpeg", "webp", "bmp", "tiff")
                                                      and info.get("duration", 0) < 0.5)


def word_range(W: list[dict] | None, a: int, b: int, pad, alias: str = "main") -> tuple[float, float]:
    """Source-time span of words a..b with the clip pad applied, clamped to the midpoint of the neighbouring gaps."""
    if not W:
        raise ValueError(f"clip uses 'words' but no transcript for '{alias}' (run analyze.py/transcribe.py)")
    if not (0 <= a <= b < len(W)):
        raise ValueError(f"word range [{a},{b}] out of bounds for '{alias}' (0..{len(W) - 1})")
    p0, p1 = pad
    start = W[a]["start"] - p0
    if a > 0:
        start = max(start, (W[a - 1]["end"] + W[a]["start"]) / 2)
    end = W[b]["end"] + p1
    if b + 1 < len(W):
        end = min(end, (W[b]["end"] + W[b + 1]["start"]) / 2)
    return max(0.0, start), end


def transition_of(edl: dict) -> dict:
    """The edl's "transition" as {"type", "duration"}: missing or "none" is a hard cut (duration 0). Raises ValueError
    for an unknown type or a duration outside TRANSITION_RANGE."""
    raw = edl.get("transition")
    if raw is None:
        return {"type": "none", "duration": 0.0}
    raw = {"type": raw} if isinstance(raw, str) else raw
    if not isinstance(raw, dict):
        raise ValueError("transition must be an object")
    kind = raw.get("type", "none")
    if kind not in TRANSITIONS:
        raise ValueError(f"transition type must be one of {', '.join(TRANSITIONS)}")
    if kind == "none":
        return {"type": "none", "duration": 0.0}
    d = raw.get("duration", TRANSITION_DURATION)
    lo, hi = TRANSITION_RANGE
    if isinstance(d, bool) or not isinstance(d, (int, float)) or not lo <= d <= hi:
        raise ValueError(f"transition duration must be a number from {lo} to {hi}")
    return {"type": kind, "duration": float(d)}


def fades_of(edl: dict) -> tuple[float, float]:
    """Seconds the whole video fades in from black at its start and out to black at its end (picture and sound)."""
    raw = edl.get("transition")
    out = []
    for k in ("fade_in", "fade_out"):
        v = raw.get(k, 0) if isinstance(raw, dict) else 0
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= MAX_FADE:
            raise ValueError(f"{k} must be a number of seconds from 0 to {MAX_FADE}")
        out.append(float(v))
    return out[0], out[1]


def clip_span(tin: float, tout: float, speed: float, fps: int | float) -> tuple[float, float]:
    """(output duration, source end) of a clip once its length is snapped to whole output frames."""
    if tout <= tin:
        raise ValueError(f"out ({tout}) <= in ({tin})")
    frames = max(1, round((tout - tin) / speed * fps))
    dur = frames / fps
    return dur, tin + dur * speed


class Timeline:
    def __init__(self, edl_path: str | Path, aspect: str | None = None, probe=None):
        self._probe = probe or ffprobe  # callers that rebuild timelines often (Studio server) pass a cached probe
        self.path = Path(edl_path).resolve()
        self.dir = self.path.parent
        self.edl = load_json(self.path)
        if aspect:  # re-target the same edit to another format (multi-format export)
            out = dict(self.edl.get("output") or {})
            out.pop("width", None)
            out.pop("height", None)
            out["aspect"] = aspect
            p = Path(out.get("path", "final.mp4"))
            out["path"] = str(p.with_name(p.stem + "_" + aspect.replace(":", "x") + p.suffix))
            self.edl["output"] = out
            if aspect in ("9:16", "4:5", "1:1"):
                for c in self.edl.get("clips", []):
                    c.setdefault("crop_x", "auto")
        self.sources: dict[str, dict] = {}
        self._load_sources()
        self.out = self._output()
        self.clips: list[dict] = []
        self._resolve_clips()
        try:
            self.transition = transition_of(self.edl)
            self.fades = fades_of(self.edl)
        except ValueError as e:
            die(str(e))

    # ---------- sources ----------
    def _abs(self, p: str) -> str:
        q = Path(p).expanduser()
        return str(q if q.is_absolute() else (self.dir / q).resolve())

    def _load_sources(self):
        srcs = self.edl.get("sources") or die("edl.json needs a 'sources' map")
        for alias, s in srcs.items():
            s = {"path": s} if isinstance(s, str) else dict(s)
            s["path"] = self._abs(s["path"])
            if not Path(s["path"]).exists():
                die(f"source '{alias}' not found: {s['path']}")
            s["info"] = self._probe(s["path"])
            s["is_image"] = is_image(s["path"], s["info"])
            s["synced"] = "offset" in s and alias != self.ref_alias(srcs)
            s["offset"] = float(s.get("offset", 0.0))
            tp = s.get("transcript") or self.dir / f"transcript.{alias}.json"
            s["transcript"] = load_json(self._abs(str(tp))) if Path(self._abs(str(tp))).exists() else None
            self.sources[alias] = s

    @staticmethod
    def ref_alias(srcs) -> str:
        return "main" if "main" in srcs else next(iter(srcs))

    @property
    def ref(self) -> str:
        return self.ref_alias(self.sources)

    def words_for(self, alias: str) -> list[dict] | None:
        s = self.sources[alias]
        t = self.sources[self.ref]["transcript"] if s["synced"] else s["transcript"]
        return t["words"] if t else None

    # ---------- output ----------
    def _output(self) -> dict:
        o = dict(self.edl.get("output", {}))
        first = self.sources[self.ref]["info"]
        if "width" not in o or "height" not in o:
            if parse_aspect(o.get("aspect")):
                if o.get("resolution") in RESOLUTIONS:  # the user chose how sharp: exactly that
                    w, h = frame_size(o["aspect"], RESOLUTIONS[o["resolution"]])
                else:
                    w, h = frame_size(o["aspect"], 1080)
                    short = min(first.get("width", 1920), first.get("height", 1080))
                    if short < 1080:  # don't upscale small sources too much
                        w, h = frame_size(o["aspect"], max(2, even(short)))
            else:
                w, h = first.get("width", 1920), first.get("height", 1080)
            o["width"], o["height"] = even(w), even(h)
        ref_img = self.sources[self.ref].get("is_image")
        o.setdefault("fps", 30 if ref_img else output_fps(first))
        o["fps"] = number(o["fps"])
        o["path"] = self._abs(o.get("path", "final.mp4"))
        o.setdefault("crf", 18)  # visually clean after Reels/TikTok re-encode it
        o.setdefault("preset", "medium")
        return o

    # ---------- clips ----------
    def _word_range(self, alias: str, a: int, b: int, pad) -> tuple[float, float]:
        try:
            return word_range(self.words_for(alias), a, b, pad, alias)
        except ValueError as e:
            die(str(e))

    def sharp_zoom(self, alias: str) -> float:
        """How far a static zoom can go before the crop is enlarged more than the unzoomed shot: 1 when the output
        already needs every source pixel (or more), more when the source has pixels to spare."""
        s = self.sources[alias]
        if s.get("is_image"):
            return 1.0
        sw, sh = s["info"]["width"], s["info"]["height"]
        OW, OH = self.out["width"], self.out["height"]
        cw = sh * OW / OH if sw / sh > OW / OH else sw
        return max(1.0, cw / OW)

    def punchin_zoom(self, alias: str, zoom: float) -> float:
        """An automatic punch-in, capped at sharp_zoom; under 1.02 it is not worth a visible step."""
        z = min(zoom, self.sharp_zoom(alias))
        return round(z, 3) if z >= 1.02 else 1.0

    @staticmethod
    def _punchins(raw: list[dict]) -> set[int]:
        """Indices of automatic punch-ins: clips marked "punchin" (autocut), or, in edits made before the mark
        existed, the alternating jump-cut zooms (some clips at one zoom, the rest at none). A zoom you set yourself
        (punchin false, or the same zoom on every clip) is never changed."""
        clips = [(i, c) for i, c in enumerate(raw) if not c.get("_bumper")]
        if any("punchin" in c for _, c in clips):
            return {i for i, c in clips if c.get("punchin") is True and isinstance(c.get("zoom"), (int, float))}
        zoomed = {i: float(c["zoom"]) for i, c in clips
                  if isinstance(c.get("zoom"), (int, float)) and not isinstance(c.get("zoom"), bool) and c["zoom"] > 1}
        if zoomed and len(zoomed) < len(clips) and len(set(zoomed.values())) == 1:
            return set(zoomed)
        return set()

    def _resolve_clips(self):
        raw = list(self.edl.get("clips") or [])
        if self.edl.get("intro"):
            raw.insert(0, {**self._as_clip(self.edl["intro"]), "_bumper": True})
        if self.edl.get("outro"):
            raw.append({**self._as_clip(self.edl["outro"]), "_bumper": True})
        if not raw:
            die("edl.json has no clips")
        t = 0.0
        fps = self.out["fps"]
        punch = self._punchins(raw)
        for i, c in enumerate(raw):
            c = dict(c)
            alias = c.get("src", self.ref)
            if alias not in self.sources:
                die(f"clip {i}: unknown src '{alias}'")
            s = self.sources[alias]
            pad = tuple(c.get("pad", self.edl.get("pad", DEFAULT_PAD)))
            if "words" in c:
                tin, tout = self._word_range(alias, int(c["words"][0]), int(c["words"][1]), pad)
            else:
                tin = parse_time(c.get("in", 0))
                if "out" in c:
                    tout = parse_time(c["out"])
                elif "duration" in c or s.get("is_image"):
                    tout = tin + float(c.get("duration", 3.0))
                else:
                    tout = s["info"]["duration"] - (s["offset"] if s["synced"] else 0)
            speed = float(number(c.get("speed", 1.0)))
            try:
                dur, _ = clip_span(tin, tout, speed, fps)
            except ValueError as e:
                die(f"clip {i}: {e}")
            # video source time
            vin = tin + (s["offset"] if s["synced"] else 0.0)
            # audio source
            a_alias = c.get("audio_src") or (self.ref if s["synced"] and s.get("audio", "ref") == "ref" else alias)
            if a_alias not in self.sources:
                die(f"clip {i}: unknown audio_src '{a_alias}'")
            asrc = self.sources[a_alias]
            if a_alias == alias:
                ain = vin
            elif asrc["synced"]:
                ain = tin + asrc["offset"]
            else:
                ain = tin  # ref time
            if i in punch:  # an automatic punch-in zooms only as far as the picture stays sharp
                c["zoom_asked"] = c["zoom"]
                c["zoom"] = self.punchin_zoom(alias, float(c["zoom"]))
            c.update({"index": i, "src": alias, "tin": tin, "tout": tin + dur * speed, "vin": vin, "ain": ain,
                      "audio_alias": a_alias, "speed": speed, "dur": dur, "t0": t, "t1": t + dur})
            self.clips.append(c)
            t += dur
        self.duration = t

    def _as_clip(self, v) -> dict:
        v = {"path": v} if isinstance(v, str) else dict(v)
        alias = f"_bumper{len(self.sources)}"
        info = self._probe(self._abs(v["path"]))
        self.sources[alias] = {"path": self._abs(v["path"]), "info": info, "synced": False, "offset": 0.0,
                               "transcript": None, "is_image": is_image(v["path"], info)}
        return {"src": alias, "in": v.get("in", 0), **({"out": v["out"]} if "out" in v else {}),
                **({"duration": v["duration"]} if "duration" in v else {}),
                "fade_in": v.get("fade_in", 0), "fade_out": v.get("fade_out", 0)}

    # ---------- mapping ----------
    def map_time(self, alias: str, t: float) -> float | None:
        """Source time (in that source's word time base) -> output time. None if cut."""
        for c in self.clips:
            if c["src"] == alias or (self.sources[c["src"]]["synced"] and alias == self.ref):
                if c["tin"] - 1e-3 <= t <= c["tout"] + 1e-3:
                    return c["t0"] + (t - c["tin"]) / c["speed"]
        return None

    def anchor(self, spec) -> float | None:
        """overlay 'at' may be a number (output time) or {"word": [alias, idx]} / {"src": alias, "t": sec}."""
        if isinstance(spec, (int, float, str)):
            return parse_time(spec)
        if "clip" in spec:  # {"clip": index, "t": seconds into that clip}
            c = self.clips[int(spec["clip"])]
            return c["t0"] + float(spec.get("t", 0))
        if "word" in spec:
            alias, idx = spec["word"]
            W = self.words_for(alias)
            return self.map_time(alias, W[int(idx)]["start"]) if W else None
        return self.map_time(spec["src"], parse_time(spec["t"]))

    def output_words(self) -> list[dict]:
        """All transcript words that survive the edit, in output time, tagged with clip index and word number."""
        out = []
        for c in self.clips:
            if c.get("_bumper") or c.get("mute") or c.get("captions") is False:
                continue
            W, of = self.words_for(c["src"]), self.ref if self.sources[c["src"]]["synced"] else c["src"]
            if not W and c["audio_alias"] != c["src"]:  # e.g. photo + voice-over line: words live on the audio
                t = self.sources[c["audio_alias"]]["transcript"]
                if t:
                    shift = c["ain"] - c["tin"]
                    W, of = [{**w, "start": w["start"] - shift, "end": w["end"] - shift} for w in t["words"]], c["audio_alias"]
            if not W:
                continue
            for n, w in enumerate(W):
                mid = (w["start"] + w["end"]) / 2
                if c["tin"] <= mid <= c["tout"]:
                    s = c["t0"] + (max(w["start"], c["tin"]) - c["tin"]) / c["speed"]
                    e = c["t0"] + (min(w["end"], c["tout"]) - c["tin"]) / c["speed"]
                    out.append({**w, "ostart": s, "oend": max(e, s + 0.05), "clip": c["index"],
                                "n": n, "of": of})  # its number in the transcript, and whose transcript that is
        return out
