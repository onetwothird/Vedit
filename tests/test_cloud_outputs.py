"""Cloud exports, stories, batches, zips and the brand kit: published to R2, charged, scoped to the caller."""
import json
import threading
import time
from pathlib import Path

import pytest

pytest.importorskip("fastapi", reason="needs the studio extra")
jwt = pytest.importorskip("jwt", reason="needs the cloud extra")
from fastapi.testclient import TestClient  # noqa: E402

import cloud_outputs  # noqa: E402
import cloud_storage as cs  # noqa: E402
import studio_server  # noqa: E402
from cloud_config import CloudConfig  # noqa: E402
from cloud_usage import MemoryUsage  # noqa: E402
from common import load_json, save_json, workdir_for  # noqa: E402
from studio_projects import ProjectClip, USER_HOME, load_project, save_project, use_home  # noqa: E402
from studio_server import create_app  # noqa: E402
from test_cloud_auth import SECRET, UID_A, UID_B, auth, make_token  # noqa: E402
from test_cloud_projects import fake_probe, home_of, make_project, upload, used  # noqa: E402
from test_cloud_projects import wait_state as _wait_state  # noqa: E402

A = auth(make_token(UID_A))
B = auth(make_token(UID_B))
BUSY = "Vedit is busy, try again later"
DAY = "expires=86400"
TTS_KEY = "sk-" + "fake" + "-" + "tts7" * 4  # never a real key; built from pieces


class Runner:
    """Fakes every step: renders write their output file, analyses write empty highlights."""

    def __init__(self):
        self.code = 0
        self.fail_stage = None
        self.block = False
        self.no_thumb = False
        self.calls, self.homes = [], []
        self.gates: dict[str, threading.Event] = {}

    def run(self, job_id, stage, argv, env, on_line, cancelled):
        self.calls.append((job_id, stage, argv, env))
        self.homes.append(USER_HOME.get())
        if self.block:
            self.gates.setdefault(job_id, threading.Event()).wait(5)
        if self.code or stage == self.fail_stage:
            return 1, ["boom"]
        script = Path(argv[1]).name
        if script == "render.py":
            out = Path(load_json(argv[2])["output"]["path"])
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(b"mp4:" + out.name.encode())
            out.with_suffix(".srt").write_text("1\n", encoding="utf-8")
            if load_json(argv[2]).get("chapters"):
                out.with_suffix(".chapters.txt").write_text("0:00 Intro\n", encoding="utf-8")
        elif script == "thumb_frame.py" and not self.no_thumb:
            Path(argv[3]).write_bytes(b"jpg")
        elif script == "story.py" and argv[2] == "build":
            out = Path(load_json(argv[3])["output"]["path"])
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(b"story")
        elif stage == "highlights":
            src = Path(argv[2])
            (src.parent / (src.stem + ".edit") / "highlights.json").write_text(
                json.dumps({"highlights": [], "reason": "none"}), encoding="utf-8")
        return 0, []

    def cancel(self, job_id):
        self.gates.setdefault(job_id, threading.Event()).set()

    def release_all(self):
        for ev in self.gates.values():
            ev.set()


class SpyUsage(MemoryUsage):
    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.refunds = []

    def refund(self, job_id):
        self.refunds.append(job_id)
        super().refund(job_id)


def wait_state(client, job_id, headers=A):
    """The job once the server has finished handling it (its result is set after the queue says it is done)."""
    _wait_state(client, job_id, headers)
    return client.get(f"/jobs/{job_id}", headers=headers).json()


def fake_seconds(edl_path):
    return float(sum(c["out"] - c["in"] for c in load_json(edl_path)["clips"]))


@pytest.fixture(autouse=True)
def _fakes(monkeypatch):
    monkeypatch.setattr(studio_server, "cached_probe", fake_probe)
    monkeypatch.setattr(studio_server, "export_seconds", fake_seconds, raising=False)


@pytest.fixture
def storage():
    return cs.MemoryStorage()


@pytest.fixture
def usage():
    return SpyUsage(default_limit=3600)


@pytest.fixture
def runner():
    return Runner()


@pytest.fixture
def cfg(tmp_path, storage, usage, runner):
    return CloudConfig(data_root=tmp_path / "data", origins=("https://web.example.test",),
                       supabase_url="https://x.supabase.test", jwt_secret=SECRET, storage=storage, usage=usage,
                       runner_factory=lambda: runner)


@pytest.fixture
def client(cfg, runner):
    with TestClient(create_app("desktop-token", cloud=cfg)) as c:
        yield c
        runner.release_all()


def add_clip(cfg, pid, hid="h01", seconds=30, title="Best bit", extra=None, uid=UID_A):
    with use_home(home_of(cfg, uid)):
        p = load_project(pid)
        wd = workdir_for(p.source)
        edl = {"sources": {"main": {"path": p.source}}, "clips": [{"src": "main", "in": 0, "out": seconds}],
               "output": {"aspect": "9:16"}, **(extra or {})}
        save_json(edl, wd / f"clip-{hid}.edl.json")
        p.clips.append(ProjectClip(highlight={"id": hid, "start": 0, "end": seconds, "title": title}, kept=True,
                                   edl_file=f"clip-{hid}.edl.json"))
        save_project(p)


