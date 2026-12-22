"""End-to-end API, privacy isolation, quota, search, and NameEntity tests for user uploads (#227)."""
import io
import os
import struct
import tempfile
import zlib

import docx
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.tei.models import NameEntity, TEIDocument

User = get_user_model()


def _tiny_png_bytes() -> bytes:
    def chunk(chunk_type: bytes, data: bytes) -> bytes:
        body = chunk_type + data
        return struct.pack("!I", len(data)) + body + struct.pack("!I", zlib.crc32(body) & 0xFFFFFFFF)

    ihdr = struct.pack("!IIBBBBB", 1, 1, 8, 6, 0, 0, 0)
    idat = zlib.compress(b"\x00\x00\x00\x00\x00")
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def _make_docx_bytes(paragraphs: list[str], include_image: bool = False) -> bytes:
    doc = docx.Document()
    for p in paragraphs:
        doc.add_paragraph(p)
    if include_image:
        doc.add_picture(io.BytesIO(_tiny_png_bytes()))
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


class UserUploadAPITests(APITestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self._override = override_settings(MEDIA_ROOT=self._tmpdir.name)
        self._override.enable()
        self.addCleanup(self._override.disable)
        self.addCleanup(self._tmpdir.cleanup)

        self.user_a = User.objects.create_user(
            username="alice", email="alice@example.com", password="pw-12345678"
        )
        self.user_b = User.objects.create_user(
            username="bob", email="bob@example.com", password="pw-12345678"
        )
        self.builtin = TEIDocument.objects.create(
            title="Built-in Witness",
            language="ga",
            parsed_json={"tag": "TEI"},
            anchors=[{"id": 0, "tag": "p", "line_no": None, "word_char_offsets": []}],
            word_array=[{"w": "acallam", "sep": " ", "a": 0}],
        )

    def _upload(self, name: str, content: bytes, content_type: str = "application/octet-stream"):
        f = SimpleUploadedFile(name, content, content_type=content_type)
        return self.client.post("/api/tei/upload/", {"file": f}, format="multipart")

    def test_web_defaults_disallow_local_auto_persistence(self):
        self.assertFalse(settings.ALLOW_LOCAL_AUTO_PERSISTENCE)
        self.assertEqual(settings.MAX_USER_UPLOADS, 20)
        self.assertEqual(settings.MAX_UPLOAD_BYTES, 5 * 1024 * 1024)
        self.assertIsNone(self.builtin.owner)

    def test_unauthenticated_upload_returns_401_or_403(self):
        resp = self._upload("notes.txt", b"Hello world")
        self.assertIn(resp.status_code, (401, 403))

    def test_authenticated_txt_upload_persists_and_is_searchable(self):
        self.client.force_authenticate(user=self.user_a)
        resp = self._upload("notes.txt", b"Find mac Cumaill walked to Tara.\n\nOisin followed.")
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.data["title"], "notes")
        self.assertTrue(resp.data["is_user_upload"])
        self.assertFalse(resp.data["has_skipped_images"])

        doc = TEIDocument.objects.get(pk=resp.data["id"])
        self.assertEqual(doc.owner, self.user_a)
        self.assertIsNotNone(doc.parsed_json)
        self.assertTrue(os.path.exists(doc.xml_file.path))

        # End-to-end search on the uploaded document.
        search_resp = self.client.post(
            "/api/search/",
            {"doc_id": doc.id, "query": "Find mac Cumaill"},
            format="json",
        )
        self.assertEqual(search_resp.status_code, 200)
        self.assertGreaterEqual(len(search_resp.data["results"]), 1)
        hit = search_resp.data["results"][0]
        for key in ("score", "snippet", "word_start", "word_end", "anchor_id"):
            self.assertIn(key, hit)
        self.assertIn("Find", hit["snippet"])

    def test_authenticated_docx_upload_reports_skipped_images_and_is_searchable(self):
        self.client.force_authenticate(user=self.user_a)
        raw = _make_docx_bytes(["Lismore manuscript excerpt here."], include_image=True)
        resp = self._upload("lismore.docx", raw)
        self.assertEqual(resp.status_code, 201)
        self.assertTrue(resp.data["has_skipped_images"])

        search_resp = self.client.post(
            "/api/search/",
            {"doc_id": resp.data["id"], "query": "Lismore manuscript"},
            format="json",
        )
        self.assertEqual(search_resp.status_code, 200)
        self.assertGreaterEqual(len(search_resp.data["results"]), 1)

    def test_authenticated_tei_upload_is_searchable(self):
        self.client.force_authenticate(user=self.user_a)
        tei_bytes = (
            b"<TEI><teiHeader><fileDesc><titleStmt><title>User Witness</title></titleStmt>"
            b"</fileDesc></teiHeader><text><body><p>Gleand Rois Enaig bidh dham</p></body></text></TEI>"
        )
        resp = self._upload("witness.tei", tei_bytes)
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.data["title"], "User Witness")
        self.assertFalse(resp.data["has_skipped_images"])

        search_resp = self.client.post(
            "/api/search/",
            {"doc_id": resp.data["id"], "query": "Gleand Rois Enaig"},
            format="json",
        )
        self.assertEqual(search_resp.status_code, 200)
        hit = search_resp.data["results"][0]
        for key in ("score", "snippet", "word_start", "word_end", "anchor_id"):
            self.assertIn(key, hit)
        self.assertIn("Gleand", hit["snippet"])

    def test_validation_errors_return_400_with_plain_english_messages(self):
        self.client.force_authenticate(user=self.user_a)

        # Legacy .doc
        resp_doc = self._upload("old.doc", b"legacy word")
        self.assertEqual(resp_doc.status_code, 400)
        self.assertIn("Save As → .docx", resp_doc.data["error"])

        # Empty file
        resp_empty = self._upload("empty.txt", b"   ")
        self.assertEqual(resp_empty.status_code, 400)
        self.assertIn("No text found in this file", resp_empty.data["error"])

        # Image-only .docx
        resp_img = self._upload("scan.docx", _make_docx_bytes([], include_image=True))
        self.assertEqual(resp_img.status_code, 400)
        self.assertIn("No text found in this file", resp_img.data["error"])

        # Oversized (> 5 MB)
        oversized = b"a" * (settings.MAX_UPLOAD_BYTES + 1)
        resp_big = self._upload("huge.txt", oversized)
        self.assertEqual(resp_big.status_code, 400)
        self.assertIn("File is too large (max 5 MB)", resp_big.data["error"])

        # Malformed .tei / .xml
        resp_bad_xml = self._upload("bad.tei", b"<TEI><broken>")
        self.assertEqual(resp_bad_xml.status_code, 400)
        self.assertIn("error", resp_bad_xml.data)

    def test_quota_blocks_21st_upload_and_delete_frees_slot(self):
        self.client.force_authenticate(user=self.user_a)
        with override_settings(MAX_USER_UPLOADS=2):
            r1 = self._upload("one.txt", b"First document text")
            r2 = self._upload("two.txt", b"Second document text")
            self.assertEqual(r1.status_code, 201)
            self.assertEqual(r2.status_code, 201)

            r3 = self._upload("three.txt", b"Third document text")
            self.assertEqual(r3.status_code, 400)
            self.assertIn("Upload limit reached (2 files)", r3.data["error"])

            # Deleting one frees a quota slot and removes file on disk.
            doc1 = TEIDocument.objects.get(pk=r1.data["id"])
            file_path = doc1.xml_file.path
            self.assertTrue(os.path.exists(file_path))

            del_resp = self.client.delete(f"/api/tei/{doc1.id}/")
            self.assertEqual(del_resp.status_code, 204)
            self.assertFalse(TEIDocument.objects.filter(pk=doc1.id).exists())
            self.assertFalse(os.path.exists(file_path))

            r4 = self._upload("four.txt", b"Fourth document text")
            self.assertEqual(r4.status_code, 201)

    def test_strict_cross_user_and_anonymous_isolation(self):
        self.client.force_authenticate(user=self.user_a)
        r = self._upload("private.txt", b"Secret research transcription")
        self.assertEqual(r.status_code, 201)
        doc_id = r.data["id"]

        # User A sees built-in + own upload in list
        list_a = self.client.get("/api/tei/")
        ids_a = {d["id"]: d for d in list_a.data}
        self.assertIn(self.builtin.id, ids_a)
        self.assertFalse(ids_a[self.builtin.id]["is_user_upload"])
        self.assertIn(doc_id, ids_a)
        self.assertTrue(ids_a[doc_id]["is_user_upload"])

        # User A can view detail
        self.assertEqual(self.client.get(f"/api/tei/{doc_id}/").status_code, 200)

        # User B cannot list, view, search, or delete User A's upload
        self.client.force_authenticate(user=self.user_b)
        list_b = self.client.get("/api/tei/")
        ids_b = [d["id"] for d in list_b.data]
        self.assertIn(self.builtin.id, ids_b)
        self.assertNotIn(doc_id, ids_b)

        self.assertEqual(self.client.get(f"/api/tei/{doc_id}/").status_code, 404)
        self.assertEqual(
            self.client.post("/api/search/", {"doc_id": doc_id, "query": "Secret"}, format="json").status_code,
            404,
        )
        self.assertIn(self.client.delete(f"/api/tei/{doc_id}/").status_code, (403, 404))
        self.assertTrue(TEIDocument.objects.filter(pk=doc_id).exists())

        # Anonymous cannot list, view, search, or delete User A's upload
        self.client.force_authenticate(user=None)
        list_anon = self.client.get("/api/tei/")
        self.assertNotIn(doc_id, [d["id"] for d in list_anon.data])
        self.assertEqual(self.client.get(f"/api/tei/{doc_id}/").status_code, 404)
        self.assertEqual(
            self.client.post("/api/search/", {"doc_id": doc_id, "query": "Secret"}, format="json").status_code,
            404,
        )
        self.assertIn(self.client.delete(f"/api/tei/{doc_id}/").status_code, (401, 403))

        # Nobody can delete built-in corpus documents via DELETE /api/tei/<pk>/
        self.client.force_authenticate(user=self.user_a)
        self.assertIn(self.client.delete(f"/api/tei/{self.builtin.id}/").status_code, (403, 404))
        self.assertTrue(TEIDocument.objects.filter(pk=self.builtin.id).exists())

    def test_user_uploaded_tei_does_not_pollute_shared_name_entity_registry(self):
        self.client.force_authenticate(user=self.user_a)
        tei_with_names = (
            b'<TEI><text><body><p>'
            b'<name type="person" nymRef="USER99">PrivateHero</name> '
            b'<name type="place" nymRef="SHARED1">PrivatePlace</name>'
            b'<name type="place" nymRef="SHARED1">PrivatePlace</name>'
            b'<name type="place" nymRef="SHARED1">PrivatePlace</name>'
            b'</p></body></text></TEI>'
        )
        resp = self._upload("private.tei", tei_with_names)
        self.assertEqual(resp.status_code, 201)

        # Neither USER99 nor SHARED1 should enter the shared corpus NameEntity table.
        self.assertFalse(NameEntity.objects.filter(code="USER99").exists())
        self.assertFalse(NameEntity.objects.filter(code="SHARED1").exists())

        # Even after a built-in document adds SHARED1 as a person, the user upload's
        # 3 place occurrences must NOT flip SHARED1's corpus-wide kind to place.
        builtin_xml = SimpleUploadedFile(
            "builtin.xml",
            b'<TEI><text><body><p><name type="person" nymRef="SHARED1">CorpusHero</name></p></body></text></TEI>',
        )
        TEIDocument.objects.create(title="Built-in Named", xml_file=builtin_xml)
        entity = NameEntity.objects.get(code="SHARED1")
        self.assertEqual(entity.kind, NameEntity.PERSON)
        self.assertFalse(NameEntity.objects.filter(code="USER99").exists())
