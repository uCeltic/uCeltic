"""Tests for idempotent built-in TEI corpus sync (#229).

Verifies first-run import, fast hash-based skip on restart, in-place update of
changed built-in XMLs, pruning of retired built-in XMLs, Work assignment, and
strict preservation of user-uploaded documents and search history.
"""
import os
from pathlib import Path
import tempfile
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase, override_settings

from apps.history.models import SearchHistoryEntry
from apps.tei.models import NameEntity, TEIDocument, Work

User = get_user_model()

ACS_SAMPLE_V1 = """<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0" xml:lang="ga">
  <teiHeader>
    <fileDesc>
      <titleStmt>
        <title>Acallam na Senórach: Test Witness</title>
      </titleStmt>
    </fileDesc>
  </teiHeader>
  <text>
    <body>
      <p><name type="person" nymRef="F64">Find</name> mac Cumaill spoke.</p>
    </body>
  </text>
</TEI>
"""

ACS_SAMPLE_V2 = """<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0" xml:lang="ga">
  <teiHeader>
    <fileDesc>
      <titleStmt>
        <title>Acallam na Senórach: Test Witness Revised</title>
      </titleStmt>
    </fileDesc>
  </teiHeader>
  <text>
    <body>
      <p><name type="person" nymRef="F64">Fionn</name> mac Cumaill answered at Tara.</p>
    </body>
  </text>
</TEI>
"""

OTHER_SAMPLE = """<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0" xml:lang="en">
  <teiHeader>
    <fileDesc>
      <titleStmt>
        <title>Standalone
        Sample   Text</title>
      </titleStmt>
    </fileDesc>
  </teiHeader>
  <text>
    <body>
      <p>Romeo and Juliet stood in Verona.</p>
    </body>
  </text>
</TEI>
"""


