"""Tests for desktop offline standalone mode (#229): settings profile,
/api/health/, SQLite WAL, single-user auto-authentication, and SPA serving.
"""
import contextlib
import json
import os
import sqlite3
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

from django.conf import settings
from django.test import TestCase, override_settings


def _clean_subprocess_env(home_dir: Path | str, extra: dict[str, str] | None = None) -> dict[str, str]:
    """Build a stripped subprocess env that stays Windows-safe (preserves Winsock
    system vars while stripping DB_PASSWORD, SECRET_KEY, and EMAIL_HOST).
    """
    env: dict[str, str] = {
        "PATH": os.environ.get("PATH", ""),
        "HOME": str(home_dir),
        "USERPROFILE": str(home_dir),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    for win_var in ("SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "PATHEXT"):
        val = os.environ.get(win_var)
        if val is not None:
            env[win_var] = val
    if extra:
        env.update(extra)
    return env


class DesktopSettingsHelpersTests(TestCase):
    def test_resolve_data_dir_honours_env_override(self):
        from config.desktop import resolve_data_dir

        with tempfile.TemporaryDirectory() as tmp:
            resolved = resolve_data_dir(env={"UCELTIC_DATA_DIR": tmp})
            self.assertEqual(resolved, Path(tmp))

    def test_resolve_data_dir_defaults_per_os(self):
        from config.desktop import resolve_data_dir

        fake_home = Path("/fake/home")
        self.assertEqual(
            resolve_data_dir(env={}, platform_name="darwin", home=fake_home),
            fake_home / "Library" / "Application Support" / "uCeltic",
        )
        self.assertEqual(
            resolve_data_dir(
                env={"LOCALAPPDATA": "/fake/AppData/Local"},
                platform_name="win32",
                home=fake_home,
            ),
            Path("/fake/AppData/Local") / "uCeltic",
        )
        self.assertEqual(
            resolve_data_dir(env={}, platform_name="win32", home=fake_home),
            fake_home / "AppData" / "Local" / "uCeltic",
        )
        self.assertEqual(
            resolve_data_dir(
                env={"XDG_DATA_HOME": "/fake/xdg"},
                platform_name="linux",
                home=fake_home,
            ),
            Path("/fake/xdg") / "uCeltic",
        )
        self.assertEqual(
            resolve_data_dir(env={}, platform_name="linux", home=fake_home),
            fake_home / ".local" / "share" / "uCeltic",
        )

    def test_load_or_create_secret_key_persists_inside_data_dir(self):
        from config.desktop import load_or_create_secret_key

        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp) / "nested"
            first = load_or_create_secret_key(data_dir)
            second = load_or_create_secret_key(data_dir)

            self.assertGreaterEqual(len(first), 32)
            self.assertEqual(first, second)
            key_file = data_dir / ".secret_key"
            self.assertTrue(key_file.is_file())
            self.assertEqual(key_file.read_text(encoding="utf-8").strip(), first)
            if os.name != "nt":
                self.assertEqual(stat.S_IMODE(key_file.stat().st_mode), 0o600)

    def test_load_or_create_secret_key_recovers_from_empty_file_atomically(self):
        from config.desktop import load_or_create_secret_key

        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            key_file = data_dir / ".secret_key"
            key_file.write_text("", encoding="utf-8")

            recovered = load_or_create_secret_key(data_dir)
            self.assertGreaterEqual(len(recovered), 32)
            self.assertEqual(key_file.read_text(encoding="utf-8").strip(), recovered)
            if os.name != "nt":
                self.assertEqual(stat.S_IMODE(key_file.stat().st_mode), 0o600)

    def test_build_desktop_csrf_trusted_origins_includes_ipv6_loopback(self):
        from config.desktop import build_desktop_csrf_trusted_origins

        origins = build_desktop_csrf_trusted_origins([], port=18432)
        self.assertIn("http://[::1]", origins)
        self.assertIn("http://[::1]:18432", origins)
        self.assertIn("http://127.0.0.1:18432", origins)
        self.assertIn("http://localhost:18432", origins)


class DesktopSettingsSubprocessTests(TestCase):
    """Boot Django settings in a clean subprocess with DESKTOP_MODE=true and no
    DB_PASSWORD, SECRET_KEY, or EMAIL_HOST to verify the real production profile.
    """

    def test_desktop_mode_settings_configure_sqlite_wal_locmem_and_loopback(self):
        backend_dir = Path(settings.BASE_DIR)
        with tempfile.TemporaryDirectory() as tmp:
            env = _clean_subprocess_env(
                tmp,
                {
                    "DESKTOP_MODE": "true",
                    "UCELTIC_DATA_DIR": tmp,
                    "UCELTIC_DESKTOP_PORT": "18432",
                },
            )
            probe = """
import json
import django
from django.conf import settings
from django.db import connection

django.setup()
with connection.cursor() as cur:
    cur.execute("PRAGMA journal_mode;")
    journal_mode = cur.fetchone()[0]
    cur.execute("PRAGMA busy_timeout;")
    busy_timeout = cur.fetchone()[0]

print(json.dumps({
    "desktop_mode": settings.DESKTOP_MODE,
    "db_engine": settings.DATABASES["default"]["ENGINE"],
    "db_name": str(settings.DATABASES["default"]["NAME"]),
    "db_timeout": settings.DATABASES["default"]["OPTIONS"]["timeout"],
    "journal_mode": journal_mode,
    "busy_timeout": busy_timeout,
    "cache_backend": settings.CACHES["default"]["BACKEND"],
    "media_root": str(settings.MEDIA_ROOT),
    "secret_key_len": len(settings.SECRET_KEY),
    "allowed_hosts": settings.ALLOWED_HOSTS,
    "csrf_trusted_origins": settings.CSRF_TRUSTED_ORIGINS,
    "session_cookie_secure": settings.SESSION_COOKIE_SECURE,
    "csrf_cookie_secure": settings.CSRF_COOKIE_SECURE,
    "allow_local_auto_persistence": settings.ALLOW_LOCAL_AUTO_PERSISTENCE,
}))
"""
            result = subprocess.run(
                [sys.executable, "-c", probe],
                cwd=backend_dir,
                env={**env, "DJANGO_SETTINGS_MODULE": "config.settings"},
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                result.returncode,
                0,
                msg=f"stdout={result.stdout}\nstderr={result.stderr}",
            )
            data = json.loads(result.stdout.strip().splitlines()[-1])

            self.assertTrue(data["desktop_mode"])
            self.assertEqual(data["db_engine"], "django.db.backends.sqlite3")
            self.assertEqual(Path(data["db_name"]), Path(tmp) / "uceltic.sqlite3")
            self.assertGreaterEqual(data["db_timeout"], 20)
            self.assertEqual(data["journal_mode"].lower(), "wal")
            self.assertGreaterEqual(data["busy_timeout"], 20000)
            self.assertEqual(
                data["cache_backend"],
                "django.core.cache.backends.locmem.LocMemCache",
            )
            self.assertEqual(Path(data["media_root"]), Path(tmp) / "media")
            self.assertGreaterEqual(data["secret_key_len"], 32)
            self.assertIn("127.0.0.1", data["allowed_hosts"])
            self.assertIn("localhost", data["allowed_hosts"])
            self.assertIn("http://127.0.0.1:18432", data["csrf_trusted_origins"])
            self.assertIn("http://localhost:18432", data["csrf_trusted_origins"])
            self.assertFalse(data["session_cookie_secure"])
            self.assertFalse(data["csrf_cookie_secure"])
            self.assertTrue(data["allow_local_auto_persistence"])
            # Persisted secret key lives inside UCELTIC_DATA_DIR
            self.assertTrue((Path(tmp) / ".secret_key").is_file())
            # SQLite DB was actually created inside UCELTIC_DATA_DIR
            with contextlib.closing(
                sqlite3.connect(Path(tmp) / "uceltic.sqlite3")
            ) as conn:
                mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
                self.assertEqual(mode.lower(), "wal")


class HealthEndpointTests(TestCase):
    def test_health_returns_ok_and_desktop_mode_false_in_web_mode(self):
        resp = self.client.get("/api/health/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {"status": "ok", "desktop_mode": False})

    @override_settings(DESKTOP_MODE=True)
    def test_health_returns_ok_and_desktop_mode_true_in_desktop_mode(self):
        resp = self.client.get("/api/health/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {"status": "ok", "desktop_mode": True})


class DesktopAutoAuthTests(TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self._media_override = override_settings(MEDIA_ROOT=self._tmpdir.name)
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)
        self.addCleanup(self._tmpdir.cleanup)

    def test_ensure_desktop_user_is_idempotent_and_verified(self):
        from allauth.account.models import EmailAddress
        from apps.accounts.desktop_auth import (
            DESKTOP_EMAIL,
            DESKTOP_USERNAME,
            ensure_desktop_user,
        )
        from apps.accounts.models import Profile

        user1 = ensure_desktop_user()
        user2 = ensure_desktop_user()

        self.assertEqual(user1.pk, user2.pk)
        self.assertEqual(user1.username, DESKTOP_USERNAME)
        self.assertEqual(user1.email, DESKTOP_EMAIL)
        self.assertFalse(user1.has_usable_password())

        email_addr = EmailAddress.objects.get(user=user1, email=DESKTOP_EMAIL)
        self.assertTrue(email_addr.verified)
        self.assertTrue(email_addr.primary)
        self.assertTrue(Profile.objects.filter(user=user1).exists())

    @override_settings(DESKTOP_MODE=True, ALLOW_LOCAL_AUTO_PERSISTENCE=True)
    def test_desktop_requests_auto_authenticate_without_login(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        from apps.accounts.desktop_auth import DESKTOP_EMAIL, DESKTOP_USERNAME
        from apps.tei.models import TEIDocument

        # Built-in document (owner=None)
        builtin = TEIDocument.objects.create(
            title="Built-in Witness",
            language="ga",
            parsed_json={"tag": "TEI"},
            anchors=[{"id": 0, "tag": "p", "line_no": None, "word_char_offsets": []}],
            word_array=[
                {"w": "Find", "sep": " ", "a": 0},
                {"w": "mac", "sep": " ", "a": 0},
                {"w": "Cumaill", "sep": "", "a": 0},
            ],
        )

        # allauth headless session reports authenticated local user
        session_resp = self.client.get("/api/auth/browser/v1/auth/session")
        self.assertEqual(session_resp.status_code, 200)
        session_body = session_resp.json()
        self.assertTrue(session_body["meta"]["is_authenticated"])
        self.assertEqual(session_body["data"]["user"]["email"], DESKTOP_EMAIL)

        # Profile works with no login
        profile_resp = self.client.get("/api/auth/profile/")
        self.assertEqual(profile_resp.status_code, 200)
        self.assertEqual(profile_resp.json()["email"], DESKTOP_EMAIL)

        # Search works without login
        search_resp = self.client.post(
            "/api/search/",
            data={"doc_id": builtin.id, "query": "Find mac Cumaill"},
            content_type="application/json",
        )
        self.assertEqual(search_resp.status_code, 200)
        self.assertGreaterEqual(len(search_resp.json()["results"]), 1)

        # Search history capture, list, and .docx export work without login
        history_payload = {
            "query": "Find mac Cumaill",
            "query_origin": "typed",
            "window_size_ratio": 1.3,
            "dissimilarity_threshold": 0.5,
            "step_size": 1,
            "top_k": 10,
            "versions": [
                {
                    "title": builtin.title,
                    "hits": [{"snippet": "Find mac Cumaill", "score": 0.0}],
                }
            ],
        }
        save_resp = self.client.post(
            "/api/search-history/",
            data=history_payload,
            content_type="application/json",
        )
        self.assertEqual(save_resp.status_code, 201)

        list_resp = self.client.get("/api/search-history/")
        self.assertEqual(list_resp.status_code, 200)
        entries = list_resp.json()
        self.assertEqual(len(entries), 1)
        entry_id = entries[0]["id"]

        export_resp = self.client.get(f"/api/search-history/{entry_id}/export/")
        self.assertEqual(export_resp.status_code, 200)
        self.assertIn(
            "wordprocessingml.document",
            export_resp["Content-Type"],
        )
        docx_bytes = b"".join(export_resp.streaming_content)
        self.assertTrue(docx_bytes.startswith(b"PK"))

        # User upload works without login and gets owner=local_researcher (not None)
        upload_file = SimpleUploadedFile(
            "notes.txt",
            b"Oisin spoke with Patrick at Tara.",
            content_type="text/plain",
        )
        upload_resp = self.client.post("/api/tei/upload/", {"file": upload_file})
        self.assertEqual(upload_resp.status_code, 201)
        uploaded_doc = TEIDocument.objects.get(pk=upload_resp.json()["id"])
        self.assertIsNotNone(uploaded_doc.owner)
        self.assertEqual(uploaded_doc.owner.username, DESKTOP_USERNAME)
        self.assertIsNone(builtin.owner)

        # Deleting the user upload succeeds; deleting the built-in doc is still rejected
        self.assertEqual(
            self.client.delete(f"/api/tei/{uploaded_doc.id}/").status_code, 204
        )
        self.assertEqual(
            self.client.delete(f"/api/tei/{builtin.id}/").status_code, 404
        )

    @override_settings(
        DESKTOP_MODE=True,
        ALLOW_LOCAL_AUTO_PERSISTENCE=True,
        CSRF_COOKIE_SECURE=False,
    )
    def test_desktop_mode_plants_csrf_cookie_and_enforces_csrf_on_unsafe_requests(self):
        from django.test import Client

        client = Client(enforce_csrf_checks=True)

        # First GET plants readable csrftoken cookie even without calling /api/auth/csrf/
        health_resp = client.get("/api/health/")
        self.assertEqual(health_resp.status_code, 200)
        csrf_cookie = health_resp.cookies.get("csrftoken")
        self.assertIsNotNone(csrf_cookie)
        self.assertTrue(csrf_cookie.value)
        self.assertFalse(csrf_cookie["httponly"])

        history_payload = {
            "query": "Cumaill",
            "query_origin": "typed",
            "window_size_ratio": 1.3,
            "dissimilarity_threshold": 0.5,
            "step_size": 1,
            "top_k": 10,
            "versions": [{"title": "Doc", "hits": []}],
        }

        # POST without X-CSRFToken is still rejected (CSRF protection intact)
        rejected = client.post(
            "/api/search-history/",
            data=history_payload,
            content_type="application/json",
        )
        self.assertEqual(rejected.status_code, 403)

        # POST with X-CSRFToken from the planted cookie succeeds
        accepted = client.post(
            "/api/search-history/",
            data=history_payload,
            content_type="application/json",
            headers={"x-csrftoken": csrf_cookie.value},
        )
        self.assertEqual(accepted.status_code, 201)

    def test_web_mode_does_not_auto_authenticate_anonymous_requests(self):
        self.assertFalse(settings.DESKTOP_MODE)
        self.assertIn(self.client.get("/api/auth/profile/").status_code, (401, 403))
        self.assertIn(self.client.get("/api/search-history/").status_code, (401, 403))


class DesktopSPAViewTests(TestCase):
    """In-process unit tests for DesktopSPAView routing, MIME types, and traversal guards."""

    def test_serves_spa_index_assets_404s_and_blocks_path_traversal(self):
        from django.http import Http404
        from django.test import RequestFactory

        from apps.accounts.desktop_spa import DesktopSPAView

        factory = RequestFactory()
        view = DesktopSPAView.as_view()

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            secret = tmp_path / "secret.txt"
            secret.write_text("top-secret", encoding="utf-8")

            dist = tmp_path / "dist"
            (dist / "assets").mkdir(parents=True)
            (dist / "index.html").write_text(
                '<div id="root">SPA</div>', encoding="utf-8"
            )
            (dist / "assets" / "bundle.js").write_text(
                "window.__ok = true;", encoding="utf-8"
            )
            (dist / "assets" / "style.css").write_text(
                "body { color: black; }", encoding="utf-8"
            )

            with override_settings(DESKTOP_CLIENT_DIST=dist):
                for route in ("/", "/workspace", "/guide"):
                    resp = view(factory.get(route))
                    try:
                        self.assertEqual(resp.status_code, 200)
                        self.assertIn("text/html", resp["Content-Type"])
                        self.assertEqual(resp.get("Cache-Control"), "no-cache")
                        body = b"".join(resp.streaming_content).decode("utf-8")
                        self.assertIn('id="root"', body)
                    finally:
                        resp.close()

                js_resp = view(factory.get("/assets/bundle.js"))
                try:
                    self.assertEqual(js_resp.status_code, 200)
                    self.assertIn("javascript", js_resp["Content-Type"])
                    self.assertEqual(
                        b"".join(js_resp.streaming_content).decode("utf-8"),
                        "window.__ok = true;",
                    )
                finally:
                    js_resp.close()

                css_resp = view(factory.get("/assets/style.css"))
                try:
                    self.assertEqual(css_resp.status_code, 200)
                    self.assertIn("text/css", css_resp["Content-Type"])
                    b"".join(css_resp.streaming_content)
                finally:
                    css_resp.close()

                for bad_path in (
                    "/assets/missing.js",
                    "/../secret.txt",
                    r"/\\attacker\share\file.txt",
                    r"/assets\bundle.js",
                    "/assets/bad\x00.js",
                    "/C:/Windows/win.ini",
                ):
                    with self.assertRaises(Http404, msg=f"Expected 404 for {bad_path!r}"):
                        view(factory.get(bad_path))

            # Missing dist directory returns clear 503
            with override_settings(DESKTOP_CLIENT_DIST=tmp_path / "nonexistent"):
                missing_resp = view(factory.get("/"))
                self.assertEqual(missing_resp.status_code, 503)


class DesktopServerSmokeTests(TestCase):
    """End-to-end smoke test of backend/desktop_server.py over real HTTP (Waitress).

    Verifies ephemeral port binding + UCELTIC_READY banner, migrations + built-in
    corpus sync, SPA serving + React Router fallback, search + history + .docx
    export + user upload without login, persistence across restarts, and zero
    writes into BASE_DIR.
    """

    @staticmethod
    def _snapshot_tree(root: Path) -> dict[str, tuple[int, int]]:
        snapshot: dict[str, tuple[int, int]] = {}
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if d != "__pycache__"]
            for fname in filenames:
                if fname.endswith((".pyc", ".pyo")):
                    continue
                full = Path(dirpath) / fname
                try:
                    st = full.stat()
                except FileNotFoundError:
                    continue
                rel = str(full.relative_to(root))
                snapshot[rel] = (st.st_size, st.st_mtime_ns)
        return snapshot

    def _start_desktop_server(
        self, data_dir: Path, corpus_dir: Path, client_dist: Path
    ) -> tuple[subprocess.Popen, str]:
        backend_dir = Path(settings.BASE_DIR)
        server_script = backend_dir / "desktop_server.py"
        env = _clean_subprocess_env(data_dir)
        proc = subprocess.Popen(
            [
                sys.executable,
                str(server_script),
                "--host",
                "127.0.0.1",
                "--port",
                "0",
                "--data-dir",
                str(data_dir),
                "--corpus-dir",
                str(corpus_dir),
                "--client-dist",
                str(client_dist),
            ],
            cwd=backend_dir,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        base_url = None
        seen_lines: list[str] = []
        assert proc.stdout is not None
        for line in proc.stdout:
            seen_lines.append(line.rstrip())
            if line.startswith("UCELTIC_READY "):
                base_url = line.split(" ", 1)[1].strip()
                break
        if base_url is None:
            stderr_out = proc.stderr.read() if proc.stderr else ""
            proc.kill()
            proc.wait(timeout=5)
            self.fail(
                "desktop_server.py did not emit UCELTIC_READY.\n"
                f"stdout={seen_lines}\nstderr={stderr_out}"
            )
        return proc, base_url

    @staticmethod
    def _stop_server(proc: subprocess.Popen) -> None:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)
        if proc.stdout:
            proc.stdout.close()
        if proc.stderr:
            proc.stderr.close()

    def test_desktop_server_full_lifecycle_and_zero_base_dir_writes(self):
        import http.cookiejar
        import urllib.error
        import urllib.request

        backend_dir = Path(settings.BASE_DIR)
        before_snapshot = self._snapshot_tree(backend_dir)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            data_dir = tmp_path / "user_data"
            corpus_dir = tmp_path / "corpus"
            client_dist = tmp_path / "client_dist"
            corpus_dir.mkdir()
            (client_dist / "assets").mkdir(parents=True)

            (client_dist / "index.html").write_text(
                '<!doctype html><html><body><div id="root">uCeltic SPA</div></body></html>',
                encoding="utf-8",
            )
            (client_dist / "assets" / "app.js").write_text(
                'console.log("uceltic desktop");',
                encoding="utf-8",
            )
            (corpus_dir / "AcS_smoke.tei.xml").write_text(
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<TEI xmlns="http://www.tei-c.org/ns/1.0" xml:lang="ga">'
                "<teiHeader><fileDesc><titleStmt>"
                "<title>Acallam Smoke V1</title>"
                "</titleStmt></fileDesc></teiHeader>"
                "<text><body><p>Find mac Cumaill walked to Tara.</p></body></text>"
                "</TEI>",
                encoding="utf-8",
            )

            proc, base_url = self._start_desktop_server(data_dir, corpus_dir, client_dist)
            try:
                jar = http.cookiejar.CookieJar()
                opener = urllib.request.build_opener(
                    urllib.request.HTTPCookieProcessor(jar)
                )

                # 1. /api/health/ -> 200 + desktop_mode: true
                with opener.open(f"{base_url}/api/health/", timeout=10) as resp:
                    self.assertEqual(resp.status, 200)
                    self.assertEqual(
                        json.loads(resp.read().decode("utf-8")),
                        {"status": "ok", "desktop_mode": True},
                    )

                # 2. SPA root + React Router paths + built assets + non-SPA 404s
                for spa_route in ("/", "/workspace", "/guide"):
                    with opener.open(f"{base_url}{spa_route}", timeout=10) as resp:
                        self.assertEqual(resp.status, 200)
                        self.assertIn('id="root"', resp.read().decode("utf-8"))

                with opener.open(f"{base_url}/assets/app.js", timeout=10) as resp:
                    self.assertEqual(resp.status, 200)
                    self.assertIn("javascript", resp.headers.get("Content-Type", ""))
                    self.assertIn("uceltic desktop", resp.read().decode("utf-8"))

                for missing in ("/assets/missing.js", "/api/does-not-exist/"):
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        opener.open(f"{base_url}{missing}", timeout=10)
                    self.assertEqual(ctx.exception.code, 404)

                # Extract planted csrftoken cookie
                csrf_token = next(
                    (c.value for c in jar if c.name == "csrftoken"), None
                )
                self.assertTrue(csrf_token)

                # 3. Built-in corpus is pre-loaded and searchable without login
                with opener.open(f"{base_url}/api/tei/", timeout=10) as resp:
                    docs = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(len(docs), 1)
                self.assertEqual(docs[0]["title"], "Acallam Smoke V1")
                self.assertFalse(docs[0]["is_user_upload"])
                builtin_id = docs[0]["id"]

                search_req = urllib.request.Request(
                    f"{base_url}/api/search/",
                    data=json.dumps(
                        {"doc_id": builtin_id, "query": "Find mac Cumaill"}
                    ).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "X-CSRFToken": csrf_token,
                        "Origin": base_url,
                    },
                    method="POST",
                )
                with opener.open(search_req, timeout=10) as resp:
                    self.assertEqual(resp.status, 200)
                    hits = json.loads(resp.read().decode("utf-8"))["results"]
                self.assertGreaterEqual(len(hits), 1)

                # 4. Save search history & export .docx without login
                hist_req = urllib.request.Request(
                    f"{base_url}/api/search-history/",
                    data=json.dumps(
                        {
                            "query": "Find mac Cumaill",
                            "query_origin": "typed",
                            "window_size_ratio": 1.3,
                            "dissimilarity_threshold": 0.5,
                            "step_size": 1,
                            "top_k": 10,
                            "versions": [
                                {
                                    "title": "Acallam Smoke V1",
                                    "hits": [
                                        {
                                            "snippet": hits[0]["snippet"],
                                            "score": hits[0]["score"],
                                        }
                                    ],
                                }
                            ],
                        }
                    ).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "X-CSRFToken": csrf_token,
                        "Origin": base_url,
                    },
                    method="POST",
                )
                with opener.open(hist_req, timeout=10) as resp:
                    self.assertEqual(resp.status, 201)

                with opener.open(f"{base_url}/api/search-history/", timeout=10) as resp:
                    history = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(len(history), 1)
                entry_id = history[0]["id"]

                with opener.open(
                    f"{base_url}/api/search-history/{entry_id}/export/", timeout=10
                ) as resp:
                    self.assertEqual(resp.status, 200)
                    self.assertTrue(resp.read().startswith(b"PK"))

                # 5. User upload without login (persists with owner=local_researcher)
                boundary = "----uCelticDesktopTestBoundary"
                body = (
                    f"--{boundary}\r\n"
                    'Content-Disposition: form-data; name="file"; filename="local_note.txt"\r\n'
                    "Content-Type: text/plain\r\n\r\n"
                    "User private transcription text.\r\n"
                    f"--{boundary}--\r\n"
                ).encode("utf-8")
                upload_req = urllib.request.Request(
                    f"{base_url}/api/tei/upload/",
                    data=body,
                    headers={
                        "Content-Type": f"multipart/form-data; boundary={boundary}",
                        "X-CSRFToken": csrf_token,
                        "Origin": base_url,
                    },
                    method="POST",
                )
                with opener.open(upload_req, timeout=10) as resp:
                    self.assertEqual(resp.status, 201)
                    uploaded = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(uploaded["is_user_upload"])
                uploaded_id = uploaded["id"]
            finally:
                self._stop_server(proc)

            # 6. Update built-in XML and restart against the SAME data_dir
            (corpus_dir / "AcS_smoke.tei.xml").write_text(
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<TEI xmlns="http://www.tei-c.org/ns/1.0" xml:lang="ga">'
                "<teiHeader><fileDesc><titleStmt>"
                "<title>Acallam Smoke V2</title>"
                "</titleStmt></fileDesc></teiHeader>"
                "<text><body><p>Fionn mac Cumaill updated passage.</p></body></text>"
                "</TEI>",
                encoding="utf-8",
            )

            proc2, base_url2 = self._start_desktop_server(data_dir, corpus_dir, client_dist)
            try:
                with urllib.request.urlopen(f"{base_url2}/api/tei/", timeout=10) as resp:
                    docs2 = json.loads(resp.read().decode("utf-8"))
                by_id = {d["id"]: d for d in docs2}
                self.assertIn(builtin_id, by_id)
                self.assertEqual(by_id[builtin_id]["title"], "Acallam Smoke V2")
                self.assertIn(uploaded_id, by_id)
                self.assertTrue(by_id[uploaded_id]["is_user_upload"])

                with urllib.request.urlopen(
                    f"{base_url2}/api/search-history/", timeout=10
                ) as resp:
                    history2 = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(len(history2), 1)
                self.assertEqual(history2[0]["id"], entry_id)
            finally:
                self._stop_server(proc2)

            # SQLite DB uses WAL mode inside data_dir
            with contextlib.closing(
                sqlite3.connect(data_dir / "uceltic.sqlite3")
            ) as conn:
                mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
                self.assertEqual(mode.lower(), "wal")

        after_snapshot = self._snapshot_tree(backend_dir)
        self.assertEqual(
            before_snapshot,
            after_snapshot,
            msg="Desktop runtime must not create or modify any file inside BASE_DIR",
        )

    def test_desktop_server_rejects_non_loopback_host(self):
        from desktop_server import validate_loopback_host

        for ok_host in ("127.0.0.1", "localhost", "::1", "[::1]"):
            self.assertTrue(validate_loopback_host(ok_host))

        for bad_host in ("0.0.0.0", "::", "192.168.1.50", "example.com"):
            with self.assertRaises(ValueError):
                validate_loopback_host(bad_host)

        backend_dir = Path(settings.BASE_DIR)
        with tempfile.TemporaryDirectory() as tmp:
            result = subprocess.run(
                [
                    sys.executable,
                    str(backend_dir / "desktop_server.py"),
                    "--host",
                    "0.0.0.0",
                    "--port",
                    "0",
                    "--data-dir",
                    tmp,
                ],
                cwd=backend_dir,
                env=_clean_subprocess_env(tmp),
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("loopback", (result.stdout + result.stderr).lower())
