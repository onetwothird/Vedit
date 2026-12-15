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


def test_every_environment_read_of_the_cloud_code_is_a_known_setting():
    known = {*cloud_config.REQUIRED, *cloud_config.OPTIONAL, *SET_BY_THE_IMAGE}
    files = [*sorted((ROOT / "scripts").glob("cloud_*.py")), ROOT / "cloud" / "modal_app.py"]
    read = set()
    for f in files:
        text = f.read_text(encoding="utf-8")
        read |= set(re.findall(r"os\.environ(?:\.get)?[\[(]\s*['\"]([A-Z0-9_]+)['\"]", text))
        read |= set(re.findall(r"_env\(\s*['\"]([A-Z0-9_]+)['\"]", text))
    assert read and read <= known, read - known
