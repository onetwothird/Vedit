"""Access logs never carry the `?token=` of media and websocket URLs (cloud: a user's Supabase session)."""
import logging
import time

import pytest

pytest.importorskip("fastapi", reason="needs the studio extra")
jwt = pytest.importorskip("jwt", reason="needs the cloud extra")
from fastapi.testclient import TestClient  # noqa: E402

import studio_server  # noqa: E402
from cloud_config import CloudConfig  # noqa: E402

SECRET = "test-" + "jwt-" + "secret-" + "y" * 32
UID = "11111111-1111-4111-8111-111111111111"


def _token():
    return jwt.encode({"sub": UID, "aud": "authenticated", "exp": int(time.time()) + 600}, SECRET, algorithm="HS256")


@pytest.mark.parametrize("text, expected", [
    ("/projects/p1/media?token=abc.def.ghi", "/projects/p1/media?token=REDACTED"),
    ("/events?x=1&token=abc&y=2", "/events?x=1&token=REDACTED&y=2"),
    ('"GET /m?Token=abc HTTP/1.1" 200', '"GET /m?Token=REDACTED HTTP/1.1" 200'),
    ("token=abc", "token=REDACTED"),
    ("/m?access_token=abc", "/m?access_token=REDACTED"),
    ("/m?refresh_token=abc&b=2", "/m?refresh_token=REDACTED&b=2"),
    ("/m?a=1", "/m?a=1"),
])
def test_redact_tokens(text, expected):
    assert studio_server.redact_tokens(text) == expected


def test_uvicorn_access_record_is_redacted():
    """uvicorn.access passes the path as an argument: '%s - "%s %s HTTP/%s" %d'."""
    tok = _token()
    record = logging.LogRecord("uvicorn.access", logging.INFO, __file__, 1, '%s - "%s %s HTTP/%s" %d',
                               ("1.2.3.4:5", "GET", f"/projects/p/media?token={tok}", "1.1", 200), None)
    assert studio_server.RedactTokenFilter().filter(record) is True
    line = record.getMessage()
    assert tok not in line and "token=REDACTED" in line


def test_uvicorn_websocket_line_is_redacted():
    tok = _token()
    record = logging.LogRecord("uvicorn.error", logging.INFO, __file__, 1, "%s - \"WebSocket %s\" [accepted]",
                               ("1.2.3.4:5", f"/events?token={tok}"), None)
    studio_server.RedactTokenFilter().filter(record)
    assert tok not in record.getMessage()


def test_create_app_installs_the_filter_once(tmp_path):
    for _ in range(2):
        studio_server.create_app("desktop-token")
    for name in ("uvicorn.access", "uvicorn.error"):
        filters = [f for f in logging.getLogger(name).filters if isinstance(f, studio_server.RedactTokenFilter)]
        assert len(filters) == 1


@pytest.fixture
def cloud_client(tmp_path):
    import cloud_storage
    from cloud_usage import MemoryUsage

    cfg = CloudConfig(data_root=tmp_path / "data", origins=("https://web.example.test",),
                      supabase_url="https://x.supabase.test", jwt_secret=SECRET,
                      storage=cloud_storage.MemoryStorage(), usage=MemoryUsage())
    with TestClient(studio_server.create_app(None, cloud=cfg)) as c:
        yield c


def test_cloud_request_line_has_no_token(cloud_client, caplog):
    tok = _token()
    with caplog.at_level(logging.INFO, logger="vedit.access"):
        r = cloud_client.get(f"/projects/nope/media?token={tok}")
    lines = [rec.getMessage() for rec in caplog.records if rec.name == "vedit.access"]
    assert r.status_code == 404
    assert lines and all(tok not in line for line in lines)
    assert any("GET /projects/nope/media?token=REDACTED 404" in line for line in lines)


def test_cloud_websocket_line_has_no_token(cloud_client, caplog):
    tok = _token()
    with caplog.at_level(logging.INFO, logger="vedit.access"):
        with cloud_client.websocket_connect(f"/events?token={tok}"):
            pass
    lines = [rec.getMessage() for rec in caplog.records if rec.name == "vedit.access"]
    assert any("WS /events?token=REDACTED" in line for line in lines)
    assert all(tok not in line for line in lines)
