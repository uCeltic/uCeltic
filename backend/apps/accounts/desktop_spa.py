"""Static React SPA serving with client-side router fallback for desktop mode (#229).

In web/Docker mode, Caddy serves `client/dist/` and proxies `/api/*` to Django.
In desktop mode, a single local Waitress process serves both `/api/*` and the
built React SPA on the same loopback origin so Electron (or a local browser)
needs no reverse proxy and cookies/CSRF stay same-origin.
"""
import mimetypes
from pathlib import Path

from django.conf import settings
from django.http import FileResponse, Http404, HttpResponse
from django.views import View

# Windows registries occasionally map .js to text/plain; pin common SPA MIME types.
_EXTRA_MIME_TYPES = {
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
}

_STATIC_ASSET_EXTENSIONS = {
    ".js",
    ".mjs",
    ".css",
    ".map",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".svg",
    ".ico",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".json",
    ".wasm",
}


def _guess_content_type(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in _EXTRA_MIME_TYPES:
        return _EXTRA_MIME_TYPES[ext]
    guessed, _ = mimetypes.guess_type(str(path))
    return guessed or "application/octet-stream"


class DesktopSPAView(View):
    """Serve files from `client/dist/` with SPA fallback to `index.html`."""

    http_method_names = ["get", "head"]

    def get(self, request, *args, **kwargs):
        dist_dir = Path(settings.DESKTOP_CLIENT_DIST).resolve()
        index_file = dist_dir / "index.html"
        if not dist_dir.is_dir() or not index_file.is_file():
            return HttpResponse(
                "uCeltic frontend bundle (client/dist/index.html) not found.",
                status=503,
                content_type="text/plain; charset=utf-8",
            )

        rel_path = request.path_info.lstrip("/")
        if rel_path:
            # Reject backslashes (Windows UNC/SMB probes), null bytes, drive
            # letters / NTFS ADS colons, and traversal segments BEFORE touching
            # the filesystem (#229).
            if "\\" in rel_path or "\x00" in rel_path:
                raise Http404("Invalid path")
            segments = rel_path.split("/")
            if any(seg == ".." or ":" in seg for seg in segments):
                raise Http404("Invalid path")

            try:
                candidate = (dist_dir / rel_path).resolve()
                if not candidate.is_relative_to(dist_dir):
                    raise Http404("Invalid path")
                is_file = candidate.is_file()
            except (OSError, ValueError) as exc:
                raise Http404("Invalid path") from exc

            if is_file:
                return FileResponse(
                    candidate.open("rb"),
                    content_type=_guess_content_type(candidate),
                )
            # Missing static assets (e.g. /assets/missing.js) must 404 rather than
            # returning index.html with text/html MIME type.
            if rel_path.startswith("assets/") or candidate.suffix.lower() in _STATIC_ASSET_EXTENSIONS:
                raise Http404("Asset not found")

        response = FileResponse(
            index_file.open("rb"),
            content_type="text/html; charset=utf-8",
        )
        response["Cache-Control"] = "no-cache"
        return response
