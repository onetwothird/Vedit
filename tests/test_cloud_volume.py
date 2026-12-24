"""The Modal Volume rules the API container must keep: nothing open and nothing reading while it reloads."""
import builtins
import io
import threading
import time
from pathlib import Path

import pytest

pytest.importorskip("fastapi", reason="needs the studio extra")
pytest.importorskip("jwt", reason="needs the cloud extra")

import cloud_volume  # noqa: E402
from cloud_runner import execute_step  # noqa: E402
from cloud_volume import VolumeGate, settle  # noqa: E402
from studio_jobs import JobQueue  # noqa: E402
from test_cloud_projects import (  # noqa: E402, F401 - fixtures
    A, _probe, cfg, client, home_of, make_project, runner, storage, usage, wait_state,
)
from test_cloud_runner import Lines, modal, run_job, wait_for  # noqa: E402, F401 - fixtures


# ---- the gate -------------------------------------------------------------------------------------------------

def test_a_reload_waits_for_file_work_and_file_work_waits_for_the_reload():
    gate, order = VolumeGate(), []
    using, release, reloading, finish = (threading.Event() for _ in range(4))

    def worker():
        with gate.using():
            using.set()
            release.wait(5)
            order.append("work done")

    def reload():
        order.append("reload")
        reloading.set()
        finish.wait(5)

    def late():
        with gate.using():
            order.append("late work")

    threads = [threading.Thread(target=worker)]
    threads[0].start()
    assert using.wait(5)
    threads.append(threading.Thread(target=lambda: settle(reload, "reload", gate, budget=5)))
    threads[1].start()
    assert not reloading.wait(0.1)
    release.set()
    assert reloading.wait(5)
    threads.append(threading.Thread(target=late))
    threads[2].start()
    time.sleep(0.05)
    assert order == ["work done", "reload"]  # the Volume looks empty now: nobody may read it
    finish.set()
    for t in threads:
        t.join(5)
    assert order == ["work done", "reload", "late work"]


def test_long_file_work_delays_a_reload_but_never_holds_everybody_else_for_long(monkeypatch):
    monkeypatch.setattr(cloud_volume, "PATIENCE_SECONDS", 0.05)
    gate, stop = VolumeGate(), threading.Event()
    busy = threading.Event()

    def long_work():
        with gate.using():
            busy.set()
            stop.wait(5)

    t = threading.Thread(target=long_work)
    t.start()
    assert busy.wait(5)
    result = []
    s = threading.Thread(target=lambda: result.append(settle(lambda: None, "reload", gate, budget=5)))
    s.start()
    began = time.monotonic()
    for _ in range(20):
        with gate.using():
            time.sleep(0.005)
    assert time.monotonic() - began < 2
    assert result == []
    stop.set()
    s.join(5)
    t.join(5)
    assert result == [True]


def test_file_work_inside_file_work_never_waits_for_itself():
    gate = VolumeGate()
    with gate.using(), gate.using():
        with cloud_volume.released():
            assert settle(lambda: None, "reload", gate, budget=0.5)  # nobody uses the files during a transfer
        assert not settle(lambda: None, "reload", gate, budget=0.1)
    assert settle(lambda: None, "reload", gate, budget=0.5)


def test_settle_tries_again_and_gives_up_in_the_end(capsys):
    calls = []

    def flaky():
        calls.append(1)
        if len(calls) < 3:
            raise RuntimeError("there are open files preventing the operation")

    assert settle(flaky, "reload", budget=5) and len(calls) == 3
    assert not settle(lambda: 1 / 0, "commit", budget=0.05)
    assert "volume commit failed" in capsys.readouterr().err
    assert settle(None, "reload")


# ---- a step whose files cannot be handed over fails (and is refunded) ------------------------------------------------

@pytest.mark.parametrize("which", ["_commit", "_reload"])
def test_a_job_fails_when_the_volume_never_settles(modal, which):  # noqa: F811
    def broken():
        raise RuntimeError("volume busy")

    r = modal.runner(settle_seconds=0.05)
    setattr(r, which, broken)
    q = JobQueue(lambda j: None, runner=r)
    try:
        job = run_job(q, [("proxy", ["p"], 1.0)])
        assert job.state == "failed" and "try again" in job.error
        assert len(modal.spawns) == (0 if which == "_commit" else 1)  # nothing is paid for that cannot see its input
        assert modal.secrets == {}
    finally:
        q.shutdown()


