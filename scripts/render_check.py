"""Can this machine really draw what the editor promises? A 3-second film is made, cut in two with a crossfade, given a
two-line text layer and captions, exported with render.py like any other clip, and the frames are read back.

cloud/smoke.py runs it in the deployed image (its ffmpeg is not the one the tests run on); `python scripts/render_check.py`
runs it here."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import transcribe  # noqa: E402
from common import child_env, ffmpeg_bin, ffprobe, save_json  # noqa: E402

W, H = 360, 640
TEXT_BAND = (0.12, 0.24)  # where render.py puts a "top" text layer
CAPTION_BAND = (0.5, 0.95)


def _run(argv: list) -> bytes:
    got = subprocess.run([str(a) for a in argv], capture_output=True, stdin=subprocess.DEVNULL, env=child_env(), timeout=240)
    if got.returncode != 0:
        lines = got.stderr.decode("utf-8", "replace").strip().splitlines()
        raise RuntimeError(f"{Path(str(argv[0])).name} failed: " + " / ".join(lines[-3:])[:400])
    return got.stdout


def _brightest(video: Path, at: float, band: tuple[float, float]) -> int:
    """The brightest pixel of a band of the frame at `at` (the film itself is black)."""
    grey = _run([ffmpeg_bin("ffmpeg"), "-v", "error", "-ss", at, "-i", video, "-frames:v", 1, "-f", "rawvideo",
                 "-pix_fmt", "gray", "-"])
    if len(grey) != W * H:
        raise RuntimeError(f"no {W}x{H} frame at {at} s")
    return max(grey[W * int(H * band[0]):W * int(H * band[1])])


def _render(d: Path) -> list[str]:
    film, out = d / "film.mp4", d / "out.mp4"
    _run([ffmpeg_bin("ffmpeg"), "-y", "-v", "error", "-f", "lavfi", "-i", f"color=black:s={W}x{H}:r=24:d=3", "-f", "lavfi",
          "-i", "sine=f=440:d=3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", film])
    said = "these are the captions of this film".split()
    words = [{"text": w, "start": 0.2 + i * 0.4, "end": 0.55 + i * 0.4, "p": 1.0} for i, w in enumerate(said)]
    save_json(transcribe.build(str(film), words, "en", "film", 3.0), d / "transcript.json")
    save_json({"sources": {"main": {"path": str(film), "transcript": str(d / "transcript.json")}},
               "clips": [{"src": "main", "in": 0, "out": 1.6}, {"src": "main", "in": 1.7, "out": 3.0}],
               "output": {"aspect": "9:16", "width": W, "height": H, "fps": 24, "path": str(out)},
               "transition": {"type": "crossfade", "duration": 0.3}, "captions": {"style": "clean"},
               "overlays": [{"id": "t", "type": "text", "at": 0.1, "duration": 1.2, "text": "A first long line\nand two",
                             "position": "top"}]}, d / "edl.json")
    _run([sys.executable, HERE / "render.py", d / "edl.json"])
    problems = []
    info = ffprobe(out)
    if (info.get("width"), info.get("height")) != (W, H) or not info["has_audio"]:
        problems.append("the export has the wrong size or no sound")
    if _brightest(out, 0.7, TEXT_BAND) < 180:
        problems.append("the text layer is not drawn")
    if _brightest(out, 2.4, TEXT_BAND) > 60:
        problems.append("the text layer does not end")
    if max(_brightest(out, t, CAPTION_BAND) for t in (0.6, 1.0, 1.4)) < 180:
        problems.append("the captions are not drawn")
    return problems


def check() -> dict:
    """{ok, ffmpeg, problems}: never raises, so the smoke test can say what is wrong."""
    version = ""
    try:
        version = _run([ffmpeg_bin("ffmpeg"), "-version"]).decode("utf-8", "replace").split("\n")[0][:80]
        with tempfile.TemporaryDirectory(prefix="vedit-check-") as d:
            problems = _render(Path(d))
    except (Exception, SystemExit) as e:  # noqa: BLE001 - common.py ends the process when a tool is missing
        problems = [f"{type(e).__name__}: {e}"]
    return {"ok": not problems, "ffmpeg": version, "problems": problems}


if __name__ == "__main__":
    result = check()
    print(json.dumps(result, indent=1))
    raise SystemExit(0 if result["ok"] else 1)