def project_with_clips(client, storage, cfg, headers=A, uid=UID_A):
    pid = make_project(client, storage, headers=headers).json()["id"]
    add_clip(cfg, pid, "h01", 30, "Best bit", uid=uid)
    add_clip(cfg, pid, "h02", 20, "Wait... what", uid=uid)
    return pid


def asset(client, storage, data, name, kind, ctype, headers=A):
    key = upload(client, storage, data, headers, name=name, kind=kind, ctype=ctype)
    r = client.post("/assets", headers=headers, json={"upload_key": key})
    assert r.status_code == 200, r.text
    return "asset:" + r.json()["asset_id"]


def image(client, storage, headers=A):
    return asset(client, storage, b"png", "p.png", "image", "image/png", headers)


def export(client, pid, headers=A, **kw):
    return client.post(f"/projects/{pid}/export", headers=headers,
                       json={"clips": ["h01", "h02"], "formats": ["9:16"], **kw})


# ---- exports ---------------------------------------------------------------------------------------------------

# the contract with the website's Export screen: one job with several clips, or one job per clip, two at a time

def three_clips(client, storage, cfg):
    pid = make_project(client, storage).json()["id"]
    for n, (hid, seconds) in enumerate((("h01", 30), ("h02", 20), ("h03", 10)), 1):
        add_clip(cfg, pid, hid, seconds, f"Clip {n}")
    return pid


def exports_folder(cfg, pid):
    with use_home(home_of(cfg)):
        return Path(load_project(pid).source).parent / "exports"


def test_one_job_with_several_clips(client, storage, usage, cfg, runner):
    pid = three_clips(client, storage, cfg)
    runner.block = True
    with client.websocket_connect(f"/events?token={make_token(UID_A)}") as ws:
        job = export(client, pid, clips=["h01", "h02", "h03"], thumbnail=True).json()
        assert used(usage) == 30 + 20 + 10  # the sum, charged at once
        other = make_project(client, storage).json()["id"]
        assert client.post(f"/projects/{other}/analyze", headers=A, json={}).status_code == 200  # it is one job of the two
        assert export(client, pid, clips=["h01"]).status_code == 409
        runner.release_all()
        seen = []
        while True:
            msg = ws.receive_json()
            if msg["type"] == "job" and msg["job"]["id"] == job["id"]:
                seen.append(msg["job"])
                if msg["job"]["state"] == "done":
                    break
    stages = list(dict.fromkeys(j["stage"] for j in seen if j["stage"]))
    assert set(stages) <= {"render 1/3", "thumb 1/3", "render 2/3", "thumb 2/3", "render 3/3", "thumb 3/3", "publish"}
    assert stages[-1] == "publish" and [j["pct"] for j in seen] == sorted(j["pct"] for j in seen)
    result = seen[-1]["result"]
    assert [(r["stage"], r["hid"], r["aspect"], Path(r["path"]).name) for r in result["renders"]] == [
        ("render 1/3", "h01", "9:16", "01 Clip 1.mp4"), ("render 2/3", "h02", "9:16", "02 Clip 2.mp4"),
        ("render 3/3", "h03", "9:16", "03 Clip 3.mp4")]
    assert [f["name"] for f in result["files"]] == [
        f"0{n} Clip {n}{end}" for n in (1, 2, 3) for end in (".mp4", ".srt", ".jpg")]
    assert all(DAY in f["url"] for f in result["files"])
    assert "warnings" not in result and "failed" not in result  # every thumbnail is there, published and removed here


def test_a_missing_thumbnail_is_told_in_the_cloud_too(client, storage, cfg, runner):
    pid = three_clips(client, storage, cfg)
    runner.no_thumb = True
    job = wait_state(client, export(client, pid, clips=["h02"], thumbnail=True).json()["id"])
    assert job["result"]["warnings"] == [{"hid": "h02", "aspect": "9:16", "kind": "thumbnail"}]


def test_one_bad_clip_fails_its_whole_job_and_costs_nothing(client, storage, usage, cfg, runner):
    pid = three_clips(client, storage, cfg)
    runner.fail_stage = "render 2/3"
    job = wait_state(client, export(client, pid, clips=["h01", "h02", "h03"]).json()["id"])
    assert job["state"] == "failed" and job["result"]["failed"] == {"hid": "h02", "aspect": "9:16"}
    assert job["result"]["files"] == [] and [r["hid"] for r in job["result"]["renders"]] == ["h01", "h02", "h03"]
    assert used(usage) == 0
    assert not any(k.startswith("exports/") for k in storage.objects)
    assert list(exports_folder(cfg, pid).glob("*")) == []  # the finished first clip is not left behind, uncounted for
    # an edit the website may not render is refused before anything starts, whichever clip it is
    add_clip(cfg, pid, "h04", 10, "Bad", extra={"color": {"brightness": "x"}})
    r = export(client, pid, clips=["h01", "h04"])
    assert r.status_code == 400 and used(usage) == 0


