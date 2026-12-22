"""Desktop offline standalone mode configuration helpers (#229).

All runtime state in desktop mode (SQLite database, uploaded media, persisted
SECRET_KEY) lives inside a user-writable OS data directory — never inside
BASE_DIR, which is read-only inside installed .app bundles or Program Files.
"""
from collections.abc import Mapping
import os
from pathlib import Path
import secrets
import sys

APP_DIR_NAME = "uCeltic"
SECRET_KEY_FILENAME = ".secret_key"
LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "[::1]")
DEFAULT_LOOPBACK_ORIGINS = (
    "http://127.0.0.1",
    "http://localhost",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
)


def resolve_data_dir(
    env: Mapping[str, str] | None = None,
    platform_name: str | None = None,
    home: Path | None = None,
) -> Path:
    """Resolve the OS-appropriate user-writable data directory for desktop mode."""
    environ = os.environ if env is None else env
    override = environ.get("UCELTIC_DATA_DIR", "").strip()
    if override:
        return Path(override).expanduser()

    plat = sys.platform if platform_name is None else platform_name
    user_home = Path.home() if home is None else home

    if plat == "darwin":
        return user_home / "Library" / "Application Support" / APP_DIR_NAME
    if plat == "win32":
        local_app_data = environ.get("LOCALAPPDATA", "").strip()
        base = Path(local_app_data) if local_app_data else user_home / "AppData" / "Local"
        return base / APP_DIR_NAME

    xdg_data = environ.get("XDG_DATA_HOME", "").strip()
    base = Path(xdg_data) if xdg_data else user_home / ".local" / "share"
    return base / APP_DIR_NAME


def load_or_create_secret_key(data_dir: Path) -> str:
    """Read or lazily generate a persistent SECRET_KEY inside the desktop data dir."""
    data_dir.mkdir(parents=True, exist_ok=True)
    key_path = data_dir / SECRET_KEY_FILENAME

    if key_path.is_file():
        existing = key_path.read_text(encoding="utf-8").strip()
        if existing:
            return existing

    generated = secrets.token_urlsafe(50)
    key_path.write_text(generated, encoding="utf-8")
    if os.name != "nt":
        try:
            key_path.chmod(0o600)
        except OSError:
            pass
    return generated


def build_desktop_allowed_hosts(env_hosts: list[str]) -> list[str]:
    """Ensure loopback hosts are always allowed in desktop mode."""
    hosts = list(env_hosts)
    for host in LOOPBACK_HOSTS:
        if host not in hosts:
            hosts.append(host)
    return hosts


def build_desktop_csrf_trusted_origins(
    env_origins: list[str],
    port: str | int | None = None,
) -> list[str]:
    """Build loopback CSRF trusted origins, including any dynamic desktop port."""
    origins = list(env_origins)
    candidates = list(DEFAULT_LOOPBACK_ORIGINS)
    if port is not None and str(port).strip().isdigit():
        port_str = str(port).strip()
        candidates.extend(
            (f"http://127.0.0.1:{port_str}", f"http://localhost:{port_str}")
        )
    for origin in candidates:
        if origin not in origins:
            origins.append(origin)
    return origins
