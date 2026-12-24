"""Live check of the deployed Vedit cloud. The owner runs it after `modal deploy cloud/modal_app.py`, from the repo
root, with the access token of their own test account in VEDIT_SMOKE_TOKEN (see cloud/README.md, "Check the
deploy"):

    modal run cloud/smoke.py

It checks the API (/health, /doctor, /usage, a tiny image upload that is committed, listed and deleted again), makes a
3-second export with a text layer, captions and a crossfade in the deployed image, and checks the Modal behaviour the
engine relies on but that could not be tested offline:
  - Volume.reload() with uncommitted writes in the container: it must not raise or drop them
  - Volume.reload() with a file open: it may raise, and must work again once the file is closed (the engine retries)
  - Function.update_autoscaler() called from inside a running function
  - the exception FunctionCall.get(timeout=0) raises while the call is still running

It prints one PASS or FAIL line per check and exits non-zero if any failed. It never prints the token, presigned
URLs or response bodies. It removes what it creates: the uploaded image, the probe file and the probe volume
(vedit-smoke). The run is a temporary Modal app; its CPU containers cost a few cents at most.

Optional: VEDIT_SMOKE_API_URL (default: the deployed vedit-engine app's API address).
"""
from __future__ import annotations

import json
import os
import struct
import sys
import time
import urllib.error
import urllib.request
import uuid
import zlib
from pathlib import Path
from typing import Callable
from urllib.parse import urlsplit

import modal

SMOKE_VOLUME = "vedit-smoke"
PROBE = "/probe"

app = modal.App("vedit-smoke")
image = modal.Image.debian_slim(python_version="3.11")
probe_volume = modal.Volume.from_name(SMOKE_VOLUME, create_if_missing=True)

Http = Callable[..., tuple[int, bytes]]
results: list[tuple[str, bool, str]] = []


def report(name: str, ok: bool, detail: str = "") -> bool:
    results.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f": {detail}" if detail else ""), flush=True)
    return ok


def tiny_png() -> bytes:
    """A valid 1x1 PNG, made here so nothing has to be downloaded."""
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(b"\x00\xff\xff\xff")) \
        + chunk(b"IEND", b"")


def http(method: str, url: str, *, token: str | None = None, body: dict | None = None, data: bytes | None = None,
         content_type: str | None = None, timeout: float = 60) -> tuple[int, bytes]:
    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        content_type = "application/json"
    if content_type:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        return 0, type(e).__name__.encode("utf-8")


def _json(raw: bytes):
    try:
        return json.loads(raw.decode("utf-8") or "null")
    except ValueError:
        return None


def _why(status: int, raw: bytes) -> str:
    """HTTP status and the API's error code only: never the body, which may hold a link."""
    if status == 0:
        return f"no answer ({raw.decode('utf-8', 'replace')[:40]})"
    out = _json(raw)
    code = out.get("code") if isinstance(out, dict) and isinstance(out.get("code"), str) else ""
    return f"HTTP {status}" + (f" {code[:40]}" if code else "")


def api_checks(base: str, token: str, request: Http = http) -> None:
    base = base.rstrip("/")
    status, raw = request("GET", base + "/health")
    out = _json(raw)
    report("API /health", status == 200 and isinstance(out, dict) and out.get("ok") is True, _why(status, raw))

    status, raw = request("GET", base + "/doctor", token=token)
    out = _json(raw) if status == 200 else None
    if isinstance(out, dict):
        bad = [k for k in ("gpu_function", "storage", "usage") if out.get(k) is not True]
        report("API /doctor", not bad, f"not reachable: {', '.join(bad)}" if bad else "GPU function, R2, Supabase")
    else:
        report("API /doctor", False, _why(status, raw) + (" (is VEDIT_SMOKE_TOKEN current?)" if status == 401 else ""))

    status, raw = request("GET", base + "/usage", token=token)
    out = _json(raw) if status == 200 else None
    ok = isinstance(out, dict) and all(isinstance(out.get(k), (int, float)) for k in ("seconds_used", "seconds_limit"))
    report("API /usage", ok, f"{out['seconds_used']:.0f} of {out['seconds_limit']:.0f} s used" if ok else _why(status, raw))

    upload_round_trip(base, token, request)


