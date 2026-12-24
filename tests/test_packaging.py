"""The installer's packager, and the version number, which lives in seven files."""
import importlib.util
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_every_folder_the_packager_copies_is_there():
    spec = importlib.util.spec_from_file_location("build_engine", ROOT / "packaging" / "build_engine.py")
    build_engine = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build_engine)
    assert [f for f in build_engine.FOLDERS if not (ROOT / f).is_dir()] == []


def test_every_file_has_the_same_version():
    def text(name):
        return (ROOT / name).read_text(encoding="utf-8")

    def toml(name):
        return re.search(r'^version = "(.+)"', text(name), re.M).group(1)

    lock = json.loads(text("app/package-lock.json"))
    versions = {
        "pyproject.toml": toml("pyproject.toml"),
        "scripts/vedit.py": re.search(r'^__version__ = "(.+)"', text("scripts/vedit.py"), re.M).group(1),
        "app/package.json": json.loads(text("app/package.json"))["version"],
        "app/package-lock.json": lock["version"],
        "app/package-lock.json packages": lock["packages"][""]["version"],
        "app/src-tauri/tauri.conf.json": json.loads(text("app/src-tauri/tauri.conf.json"))["version"],
        "app/src-tauri/Cargo.toml": toml("app/src-tauri/Cargo.toml"),
        "app/src-tauri/Cargo.lock": re.search(r'name = "%s"\nversion = "(.+)"' % re.search(
            r'^name = "(.+)"', text("app/src-tauri/Cargo.toml"), re.M).group(1), text("app/src-tauri/Cargo.lock")).group(1),
    }
    assert len(set(versions.values())) == 1, versions
