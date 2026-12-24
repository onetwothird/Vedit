"""Vedit on Modal: the engine's API (FastAPI, cloud mode) and the functions its job steps run on.

    modal deploy cloud/modal_app.py             # from the repo root
    modal run cloud/modal_app.py::download_models   # once: Whisper models onto the volume

Needs the Modal secret "vedit-cloud": the names are in scripts/cloud_config.py (REQUIRED, OPTIONAL) and the steps in
cloud/README.md. The API refuses to start, naming what is missing, when a required one is not set.
Nothing here is imported by the engine or its tests.
"""
# pyright: reportMissingImports=false
# (these modules exist only inside the Modal image, not on this PC)

from __future__ import annotations

import os
import sys
import threading
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parent.parent
REPO = "/repo"
DATA = "/data"
GPU = "L4"  # the Task 15 cost/speed check may switch this to "T4"

app = modal.App("vedit-engine")

# Debian trixie, whose signed packages hold ffmpeg 7.1. debian_slim is still bookworm (ffmpeg 5.1) on older Modal image
# builders, and that one cannot draw text layers. To update: the digest of this tag on hub.docker.com/_/python.
BASE = "python:3.11-slim-trixie@sha256:d53230baf257e695b3d3096b8bfe47bb24ebde171eb74b9d3c5164cf017849cf"
# what render.py asks of ffmpeg: when a part is missing the image does not build, and the deploy stops with the old one up
FFMPEG_CHECK = ("ffmpeg -hide_banner -h filter=drawtext | grep text_align > /dev/null"
                " && ffmpeg -hide_banner -filters | grep ' ass ' > /dev/null"
                " && ffmpeg -hide_banner -filters | grep ' xfade ' > /dev/null"
                " && ffmpeg -hide_banner -encoders | grep libx264 > /dev/null")

image = (
    modal.Image.from_registry(BASE)
    # Noto draws captions in every alphabet, Symbola the emoji (one colour: libass cannot draw colour fonts)
    .apt_install("ffmpeg", "fonts-dejavu", "fonts-noto-core", "fonts-noto-cjk", "fonts-symbola")
    .run_commands(FFMPEG_CHECK)
    .env({"VEDIT_CLOUD": "1", "VEDIT_DATA_ROOT": DATA, "VEDIT_MODELS": f"{DATA}/models",
          "PYTHONPATH": f"{REPO}/scripts", "PYTHONIOENCODING": "utf-8"})
    # the package is installed from the repo itself (pip install -e .[cloud]); fastapi/uvicorn come with [studio]
    .add_local_file(ROOT / "pyproject.toml", f"{REPO}/pyproject.toml", copy=True)
    .add_local_file(ROOT / "README.md", f"{REPO}/README.md", copy=True)
    .add_local_dir(ROOT / "scripts", f"{REPO}/scripts", copy=True, ignore=["**/__pycache__/**"])
    .run_commands(f"pip install -e '{REPO}[studio,cloud]'")
    .pip_install("faster-whisper", "ctranslate2", "nvidia-cublas-cu12", "nvidia-cudnn-cu12",
                 "edge-tts>=7.0",  # story voices
                 "opencv-python-headless<5")  # finds the faces for vertical framing (headless: no screen libraries)
    .add_local_dir(ROOT / "fonts", f"{REPO}/fonts")
)

volume = modal.Volume.from_name("vedit-data", create_if_missing=True)
# only for the API and the sweep: the step functions run ffmpeg on what visitors upload, so they get no secrets at all
secrets = [modal.Secret.from_name("vedit-cloud")]
# step output lines, one partition per job id (partitions expire on their own a day after their last put)
lines_queue = modal.Queue.from_name("vedit-step-lines", create_if_missing=True)
# the visitor's AI / TTS keys for a step, keyed by job id: the step pops its entry, the API deletes it at job end
secret_dict = modal.Dict.from_name("vedit-step-secrets", create_if_missing=True)

def _nvidia_library_path() -> None:
    """CTranslate2 loads libcublas / libcudnn from the nvidia-* wheels; children inherit this."""
    try:
        import nvidia.cublas.lib
        import nvidia.cudnn.lib
        dirs = [os.path.dirname(nvidia.cublas.lib.__file__), os.path.dirname(nvidia.cudnn.lib.__file__)]
    except Exception:  # noqa: BLE001 - CPU image paths: nothing to add
        return
    os.environ["LD_LIBRARY_PATH"] = ":".join(dirs + [p for p in [os.environ.get("LD_LIBRARY_PATH")] if p])


