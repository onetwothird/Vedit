"""Cloud: nothing an edit says can read a file, run a filter or cost less than it takes; assets work in renders."""
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip("fastapi", reason="needs the studio extra")
pytest.importorskip("jwt", reason="needs the cloud extra")
from fastapi.testclient import TestClient  # noqa: E402

import cloud_storage as cs  # noqa: E402
import common  # noqa: E402
import render  # noqa: E402
import studio_jobs  # noqa: E402
import studio_server  # noqa: E402
from cloud_config import CloudConfig  # noqa: E402
from common import ffprobe, load_json, save_json, workdir_for  # noqa: E402
from studio_projects import ProjectClip, load_project, save_project, use_home  # noqa: E402
from studio_server import create_app  # noqa: E402
from test_cloud_auth import SECRET, UID_A, UID_B  # noqa: E402
from test_cloud_outputs import A, B, Runner, SpyUsage, asset, new_story, wait_state  # noqa: E402
from test_cloud_projects import home_of, make_project, used  # noqa: E402

READ = "0[zz];movie=filename='/proc/self/environ'"


def ff(*args):
    subprocess.run([common.ffmpeg_bin("ffmpeg"), "-y", "-v", "error", *map(str, args)], check=True)


@pytest.fixture(scope="session")
def media(tmp_path_factory):
    """A 3 s video with sound, a 2 s one, a photo and a sound, as bytes."""
    d = tmp_path_factory.mktemp("media")
    ff("-f", "lavfi", "-i", "testsrc=s=320x240:r=25:d=3", "-f", "lavfi", "-i", "sine=d=3", "-pix_fmt", "yuv420p", d / "main.mp4")
    ff("-f", "lavfi", "-i", "color=red:s=160x120:r=25:d=2", "-f", "lavfi", "-i", "sine=f=900:d=2", "-pix_fmt", "yuv420p", d / "red.mp4")
    ff("-f", "lavfi", "-i", "color=blue:s=160x120:d=1", "-frames:v", "1", d / "blue.png")
    ff("-f", "lavfi", "-i", "sine=f=300:d=1", d / "music.mp3")
    return {f.stem: f.read_bytes() for f in d.iterdir()}


@pytest.fixture
def storage():
    return cs.MemoryStorage()


@pytest.fixture
def usage():
    return SpyUsage(default_limit=36000)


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
    with TestClient(create_app(None, cloud=cfg), raise_server_exceptions=False) as c:
        yield c
        getattr(runner, "release_all", lambda: None)()


@pytest.fixture
def real(client):
    """The steps run for real (LocalRunner as in a cloud container)."""
    client.app.state.engine.queue._runner = studio_jobs.LocalRunner(cloud=True)
    return client


def edl_file(cfg, pid, hid="h01", uid=UID_A):
    with use_home(home_of(cfg, uid)):
        return workdir_for(load_project(pid).source) / f"clip-{hid}.edl.json"


def project(client, storage, cfg, media, hids=("h01",), **edl):
    pid = make_project(client, storage, media["main"]).json()["id"]
    with use_home(home_of(cfg)):
        p = load_project(pid)
        for hid in hids:
            save_json({"sources": {"main": p.source}, "clips": [{"src": "main", "in": 0, "out": 3}],
                       "output": {"aspect": "16:9", "resolution": "480p", "fps": 25, "path": ""}, **edl},
                      workdir_for(p.source) / f"clip-{hid}.edl.json")
            p.clips.append(ProjectClip(highlight={"id": hid, "start": 0, "end": 3, "title": hid}, kept=True,
                                       edl_file=f"clip-{hid}.edl.json"))
        save_project(p)
    return pid


def export(client, pid, clips=("h01",), **kw):
    return client.post(f"/projects/{pid}/export", headers=A,
                       json={"clips": list(clips), "formats": ["16:9"], "srt": False, **kw})


def patch(client, pid, section, value):
    return client.patch(f"/projects/{pid}/clips/h01", headers=A, json={"op": "patch", "section": section, "patch": value})


def layer(ref, mode="full", kind="image", t=1.0, duration=1.0, **over):
    return {"id": "o1", "type": kind, "path": ref, "at": {"src": "main", "t": t}, "duration": duration, "mode": mode, **over}


# ---- C1: values --------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("section, value", [
    ("color", {"brightness": READ}), ("audio", {"target_lufs": READ}), ("audio", {"music": {"path": "x", "volume": READ}}),
    ("captions", {"font": "A\nDialogue: x"}), ("framing", {"zoom": {"from": READ, "to": 1}}), ("framing", {"fit": READ}),
])
def test_a_crafted_patch_is_400_and_not_saved(client, storage, cfg, media, section, value):
    pid = project(client, storage, cfg, media)
    before = edl_file(cfg, pid).read_text(encoding="utf-8")
    r = patch(client, pid, section, value)
    assert r.status_code == 400, r.text
    assert edl_file(cfg, pid).read_text(encoding="utf-8") == before


