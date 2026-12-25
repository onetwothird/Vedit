"""Shared helpers for the video-editor skill. Stdlib only (plus ffmpeg/ffprobe on PATH)."""
from __future__ import annotations

import json
import math
import os
import re
import shutil
import subprocess
import sys
import unicodedata
from functools import lru_cache
from pathlib import Path

# Windows consoles default to cp1252; never crash on the arrows/emoji used in readable output.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

def die(msg: str, code: int = 1):
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(code)


def progress(stage: str, pct: float, message: str = "", **extra) -> None:
    """Machine-readable progress for the Studio app: one `@@progress {json}` line on stderr when VEDIT_PROGRESS=1."""
    if os.environ.get("VEDIT_PROGRESS") != "1":
        return
    row = {"stage": stage, "pct": round(max(0.0, min(100.0, float(pct))), 1), "message": message, **extra}
    print("@@progress " + json.dumps(row), file=sys.stderr, flush=True)


def py_cmd(script: str, *args: str) -> list[str]:
    """argv that runs an engine script with this interpreter, or via `vedit-engine run` when frozen."""
    if getattr(sys, "frozen", False):
        return [sys.executable, "run", script, *args]
    return [sys.executable, str(Path(__file__).resolve().parent / script), *args]


# what a child process of the cloud engine may see of its environment: nothing that could be a secret
_CHILD_ENV = {"PATH", "HOME", "USER", "LANG", "LANGUAGE", "TZ", "TMPDIR", "TEMP", "TMP", "PYTHONPATH", "PYTHONIOENCODING",
              "PYTHONUTF8", "PYTHONUNBUFFERED", "PYTHONDONTWRITEBYTECODE", "LD_LIBRARY_PATH", "SSL_CERT_FILE",
              "SSL_CERT_DIR", "HF_HOME", "XDG_CACHE_HOME", "FONTCONFIG_PATH", "FONTCONFIG_FILE", "OMP_NUM_THREADS",
              "CUDA_VISIBLE_DEVICES", "VEDIT_CLOUD", "VEDIT_HOME", "VEDIT_MODELS", "VEDIT_FFMPEG_DIR", "VEDIT_DEVICE",
              "VEDIT_CUDA", "VEDIT_PROGRESS",
              # Windows (tests): a process does not start without these
              "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "USERPROFILE", "LOCALAPPDATA", "APPDATA",
              "PROGRAMDATA", "NUMBER_OF_PROCESSORS"}
_CHILD_ENV_PREFIXES = ("LC_", "NVIDIA_")


def child_env(cloud: bool | None = None) -> dict[str, str] | None:
    """The environment for a child process. On this computer: None, the engine's own. In the cloud, where the engine's
    environment holds the storage, database and platform keys: only the names above."""
    if not (os.environ.get("VEDIT_CLOUD") == "1" if cloud is None else cloud):
        return None
    return {k: v for k, v in os.environ.items()
            if k.upper() in _CHILD_ENV or k.upper().startswith(_CHILD_ENV_PREFIXES)}


def number(v) -> int | float:
    """`v` as a finite number, for a filter string or an argument: never anything else, whatever an edl says."""
    if isinstance(v, int) and not isinstance(v, bool):
        return v
    f = float(v)
    if not math.isfinite(f):
        raise ValueError(f"not a usable number: {v!r}")
    return f


def ffmpeg_bin(name: str) -> str:
    """Path of ffmpeg/ffprobe: $VEDIT_FFMPEG_DIR first, then PATH; the bare name if neither has it."""
    folder = os.environ.get("VEDIT_FFMPEG_DIR")
    if folder:
        for candidate in (Path(folder) / f"{name}.exe", Path(folder) / name):
            if candidate.is_file():
                return str(candidate)
    return shutil.which(name) or name


def need(binary: str):
    found = ffmpeg_bin(binary) if binary in ("ffmpeg", "ffprobe") else binary
    if not shutil.which(found):
        die(f"'{binary}' not found on PATH. Install ffmpeg (macOS: brew install ffmpeg, "
            f"Ubuntu: sudo apt install ffmpeg, Windows: winget install ffmpeg).")


def run(cmd: list[str], capture: bool = False, quiet: bool = True) -> subprocess.CompletedProcess:
    if not quiet:
        print("$ " + " ".join(cmd), file=sys.stderr)
    res = subprocess.run(cmd, capture_output=True, text=True, env=child_env())
    if res.returncode != 0:
        tail = "\n".join(res.stderr.strip().splitlines()[-25:])
        die(f"command failed ({res.returncode}): {' '.join(cmd[:6])} ...\n{tail}")
    return res