def test_a_failed_export_leaves_the_files_of_a_running_one_alone(client, storage, cfg, runner):
    """The same clip sent twice (two tabs): both jobs write the same names into the project's exports folder."""
    pid = three_clips(client, storage, cfg)
    runner.block = True
    good = export(client, pid, clips=["h01"]).json()
    bad = export(client, pid, clips=["h01", "h02"]).json()
    rendered = exports_folder(cfg, pid) / "01 Clip 1.mp4"
    for _ in range(500):  # the good one is held in its render: this is what it has written so far
        if len(runner.gates) == 2:
            break
        time.sleep(0.01)
    rendered.parent.mkdir(exist_ok=True)
    rendered.write_bytes(b"half")
    assert client.post(f"/jobs/{bad['id']}/cancel", headers=A).status_code == 200
    assert wait_state(client, bad["id"])["state"] == "cancelled"
    assert rendered.is_file()
    runner.release_all()
    assert wait_state(client, good["id"])["state"] == "done"


def test_one_job_per_clip_two_at_a_time(client, storage, usage, cfg, runner):
    pid = three_clips(client, storage, cfg)
    runner.block = True

    def send(hid, number):
        return export(client, pid, clips=[hid], first_number=number)

    one, two = send("h01", 1).json(), send("h02", 2).json()
    assert used(usage) == 30 + 20
    r = send("h03", 3)
    assert r.status_code == 409 and "jobs running" in r.json()["detail"] and used(usage) == 50
    runner.gates.setdefault(one["id"], threading.Event()).set()
    first = wait_state(client, one["id"])
    three = send("h03", 3)  # the moment the page hears of the first one's end there is room
    assert three.status_code == 200 and used(usage) == 60
    runner.release_all()
    runner.block = False
    done = [first, wait_state(client, two["id"]), wait_state(client, three.json()["id"])]
    assert [j["state"] for j in done] == ["done"] * 3
    names = [[f["name"] for f in j["result"]["files"]] for j in done]
    assert names == [[f"0{n} Clip {n}.mp4", f"0{n} Clip {n}.srt"] for n in (1, 2, 3)]
    assert len(client.get(f"/projects/{pid}/exports", headers=A).json()) == 6


def test_chapters_are_published_as_text(client, storage, cfg):
    pid = make_project(client, storage).json()["id"]
    add_clip(cfg, pid, "h01", 30, "Best bit", extra={"chapters": [{"at": 0, "title": "Intro"}]})
    job = wait_state(client, export(client, pid, clips=["h01"]).json()["id"])
    assert "01 Best bit.chapters.txt" in [f["name"] for f in job["result"]["files"]]
    key = cs.export_key(UID_A, pid, "01 Best bit.chapters.txt")
    assert storage.objects[key].strip() == b"0:00 Intro"
    assert storage.content_types[key] == "text/plain; charset=utf-8"


def test_the_pieces_of_an_export_go_once_the_project_has_no_other_one_running(client, storage, usage, cfg, runner):
    """.render_cache holds every clip again; two exports of one project may run side by side and share it."""
    pid = project_with_clips(client, storage, cfg)
    with use_home(home_of(cfg)):
        cache = workdir_for(load_project(pid).source) / ".render_cache"
    cache.mkdir()
    (cache / "seg0.mp4").write_bytes(b"x")
    runner.block = True

    def release(job_id):
        runner.gates.setdefault(job_id, threading.Event()).set()

    one = export(client, pid, clips=["h01"]).json()["id"]
    two = export(client, pid, clips=["h02"]).json()["id"]
    release(one)
    assert wait_state(client, one)["state"] == "done"
    assert cache.exists()  # the other export is still using it
    release(two)
    assert wait_state(client, two)["state"] == "done"
    assert not cache.exists()


def test_export_publishes_24h_links_and_charges_output_duration(client, storage, usage, cfg, runner):
    pid = project_with_clips(client, storage, cfg)
    r = export(client, pid, formats=["9:16", "1:1"])
    assert r.status_code == 200, r.text
    assert used(usage) == 2 * (30 + 20)  # every rendered file's output duration, charged at submit
    job = wait_state(client, r.json()["id"])
    assert job["state"] == "done", job
    files = job["result"]["files"]
    names = sorted(f["name"] for f in files)
    assert "01 Best bit.mp4" in names and "02 Wait. what.mp4" in names  # no '..' in an R2 key
    assert "01 Best bit.srt" in names and len(names) == 8
    for f in files:
        assert DAY in f["url"]
        key = cs.export_key(UID_A, pid, f["name"])
        assert f["url"].startswith(f"mem://get/{key}") and key in storage.objects
    assert set(runner.homes) == {home_of(cfg)}
    # the rendered copies on the volume are gone once uploaded (R2 is the download)
    assert not list((home_of(cfg) / "work").rglob("*.mp4.part")) and not list((home_of(cfg) / "work").rglob("01 *"))
    listed = client.get(f"/projects/{pid}/exports", headers=A)
    assert listed.status_code == 200
    assert sorted(f["name"] for f in listed.json()) == names
    assert all(DAY in f["url"] for f in listed.json())
    assert client.get(f"/projects/{pid}/exports", headers=B).status_code == 404


