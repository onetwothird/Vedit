"""cloud/modal_app.py read as text (it runs only on Modal): what the image is made of and who gets the secrets."""
import ast
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
TREE = ast.parse((ROOT / "cloud" / "modal_app.py").read_text(encoding="utf-8"))
FUNCTIONS = {f.name: f for f in ast.walk(TREE) if isinstance(f, ast.FunctionDef)}


def decorator(name, attr):
    return next(d for d in FUNCTIONS[name].decorator_list if isinstance(d, ast.Call) and d.func.attr == attr)


def keywords(call):
    return {k.arg: k.value for k in call.keywords}


def calls(attr):
    return [c for c in ast.walk(TREE) if isinstance(c, ast.Call) and isinstance(c.func, ast.Attribute) and c.func.attr == attr]


def test_only_the_api_and_the_sweep_get_the_secrets():
    got = {n for n in FUNCTIONS for d in FUNCTIONS[n].decorator_list
           if isinstance(d, ast.Call) and "secrets" in keywords(d)}
    assert got == {"api", "retention_sweep"}


def test_everything_copied_into_the_image_exists_and_is_in_git():
    paths = [c.args[0].right.value for a in ("add_local_file", "add_local_dir") for c in calls(a)]
    assert "scripts" in paths and "fonts" in paths
    for p in paths:
        assert (ROOT / p).exists(), f"{p} does not exist: the deploy would fail"
        if not (ROOT / ".git").exists():
            pytest.skip("not a git checkout")
        tracked = subprocess.run(["git", "ls-files", "--", p], cwd=ROOT, capture_output=True, text=True).stdout
        assert tracked.strip(), f"{p} is not in git"


def test_the_image_has_letters_for_every_language():
    """Without them Japanese, Arabic, Hindi and the rest come out as empty boxes in the exported video."""
    installed = {a.value for c in calls("apt_install") for a in c.args}
    assert {"fonts-noto-core", "fonts-noto-cjk", "fonts-symbola"} <= installed


def test_the_one_api_container_has_room_for_every_open_page():
    """An open page holds one input (its /events socket) all the time: 100 pages would have locked everybody out."""
    assert keywords(decorator("api", "concurrent"))["max_inputs"].value == 1000
    assert keywords(decorator("api", "function"))["max_containers"].value == 1


# ---- what is installed -------------------------------------------------------------------------------------------

# import name -> the package that brings it. Every third-party import in scripts/ must be here and in the image: a
# missing one is only noticed by a visitor (story voices were silent and face framing did nothing)
PACKAGES = {"numpy": "numpy", "PIL": "pillow", "fastapi": "fastapi", "starlette": "fastapi", "pydantic": "fastapi",
            "uvicorn": "uvicorn", "httpx": "httpx", "jwt": "pyjwt", "boto3": "boto3", "botocore": "boto3",
            "faster_whisper": "faster-whisper", "ctranslate2": "ctranslate2", "huggingface_hub": "faster-whisper",
            "edge_tts": "edge-tts", "cv2": "opencv-python-headless"}
NOT_NEEDED = {"whisper": "openai-whisper: only tried when faster-whisper is missing"}


def requirement_name(text):
    return re.split(r"[\[<>=!~; ]", text, maxsplit=1)[0].lower().replace("_", "-")


def installed():
    tomllib = pytest.importorskip("tomllib")  # Python 3.11, like the image
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    extras = re.search(r"\[([a-z,]+)\]'\"?", "".join(ast.unparse(c) for c in calls("run_commands"))).group(1).split(",")
    names = list(project["dependencies"]) + [r for e in extras for r in project["optional-dependencies"][e]]
    names += [a.value for c in calls("pip_install") for a in c.args]
    return {requirement_name(n): n for n in names}


def test_every_package_the_engine_imports_is_in_the_image():
    own = {p.stem for p in (ROOT / "scripts").glob("*.py")} | {"scripts"}
    used = set()
    for path in (ROOT / "scripts").glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                used |= {a.name.split(".")[0] for a in node.names}
            elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
                used.add(node.module.split(".")[0])
    third_party = used - own - set(sys.stdlib_module_names) - set(NOT_NEEDED)
    assert third_party == set(PACKAGES), "list the new import in PACKAGES and add its package to the image"
    have = installed()
    assert {PACKAGES[m] for m in third_party} <= set(have)
    assert have["edge-tts"] == "edge-tts>=7.0" and have["opencv-python-headless"] == "opencv-python-headless<5"
    assert "opencv-python" not in have  # the two overwrite each other, and this one needs a screen's libraries


def test_the_images_ffmpeg_is_checked_while_it_is_built():
    """drawtext's text_align came with ffmpeg 6.1; Debian bookworm, under some debian_slim images, has 5.1: every
    export with a text layer would fail. So the Debian release is fixed, and a wrong ffmpeg stops the deploy."""
    assert not calls("debian_slim")
    (base,) = [c.args[0].id for c in calls("from_registry")]
    value = next(n.value.value for n in TREE.body if isinstance(n, ast.Assign) and n.targets[0].id == base)
    assert re.fullmatch(r"python:3\.11-slim-trixie@sha256:[0-9a-f]{64}", value)
    check = next(ast.literal_eval(n.value) for n in TREE.body if isinstance(n, ast.Assign) and n.targets[0].id == "FFMPEG_CHECK")
    for part in ("text_align", "libx264", " ass ", " xfade "):
        assert part in check

    def run(command):
        return subprocess.run(["bash", "-c", command], capture_output=True).returncode

    if shutil.which("bash") and run("command -v ffmpeg") == 0:  # the command itself works, and a missing part fails it
        assert run(check) == 0
        assert run(check.replace("text_align", "no_such_option")) != 0
        assert run(check.replace(" xfade ", " no_such_filter ")) != 0


def test_the_deployed_image_can_be_asked_to_render():
    assert "render_check" in FUNCTIONS and "secrets" not in keywords(decorator("render_check", "function"))
    import render_check
    result = render_check.check()
    assert result["ok"], result
    assert result["ffmpeg"].startswith("ffmpeg version")


def test_the_render_check_notices_a_missing_text_layer(monkeypatch):
    import render_check
    real = render_check.save_json

    def without_text(data, path):
        real({**data, "overlays": []} if "overlays" in data else data, path)

    monkeypatch.setattr(render_check, "save_json", without_text)
    assert render_check.check()["problems"] == ["the text layer is not drawn"]
