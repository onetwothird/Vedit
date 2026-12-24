"""cloud/modal_app.py read as text (it runs only on Modal): what the image is made of and who gets the secrets."""
import ast
import subprocess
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


def test_the_one_api_container_has_room_for_every_open_page():
    """An open page holds one input (its /events socket) all the time: 100 pages would have locked everybody out."""
    assert keywords(decorator("api", "concurrent"))["max_inputs"].value == 1000
    assert keywords(decorator("api", "function"))["max_containers"].value == 1
