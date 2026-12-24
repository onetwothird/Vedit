"""cloud_config.from_env: a deployed engine builds its R2 storage and Supabase usage from the environment, and
refuses to start (naming the missing variables, never their values) when one is not set."""
import re
from pathlib import Path

import pytest

pytest.importorskip("boto3", reason="needs the cloud extra")
pytest.importorskip("httpx", reason="needs the cloud extra")

import cloud_config  # noqa: E402
from cloud_storage import R2Storage  # noqa: E402
from cloud_usage import SupabaseUsage  # noqa: E402

# fake values, built from pieces so nothing here looks like a real key
SECRET_KEY = "sb_" + "secret_" + "fake" * 6
R2_SECRET = "r2-" + "secret-" + "fake" * 6
ENV = {
    "VEDIT_CLOUD": "1",
    "SUPABASE_URL": "https://example.supabase.test/",
    "SUPABASE_SECRET_KEY": SECRET_KEY,
    "R2_ACCOUNT_ID": "acct" + "0" * 28,
    "R2_ACCESS_KEY_ID": "r2-" + "access-" + "fake",
    "R2_SECRET_ACCESS_KEY": R2_SECRET,
    "VEDIT_ORIGINS": "https://vedit.example.test, https://preview.example.test",
    "VEDIT_SWEEP_TOKEN": "sweep-" + "fake" * 4,
}
OPTIONAL = ("SUPABASE_JWT_SECRET", "R2_BUCKET", "VEDIT_GLOBAL_LIMIT_SECONDS", "VEDIT_PAUSED", "VEDIT_DATA_ROOT")


@pytest.fixture
def env(monkeypatch):
    for name in (*ENV, *OPTIONAL):
        monkeypatch.delenv(name, raising=False)
    for name, value in ENV.items():
        monkeypatch.setenv(name, value)
    return monkeypatch


def test_desktop_has_no_cloud_config(monkeypatch):
    monkeypatch.delenv("VEDIT_CLOUD", raising=False)
    assert cloud_config.from_env() is None


def test_full_env_builds_storage_and_usage(env):
    cfg = cloud_config.from_env()
    assert isinstance(cfg.storage, R2Storage) and cfg.storage.bucket == "vedit-media"
    assert isinstance(cfg.usage, SupabaseUsage) and cfg.usage.global_limit is None
    assert cfg.supabase_url == "https://example.supabase.test"
    assert cfg.origins == ("https://vedit.example.test", "https://preview.example.test")
    assert cfg.sweep_token == ENV["VEDIT_SWEEP_TOKEN"]
    assert cfg.jwt_secret is None and cfg.paused is False


def test_optional_settings(env):
    env.setenv("R2_BUCKET", "other-bucket")
    env.setenv("VEDIT_GLOBAL_LIMIT_SECONDS", "36000")
    env.setenv("VEDIT_PAUSED", "1")
    env.setenv("SUPABASE_JWT_SECRET", "jwt-" + "fake" * 8)
    cfg = cloud_config.from_env()
    assert cfg.storage.bucket == "other-bucket"
    assert cfg.usage.global_limit == 36000.0
    assert cfg.paused is True and cfg.jwt_secret


@pytest.mark.parametrize("name", ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID",
                                  "R2_SECRET_ACCESS_KEY", "VEDIT_ORIGINS", "VEDIT_SWEEP_TOKEN"])
def test_missing_required_variable_fails_naming_it(env, name):
    env.delenv(name)
    with pytest.raises(RuntimeError) as e:
        cloud_config.from_env()
    assert name in str(e.value)


def test_missing_message_names_every_variable_and_no_values(env):
    env.delenv("SUPABASE_SECRET_KEY")
    env.setenv("R2_ACCESS_KEY_ID", "  ")  # blank counts as missing
    with pytest.raises(RuntimeError) as e:
        cloud_config.from_env()
    msg = str(e.value)
    assert "SUPABASE_SECRET_KEY" in msg and "R2_ACCESS_KEY_ID" in msg and "vedit-cloud" in msg
    for value in (R2_SECRET, ENV["VEDIT_SWEEP_TOKEN"], ENV["R2_ACCOUNT_ID"]):
        assert value not in msg