def test_export_ignores_out_dir(client, storage, cfg, tmp_path):
    pid = project_with_clips(client, storage, cfg)
    target = tmp_path / "elsewhere"
    job = wait_state(client, export(client, pid, out_dir=str(target)).json()["id"])
    assert job["state"] == "done"
    assert not target.exists()


def test_export_publish_failure_fails_and_refunds(client, storage, usage, cfg, monkeypatch):
    pid = project_with_clips(client, storage, cfg)

    def broken(src, key, content_type):
        raise OSError("r2 down")

    monkeypatch.setattr(storage, "upload", broken)
    job = wait_state(client, export(client, pid).json()["id"])
    assert job["state"] == "failed" and "r2 down" in job["error"]
    assert used(usage) == 0


def test_export_render_failure_refunds(client, storage, usage, cfg, runner):
    pid = project_with_clips(client, storage, cfg)
    runner.code = 1
    job = wait_state(client, export(client, pid).json()["id"])
    assert job["state"] == "failed" and used(usage) == 0
    assert not any(k.startswith("exports/") for k in storage.objects)


def test_export_guards(client, storage, usage, cfg, runner):
    p1 = project_with_clips(client, storage, cfg)
    p2 = project_with_clips(client, storage, cfg)
    runner.block = True
    assert export(client, p1).status_code == 200
    assert export(client, p2).status_code == 200
    r = export(client, p1)
    assert r.status_code == 409
    assert used(usage) == 100
    runner.release_all()


def test_export_paused_and_over_limit(client, storage, cfg):
    pid = project_with_clips(client, storage, cfg)
    cfg.paused = True
    r = export(client, pid)
    assert r.status_code == 503 and r.json()["detail"] == BUSY
    cfg.paused = False
    cfg.usage = MemoryUsage(default_limit=40)
    r = export(client, pid)
    assert r.status_code == 400 and r.json()["detail"] == "You have 0 min left this month"
    assert not list(workdir_for(load_project_as(cfg, pid).source).glob("export-*"))  # plan files cleaned up


def load_project_as(cfg, pid, uid=UID_A):
    with use_home(home_of(cfg, uid)):
        return load_project(pid)


def test_export_of_an_edit_pointing_outside_the_home_is_400(client, storage, cfg, tmp_path, runner):
    secret = tmp_path / "secret.png"
    secret.write_bytes(b"x")
    pid = make_project(client, storage).json()["id"]
    add_clip(cfg, pid, extra={"overlays": [{"type": "image", "path": str(secret)}]})
    r = client.post(f"/projects/{pid}/export", headers=A, json={"clips": ["h01"]})
    assert r.status_code == 400
    assert runner.calls == []


def test_export_other_users_project_is_404(client, storage, cfg):
    pid = project_with_clips(client, storage, cfg)
    assert export(client, pid, headers=B).status_code == 404


def test_never_charged_failed_job_makes_no_usage_call(client, storage, usage, cfg):
    bid = make_batch(client, storage, cfg, n=1, export=False)
    wait_batch(client, bid)
    job = client.post(f"/batches/{bid}/zip", headers=A).json()  # nothing exported: the zip job fails
    assert wait_state(client, job["id"])["state"] == "failed"
    assert job["id"] not in usage.refunds


# ---- stories ---------------------------------------------------------------------------------------------------

def new_story(client, headers=A):
    return client.post("/stories", headers=headers, json={"title": "Trip"}).json()["id"]


def test_story_with_a_plain_path_is_400(client, storage, tmp_path):
    f = tmp_path / "a.png"
    f.write_bytes(b"png")
    sid = new_story(client)
    r = client.put(f"/stories/{sid}", headers=A, json={"scenes": [{"media": str(f)}]})
    assert r.status_code == 400
    r = client.put(f"/stories/{sid}", headers=A, json={"music": str(f.with_suffix(".mp3"))})
    assert r.status_code == 400


def test_story_with_another_users_asset_is_400(client, storage):
    theirs = image(client, storage, headers=B)
    sid = new_story(client)
    assert client.put(f"/stories/{sid}", headers=A, json={"scenes": [{"media": theirs}]}).status_code == 400
    assert client.put(f"/stories/{sid}", headers=A, json={"scenes": [{"media": "asset:a000000000000"}]}).status_code == 400
    mine = image(client, storage)
    r = client.put(f"/stories/{sid}", headers=A, json={"scenes": [{"media": mine, "text": "Hello there"}]})
    assert r.status_code == 200, r.text
    assert r.json()["scenes"][0]["media"] == mine and r.json()["scenes"][0]["kind"] == "image"