@pytest.mark.parametrize("extra", [
    {"color": {"brightness": READ}}, {"audio": {"target_lufs": READ}}, {"clips": [{"in": 0, "out": 3, "volume": READ}]},
    {"clips": [{"in": 0, "out": 3, "fade_in": READ}]}, {"output": {"fps": -30}}, {"output": {"preset": "-i"}},
    {"unknown": READ},
])
def test_a_crafted_saved_edit_is_400_before_any_charge_or_step(client, storage, cfg, media, runner, usage, extra):
    pid = project(client, storage, cfg, media, **extra)
    r = export(client, pid)
    assert r.status_code == 400, r.text
    assert runner.calls == [] and used(usage) == 0
    assert not list(edl_file(cfg, pid).parent.glob("export-*"))


def test_a_crafted_synced_bundle_is_refused_at_export(client, storage, cfg, media, runner, usage):
    pid = project(client, storage, cfg, media)
    bundle = client.get(f"/sync/projects/{pid}", headers=A).json()
    bundle["files"]["clip-h01.edl.json"]["color"] = {"brightness": READ}
    r = client.put(f"/sync/projects/{pid}", headers=A, json={"base_rev": bundle["rev"], "bundle": bundle})
    assert r.status_code == 200 and "conflict" not in r.json()  # taken in as data: the gate is the export
    r = export(client, pid)
    assert r.status_code == 400 and "color.brightness" in r.json()["detail"]
    assert runner.calls == [] and used(usage) == 0


def test_a_crafted_batch_export_never_renders(client, storage, cfg, media, runner, usage):
    import cloud_outputs
    pid = project(client, storage, cfg, media, color={"brightness": READ})
    engine = client.app.state.engine
    with use_home(home_of(cfg)):
        p = load_project(pid)
        p.settings["auto_export"] = {"formats": ["16:9"]}
        save_project(p)
        assert cloud_outputs._start_item_export(engine, cfg, {"bid": "b", "current": None}, pid) is False
        assert "color.brightness" in load_project(pid).settings["auto_export"]["error"]
    assert runner.calls == [] and used(usage) == 0


def test_a_crafted_story_on_disk_is_400_before_any_charge(client, storage, cfg, runner, usage):
    pic = asset(client, storage, b"png", "p.png", "image", "image/png")
    sid = new_story(client)
    assert client.put(f"/stories/{sid}", headers=A, json={"scenes": [{"media": pic, "text": "hi there"}]}).status_code == 200
    f = home_of(cfg) / "stories" / sid / "story.doc.json"
    for key, value in (("captions", "x}{"), ("aspect", READ), ("music_volume", READ), ("voice", "piper")):
        doc = json.loads(f.read_text(encoding="utf-8"))
        f.write_text(json.dumps({**doc, key: value}), encoding="utf-8")
        assert client.post(f"/stories/{sid}/build", headers=A, json={}).status_code == 400, key
        f.write_text(json.dumps(doc), encoding="utf-8")
    assert runner.calls == [] and used(usage) == 0


def test_render_never_puts_text_where_a_number_goes():
    for keys in ({"brightness": READ}, {"gamma": "nan"}):
        with pytest.raises(ValueError):
            render.color_filters(keys, ".")
    assert render.color_filters({"brightness": "0.1", "contrast": 1}, ".") == ["eq=brightness=0.1:contrast=1"]
    with pytest.raises(ValueError):
        render.audio_chain({"dur": 1, "speed": 1.0, "volume": READ})


# ---- C1: files ---------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("how", ["absolute", "relative", "home sign"])
def test_every_file_field_must_stay_in_the_callers_home(client, storage, cfg, media, runner, usage, how):
    theirs = home_of(cfg, UID_B) / "secret.bin"
    theirs.parent.mkdir(parents=True, exist_ok=True)
    theirs.write_bytes(media["main"])
    pid = project(client, storage, cfg, media)
    f = {"absolute": str(theirs), "relative": os.path.relpath(theirs, edl_file(cfg, pid).parent), "home sign": "~/x"}[how]
    e = load_json(edl_file(cfg, pid))
    shapes = {"music": {"audio": {"music": f}}, "music path": {"audio": {"music": {"path": f}}}, "intro": {"intro": f},
              "intro path": {"intro": {"path": f}}, "outro": {"outro": f}, "source": {"sources": {"main": f}},
              "source path": {"sources": {"main": {"path": f}}},
              "transcript": {"sources": {"main": {"path": e["sources"]["main"], "transcript": f}}},
              "lut": {"color": {"lut": f}}, "clip lut": {"clips": [{"in": 0, "out": 3, "color": {"lut": f}}]},
              "overlay": {"overlays": [layer(f)]}, "sfx": {"overlays": [{"type": "audio", "path": f}]}}
    for where, extra in shapes.items():
        save_json({**e, **extra}, edl_file(cfg, pid))
        r = export(client, pid)
        assert r.status_code == 400 and "not in your library" in r.json()["detail"], (where, r.text)
    assert runner.calls == [] and used(usage) == 0