def upload_round_trip(base: str, token: str, request: Http = http) -> None:
    png = tiny_png()
    name = "upload round trip"
    status, raw = request("POST", base + "/uploads", token=token,
                          body={"kind": "image", "name": "vedit-smoke.png", "size": len(png), "content_type": "image/png"})
    start = _json(raw) if status == 200 else None
    if not (isinstance(start, dict) and isinstance(start.get("url"), str) and start.get("upload_key")):
        report(name, False, "start: " + _why(status, raw))
        return
    status, raw = request("PUT", start["url"], data=png, content_type="image/png")
    if status != 200:  # the pending upload is removed by the daily retention sweep after 24 h
        report(name, False, f"PUT to R2: {_why(status, raw)} (check the R2 token and bucket name)")
        return
    status, raw = request("POST", base + "/assets", token=token, body={"upload_key": start["upload_key"]})
    asset = _json(raw) if status == 200 else None
    if not (isinstance(asset, dict) and isinstance(asset.get("asset_id"), str)):
        report(name, False, "commit: " + _why(status, raw))
        return
    asset_id = asset["asset_id"]
    try:
        status, raw = request("GET", base + "/assets?kind=image", token=token)
        listed = _json(raw) if status == 200 else None
        found = isinstance(listed, list) and any(isinstance(a, dict) and a.get("asset_id") == asset_id for a in listed)
        report(name, found and asset.get("size") == len(png),
               "R2 upload, commit and listing" if found else "list: " + _why(status, raw))
    finally:
        status, raw = request("DELETE", f"{base}/assets/{asset_id}", token=token)
        report("upload cleanup", status == 200, "test image deleted" if status == 200 else _why(status, raw))


def render_checks(render: Callable[[], dict] | None = None) -> None:
    """The deployed image's own ffmpeg, fonts and render script (modal_app.py's render_check)."""
    name = "export with text and captions"
    try:
        out = (render or modal.Function.from_name("vedit-engine", "render_check").remote)()
        report(name, out["ok"], out["ffmpeg"] if out["ok"] else "; ".join(out["problems"])[:400])
    except Exception as e:  # noqa: BLE001 - not deployed, or its container failed
        report(name, False, f"could not run: {type(e).__name__}")


# ---- Modal behaviour (runs in this temporary app's own CPU containers) -------------------------------------------

@app.function(image=image, volumes={PROBE: probe_volume}, timeout=120)
def volume_reload_probe() -> dict:
    """Mirrors the API container: it has written files it has not committed when a step finishes and it reloads."""
    folder = Path(PROBE) / uuid.uuid4().hex
    folder.mkdir(parents=True)
    marker = folder / "uncommitted.txt"
    marker.write_text("written, not committed", encoding="utf-8")
    raised = None
    try:
        probe_volume.reload()
    except Exception as e:  # noqa: BLE001 - the type is the answer
        raised = f"{type(e).__module__}.{type(e).__name__}"
    kept = marker.exists()
    for p in folder.iterdir():
        p.unlink()
    folder.rmdir()
    probe_volume.commit()
    return {"raised": raised, "kept": kept}


_opened = None  # the probe's open file


@app.function(image=image, volumes={PROBE: probe_volume}, timeout=120)
def volume_open_file_probe() -> dict:
    """What scripts/cloud_volume.py counts on: an open file only delays a reload."""
    global _opened
    folder = Path(PROBE) / uuid.uuid4().hex
    folder.mkdir(parents=True)
    held = folder / "held.txt"
    held.write_text("open", encoding="utf-8")
    probe_volume.commit()

    def reload() -> str | None:
        try:
            probe_volume.reload()
            return None
        except Exception as e:  # noqa: BLE001 - the type is the answer
            return f"{type(e).__module__}.{type(e).__name__}"

    with open(held, "rb") as _opened:
        while_open = reload()
    after_close = reload()
    held.unlink(missing_ok=True)
    folder.rmdir()
    probe_volume.commit()
    return {"while_open": while_open, "after_close": after_close}