def test_story_over_200_assets_is_400(client, storage):
    mine = image(client, storage)
    sid = new_story(client)
    r = client.put(f"/stories/{sid}", headers=A, json={"scenes": [{"media": mine}] * 201})
    assert r.status_code == 400 and "200" in r.json()["detail"]


def test_story_piper_voice_is_400(client):
    sid = new_story(client)
    r = client.put(f"/stories/{sid}", headers=A, json={"voice": "piper"})
    assert r.status_code == 400


def test_a_long_story_without_spaces_is_over_3_minutes_too(client, storage):
    sid = new_story(client)
    scenes = [{"media": image(client, storage), "text": "今日は東京に行きます。" * 90}]  # 990 characters
    assert client.put(f"/stories/{sid}", headers=A, json={"scenes": scenes}).status_code == 200
    r = client.post(f"/stories/{sid}/build", headers=A, json={})
    assert r.status_code == 400 and r.json()["detail"] == "Stories can be up to 3 minutes"


def test_story_over_3_minutes_is_400(client, storage, usage, runner):
    clip = asset(client, storage, b"video:200", "talk.mp4", "video", "video/mp4")
    sid = new_story(client)
    assert client.put(f"/stories/{sid}", headers=A,
                      json={"scenes": [{"media": clip, "keep_audio": True}]}).status_code == 200
    r = client.post(f"/stories/{sid}/build", headers=A, json={})
    assert r.status_code == 400 and r.json()["detail"] == "Stories can be up to 3 minutes"
    assert used(usage) == 0 and runner.calls == []


def test_story_doc_with_plain_path_on_disk_is_400_at_build(client, storage, cfg, tmp_path, runner):
    f = tmp_path / "a.png"
    f.write_bytes(b"png")
    sid = new_story(client)
    path = home_of(cfg) / "stories" / sid / "story.doc.json"
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["scenes"] = [{"media": str(f), "kind": "image", "text": "", "motion": "auto", "keep_audio": False}]
    path.write_text(json.dumps(doc), encoding="utf-8")
    r = client.post(f"/stories/{sid}/build", headers=A, json={})
    assert r.status_code == 400 and runner.calls == []
    assert client.get(f"/stories/{sid}/file", headers=A, params={"path": str(f)}).status_code in (400, 404)


def test_story_build_charges_publishes_and_never_stores_the_key(client, storage, usage, cfg, runner):
    clip = asset(client, storage, b"video:40", "talk.mp4", "video", "video/mp4")
    pic = image(client, storage)
    sid = new_story(client)
    r = client.put(f"/stories/{sid}", headers=A, json={"scenes": [
        {"media": clip, "keep_audio": True}, {"media": pic, "text": " ".join(["word"] * 25)}]})
    assert r.status_code == 200, r.text
    r = client.post(f"/stories/{sid}/build", headers=A,
                    json={"out_dir": "/tmp/nope", "tts": {"provider": "openai", "api_key": TTS_KEY}})
    assert r.status_code == 200, r.text
    assert used(usage) == pytest.approx(40 + 10)  # the clip's length + 25 words at 150 a minute
    job = wait_state(client, r.json()["id"])
    assert job["state"] == "done", job
    (f,) = job["result"]["files"]
    assert f["name"] == "Trip.mp4" and DAY in f["url"]
    assert storage.objects[cs.export_key(UID_A, sid, "Trip.mp4")] == b"story"
    # the story file story.py reads holds volume paths of this user's assets, never a ref or a foreign path
    story = load_json(home_of(cfg) / "stories" / sid / "story.json")
    media = [s.get("video") or s.get("image") for s in story["scenes"]]
    assert all(Path(m).parent == home_of(cfg) / "assets" for m in media)
    # the visitor's key reached the steps' in-memory env only
    assert all(env.get("OPENAI_API_KEY") == TTS_KEY for _id, _st, _argv, env in runner.calls)
    assert all(TTS_KEY not in " ".join(argv) for _id, _st, argv, _env in runner.calls)
    for p in cfg.data_root.rglob("*"):
        if p.is_file():
            assert TTS_KEY.encode() not in p.read_bytes(), p
    doc = client.get(f"/stories/{sid}", headers=A).json()
    assert "/" not in (doc["output"] or "") and "\\" not in (doc["output"] or "")


def test_story_exports_reissue_links(client, storage):
    pic = image(client, storage)
    sid = new_story(client)
    client.put(f"/stories/{sid}", headers=A, json={"scenes": [{"media": pic}]})
    assert wait_state(client, client.post(f"/stories/{sid}/build", headers=A, json={}).json()["id"])["state"] == "done"
    r = client.get(f"/stories/{sid}/exports", headers=A)
    assert r.status_code == 200
    (f,) = r.json()
    assert f["name"] == "Trip.mp4" and DAY in f["url"]
    assert f["url"].startswith("mem://get/" + cs.export_key(UID_A, sid, "Trip.mp4"))
    assert client.get(f"/stories/{sid}/exports", headers=B).status_code == 404
    assert client.get("/stories/s000000000000/exports", headers=A).status_code == 404