def test_a_job_goes_on_when_the_volume_was_busy_for_a_moment(modal):  # noqa: F811
    left = {"_commit": 2, "_reload": 2}

    def busy(name):
        def call():
            if left[name]:
                left[name] -= 1
                raise RuntimeError("volume busy")
        return call

    r = modal.runner()
    r._commit, r._reload = busy("_commit"), busy("_reload")
    q = JobQueue(lambda j: None, runner=r)
    try:
        assert run_job(q, [("proxy", ["p"], 1.0)]).state == "done"
        assert left == {"_commit": 0, "_reload": 0}
    finally:
        q.shutdown()


@pytest.mark.parametrize("which", ["commit", "reload"])
def test_a_step_container_reports_a_volume_that_never_settles(which):
    ran = []

    def broken():
        raise RuntimeError("volume busy")

    out = execute_step("j1", "render", ["r"], {}, None, lines=Lines(), secrets={}, settle_seconds=0.05, **{which: broken},
                       run=lambda *a: (ran.append(1), (0, []))[1])
    assert out["code"] != 0 and "try again" in out["tail"][-1]
    assert ran == ([1] if which == "commit" else [])


# ---- the API's own file work -----------------------------------------------------------------------------------------

def test_requests_and_job_records_keep_off_the_volume_while_it_reloads(client, storage, cfg):  # noqa: F811
    """During a reload every file seems to be missing: a request that read "no projects" then could save just that."""
    pid = make_project(client, storage).json()["id"]
    seen = []

    def reload():
        t = threading.Thread(target=lambda: seen.append(client.get("/projects/recent", headers=A).json()))
        t.start()
        t.join(0.3)
        assert t.is_alive() and seen == []
        reload.waiting = t

    assert settle(reload, "reload", cfg.gate, budget=5)
    reload.waiting.join(5)
    assert [p["id"] for p in seen[0]] == [pid]


def test_a_slow_upload_of_a_request_body_does_not_hold_up_a_reload(client, cfg):  # noqa: F811
    """Anybody signed in can send a body one byte at a time: it must not keep every other user's jobs waiting."""
    import anyio
    app = client.app
    token = A["Authorization"].encode()

    async def go(method, path):
        asked, more = anyio.Event(), anyio.Event()
        parts = [b'{"base_rev": 1, ', b'"bundle": {}}']
        status = []

        async def receive():
            if len(parts) == 2:
                return {"type": "http.request", "body": parts.pop(0), "more_body": True}
            asked.set()
            await more.wait()
            return {"type": "http.request", "body": parts.pop(0) if parts else b"", "more_body": False}

        async def send(m):
            if m["type"] == "http.response.start":
                status.append(m["status"])

        scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method, "path": path,
                 "raw_path": path.encode(), "root_path": "", "scheme": "http", "query_string": b"", "app": app,
                 "headers": [(b"authorization", token), (b"content-type", b"application/json")],
                 "client": ("127.0.0.1", 1), "server": ("127.0.0.1", 80), "state": {}}
        async with anyio.create_task_group() as tg:
            tg.start_soon(app, scope, receive, send)
            with anyio.fail_after(10):
                await asked.wait()
                ok = await anyio.to_thread.run_sync(lambda: settle(lambda: None, "reload", cfg.gate, budget=0.5))
            more.set()
        return ok, status

    for method, path in (("PUT", "/sync/projects/nope"), ("POST", "/stories")):
        ok, status = anyio.run(go, method, path)
        assert ok, path
        assert status and status[0] < 500


def test_in_process_steps_and_job_files_take_the_gate(tmp_path):
    from studio_projects import use_home
    gate, seen = VolumeGate(), []
    q = JobQueue(lambda j: None, persist=True, guard=gate.using)
    try:
        with use_home(tmp_path / "u1"):
            job = q.submit("p1", "export", [("publish", lambda: seen.append(gate.in_use), 1.0)])
            assert wait_for(lambda: q.get(job.id).state == "done")
        assert seen == [1]
    finally:
        q.shutdown()  # joins the worker, which was still writing the job's file
    assert gate.in_use == 0


# ---- media ------------------------------------------------------------------------------------------------------

@pytest.fixture
def film(client, storage, cfg):  # noqa: F811
    p = make_project(client, storage).json()
    source = next((home_of(cfg) / "work").glob("*/source.mp4"))
    data = bytes(range(256)) * 1024 * 10  # 2.5 MB: three pieces
    source.write_bytes(data)
    return f"/projects/{p['id']}/media", source, data