def test_bad_global_limit_fails_without_echoing_it(env):
    env.setenv("VEDIT_GLOBAL_LIMIT_SECONDS", "ten hours")
    with pytest.raises(RuntimeError) as e:
        cloud_config.from_env()
    assert "VEDIT_GLOBAL_LIMIT_SECONDS" in str(e.value) and "ten hours" not in str(e.value)


ROOT = Path(__file__).resolve().parent.parent
SET_BY_THE_IMAGE = {"VEDIT_CLOUD", "VEDIT_DATA_ROOT", "LD_LIBRARY_PATH"}  # cloud/modal_app.py's image.env and its own


def test_guide_lists_every_setting_and_the_secret_command_has_the_required_ones():
    guide = (ROOT / "cloud" / "README.md").read_text(encoding="utf-8")
    for name in (*cloud_config.REQUIRED, *cloud_config.OPTIONAL):
        assert f"`{name}`" in guide, name
    command = next(line for line in guide.splitlines() if line.startswith("modal secret create vedit-cloud"))
    for name in cloud_config.REQUIRED:
        assert f" {name}=<" in command, name


def _guide_steps(guide):
    """{step number: (title, how many numbered points it has)}"""
    parts = re.split(r"^## (?=\d+\. )", guide, flags=re.M)[1:]
    steps = {}
    for part in parts:
        part = re.split(r"^## ", part, flags=re.M)[0]
        number, title = re.match(r"(\d+)\. (.*)", part).groups()
        steps[int(number)] = (title, len(re.findall(r"^\d+\. ", part.split("\n### ")[0], flags=re.M)))
    return steps


def test_guide_steps_point_at_each_other():
    guide = (ROOT / "cloud" / "README.md").read_text(encoding="utf-8")
    steps = _guide_steps(guide)
    assert list(steps) == list(range(1, len(steps) + 1))
    for number, point in re.findall(r"\bstep (\d+)(?:\.(\d+))?", guide):
        assert int(number) in steps, number
        assert not point or 1 <= int(point) <= steps[int(number)][1], f"{number}.{point}"
    vercel = next(n for n, (title, _points) in steps.items() if "Vercel" in title)
    for line in re.split(r"\n\s*\n|\n\s*(?=\d+\. |- |\|)", guide):  # the website's address and Vercel's settings
        if "Vercel" in line and re.search(r"(gives it|goes into Vercel) in step", " ".join(line.split())):
            assert f"in step {vercel}" in " ".join(line.split()), line
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "`cloud/README.md`, step 4" in readme and "secret" in steps[4][0]


def test_guide_never_has_a_secret_typed_into_a_command():
    """PowerShell keeps every typed line in a history file: a password or secret key is asked for instead."""
    guide = (ROOT / "cloud" / "README.md").read_text(encoding="utf-8")
    typed = [line for block in re.findall(r"```powershell\n(.*?)```", guide, flags=re.S) for line in block.splitlines()
             if not line.lstrip().startswith("modal secret create")]  # the guide says to use the dashboard instead
    assert not [line for line in typed if re.search(r"<[^>]*(password|secret)[^>]*>", line)]
    assert sum("-AsSecureString" in line for line in typed) >= 2
    clean = re.findall(r"Remove-(?:Variable|Item) (.*)", "\n".join(typed))
    assert all(any(name in line for line in clean) for name in ("key", "pw", "body", "Env:VEDIT_SMOKE_TOKEN")) and any(
        re.search(r"\br\b", line) for line in clean)


def test_every_environment_read_of_the_cloud_code_is_a_known_setting():
    known = {*cloud_config.REQUIRED, *cloud_config.OPTIONAL, *SET_BY_THE_IMAGE}
    files = [*sorted((ROOT / "scripts").glob("cloud_*.py")), ROOT / "cloud" / "modal_app.py"]
    read = set()
    for f in files:
        text = f.read_text(encoding="utf-8")
        read |= set(re.findall(r"os\.environ(?:\.get)?[\[(]\s*['\"]([A-Z0-9_]+)['\"]", text))
        read |= set(re.findall(r"_env\(\s*['\"]([A-Z0-9_]+)['\"]", text))
    assert read and read <= known, read - known