def test_story_failure_refunds(client, storage, usage, runner):
    pic = image(client, storage)
    sid = new_story(client)
    client.put(f"/stories/{sid}", headers=A, json={"scenes": [{"media": pic}]})
    runner.fail_stage = "render"
    job = wait_state(client, client.post(f"/stories/{sid}/build", headers=A, json={}).json()["id"])
    assert job["state"] == "failed" and used(usage) == 0


def test_story_file_serves_own_asset(client, storage):
    pic = image(client, storage)
    sid = new_story(client)
    client.put(f"/stories/{sid}", headers=A, json={"scenes": [{"media": pic}]})
    r = client.get(f"/stories/{sid}/file", headers=A, params={"path": pic})
    assert r.status_code == 200 and r.content == b"png"


# ---- batches ---------------------------------------------------------------------------------------------------

def make_batch(client, storage, cfg, n=2, export=True, headers=A, data=b"video:600"):
    keys = [upload(client, storage, data, headers) for _ in range(n)]
    r = client.post("/batches", headers=headers, json={"upload_keys": keys, "language": "en", "platform": "tiktok",
                                                       "export": export})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def wait_batch(client, bid, headers=A):
    import time
    end = time.time() + 10
    while time.time() < end:
        client.app.state.engine.wait_idle()
        view = client.get(f"/batches/{bid}", headers=headers).json()
        if all(it["project"] and (it["project"].get("last_job") or {}).get("state") in ("done", "failed", "cancelled")
               for it in view["items"]) and not client.get("/jobs", headers=headers).json() and not view.get("running"):
            return view  # `running` ends last: an item's job is "done" a moment before the batch starts the next one
        time.sleep(0.02)
    raise AssertionError("batch did not finish")


def test_batch_with_sources_or_out_dir_is_400(client, storage, tmp_path):
    key = upload(client, storage)
    base = {"language": "en", "platform": "tiktok"}
    assert client.post("/batches", headers=A, json={**base, "sources": [str(tmp_path / "a.mp4")]}).status_code == 400
    r = client.post("/batches", headers=A, json={**base, "upload_keys": [key], "out_dir": str(tmp_path)})
    assert r.status_code == 400
    assert key in storage.objects


def test_batch_over_remaining_is_400_before_anything_starts(client, storage, cfg, runner):
    cfg.usage = usage = MemoryUsage(default_limit=1000)
    keys = [upload(client, storage, b"video:600") for _ in range(2)]
    r = client.post("/batches", headers=A, json={"upload_keys": keys, "language": "en", "platform": "tiktok"})
    assert r.status_code == 400
    assert r.json()["detail"] == "These videos are 20 min; you have 16 min left this month"
    assert storage.objects == {}
    assert list((home_of(cfg) / "uploads").glob("*")) == []
    assert not (home_of(cfg) / "work").exists() or list((home_of(cfg) / "work").iterdir()) == []
    assert runner.calls == [] and used(usage) == 0


def test_batch_with_another_users_key_is_404_and_consumes_nothing(client, storage, cfg):
    mine = upload(client, storage)
    theirs = upload(client, storage, headers=B)
    r = client.post("/batches", headers=A, json={"upload_keys": [mine, theirs], "language": "en",
                                                 "platform": "tiktok"})
    assert r.status_code == 404
    assert mine in storage.objects and theirs in storage.objects
    assert len(list((home_of(cfg) / "uploads").glob("*.json"))) == 1


def test_batch_runs_items_in_turn_charges_each_and_exports(client, storage, usage, cfg, runner, monkeypatch):
    # every analysed video gets one clip, so the batch has something to export
    real = studio_server.Engine._finish_analyze

    def with_clip(self, p):
        result = real(self, p)
        wd = workdir_for(p.source)
        save_json({"sources": {"main": {"path": p.source}}, "clips": [{"in": 0, "out": 15}], "output": {}},
                  wd / "clip-h01.edl.json")
        p.clips = [ProjectClip(highlight={"id": "h01", "start": 0, "end": 15, "title": "Hi"}, kept=True,
                               edl_file="clip-h01.edl.json")]
        return result

    monkeypatch.setattr(studio_server.Engine, "_finish_analyze", with_clip)
    bid = make_batch(client, storage, cfg, n=3)
    view = wait_batch(client, bid)
    assert storage.objects.keys() >= {cs.export_key(UID_A, it["project"]["id"], "01 Hi.mp4") for it in view["items"]}
    assert used(usage) == 3 * 600 + 3 * 15
    stages = [c[1] for c in runner.calls]
    assert stages.count("analyze") == 3 and stages.count("render 1/1") == 3
    assert all(it["export"] for it in view["items"])
    # the zip of everything exported
    assert client.post(f"/batches/{bid}/zip", headers=B).status_code == 404
    z = client.post(f"/batches/{bid}/zip", headers=A)
    assert z.status_code == 200, z.text
    job = wait_state(client, z.json()["id"])
    assert job["state"] == "done", job
    (f,) = job["result"]["files"]
    assert DAY in f["url"] and cs.zip_key(UID_A, bid) in storage.objects
    import io
    import zipfile
    names = zipfile.ZipFile(io.BytesIO(storage.objects[cs.zip_key(UID_A, bid)])).namelist()
    assert len(names) == 6 and sum(n.endswith(".mp4") for n in names) == 3