def report_open_file(out: dict) -> None:
    report("Volume.reload with an open file", out["after_close"] is None,
           f"still raises {out['after_close']} after the file was closed" if out["after_close"]
           else f"raises {out['while_open']} while it is open; the engine tries again" if out["while_open"]
           else "does not mind")


@app.function(image=image, timeout=120)
def autoscaler_probe() -> dict:
    """Mirrors cloud/modal_app.py's keep-warm loop, which calls api.update_autoscaler from inside api. 0 keeps
    nothing warm, so this costs nothing extra."""
    try:
        autoscaler_probe.update_autoscaler(min_containers=0)
        return {"raised": None}
    except Exception as e:  # noqa: BLE001
        return {"raised": f"{type(e).__module__}.{type(e).__name__}"}


@app.function(image=image, timeout=120)
def sleeper(seconds: float) -> str:
    time.sleep(seconds)
    return "done"


def modal_checks() -> None:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
    from cloud_runner import _is_poll_timeout  # what ModalRunner treats as "still running"

    name = "Volume.reload with uncommitted writes"
    try:
        out = volume_reload_probe.remote()
        report(name, out["raised"] is None and out["kept"], f"raised {out['raised']}" if out["raised"]
               else ("writes kept" if out["kept"] else "the uncommitted file was dropped"))
    except Exception as e:  # noqa: BLE001 - the probe itself failed to run
        report(name, False, f"probe failed: {type(e).__name__}")

    try:
        report_open_file(volume_open_file_probe.remote())
    except Exception as e:  # noqa: BLE001
        report("Volume.reload with an open file", False, f"probe failed: {type(e).__name__}")

    name = "update_autoscaler from inside a function"
    try:
        out = autoscaler_probe.remote()
        report(name, out["raised"] is None, f"raised {out['raised']}" if out["raised"] else "")
    except Exception as e:  # noqa: BLE001
        report(name, False, f"probe failed: {type(e).__name__}")

    call = sleeper.spawn(60)
    try:
        try:
            call.get(timeout=0)
            report("FunctionCall.get(timeout=0) while running", False, "returned instead of raising")
        except Exception as e:  # noqa: BLE001
            kind = f"{type(e).__module__}.{type(e).__name__}"
            report("FunctionCall.get(timeout=0) while running", _is_poll_timeout(e),
                   f"raises {kind}" + ("" if _is_poll_timeout(e) else ": cloud_runner._is_poll_timeout must accept it"))
    finally:
        call.cancel()


def delete_probe_volume() -> None:
    try:
        objects = getattr(modal.Volume, "objects", None)
        if objects is not None and hasattr(objects, "delete"):
            objects.delete(SMOKE_VOLUME)
        else:
            modal.Volume.delete(SMOKE_VOLUME)
        report("probe volume cleanup", True, f"{SMOKE_VOLUME} deleted")
    except Exception as e:  # noqa: BLE001
        report("probe volume cleanup", False, f"{type(e).__name__}: run `modal volume delete {SMOKE_VOLUME}`")


def api_url() -> str:
    url = os.environ.get("VEDIT_SMOKE_API_URL", "").strip()
    if url:
        return url
    return modal.Function.from_name("vedit-engine", "api").get_web_url()


@app.local_entrypoint()
def main() -> None:
    token = os.environ.get("VEDIT_SMOKE_TOKEN", "").strip()
    if not token:
        print("FAIL  set VEDIT_SMOKE_TOKEN to your test account's access token first (see cloud/README.md)")
        sys.exit(2)
    base = api_url()
    print(f"Vedit smoke test against {urlsplit(base).netloc}")
    try:
        api_checks(base, token)
        render_checks()
        modal_checks()
    finally:
        delete_probe_volume()
    failed = [name for name, ok, _ in results if not ok]
    print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed" + (f": {', '.join(failed)}" if failed else ""))
    if failed:
        sys.exit(1)