# ---- C1: the environment of child processes -------------------------------------------------------------------------

FAKE = {"VEDIT_SWEEP_TOKEN": "s1", "SUPABASE_SERVICE_ROLE_KEY": "s2", "SUPABASE_URL": "s3", "R2_SECRET_ACCESS_KEY": "s4",
        "AWS_SECRET_ACCESS_KEY": "s5", "MODAL_TOKEN_SECRET": "s6", "SOMETHING_ELSE": "s7"}
SHOW = "import os,json,sys; sys.stderr.write(json.dumps(dict(os.environ)))"


def test_cloud_steps_and_ffmpeg_never_see_the_engines_secrets(monkeypatch):
    for k, v in FAKE.items():
        monkeypatch.setenv(k, v)
    code, tail = studio_jobs.LocalRunner(cloud=True).run("j", "render", [sys.executable, "-c", SHOW],
                                                         {"VEDIT_AI_KEY": "mine"}, lambda s: None, lambda: False)
    env = json.loads(tail[-1])
    assert code == 0 and not set(FAKE) & set(env)
    assert env["VEDIT_AI_KEY"] == "mine" and env["VEDIT_PROGRESS"] == "1"  # the visitor's own key still arrives
    code, tail = studio_jobs.LocalRunner().run("j", "render", [sys.executable, "-c", SHOW], {}, lambda s: None, lambda: False)
    assert set(FAKE) <= set(json.loads(tail[-1]))  # the desktop is as before

    seen = []
    monkeypatch.setattr(common.subprocess, "run", lambda cmd, **kw: seen.append(kw["env"]) or subprocess.CompletedProcess(cmd, 0, "", ""))
    common.run(["ffprobe"])
    assert seen == [None]
    monkeypatch.setenv("VEDIT_CLOUD", "1")
    common.run(["ffprobe"])
    studio_server._ffmpeg_status()
    assert all(e and not set(FAKE) & set(e) and e["VEDIT_CLOUD"] == "1" for e in seen[1:]) and len(seen) == 3


def test_an_engine_in_cloud_mode_runs_local_steps_without_its_secrets(cfg):
    cfg.runner_factory = None
    app = create_app(None, cloud=cfg)
    try:
        assert app.state.engine.queue._runner._cloud is True
    finally:
        app.state.engine.close()


# ---- I1 / I2: assets, inserts, length ---------------------------------------------------------------------------------

def published(client, storage, r, tmp_path):
    assert r.status_code == 200, r.text
    for _ in range(12):  # wait_state gives up after 5 s; a real render may take longer
        try:
            job = wait_state(client, r.json()["id"])
            break
        except AssertionError:
            continue
    assert job["state"] == "done", job
    key = next(k for k in storage.objects if k.startswith("exports/") and k.endswith(".mp4"))
    out = tmp_path / "out.mp4"
    out.write_bytes(storage.objects[key])
    return out


