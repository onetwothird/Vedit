"""cloud/smoke.py's API checks, with a stand-in for `modal` and for HTTP: pass/fail lines, cleanup, no secrets."""
import importlib.util
import json
import sys
import types
from pathlib import Path

import pytest

SMOKE = Path(__file__).resolve().parent.parent / "cloud" / "smoke.py"
TOKEN = "eyJ" + "fake" * 10 + ".payload.sig"
SIGNED = "https://acct.r2.cloudflarestorage.test/vedit-media/uploads/u/x?X-Amz-Signature=" + "f" * 16
BASE = "https://ws--vedit-engine-api.modal.test"


def _fake_modal():
    class App:
        def __init__(self, *a, **kw):
            pass

        def function(self, *a, **kw):
            return lambda fn: fn

        def local_entrypoint(self, *a, **kw):
            return lambda fn: fn

    m = types.ModuleType("modal")
    m.App = App
    m.Image = types.SimpleNamespace(debian_slim=lambda **kw: object())
    m.Volume = types.SimpleNamespace(from_name=lambda *a, **kw: object())
    return m


@pytest.fixture
def smoke(monkeypatch):
    monkeypatch.setitem(sys.modules, "modal", _fake_modal())
    spec = importlib.util.spec_from_file_location("vedit_smoke_under_test", SMOKE)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class FakeApi:
    """Answers like the deployed API; `fail` names a step that answers an error instead."""

    def __init__(self, fail=None, png_size=0):
        self.fail = fail
        self.png_size = png_size
        self.calls = []

    def __call__(self, method, url, *, token=None, body=None, data=None, content_type=None, timeout=60):
        self.calls.append((method, url, token))
        path = url[len(BASE):] if url.startswith(BASE) else url
        if self.fail == path or self.fail == method + " " + path:
            return 500, json.dumps({"code": "internal", "detail": "boom " + SIGNED}).encode()
        if path == "/health":
            return 200, b'{"ok": true}'
        if token != TOKEN and url.startswith(BASE):
            return 401, b'{"code": "unauthorized"}'
        if path == "/doctor":
            return 200, b'{"cloud": true, "gpu_function": true, "storage": true, "usage": true}'
        if path == "/usage":
            return 200, b'{"seconds_used": 60, "seconds_limit": 3600, "storage_bytes": 0, "storage_limit": 1}'
        if path == "/uploads":
            return 200, json.dumps({"upload_key": "uploads/u/x", "url": SIGNED}).encode()
        if url == SIGNED:
            assert method == "PUT" and content_type == "image/png" and token is None
            return 200, b""
        if path == "/assets" and method == "POST":
            return 200, json.dumps({"asset_id": "a1", "kind": "image", "name": "vedit-smoke.png",
                                    "size": self.png_size}).encode()
        if path == "/assets?kind=image":
            return 200, b'[{"asset_id": "a1"}]'
        if method == "DELETE" and path == "/assets/a1":
            return 200, b'{"ok": true}'
        return 404, b'{"code": "not_found"}'


def test_tiny_png_is_a_png(smoke):
    png = smoke.tiny_png()
    assert png.startswith(b"\x89PNG\r\n\x1a\n") and png.endswith(b"IEND\xaeB`\x82")


def test_all_checks_pass_and_clean_up(smoke, capsys):
    api = FakeApi(png_size=len(smoke.tiny_png()))
    smoke.api_checks(BASE + "/", TOKEN, request=api)
    out = capsys.readouterr().out
    assert [ok for _, ok, _ in smoke.results] == [True] * 5, out
    assert out.count("PASS") == 5 and "FAIL" not in out
    assert ("DELETE", BASE + "/assets/a1", TOKEN) in api.calls
    assert TOKEN not in out and SIGNED not in out and "X-Amz" not in out


def test_listing_failure_still_deletes_the_image(smoke, capsys):
    api = FakeApi(fail="/assets?kind=image")
    smoke.api_checks(BASE, TOKEN, request=api)
    out = capsys.readouterr().out
    assert "FAIL  upload round trip: list: HTTP 500 internal" in out
    assert "PASS  upload cleanup" in out
    assert SIGNED not in out and "boom" not in out


def test_failed_put_reports_and_stops(smoke, capsys):
    api = FakeApi(fail="PUT " + SIGNED)
    smoke.api_checks(BASE, TOKEN, request=api)
    out = capsys.readouterr().out
    assert "FAIL  upload round trip: PUT to R2: HTTP 500" in out
    assert not any(m == "POST" and u.endswith("/assets") for m, u, _ in api.calls)
    assert SIGNED not in out


def test_wrong_token_fails_without_printing_it(smoke, capsys):
    smoke.api_checks(BASE, "wrong-" + "token-" + "value", request=FakeApi())
    out = capsys.readouterr().out
    assert "FAIL  API /doctor: HTTP 401 unauthorized" in out and "wrong-token-value" not in out
    assert "PASS  API /health" in out


class ProbeVolume:
    """Refuses a reload while the probe has its file open, as Modal documents; `broken` refuses it always."""

    def __init__(self, smoke, broken=False):
        self.smoke, self.broken = smoke, broken

    def commit(self):
        pass

    def reload(self):
        if self.broken or not self.smoke._opened.closed:
            raise RuntimeError("volume busy")


def test_open_file_probe(smoke, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(smoke, "PROBE", str(tmp_path))
    monkeypatch.setattr(smoke, "probe_volume", ProbeVolume(smoke))
    out = smoke.volume_open_file_probe()
    assert out == {"while_open": "builtins.RuntimeError", "after_close": None}
    assert list(tmp_path.iterdir()) == []
    smoke.report_open_file(out)
    assert smoke.results[-1][1] is True and "tries again" in capsys.readouterr().out
    monkeypatch.setattr(smoke, "probe_volume", ProbeVolume(smoke, broken=True))
    smoke.report_open_file(smoke.volume_open_file_probe())
    assert smoke.results[-1][1] is False


def test_the_render_check_is_reported(smoke, capsys):
    smoke.render_checks(lambda: {"ok": True, "ffmpeg": "ffmpeg version 7.1", "problems": []})
    smoke.render_checks(lambda: {"ok": False, "ffmpeg": "x", "problems": ["the captions are not drawn"]})
    smoke.render_checks()  # nothing deployed: the stand-in has no Function
    assert [ok for _, ok, _ in smoke.results] == [True, False, False]
    out = capsys.readouterr().out
    assert "PASS  export with text and captions: ffmpeg version 7.1" in out and "the captions are not drawn" in out
