"""What the installer needs: the packager's folders, one version number in seven files, and Tauri halves that match."""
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


def test_tauri_npm_and_rust_halves_match():
    """`tauri build` refuses to run unless both halves of a part share major.minor. Dependabot updates them apart."""
    def minor(version):
        return version.split(".")[:2]

    npm = json.loads((ROOT / "app/package-lock.json").read_text(encoding="utf-8"))["packages"]
    rust = dict(re.findall(r'name = "(.+)"\nversion = "(.+)"', (ROOT / "app/src-tauri/Cargo.lock").read_text(encoding="utf-8")))
    halves = {"@tauri-apps/api": "tauri"}
    halves |= {name: "tauri-" + name.split("/")[1] for name in npm[""]["dependencies"] if name.startswith("@tauri-apps/plugin-")}
    assert len(halves) > 1
    pairs = {name: (npm[f"node_modules/{name}"]["version"], rust[crate]) for name, crate in halves.items()}
    assert {n: p for n, p in pairs.items() if minor(p[0]) != minor(p[1])} == {}