class BuiltinCorpusSyncTests(TestCase):
    def setUp(self):
        self._media_dir = tempfile.TemporaryDirectory()
        self._corpus_dir = tempfile.TemporaryDirectory()
        self._override = override_settings(MEDIA_ROOT=self._media_dir.name)
        self._override.enable()
        self.addCleanup(self._override.disable)
        self.addCleanup(self._media_dir.cleanup)
        self.addCleanup(self._corpus_dir.cleanup)

        self.corpus_path = Path(self._corpus_dir.name)
        self.user = User.objects.create_user(
            username="local_researcher",
            email="local_researcher@uceltic.local",
        )

    def _write_corpus_file(self, name: str, content: str) -> Path:
        path = self.corpus_path / name
        path.write_text(content, encoding="utf-8")
        return path

    def test_first_sync_imports_parses_assigns_work_and_second_sync_skips(self):
        from apps.tei.services.builtin_sync import sync_builtin_corpus

        self._write_corpus_file("AcS_test.tei.xml", ACS_SAMPLE_V1)
        self._write_corpus_file("sample.xml", OTHER_SAMPLE)
        # Non-TEI files in the directory must be ignored
        (self.corpus_path / "README.txt").write_text("ignore me", encoding="utf-8")

        first = sync_builtin_corpus(self.corpus_path)
        self.assertEqual(first.created, 2)
        self.assertEqual(first.updated, 0)
        self.assertEqual(first.skipped, 0)
        self.assertEqual(first.removed, 0)

        acs_doc = TEIDocument.objects.get(builtin_key="AcS_test.tei.xml")
        sample_doc = TEIDocument.objects.get(builtin_key="sample.xml")

        self.assertIsNone(acs_doc.owner)
        self.assertEqual(acs_doc.title, "Acallam na Senórach: Test Witness")
        self.assertEqual(acs_doc.language, "ga")
        self.assertEqual(acs_doc.work.slug, "acallam-na-senorach")
        self.assertIsNotNone(acs_doc.parsed_json)
        self.assertGreater(len(acs_doc.word_array), 0)
        self.assertTrue(NameEntity.objects.filter(code="F64").exists())
        # File stored in MEDIA_ROOT, not BASE_DIR
        self.assertTrue(
            os.path.realpath(acs_doc.xml_file.path).startswith(
                os.path.realpath(self._media_dir.name) + os.sep
            )
        )

        self.assertIsNone(sample_doc.owner)
        self.assertIsNone(sample_doc.work)
        # Multiline whitespace in XML title is collapsed cleanly
        self.assertEqual(sample_doc.title, "Standalone Sample Text")

        # Second sync with unchanged files skips all parsing
        with patch("apps.tei.signals.parse_tei") as mock_parse:
            second = sync_builtin_corpus(self.corpus_path)

        self.assertEqual(second.created, 0)
        self.assertEqual(second.updated, 0)
        self.assertEqual(second.skipped, 2)
        self.assertEqual(second.removed, 0)
        mock_parse.assert_not_called()

    def test_updating_and_removing_builtin_xml_preserves_user_uploads_and_history(self):
        from apps.tei.services.builtin_sync import sync_builtin_corpus

        self._write_corpus_file("AcS_test.tei.xml", ACS_SAMPLE_V1)
        self._write_corpus_file("sample.xml", OTHER_SAMPLE)
        sync_builtin_corpus(self.corpus_path)

        acs_before = TEIDocument.objects.get(builtin_key="AcS_test.tei.xml")
        old_pk = acs_before.pk
        old_sha = acs_before.builtin_sha256
        old_file_path = acs_before.xml_file.path

        # Create a user-owned uploaded TEIDocument and a SearchHistoryEntry
        user_upload = TEIDocument.objects.create(
            title="My Private Notes",
            owner=self.user,
            uploaded_by=self.user,
            xml_file=SimpleUploadedFile(
                "private.xml",
                b"<TEI><text><body><p>Private user transcription.</p></body></text></TEI>",
            ),
        )
        # Also create a non-builtin doc with owner=None, builtin_key=None (e.g. admin upload)
        manual_doc = TEIDocument.objects.create(
            title="Manual Admin Doc",
            owner=None,
            builtin_key=None,
            xml_file=SimpleUploadedFile(
                "manual.xml",
                b"<TEI><text><body><p>Manual corpus text.</p></body></text></TEI>",
            ),
        )
        history_entry = SearchHistoryEntry.objects.capture(
            user=self.user,
            query="Find mac Cumaill",
            query_origin="typed",
            window_size_ratio=1.3,
            dissimilarity_threshold=0.5,
            step_size=1,
            top_k=10,
            versions=[{"title": acs_before.title, "hits": [{"snippet": "Find", "score": 0.0}]}],
        )

        # Modify AcS_test.tei.xml and delete sample.xml
        self._write_corpus_file("AcS_test.tei.xml", ACS_SAMPLE_V2)
        (self.corpus_path / "sample.xml").unlink()

        with self.captureOnCommitCallbacks(execute=True):
            result = sync_builtin_corpus(self.corpus_path)
        self.assertEqual(result.created, 0)
        self.assertEqual(result.updated, 1)
        self.assertEqual(result.skipped, 0)
        self.assertEqual(result.removed, 1)

        # Updated built-in doc kept its PK and refreshed its content & hash
        acs_after = TEIDocument.objects.get(pk=old_pk)
        self.assertNotEqual(acs_after.builtin_sha256, old_sha)
        self.assertEqual(acs_after.title, "Acallam na Senórach: Test Witness Revised")
        words = [w["w"] for w in acs_after.word_array]
        self.assertIn("Tara", words)
        if old_file_path != acs_after.xml_file.path:
            self.assertFalse(os.path.exists(old_file_path))

        # Retired built-in doc was removed
        self.assertFalse(TEIDocument.objects.filter(builtin_key="sample.xml").exists())

        # User upload, manual doc, and search history are completely untouched!
        self.assertTrue(TEIDocument.objects.filter(pk=user_upload.pk, owner=self.user).exists())
        self.assertTrue(TEIDocument.objects.filter(pk=manual_doc.pk, owner__isnull=True).exists())
        self.assertTrue(SearchHistoryEntry.objects.filter(pk=history_entry.pk, user=self.user).exists())

    def test_management_command_syncs_bundled_corpus_directory(self):
        self._write_corpus_file("AcS_cmd.tei.xml", ACS_SAMPLE_V1)
        call_command("sync_builtin_tei", corpus_dir=str(self.corpus_path), verbosity=0)
        self.assertTrue(
            TEIDocument.objects.filter(
                builtin_key="AcS_cmd.tei.xml", owner__isnull=True
            ).exists()
        )

    def test_real_bundled_backend_tei_directory_syncs_cleanly(self):
        from apps.tei.services.builtin_sync import sync_builtin_corpus

        bundled_dir = Path(settings.BASE_DIR) / "tei"
        expected_files = sorted(
            p.name for p in bundled_dir.iterdir() if p.is_file() and p.suffix.lower() in {".xml", ".tei"}
        )
        self.assertGreaterEqual(len(expected_files), 4)

        summary = sync_builtin_corpus(bundled_dir)
        self.assertEqual(summary.created, len(expected_files))
        self.assertEqual(summary.failed, 0)

        acallam_work = Work.objects.get(slug="acallam-na-senorach")
        acallam_docs = TEIDocument.objects.filter(work=acallam_work, owner__isnull=True)
        self.assertEqual(acallam_docs.count(), 4)
        for doc in TEIDocument.objects.filter(owner__isnull=True, builtin_key__isnull=False):
            self.assertIsNotNone(doc.parsed_json, msg=f"{doc.builtin_key} failed to parse")
            self.assertGreater(len(doc.word_array or []), 0)

    def test_malformed_builtin_xml_update_does_not_clobber_existing_valid_doc(self):
        from apps.tei.services.builtin_sync import sync_builtin_corpus

        self._write_corpus_file("AcS_test.tei.xml", ACS_SAMPLE_V1)
        sync_builtin_corpus(self.corpus_path)
        before = TEIDocument.objects.get(builtin_key="AcS_test.tei.xml")

        # Overwrite with broken XML
        self._write_corpus_file("AcS_test.tei.xml", "<TEI><broken>")
        result = sync_builtin_corpus(self.corpus_path)

        self.assertEqual(result.failed, 1)
        self.assertEqual(result.updated, 0)
        after = TEIDocument.objects.get(pk=before.pk)
        self.assertEqual(after.builtin_sha256, before.builtin_sha256)
        self.assertEqual(after.title, before.title)

    def test_well_formed_non_tei_xml_update_preserves_existing_valid_doc(self):
        from apps.tei.services.builtin_sync import sync_builtin_corpus

        self._write_corpus_file("AcS_test.tei.xml", ACS_SAMPLE_V1)
        sync_builtin_corpus(self.corpus_path)
        before = TEIDocument.objects.get(builtin_key="AcS_test.tei.xml")
        before_file_path = before.xml_file.path
        before_parsed_json = before.parsed_json
        before_word_array = before.word_array

        # Overwrite with well-formed XML whose root is NOT <TEI>/<teiCorpus>
        self._write_corpus_file("AcS_test.tei.xml", "<doc><p>not tei</p></doc>")
        with self.captureOnCommitCallbacks(execute=True):
            result = sync_builtin_corpus(self.corpus_path)

        self.assertEqual(result.failed, 1)
        self.assertEqual(result.updated, 0)
        after = TEIDocument.objects.get(pk=before.pk)
        self.assertEqual(after.builtin_sha256, before.builtin_sha256)
        self.assertEqual(after.title, before.title)
        self.assertEqual(after.parsed_json, before_parsed_json)
        self.assertEqual(after.word_array, before_word_array)
        self.assertEqual(after.xml_file.path, before_file_path)
        self.assertTrue(os.path.exists(before_file_path))