def test_batch_starts_and_frees_its_slot_when_removing_a_used_upload_fails(client, storage, cfg, runner,
                                                                          monkeypatch):
    real = storage.delete
    calls = []

    def flaky(key):
        calls.append(key)
        if len(calls) == 1:
            raise OSError("r2 blip")
        real(key)

    monkeypatch.setattr(storage, "delete", flaky)
    keys = [upload(client, storage) for _ in range(2)]
    r = client.post("/batches", headers=A, json={"upload_keys": keys, "language": "en", "platform": "tiktok",
                                                 "export": False})
    assert r.status_code == 200, r.text
    bid = r.json()["id"]
    view = wait_batch(client, bid)
    assert all(it["project"]["last_job"]["state"] == "done" for it in view["items"])
    assert client.app.state.engine.batch_runs == {}  # the slot is free again
    assert [c[1] for c in runner.calls].count("analyze") == 2


def test_batch_counts_as_one_job(client, storage, cfg, runner):
    runner.block = True
    bid = make_batch(client, storage, cfg, n=3, export=False)
    pid = make_project(client, storage).json()["id"]
    assert client.post(f"/projects/{pid}/analyze", headers=A, json={}).status_code == 200  # batch + 1 = 2
    pid2 = make_project(client, storage).json()["id"]
    assert client.post(f"/projects/{pid2}/analyze", headers=A, json={}).status_code == 409
    assert client.get(f"/batches/{bid}", headers=B).status_code == 404
    runner.release_all()


# ---- brand kit -------------------------------------------------------------------------------------------------

def test_brand_with_another_users_asset_is_400_and_nothing_stored(client, storage, cfg):
    theirs = image(client, storage, headers=B)
    r = client.put("/brand", headers=A, json={"logo": theirs})
    assert r.status_code == 400
    assert not (home_of(cfg) / "brand.json").exists()
    r = client.put("/brand", headers=A, json={"logo": "C:/Windows/win.ini"})
    assert r.status_code == 400
    lut = asset(client, storage, b"LUT", "look.cube", "lut", "application/octet-stream")
    asset(client, storage, b"ttf", "f.ttf", "font", "font/ttf")
    r = client.put("/brand", headers=A, json={"logo": theirs, "lut": lut})
    assert r.status_code == 400 and not (home_of(cfg) / "brand.json").exists()
    r = client.put("/brand", headers=A, json={"fonts": {"ExtraBold": "/etc/passwd"}})
    assert r.status_code == 400 and not (home_of(cfg) / "brand.json").exists()


def test_a_brand_font_is_one_an_export_accepts(client, cfg):
    r = client.put("/brand", headers=A, json={"font": "Anton, sans-serif"})
    assert r.status_code == 200 and r.json()["font"] == "Anton"
    r = client.put("/brand", headers=A, json={"font": "Arial (Bold)"})
    assert r.status_code == 400 and "one font name" in r.json()["detail"]
    assert json.loads((home_of(cfg) / "brand.json").read_text(encoding="utf-8"))["font"] == "Anton"


def test_a_colour_look_must_be_a_cube_file(tmp_path, monkeypatch):
    monkeypatch.setattr(cloud_outputs, "_home", lambda: tmp_path)
    for name in ("a.cube", "a.txt"):
        (tmp_path / name).write_text("x")
    edl = {"color": {"lut": "a.cube"}}
    cloud_outputs.check_inside_home(edl, tmp_path)
    assert edl["color"]["lut"] == str(tmp_path / "a.cube")
    with pytest.raises(ValueError, match=".cube"):
        cloud_outputs.check_inside_home({"color": {"lut": "a.txt"}}, tmp_path)