def ffprobe(path: str | Path) -> dict:
    need("ffprobe")
    res = run([ffmpeg_bin("ffprobe"), "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
              capture=True)
    data = json.loads(res.stdout)
    v = next((s for s in data["streams"] if s["codec_type"] == "video"), None)
    a = next((s for s in data["streams"] if s["codec_type"] == "audio"), None)
    info = {"path": str(Path(path).resolve()), "duration": float(data["format"].get("duration", 0) or 0),
            "has_video": v is not None, "has_audio": a is not None}
    if v:
        w, h = int(v["width"]), int(v["height"])
        rot = 0
        for sd in v.get("side_data_list", []) or []:
            if "rotation" in sd:
                rot = int(sd["rotation"])
        rot = int(v.get("tags", {}).get("rotate", rot) or rot)
        if abs(rot) in (90, 270):
            w, h = h, w
        num, den = (v.get("avg_frame_rate") or v.get("r_frame_rate") or "30/1").split("/")
        fps = float(num) / float(den) if float(den) else 30.0
        num, den = (v.get("r_frame_rate") or "0/1").split("/")
        real = float(num) / float(den) if float(den) else 0.0
        info.update({"width": w, "height": h, "fps": round(fps, 3), "rate": round(real or fps, 3), "vcodec": v.get("codec_name"),
                     "rotation": rot, **{k: v[k] for k in ("color_transfer", "color_space", "color_range") if k in v}})
    if a:
        info.update({"acodec": a.get("codec_name"), "sample_rate": int(a.get("sample_rate", 48000)),
                     "channels": int(a.get("channels", 2))})
    return info


def output_fps(info: dict) -> int:
    """The whole frame rate to export a video at: its own, at most 60. Phones and screen recorders leave pictures out where
    little moves ("fps", the average, is then below "rate", the real one): averaged, the moving parts would lose pictures too."""
    average = float(info.get("fps") or 30)
    real = float(info.get("rate") or average)
    if real <= average * 1.02:
        return max(1, min(60, round(average)))
    if round(real) in (24, 25, 30, 50, 60) and abs(real - round(real)) < 0.1:
        return round(real)
    return 30 if average <= 30.6 else 60  # the file names no usable rate: the next usual one


HDR = {"arib-std-b67": "HLG, most phones", "smpte2084": "PQ, HDR10"}  # the light curves of HDR video


@lru_cache(maxsize=1)
def _has_zscale() -> bool:
    r = subprocess.run([ffmpeg_bin("ffmpeg"), "-hide_banner", "-filters"], capture_output=True, text=True)
    return " zscale " in r.stdout


def plain_color(v: dict, pix_fmt: str = "yuv420p") -> list[str]:
    """Filters that turn a video's (or photo's) colours into the ordinary kind every app and website shows right (BT.709,
    limited range); none when they already are. `v` has ffprobe's color_transfer, color_space and color_range.
    HDR: 203 nits, its usual white, becomes white less the room that brighter light (to 1,000 nits) needs above it. This
    is slow on every pixel, so put it after a crop or a scale that leaves fewer of them."""
    t, m, r = v.get("color_transfer"), v.get("color_space"), v.get("color_range")
    if t in HDR:
        if _has_zscale():
            return [f"zscale=tin={t}:pin=2020:min=2020_ncl:rin={'full' if r == 'pc' else 'limited'}:t=linear:npl=203",
                    "format=gbrpf32le", "zscale=p=bt709", "tonemap=mobius:param=0.6:desat=0:peak=4.93",
                    "zscale=t=bt709:m=bt709:r=limited", f"format={pix_fmt}"]
        print("[color] this ffmpeg has no zscale filter: HDR colours stay as they are", file=sys.stderr)
        return []
    if r == "pc" or m in ("smpte170m", "bt470bg", "bt2020nc", "gbr"):
        # without these flags the rounding makes every picture a little darker. The matrix and the range are named again at
        # the end because FFmpeg 6 and older convert the picture but leave the file's old names on it
        return ["scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int", f"format={pix_fmt}",
                "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709"]
    return []


def workdir_for(video: str | Path, workdir: str | None = None) -> Path:
    p = Path(workdir) if workdir else Path(video).resolve().with_suffix("").parent / (Path(video).stem + ".edit")
    p.mkdir(parents=True, exist_ok=True)
    return p


def ts(sec: float) -> str:
    """Seconds -> M:SS.ss or H:MM:SS.ss"""
    sec = max(0.0, sec)
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{int(h)}:{int(m):02d}:{s:05.2f}" if h else f"{int(m)}:{s:05.2f}"


def parse_time(v) -> float:
    """Accepts 12.5, '12.5', '1:02.5', '01:02:03.25'."""
    if isinstance(v, (int, float)):
        return float(v)
    parts = str(v).strip().split(":")
    total = 0.0
    for p in parts:
        total = total * 60 + float(p)
    return total


def is_word_char(c: str) -> bool:
    """A character that belongs to a word: a letter, a digit, an apostrophe, or a mark written on a letter (Hindi and
    Thai vowels are marks, and a regex's \\w leaves them out)."""
    return c.isalnum() or c in "_'" or unicodedata.category(c)[0] == "M"


def norm_word(w: str) -> str:
    low = w.lower()
    return re.sub(r"[^\w']", "", low) if low.isascii() else "".join(c for c in low if is_word_char(c))


def load_json(p: str | Path):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def save_json(obj, p: str | Path):
    Path(p).parent.mkdir(parents=True, exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False)


def hex_to_ass(color: str, alpha: int = 0) -> str:
    """#RRGGBB -> &HAABBGGRR"""
    c = color.lstrip("#")
    if len(c) != 6:
        c = "FFFFFF"
    r, g, b = c[0:2], c[2:4], c[4:6]
    return f"&H{alpha:02X}{b}{g}{r}".upper()


def even(n: float) -> int:
    n = int(round(n))
    return n - (n % 2)


def filter_path(p: str | Path) -> str:
    """Path safe between the single quotes of an ffmpeg filter argument (Windows drive colons, a quote in a name).
    ffmpeg reads the text twice, the graph first and the filter's options second, and nothing escapes a quote inside
    quotes: the quotes are closed for it, and it keeps a backslash for the second reading."""
    return Path(p).as_posix().replace("\\", "/").replace(":", "\\:").replace("'", "\\'\\''")
