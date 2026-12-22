#!/usr/bin/env python3
"""Cross-platform offline desktop server entrypoint for uCeltic (#229).

Starts uCeltic in DESKTOP_MODE=true using Waitress (Windows + macOS):
1. Binds a loopback TCP socket (supports `--port 0` for an ephemeral free port).
2. Runs Django migrations (`migrate --noinput`), ensures the local default user
   (`local_researcher`), and idempotently syncs built-in TEI XML files from
   `backend/tei/` (or `--corpus-dir`).
3. Serves `/api/*`, Django static files via WhiteNoise, and the built React SPA
   (`client/dist/`) with router fallback on the same loopback origin.
4. Prints `UCELTIC_READY http://<host>:<port>` (flushed) for Electron readiness
   detection.
"""
import argparse
import ipaddress
import os
from pathlib import Path
import signal
import socket
import sys
import warnings

BACKEND_DIR = Path(__file__).resolve().parent


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run the uCeltic offline desktop backend server (Waitress)."
    )
    parser.add_argument(
        "--host",
        default="127.0.0.1",
        help="Loopback bind host (default: 127.0.0.1).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=0,
        help="Port to bind; 0 chooses an ephemeral free port (default: 0).",
    )
    parser.add_argument(
        "--data-dir",
        default=None,
        help="Override UCELTIC_DATA_DIR for SQLite DB, media, and secret key.",
    )
    parser.add_argument(
        "--corpus-dir",
        default=None,
        help="Override directory containing built-in TEI XML files.",
    )
    parser.add_argument(
        "--client-dist",
        default=None,
        help="Override path to the built React SPA directory (client/dist).",
    )
    parser.add_argument(
        "--threads",
        type=int,
        default=8,
        help="Waitress worker thread count (default: 8).",
    )
    parser.add_argument(
        "--skip-sync",
        action="store_true",
        help="Skip built-in TEI corpus sync at startup (debug/testing only).",
    )
    return parser.parse_args(argv)


def validate_loopback_host(host: str) -> str:
    """Ensure the desktop server only ever binds to a loopback interface.

    Desktop mode auto-authenticates every request as `local_researcher` without
    login, so binding to 0.0.0.0 or a LAN address would expose single-user
    access on the network.
    """
    stripped = host.strip()
    if stripped.lower() == "localhost":
        return stripped
    bare = stripped[1:-1] if stripped.startswith("[") and stripped.endswith("]") else stripped
    try:
        addr = ipaddress.ip_address(bare)
    except ValueError as exc:
        raise ValueError(
            f"Refusing to bind desktop server to non-loopback host {host!r}; "
            "use 127.0.0.1, ::1, or localhost."
        ) from exc
    if not addr.is_loopback:
        raise ValueError(
            f"Refusing to bind desktop server to non-loopback host {host!r}; "
            "use 127.0.0.1, ::1, or localhost."
        )
    return bare


def _bind_loopback_socket(host: str, port: int) -> tuple[socket.socket, int]:
    """Bind the TCP socket upfront so ephemeral port 0 has no TOCTOU race."""
    validated_host = validate_loopback_host(host)
    family = socket.AF_INET6 if ":" in validated_host else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_STREAM)
    if os.name != "nt" and port != 0:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((validated_host, port))
    actual_port = sock.getsockname()[1]
    return sock, actual_port


def _bootstrap_django(skip_sync: bool) -> None:
    """Run migrations, ensure the local default user, and sync built-in TEI corpus."""
    from django.core.management import call_command

    from apps.accounts.desktop_auth import ensure_desktop_user
    from apps.tei.services.builtin_sync import sync_builtin_corpus

    call_command("migrate", interactive=False, verbosity=0)
    ensure_desktop_user()
    if not skip_sync:
        sync_builtin_corpus()


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))

    # Bind before django.setup() so CSRF_TRUSTED_ORIGINS gets the exact port.
    try:
        validated_host = validate_loopback_host(args.host)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2

    sock, actual_port = _bind_loopback_socket(validated_host, args.port)

    os.environ["DESKTOP_MODE"] = "true"
    os.environ["UCELTIC_DESKTOP_PORT"] = str(actual_port)
    if args.data_dir:
        os.environ["UCELTIC_DATA_DIR"] = str(Path(args.data_dir).expanduser())
    if args.corpus_dir:
        os.environ["UCELTIC_CORPUS_DIR"] = str(Path(args.corpus_dir).expanduser())
    if args.client_dist:
        os.environ["UCELTIC_CLIENT_DIST"] = str(Path(args.client_dist).expanduser())
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

    import django
    from django.core.wsgi import get_wsgi_application
    import waitress

    # Suppress WhiteNoise warning if collectstatic wasn't run in local dev;
    # desktop runtime never writes to BASE_DIR/staticfiles.
    warnings.filterwarnings(
        "ignore",
        message=r"No directory at: .*staticfiles.*",
        category=UserWarning,
    )

    try:
        django.setup()
        _bootstrap_django(skip_sync=args.skip_sync)
        application = get_wsgi_application()
        server = waitress.create_server(
            application,
            sockets=[sock],
            threads=args.threads,
        )
    except Exception:
        sock.close()
        raise

    def _handle_shutdown(signum, frame):
        # Raise SystemExit and let the `finally: server.close()` block below
        # perform teardown cleanly outside the signal handler context.
        raise SystemExit(0)

    signal.signal(signal.SIGINT, _handle_shutdown)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_shutdown)

    host_display = f"[{validated_host}]" if ":" in validated_host else validated_host
    print(f"UCELTIC_READY http://{host_display}:{actual_port}", flush=True)

    try:
        server.run()
    except (KeyboardInterrupt, SystemExit):
        pass
    finally:
        server.close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
