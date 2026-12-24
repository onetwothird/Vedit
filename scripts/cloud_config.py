"""Cloud (multi-user web) settings. Absent unless VEDIT_CLOUD=1, so the desktop engine is unaffected."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Callable

from cloud_volume import VolumeGate

if TYPE_CHECKING:
    from scripts.cloud_storage import Storage
    from scripts.cloud_usage import Usage

# Every variable a deployed engine reads (cloud/README.md lists the same names for the Modal secret "vedit-cloud").
REQUIRED = ("SUPABASE_URL", "SUPABASE_SECRET_KEY", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY",
            "VEDIT_ORIGINS", "VEDIT_SWEEP_TOKEN")
OPTIONAL = ("SUPABASE_JWT_SECRET", "R2_BUCKET", "VEDIT_GLOBAL_LIMIT_SECONDS", "VEDIT_PAUSED")
DEFAULT_BUCKET = "vedit-media"


@dataclass
class CloudConfig:
    data_root: Path
    origins: tuple[str, ...]
    supabase_url: str
    jwt_secret: str | None
    storage: "Storage | None" = None  # R2 in production (from_env); tests pass MemoryStorage
    usage: "Usage | None" = None  # SupabaseUsage in production (from_env); tests pass MemoryUsage
    runner_factory: Callable | None = None
    paused: bool = False
    sweep_token: str | None = None  # VEDIT_SWEEP_TOKEN: lets the daily cron start the retention sweep (route is 404 without)
    commit: Callable[[], None] | None = None  # the Modal Volume's commit, run after the sweep
    gate: VolumeGate = field(default_factory=VolumeGate)  # keeps file work and the Volume's commits and reloads apart


def _env(name: str) -> str:
    return os.environ.get(name, "").strip()


def from_env() -> CloudConfig | None:
    """The deployed engine's settings, with R2 storage and Supabase usage built from the environment. Raises
    RuntimeError naming (never showing) any required variable that is missing, so a misconfigured deploy stops at
    startup instead of answering 500 later."""
    if os.environ.get("VEDIT_CLOUD") != "1":
        return None
    missing = [name for name in REQUIRED if not _env(name)]
    if missing:
        raise RuntimeError(f"Vedit cloud: missing environment variable(s) {', '.join(missing)}: "
                           "add them to the Modal secret vedit-cloud (see cloud/README.md)")
    global_limit = None
    if _env("VEDIT_GLOBAL_LIMIT_SECONDS"):
        try:
            global_limit = float(_env("VEDIT_GLOBAL_LIMIT_SECONDS"))
        except ValueError:
            raise RuntimeError("Vedit cloud: VEDIT_GLOBAL_LIMIT_SECONDS must be a number of seconds") from None

    from cloud_storage import R2Storage  # lazy: the desktop engine never needs the cloud extra
    from cloud_usage import SupabaseUsage

    supabase_url = _env("SUPABASE_URL").rstrip("/")
    return CloudConfig(
        data_root=Path(os.environ.get("VEDIT_DATA_ROOT", "/data")),
        origins=tuple(o.strip() for o in _env("VEDIT_ORIGINS").split(",") if o.strip()),
        supabase_url=supabase_url,
        jwt_secret=_env("SUPABASE_JWT_SECRET") or None,
        storage=R2Storage(_env("R2_ACCOUNT_ID"), _env("R2_BUCKET") or DEFAULT_BUCKET, _env("R2_ACCESS_KEY_ID"),
                          _env("R2_SECRET_ACCESS_KEY")),
        usage=SupabaseUsage(supabase_url, _env("SUPABASE_SECRET_KEY"), global_limit=global_limit),
        paused=_env("VEDIT_PAUSED") == "1",
        sweep_token=_env("VEDIT_SWEEP_TOKEN"),
    )