def pixel(video, t, x, y):
    raw = subprocess.run([common.ffmpeg_bin("ffmpeg"), "-v", "error", "-ss", str(t), "-i", str(video), "-frames:v", "1", "-vf",
                          f"crop=2:2:{x}:{y},scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
    return tuple(raw[:3])


def is_blue(p):
    return p[2] > 180 and p[0] < 80


def is_red(p):
    return p[0] > 180 and p[2] < 80


@pytest.mark.parametrize("mode", ["full", "pip", "insert"])
def test_an_uploaded_photo_is_in_the_real_render(real, storage, cfg, media, usage, tmp_path, mode):
    pid = project(real, storage, cfg, media)
    ref = asset(real, storage, media["blue"], "blue.png", "image", "image/png")
    items = [layer(ref, mode, **({"position": "top-left"} if mode == "pip" else {}))]
    assert patch(real, pid, "overlays", {"items": items}).status_code == 200
    out = published(real, storage, export(real, pid), tmp_path)
    info = ffprobe(out)
    length = 4 if mode == "insert" else 3
    assert info["duration"] == pytest.approx(length, abs=0.15) and used(usage) == pytest.approx(length, abs=0.05)
    centre = (info["width"] // 2, info["height"] // 2)
    assert is_blue(pixel(out, 1.5, *((60, 60) if mode == "pip" else centre)))
    assert not is_blue(pixel(out, 0.3, *centre))
    assert load_json(edl_file(cfg, pid))["overlays"][0]["path"] == ref  # the saved edit keeps its reference


def test_uploaded_music_and_an_inserted_video_are_in_the_real_render(real, storage, cfg, media, usage, tmp_path):
    pid = project(real, storage, cfg, media)
    music = asset(real, storage, media["music"], "m.mp3", "audio", "audio/mpeg")
    clip = asset(real, storage, media["red"], "red.mp4", "video", "video/mp4")
    assert patch(real, pid, "audio", {"music": {"path": music, "volume": 0.18, "duck": True}}).status_code == 200
    # 5 s asked of a 2 s file, from its half second: 1.5 s are shown, and charged
    r = patch(real, pid, "overlays", {"items": [layer(clip, "insert", "video", duration=5, src_in=0.5)]})
    assert r.status_code == 200
    out = published(real, storage, export(real, pid), tmp_path)
    assert ffprobe(out)["duration"] == pytest.approx(4.5, abs=0.15) and used(usage) == pytest.approx(4.5, abs=0.05)
    assert is_red(pixel(out, 1.7, 400, 240))


@pytest.mark.parametrize("ref, words", [("asset:a000000000000", "asset:a000000000000"), ("local:Beach day.mp4", "Beach day.mp4"),
                                        ("theirs", "not in your library")])
def test_a_file_that_is_not_there_is_named_and_not_charged(client, storage, cfg, media, runner, usage, ref, words):
    if ref == "theirs":
        ref = asset(client, storage, media["red"], "r.mp4", "video", "video/mp4", headers=B)
    for extra in ({"overlays": [layer(ref, "insert", "video")]}, {"audio": {"music": ref}}, {"intro": {"path": ref}}):
        pid = project(client, storage, cfg, media, **extra)
        r = export(client, pid)
        assert r.status_code == 400 and words in r.json()["detail"], r.text
    assert runner.calls == [] and used(usage) == 0


def test_an_unreadable_insert_fails_the_export(client, storage, cfg, media, runner, usage, tmp_path):
    bad = asset(client, storage, b"not a video", "bad.mp4", "video", "video/mp4")
    pid = project(client, storage, cfg, media, overlays=[layer(bad, "insert", "video")])
    r = export(client, pid)
    assert r.status_code == 400 and "could not be read" in r.json()["detail"]
    assert runner.calls == [] and used(usage) == 0
    # and the step itself, if the file breaks after the check: strict fails, the desktop still skips it
    src = edl_file(cfg, pid).parent
    (src / "bad.mp4").write_bytes(b"no")
    e = load_json(edl_file(cfg, pid))
    e["overlays"][0]["path"] = "bad.mp4"
    e["output"]["path"] = str(tmp_path / "x.mp4")
    save_json(e, src / "t.edl.json")
    cmd = [sys.executable, str(Path(render.__file__)), str(src / "t.edl.json")]
    strict = subprocess.run([*cmd, "--strict"], capture_output=True, text=True, encoding="utf-8")
    assert strict.returncode != 0 and "could not be read" in strict.stderr
    assert subprocess.run(cmd, capture_output=True).returncode == 0


def test_an_export_is_capped_at_an_hour_in_total(client, storage, cfg, media, runner, usage):
    ref = asset(client, storage, media["blue"], "blue.png", "image", "image/png")
    pid = project(client, storage, cfg, media, overlays=[layer(ref, "insert", t=0.1 * i, duration=600) for i in range(6)])
    r = export(client, pid)
    assert r.status_code == 400 and "60 minutes" in r.json()["detail"]
    assert runner.calls == [] and used(usage) == 0
    e = load_json(edl_file(cfg, pid))
    e["overlays"] = e["overlays"][:3]
    save_json(e, edl_file(cfg, pid))
    assert export(client, pid).status_code == 200 and used(usage) == pytest.approx(1803, abs=0.1)
    assert export(client, pid, formats=["16:9", "1:1"]).status_code == 400  # the files count together


def test_an_edit_that_makes_no_sense_is_400_not_500(client, storage, cfg, media, runner):
    ref = asset(client, storage, media["blue"], "blue.png", "image", "image/png")
    for extra in ({"overlays": [{**layer(ref, "insert"), "at": {"clip": 40, "t": 0}}]},
                  {"overlays": [{**layer(ref, "insert"), "at": {"word": ["nobody", 1]}}]}, {"clips": [{"in": 5, "out": 1}]}):
        assert export(client, project(client, storage, cfg, media, **extra)).status_code == 400
    assert runner.calls == []