def test_brand_holds_refs_resolved_when_edits_are_built(client, storage, cfg):
    logo = image(client, storage)
    lut = asset(client, storage, b"LUT", "look.cube", "lut", "application/octet-stream")
    font = asset(client, storage, b"ttf", "f.ttf", "font", "font/ttf")
    r = client.put("/brand", headers=A, json={"logo": logo, "lut": lut, "fonts": {"ExtraBold": font},
                                              "caption_color": "#FFD400"})
    assert r.status_code == 200, r.text
    assert r.json()["logo"] == logo and r.json()["lut"] == lut
    saved = json.loads((home_of(cfg) / "brand.json").read_text(encoding="utf-8"))
    assert saved["logo"] == logo  # refs, never paths
    engine = client.app.state.engine
    with use_home(home_of(cfg)):
        f = engine._brand_file()
        b = json.loads(Path(f).read_text(encoding="utf-8"))
    assert Path(b["logo"]).parent == home_of(cfg) / "assets"
    assert Path(b["lut"]).suffix == ".cube" and Path(b["fonts"]["ExtraBold"]).suffix == ".ttf"
    assert client.get("/brand", headers=B).json()["logo"] == ""


# ---- b-roll from the library -----------------------------------------------------------------------------------

def broll_clip(client, storage, cfg):
    """A project whose clip plays 0-10 s, where the speaker says "the beach" at 1.4 s."""
    pid = make_project(client, storage).json()["id"]
    add_clip(cfg, pid, "h01", 10, extra={"clips": [{"in": 0, "out": 10}]})
    with use_home(home_of(cfg)):
        wd = workdir_for(load_project(pid).source)
    words = [{"text": "we", "start": 0.5, "end": 0.8}, {"text": "went", "start": 0.9, "end": 1.2},
             {"text": "the", "start": 1.25, "end": 1.35}, {"text": "beach", "start": 1.4, "end": 1.9},
             {"text": "today", "start": 2.0, "end": 2.5}]
    save_json({"words": words, "duration": 10}, wd / "transcript.main.json")
    return pid


def test_broll_suggests_from_the_callers_assets(client, storage, cfg):
    pid = broll_clip(client, storage, cfg)
    beach = asset(client, storage, b"jpg", "beach-sunset.jpg", "image", "image/jpeg")
    other = asset(client, storage, b"video:5", "city lights.mp4", "video", "video/mp4")
    r = client.post(f"/projects/{pid}/clips/h01/broll", headers=A, json={"folder": "", "assets": [beach, other]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["files"] == 2 and body["ai"] is None
    [s] = body["suggestions"]
    assert s["path"] == beach and s["name"] == "beach-sunset.jpg" and s["type"] == "image"
    assert s["t"] == 1.4 and s["word"] == "beach"
    # a file the clip already shows as b-roll is not suggested again
    with use_home(home_of(cfg)):
        wd = workdir_for(load_project(pid).source)
    edl = load_json(wd / "clip-h01.edl.json")
    edl["overlays"] = [{"type": "image", "path": beach, "at": {"src": "main", "t": 5}, "duration": 2}]
    save_json(edl, wd / "clip-h01.edl.json")
    r = client.post(f"/projects/{pid}/clips/h01/broll", headers=A, json={"folder": "", "assets": [beach]})
    assert r.json()["suggestions"] == []


def test_broll_refuses_paths_folders_and_foreign_assets(client, storage, cfg, tmp_path):
    pid = broll_clip(client, storage, cfg)
    pic = tmp_path / "beach.jpg"
    pic.write_bytes(b"jpg")
    url = f"/projects/{pid}/clips/h01/broll"
    theirs = asset(client, storage, b"jpg", "beach.jpg", "image", "image/jpeg", headers=B)
    for body in ({"folder": str(tmp_path), "assets": []}, {"folder": "", "assets": [str(pic)]},
                 {"folder": "", "assets": [theirs]}, {"folder": "", "assets": ["asset:nope"]},
                 {"folder": "", "assets": []}):
        r = client.post(url, headers=A, json=body)
        assert r.status_code == 400, (body, r.text)
    font = asset(client, storage, b"ttf", "beach.ttf", "font", "font/ttf")
    r = client.post(url, headers=A, json={"folder": "", "assets": [font]})
    assert r.status_code == 200 and r.json()["files"] == 0  # not a photo or a video: never suggested
    assert client.post(url, headers=B, json={"folder": "", "assets": [theirs]}).status_code == 404


def test_file_route_serves_only_the_callers_assets(client, storage, cfg, tmp_path):
    mine = asset(client, storage, b"jpg-bytes", "beach.jpg", "image", "image/jpeg")
    theirs = asset(client, storage, b"jpg", "b.jpg", "image", "image/jpeg", headers=B)
    token_a = make_token(UID_A)
    r = client.get("/file", params={"path": mine, "token": token_a})
    assert r.status_code == 200 and r.content == b"jpg-bytes"
    assert r.headers["content-type"] == "image/jpeg"
    assert client.get("/file", params={"path": theirs, "token": token_a}).status_code == 404
    assert client.get("/file", params={"path": "asset:a000000000000", "token": token_a}).status_code == 404
    pic = tmp_path / "x.jpg"
    pic.write_bytes(b"jpg")
    assert client.get("/file", params={"path": str(pic), "token": token_a}).status_code == 404
    assert client.get("/file", params={"path": mine}).status_code == 401
