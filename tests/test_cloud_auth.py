"""Cloud mode: Supabase JWT sign-in, per-user data root, origins, websocket."""
import time

import pytest

pytest.importorskip("fastapi", reason="needs the studio extra")
jwt = pytest.importorskip("jwt", reason="needs the cloud extra")
from fastapi.testclient import TestClient  # noqa: E402
from starlette.websockets import WebSocketDisconnect  # noqa: E402

from cloud_config import CloudConfig  # noqa: E402
from studio_server import create_app  # noqa: E402

SECRET = "test-" + "jwt-" + "secret-" + "x" * 32
ORIGIN = "https://web.example.test"
UID_A = "11111111-1111-4111-8111-111111111111"
UID_B = "22222222-2222-4222-8222-222222222222"


def make_token(uid=UID_A, aud="authenticated", exp=3600, secret=SECRET):
    return jwt.encode({"sub": uid, "aud": aud, "exp": int(time.time()) + exp}, secret, algorithm="HS256")


@pytest.fixture
def cfg(tmp_path):
    import cloud_storage
    from cloud_usage import MemoryUsage

    return CloudConfig(data_root=tmp_path / "data", origins=(ORIGIN,), supabase_url="https://x.supabase.test",
                       jwt_secret=SECRET, storage=cloud_storage.MemoryStorage(), usage=MemoryUsage())


@pytest.fixture
def client(cfg):
    app = create_app("desktop-token", cloud=cfg)
    with TestClient(app) as c:
        yield c


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_valid_token_lists_projects(client):
    r = client.get("/projects/recent", headers=auth(make_token()))
    assert r.status_code == 200 and r.json() == []


def test_health_is_public(client):
    assert client.get("/health").status_code == 200


@pytest.mark.parametrize("token", [
    None, "", "garbage", make_token(exp=-10), make_token(aud="anon"), make_token(secret="wrong" * 8),
    make_token(uid="not-a-uuid"), "desktop-token"])
def test_bad_token_is_401(client, token):
    h = auth(token) if token is not None else {}
    assert client.get("/projects/recent", headers=h).status_code == 401


def test_project_lands_under_user_root_and_is_private(client, cfg, monkeypatch):
    import studio_server

    monkeypatch.setattr(studio_server, "cached_probe", lambda p: {"duration": 60.0, "has_video": True})
    up = client.post("/uploads", headers=auth(make_token(UID_A)),
                     json={"kind": "video", "name": "v.mp4", "size": 1, "content_type": "video/mp4"}).json()
    cfg.storage.objects[up["upload_key"]] = b"x"
    r = client.post("/projects", headers=auth(make_token(UID_A)),
                    json={"upload_key": up["upload_key"], "language": "en", "platform": "tiktok", "type": "clip"})
    assert r.status_code == 200, r.text
    pid = r.json()["id"]
    assert (cfg.data_root / "users" / UID_A / "projects.json").is_file()
    assert not (cfg.data_root / "users" / UID_B).exists()
    assert client.get(f"/projects/{pid}", headers=auth(make_token(UID_A))).status_code == 200
    rb = client.get(f"/projects/{pid}", headers=auth(make_token(UID_B)))
    assert rb.status_code == 404 and rb.json()["code"] == "not_found"


def test_disallowed_origin_is_403(client):
    r = client.get("/projects/recent", headers={**auth(make_token()), "Origin": "https://evil.test"})
    assert r.status_code == 403


def test_allowed_origin_ok_and_desktop_origin_not(client):
    assert client.get("/projects/recent", headers={**auth(make_token()), "Origin": ORIGIN}).status_code == 200
    r = client.get("/projects/recent", headers={**auth(make_token()), "Origin": "tauri://localhost"})
    assert r.status_code == 403


def test_media_route_takes_query_token(client):
    r = client.get("/projects/nope/media?token=" + make_token())
    assert r.status_code != 401
    assert client.get("/projects/nope/media?token=bad").status_code == 401


def test_websocket_bad_token_closes_1008(client):
    with pytest.raises(WebSocketDisconnect) as e:
        with client.websocket_connect("/events?token=bad"):
            pass
    assert e.value.code == 1008


def test_websocket_good_token_connects(client):
    with client.websocket_connect("/events?token=" + make_token()):
        pass


def test_desktop_token_rejected_on_websocket_in_cloud(client):
    with pytest.raises(WebSocketDisconnect) as e:
        with client.websocket_connect("/events?token=desktop-token"):
            pass
    assert e.value.code == 1008


def test_desktop_mode_unchanged_without_cloud(tmp_path):
    app = create_app("t")
    with TestClient(app) as c:
        assert c.get("/projects/recent", headers=auth(make_token())).status_code == 401


class FakeJwks:
    """Stands in for PyJWKClient: counts fetches, serves no key for the unknown kid."""

    def __init__(self):
        self.fetches = 0

    def get_jwk_set(self, refresh=False):
        if refresh:
            self.fetches += 1

        class _Set:
            keys = []

        return _Set()