def test_media_is_sent_whole_and_in_ranges(client, film):  # noqa: F811
    url, _source, data = film
    r = client.get(url, headers=A)
    assert r.status_code == 200 and r.content == data
    assert r.headers["content-type"] == "video/mp4" and r.headers["accept-ranges"] == "bytes"
    assert r.headers["content-length"] == str(len(data)) and r.headers["cache-control"] == "no-store"
    n = len(data)
    for given, start, end in (("bytes=0-", 0, n - 1), ("bytes=100-199", 100, 199), ("bytes=-50", n - 50, n - 1),
                              (f"bytes={n - 5}-{n + 100}", n - 5, n - 1), (f"bytes=-{n * 2}", 0, n - 1)):
        r = client.get(url, headers={**A, "Range": given})
        assert r.status_code == 206, given
        assert r.headers["content-range"] == f"bytes {start}-{end}/{n}"
        assert r.headers["content-length"] == str(end - start + 1) and r.content == data[start:end + 1]
    r = client.get(url, headers={**A, "Range": f"bytes={n}-"})
    assert r.status_code == 416 and r.headers["content-range"] == f"bytes */{n}"
    for odd in ("bytes=5-2", "bytes=x-y", "lines=1-2", "bytes=0-1,5-6", "bytes=-"):  # answered with all of it
        assert client.get(url, headers={**A, "Range": odd}).status_code == 200
    etag = client.get(url, headers=A).headers["etag"]
    assert client.get(url, headers={**A, "Range": "bytes=0-9", "If-Range": etag}).status_code == 206
    assert client.get(url, headers={**A, "Range": "bytes=0-9", "If-Range": '"old"'}).status_code == 200


def test_media_holds_no_file_open_between_two_pieces(client, film, cfg, monkeypatch):  # noqa: F811
    """A player may keep a response open for minutes; a Volume with an open file cannot be reloaded."""
    import anyio
    url, source, data = film
    app, opened = client.app, []
    real = io.open

    def tracking(file, *a, **k):
        f = real(file, *a, **k)
        if isinstance(file, (str, Path)) and Path(file) == source:
            opened.append(f)
        return f

    monkeypatch.setattr(io, "open", tracking)
    monkeypatch.setattr(builtins, "open", tracking)
    got = []

    async def go():
        async def receive():
            await anyio.sleep_forever()

        async def send(m):
            if m["type"] == "http.response.body" and m.get("body"):
                got.append(m["body"])
                with anyio.fail_after(5):  # this player takes no more until the file is closed (one piece is read ahead)
                    while not all(f.closed for f in opened) or cfg.gate.in_use:
                        await anyio.sleep(0.001)

        async def open_file(*a, **k):
            raise AssertionError("anyio.open_file keeps the file open for the whole response")

        monkeypatch.setattr(anyio, "open_file", open_file)
        scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "GET", "path": url,
                 "raw_path": url.encode(), "root_path": "", "scheme": "http", "query_string": b"", "app": app,
                 "headers": [(b"authorization", A["Authorization"].encode())],
                 "client": ("127.0.0.1", 1), "server": ("127.0.0.1", 80), "state": {}}
        with anyio.fail_after(10):
            await app(scope, receive, send)

    anyio.run(go)
    assert b"".join(got) == data and len(got) == 3 and len(opened) == 3


def test_the_desktop_still_serves_media_as_before(tmp_path):
    import studio_server
    f = tmp_path / "a.mp4"
    f.write_bytes(b"x" * 10)
    assert type(studio_server._media_response(f)).__name__ == "FileResponse"


# ---- transfers ------------------------------------------------------------------------------------------------------

def test_a_transfer_never_keeps_a_file_of_the_volume_open(tmp_path):
    from cloud_storage import R2Storage
    gate = VolumeGate()
    r = R2Storage.__new__(R2Storage)
    r.bucket = "bkt"
    seen = []

    class Client:
        def download_file(self, bucket, key, dest):
            seen.append((Path(dest), gate.in_use))
            Path(dest).write_bytes(b"film")

        def upload_file(self, src, bucket, key, ExtraArgs):
            seen.append((Path(src), gate.in_use))
            assert Path(src).read_bytes() == b"film" and ExtraArgs == {"ContentType": "video/mp4"}

    r._client = Client()
    volume = tmp_path / "volume"
    with gate.using():
        r.download("k", volume / "new" / "film.mp4")
        assert (volume / "new" / "film.mp4").read_bytes() == b"film"
        r.upload(volume / "new" / "film.mp4", "k2", "video/mp4")
        assert gate.in_use == 1
    for used, in_use in seen:
        assert volume not in used.parents and not used.exists() and in_use == 0  # local disk, removed afterwards
    assert len(seen) == 2
