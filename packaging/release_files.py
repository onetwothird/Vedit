"""Gather everything a GitHub release needs into dist_release/<version>/, after build_installer.ps1:

    python packaging/release_files.py

- the installer and its signature (GitHub turns spaces in file names into dots, so they are named that way here)
- latest.json, which installed copies read to find an update: a release without it leaves them on their old version
- the command line as a wheel and an sdist, and the Claude Code skill as a zip
"""
from __future__ import annotations

import datetime
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RELEASES = "https://github.com/onetwothird/vedit/releases"
SKILL = ("SKILL.md", "README.md", "LICENSE", "pyproject.toml", "requirements.txt", "scripts", "fonts", "references", "examples")


def main() -> None:
    version = re.search(r'^version = "(.+)"', (ROOT / "pyproject.toml").read_text(encoding="utf-8"), re.M).group(1)
    built = ROOT / "app/src-tauri/target/release/bundle/nsis" / f"Vedit Studio_{version}_x64-setup.exe"
    sig = built.with_name(built.name + ".sig")
    for f in (built, sig):
        if not f.is_file():
            sys.exit(f"{f.name} not found: run packaging\\build_installer.ps1 first (the .sig needs the updater key)")
    out = ROOT / "dist_release" / version
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)

    exe = out / built.name.replace(" ", ".")
    shutil.copy2(built, exe)
    shutil.copy2(sig, out / (exe.name + ".sig"))
    (out / "latest.json").write_text(json.dumps({
        "version": version,
        "notes": f"What's new: {RELEASES}/tag/v{version}",
        "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": {"windows-x86_64": {
            "signature": sig.read_text(encoding="utf-8").strip(),
            "url": f"{RELEASES}/download/v{version}/{exe.name}"}},
    }, indent=2) + "\n", encoding="utf-8", newline="\n")

    subprocess.run([sys.executable, "-m", "build", "--outdir", str(out), str(ROOT)], check=True, stdout=subprocess.DEVNULL)
    # only files git tracks, so nothing local gets into the skill
    names = subprocess.run(["git", "ls-files", "-z", "--", *SKILL], cwd=ROOT, check=True, capture_output=True).stdout
    with zipfile.ZipFile(out / f"vedit-skill-v{version}.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for name in filter(None, names.decode("utf-8").split("\0")):
            z.write(ROOT / name, f"vedit/{name}")
    for f in sorted(out.iterdir()):
        print(f"{f.stat().st_size / 1e6:8.1f} MB  {f.name}")


if __name__ == "__main__":
    main()