def test_unknown_kid_refetches_at_most_once_per_cooldown(monkeypatch):
    import cloud_auth

    fake = FakeJwks()
    clock = [1000.0]
    monkeypatch.setattr(cloud_auth, "_jwks_clients", {})
    monkeypatch.setattr(cloud_auth, "_last_refresh", {})
    monkeypatch.setattr(cloud_auth, "_new_jwks_client", lambda url: fake)
    monkeypatch.setattr(cloud_auth.time, "monotonic", lambda: clock[0])
    cfg = CloudConfig(data_root=None, origins=(), supabase_url="https://x.supabase.test", jwt_secret=None)

    def tok(i):
        return jwt.encode({"sub": UID_A, "aud": "authenticated"}, SECRET, algorithm="HS256", headers={"kid": f"k{i}"})

    for i in range(5):
        with pytest.raises(PermissionError):
            cloud_auth.user_id(tok(i), cfg)
    assert fake.fetches == 0  # first fetch just happened: no refetch inside the window
    clock[0] += cloud_auth.JWKS_COOLDOWN + 1
    for i in range(5):
        with pytest.raises(PermissionError):
            cloud_auth.user_id(tok(i), cfg)
    assert fake.fetches == 1


def test_each_account_holds_a_few_event_sockets_and_the_oldest_makes_room(cfg):
    """Every open page is one connection of the only API container: one account must not be able to use them all up."""
    import contextlib

    import studio_server

    n = studio_server.MAX_EVENT_SOCKETS
    assert n == 5
    app = create_app(None, cloud=cfg)
    with TestClient(app) as c, contextlib.ExitStack() as stack:
        def open_page(uid):
            return stack.enter_context(c.websocket_connect("/events?token=" + make_token(uid)))

        other = open_page(UID_B)
        pages = [open_page(UID_A) for _ in range(n + 1)]
        with pytest.raises(WebSocketDisconnect) as gone:
            pages[0].receive_json()
        assert gone.value.code == 4429
        clients = app.state.engine._clients
        assert sum(h == cfg.data_root / "users" / UID_A for h in clients.values()) == n
        assert sum(h == cfg.data_root / "users" / UID_B for h in clients.values()) == 1
        app.state.engine._broadcast({"type": "hello"})  # everybody who is still connected hears it
        assert all(p.receive_json() == {"type": "hello"} for p in [other, *pages[1:]])


# ---- what the website can reach ----------------------------------------------------------------------------------

CLOUD_ROUTES = """
DELETE /assets/{asset_id}
DELETE /sync/projects/{pid}/video
GET /assets
GET /batches/{bid}
GET /brand
GET /doctor
GET /file
GET /health
GET /jobs
GET /jobs/{job_id}
GET /projects/recent
GET /projects/{pid}
GET /projects/{pid}/clips/{hid}
GET /projects/{pid}/exports
GET /projects/{pid}/filmstrip
GET /projects/{pid}/filmstrip.jpg
GET /projects/{pid}/media
GET /projects/{pid}/transcript
GET /stories
GET /stories/voices
GET /stories/{sid}
GET /stories/{sid}/exports
GET /stories/{sid}/file
GET /sync/projects
GET /sync/projects/{pid}
GET /usage
PATCH /projects/{pid}/clips/{hid}
POST /ai/test
POST /assets
POST /batches
POST /batches/{bid}/zip
POST /internal/sweep
POST /jobs/{job_id}/cancel
POST /projects
POST /projects/{pid}/analyze
POST /projects/{pid}/clips/{hid}/broll
POST /projects/{pid}/export
POST /stories
POST /stories/{sid}/build
POST /sync/projects/{pid}/video
POST /uploads
PUT /brand
PUT /projects/{pid}/clips/{hid}/kept
PUT /stories/{sid}
PUT /sync/projects/{pid}
WS /events
""".split("\n")[1:-1]


def route_table(app):
    """Every (method, path) once per registration, so a desktop handler left behind a cloud one shows up twice."""
    out = []

    def walk(routes):
        for r in routes:
            if hasattr(r, "path"):
                out.extend(f"{m} {r.path}" for m in (sorted(set(r.methods or ()) - {"HEAD"}) if getattr(r, "methods", None)
                                                     else ["WS"]))
            inner = getattr(r, "original_router", None) or getattr(r, "router", None)
            if inner is not None:
                walk(inner.routes)
    walk(app.routes)
    return sorted(out)


def test_the_cloud_has_exactly_these_routes(cfg):
    """A new route must be added here on purpose: anyone with a free account can call it."""
    app = create_app(None, cloud=cfg)
    try:
        assert route_table(app) == sorted(CLOUD_ROUTES)
    finally:
        app.state.engine.close()


def test_a_visitor_cannot_touch_the_shared_speech_models(cfg, monkeypatch):
    import studio_server
    monkeypatch.setattr(studio_server.models, "delete", lambda name: pytest.fail("deleted"))
    app = create_app(None, cloud=cfg)
    with TestClient(app) as c:
        h = auth(make_token(UID_A))
        name = next(iter(studio_server.models.MODELS))
        assert c.get("/models", headers=h).status_code == 404
        assert c.post(f"/models/{name}/download", headers=h).status_code == 404
        assert c.delete(f"/models/{name}", headers=h).status_code == 404