def _step(job_id: str, stage: str, argv: list[str], env: dict[str, str], home: str | None) -> dict:
    sys.path.insert(0, f"{REPO}/scripts")
    import cloud_runner

    return cloud_runner.execute_step(job_id, stage, argv, env, home,
                                     lines=cloud_runner.ModalLines(lines_queue, job_id), secrets=secret_dict,
                                     commit=volume.commit, reload=volume.reload)


@app.function(image=image, gpu=GPU, timeout=3600, volumes={DATA: volume})
def step_gpu(job_id: str, stage: str, argv: list[str], env: dict[str, str], home: str | None) -> dict:
    _nvidia_library_path()
    return _step(job_id, stage, argv, env, home)


@app.function(image=image, cpu=4, timeout=3600, volumes={DATA: volume})
def step_cpu(job_id: str, stage: str, argv: list[str], env: dict[str, str], home: str | None) -> dict:
    return _step(job_id, stage, argv, env, home)


@app.function(image=image, cpu=2, timeout=300)
def render_check() -> dict:
    """For cloud/smoke.py: a tiny export with a text layer, captions and a crossfade, in the image visitors' steps use."""
    sys.path.insert(0, f"{REPO}/scripts")
    import render_check as checks

    return checks.check()


@app.function(image=image, timeout=3600, volumes={DATA: volume})
def download_models() -> None:
    """Admin: fetch every Whisper model the cloud uses into /data/models (VEDIT_MODELS)."""
    import subprocess

    sys.path.insert(0, f"{REPO}/scripts")
    import models

    Path(f"{DATA}/models").mkdir(parents=True, exist_ok=True)
    for name in models.MODELS:
        subprocess.run([sys.executable, f"{REPO}/scripts/models.py", "download", name], check=True)
    volume.commit()


@app.function(image=image, secrets=secrets, timeout=300, schedule=modal.Cron("0 3 * * *"))
def retention_sweep() -> dict:
    """Daily 7-day retention. It does not touch the Volume: it asks the API (the one writer of /data) to run the
    sweep in its own process (POST /internal/sweep with VEDIT_SWEEP_TOKEN from the secret). The API replies 202 at
    once and sweeps in a thread; the web function URL is used because an ASGI function has no .remote()."""
    import json
    import urllib.request

    req = urllib.request.Request(api.get_web_url().rstrip("/") + "/internal/sweep", data=b"", method="POST",
                                 headers={"Authorization": f"Bearer {os.environ['VEDIT_SWEEP_TOKEN']}"})
    with urllib.request.urlopen(req, timeout=240) as resp:  # a cold API container may take a while to start
        body = json.loads(resp.read().decode("utf-8") or "{}")
    print(f"vedit retention sweep requested: {body}")
    return body


def _cloud_config():
    sys.path.insert(0, f"{REPO}/scripts")
    import cloud_config
    import cloud_runner

    cfg = cloud_config.from_env()  # builds R2 storage and Supabase usage; stops here naming any missing variable
    if cfg is None:
        raise RuntimeError("VEDIT_CLOUD=1 is not set in the image")
    cfg.commit = volume.commit  # the sweep (run in this process) publishes its changes
    cfg.runner_factory = lambda: cloud_runner.ModalRunner(
        step_gpu, step_cpu, lambda job_id: cloud_runner.ModalLines(lines_queue, job_id), secret_dict,
        reload=volume.reload, commit=volume.commit, from_id=modal.FunctionCall.from_id, gate=cfg.gate)
    return cfg


def _keep_warm_while_busy(engine, web_state, interval: float = 60.0) -> None:
    """The API container follows the running steps: while any job runs, keep one container up (scaledown would
    otherwise stop it after 5 idle minutes, and the next one would have to recover every job)."""
    warm = False

    def loop():
        nonlocal warm
        while True:
            try:
                busy = (any(j.state in ("queued", "running") for j in list(engine._jobs.values()))
                        or bool(getattr(web_state, "sweeping", False)))
                if busy != warm:
                    api.update_autoscaler(min_containers=1 if busy else 0)
                    warm = busy
            except Exception as e:  # noqa: BLE001
                print(f"vedit: keep-warm update failed: {e}", file=sys.stderr)
            threading.Event().wait(interval)

    threading.Thread(target=loop, name="vedit-keep-warm", daemon=True).start()


@app.function(image=image, volumes={DATA: volume}, secrets=secrets, max_containers=1, scaledown_window=300,
              timeout=3600)
@modal.concurrent(max_inputs=1000)  # every open page holds one for as long as it is open (its /events socket)
@modal.asgi_app()
def api():
    sys.path.insert(0, f"{REPO}/scripts")
    from studio_server import create_app

    web = create_app(None, cloud=_cloud_config())
    _keep_warm_while_busy(web.state.engine, web.state)
    return web
