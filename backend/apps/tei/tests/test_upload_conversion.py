"""Tests for converting and validating user uploads (.txt, .docx, .tei, .xml) (#227)."""
import io
import struct
import zipfile
import zlib
from xml.etree import ElementTree as ET

import docx
from django.test import SimpleTestCase
from lxml import etree

from apps.tei.services.parse import parse_tei
from apps.tei.services.upload import UploadValidationError, prepare_upload_tei


def _tiny_png_bytes() -> bytes:
    """Build a valid 1x1 transparent PNG in memory for python-docx image tests."""
    def chunk(chunk_type: bytes, data: bytes) -> bytes:
        body = chunk_type + data
        return struct.pack("!I", len(data)) + body + struct.pack("!I", zlib.crc32(body) & 0xFFFFFFFF)

    ihdr = struct.pack("!IIBBBBB", 1, 1, 8, 6, 0, 0, 0)
    idat = zlib.compress(b"\x00\x00\x00\x00\x00")
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def _make_docx_bytes(
    paragraphs: list[str] | None = None,
    tables: list[list[list[str]]] | None = None,
    include_image: bool = False,
) -> bytes:
    doc = docx.Document()
    for text in paragraphs or []:
        doc.add_paragraph(text)
    for table_rows in tables or []:
        if not table_rows:
            continue
        tbl = doc.add_table(rows=len(table_rows), cols=len(table_rows[0]))
        for r_idx, row in enumerate(table_rows):
            for c_idx, cell_text in enumerate(row):
                tbl.cell(r_idx, c_idx).text = cell_text
    if include_image:
        doc.add_picture(io.BytesIO(_tiny_png_bytes()))
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


class TxtConversionTests(SimpleTestCase):
    def test_wraps_txt_into_minimal_compliant_tei_with_metadata_and_paragraphs(self):
        raw = b"First paragraph here.\n\nSecond paragraph here.\n"
        result = prepare_upload_tei(raw, filename="field_notes.txt", uploader_name="researcher1")

        self.assertFalse(result.has_skipped_images)
        self.assertEqual(result.title, "field_notes")
        self.assertTrue(result.local_uuid)

        root = etree.fromstring(result.xml_bytes)
        self.assertEqual(root.tag, "TEI")
        self.assertEqual(root.findtext(".//titleStmt/title"), "field_notes.txt")
        self.assertEqual(root.findtext(".//respStmt/resp"), "uploaded by")
        self.assertEqual(root.findtext(".//respStmt/name"), "researcher1")
        self.assertEqual(
            root.findtext('.//publicationStmt/idno[@type="local-uuid"]'),
            result.local_uuid,
        )
        date_el = root.find(".//publicationStmt/date")
        self.assertIsNotNone(date_el)
        self.assertTrue(date_el.get("when", "").endswith("Z") or "+" in date_el.get("when", ""))
        self.assertEqual(
            root.findtext(".//sourceDesc/p"),
            "Converted from local TXT (field_notes.txt)",
        )
        paragraphs = [p.text for p in root.findall(".//text/body/p")]
        self.assertEqual(paragraphs, ["First paragraph here.", "Second paragraph here."])

        # Output must pass the existing TEI parser cleanly.
        tree, anchors, word_array = parse_tei(result.xml_bytes)
        self.assertEqual(tree["tag"], "TEI")
        self.assertGreater(len(anchors), 0)
        self.assertEqual([w["w"] for w in word_array], ["First", "paragraph", "here", "Second", "paragraph", "here"])

    def test_splits_single_newline_txt_into_separate_paragraphs(self):
        raw = b"Line one\nLine two\nLine three"
        result = prepare_upload_tei(raw, filename="lines.txt", uploader_name="alice")
        root = etree.fromstring(result.xml_bytes)
        paragraphs = [p.text for p in root.findall(".//text/body/p")]
        self.assertEqual(paragraphs, ["Line one", "Line two", "Line three"])

    def test_escapes_xml_special_chars_and_strips_illegal_control_chars(self):
        raw = "A & B < C > D\x00\x01\x07\x0b\x0c\x1f end".encode("utf-8")
        result = prepare_upload_tei(raw, filename="draft & <v1>.txt", uploader_name="u&1")

        # Must parse as strictly well-formed XML with both stdlib and lxml.
        ET.fromstring(result.xml_bytes)
        root = etree.fromstring(result.xml_bytes)
        self.assertEqual(root.findtext(".//titleStmt/title"), "draft & <v1>.txt")
        self.assertEqual(root.findtext(".//respStmt/name"), "u&1")
        self.assertEqual(root.findtext(".//text/body/p"), "A & B < C > D end")

    def test_defaults_uploader_name_to_anonymous_when_blank(self):
        result = prepare_upload_tei(b"Hello world", filename="note.txt")
        root = etree.fromstring(result.xml_bytes)
        self.assertEqual(root.findtext(".//respStmt/name"), "anonymous")

    def test_assigns_unique_uuid_for_same_filename(self):
        r1 = prepare_upload_tei(b"Hello", filename="same.txt", uploader_name="a")
        r2 = prepare_upload_tei(b"Hello", filename="same.txt", uploader_name="a")
        self.assertNotEqual(r1.local_uuid, r2.local_uuid)


class DocxConversionTests(SimpleTestCase):
    def test_extracts_paragraphs_and_table_cells_into_tei(self):
        raw = _make_docx_bytes(
            paragraphs=["Opening prose."],
            tables=[[["Header A", "Header B"], ["Cell one", "Cell two"]]],
        )
        result = prepare_upload_tei(raw, filename="study.docx", uploader_name="scholar")

        self.assertFalse(result.has_skipped_images)
        root = etree.fromstring(result.xml_bytes)
        self.assertEqual(
            root.findtext(".//sourceDesc/p"),
            "Converted from local DOCX (study.docx)",
        )
        body_text = " ".join(p.text or "" for p in root.findall(".//text/body/p"))
        self.assertIn("Opening prose.", body_text)
        self.assertIn("Header A", body_text)
        self.assertIn("Cell two", body_text)

    def test_detects_skipped_images_in_mixed_docx(self):
        raw = _make_docx_bytes(paragraphs=["Caption with real text."], include_image=True)
        result = prepare_upload_tei(raw, filename="illustrated.docx", uploader_name="scholar")

        self.assertTrue(result.has_skipped_images)
        root = etree.fromstring(result.xml_bytes)
        self.assertEqual([p.text for p in root.findall(".//text/body/p")], ["Caption with real text."])

    def test_rejects_image_only_docx_with_plain_english_message(self):
        raw = _make_docx_bytes(paragraphs=[], include_image=True)
        with self.assertRaises(UploadValidationError) as ctx:
            prepare_upload_tei(raw, filename="scan.docx", uploader_name="scholar")
        self.assertEqual(
            str(ctx.exception),
            "No text found in this file. This file looks like scanned images. Only documents with selectable text can be opened.",
        )


class ValidationRejectionTests(SimpleTestCase):
    def test_rejects_legacy_doc_with_exact_copy(self):
        with self.assertRaises(UploadValidationError) as ctx:
            prepare_upload_tei(b"fake doc", filename="old.doc", uploader_name="scholar")
        self.assertEqual(
            str(ctx.exception),
            "Please save as .docx first. This older Word format isn't supported. Open it in Word and choose Save As → .docx.",
        )

    def test_rejects_empty_txt_file(self):
        with self.assertRaises(UploadValidationError) as ctx:
            prepare_upload_tei(b"   \n\t  ", filename="blank.txt", uploader_name="scholar")
        self.assertEqual(
            str(ctx.exception),
            "No text found in this file. This file looks like scanned images. Only documents with selectable text can be opened.",
        )

    def test_rejects_malformed_xml_and_non_tei_root(self):
        with self.assertRaises(UploadValidationError) as ctx:
            prepare_upload_tei(b"<TEI><unclosed>", filename="broken.tei", uploader_name="scholar")
        self.assertNotIn("schema", str(ctx.exception).lower())

        with self.assertRaises(UploadValidationError):
            prepare_upload_tei(b"<html><body>Hello</body></html>", filename="not_tei.xml", uploader_name="scholar")

    def test_accepts_valid_tei_xml_without_rewrapping(self):
        raw = b"""<TEI><teiHeader><fileDesc><titleStmt><title>My Witness</title></titleStmt></fileDesc></teiHeader><text><body><p>Find mac Cumaill</p></body></text></TEI>"""
        result = prepare_upload_tei(raw, filename="witness.tei", uploader_name="scholar")
        self.assertEqual(result.xml_bytes, raw)
        self.assertEqual(result.title, "My Witness")
        self.assertFalse(result.has_skipped_images)


class UploadSecurityTests(SimpleTestCase):
    def test_rejects_docx_zip_bomb_exceeding_uncompressed_limit(self):
        # Start from a real valid .docx and append a 60 MB zero-filled member
        # (compresses to ~60 KB). Without a zip-bomb check, python-docx opens
        # this cleanly; with the guard, it must be rejected before parsing.
        base_docx = _make_docx_bytes(paragraphs=["Innocent looking text."])
        buf = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(base_docx), "r") as src, zipfile.ZipFile(
            buf, "w", compression=zipfile.ZIP_DEFLATED
        ) as dst:
            for item in src.infolist():
                dst.writestr(item, src.read(item.filename))
            dst.writestr("word/media/bomb.bin", b"\x00" * (60 * 1024 * 1024))
        raw = buf.getvalue()
        self.assertLess(len(raw), 5 * 1024 * 1024)

        with self.assertRaises(UploadValidationError):
            prepare_upload_tei(raw, filename="bomb.docx", uploader_name="attacker")

    def test_rejects_docx_with_excessive_zip_entries(self):
        base_docx = _make_docx_bytes(paragraphs=["Innocent text."])
        buf = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(base_docx), "r") as src, zipfile.ZipFile(
            buf, "w", compression=zipfile.ZIP_DEFLATED
        ) as dst:
            for item in src.infolist():
                dst.writestr(item, src.read(item.filename))
            for i in range(1005):
                dst.writestr(f"extra/entry_{i}.txt", b"x")
        with self.assertRaises(UploadValidationError):
            prepare_upload_tei(buf.getvalue(), filename="many.docx", uploader_name="attacker")

    def test_rejects_xxe_external_entity_declaration_in_user_tei(self):
        xxe = (
            b'<?xml version="1.0"?>'
            b'<!DOCTYPE TEI [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>'
            b"<TEI><text><body><p>Prefix &xxe; suffix</p></body></text></TEI>"
        )
        with self.assertRaises(UploadValidationError):
            prepare_upload_tei(xxe, filename="xxe.tei", uploader_name="attacker")

    def test_rejects_internal_entity_expansion_bomb_in_user_tei(self):
        bomb = (
            b'<?xml version="1.0"?>'
            b'<!DOCTYPE TEI ['
            b'<!ENTITY a "aaaaaaaaaa">'
            b'<!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">'
            b'<!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">'
            b'<!ENTITY d "&c;&c;&c;&c;&c;&c;&c;&c;&c;&c;">'
            b"]>"
            b"<TEI><text><body><p>&d;</p></body></text></TEI>"
        )
        with self.assertRaises(UploadValidationError):
            prepare_upload_tei(bomb, filename="laughs.xml", uploader_name="attacker")

    def test_sanitizes_path_traversal_filenames(self):
        for evil_name in ("../../evil.txt", "..\\..\\secret.txt"):
            with self.subTest(evil_name=evil_name):
                result = prepare_upload_tei(
                    b"Safe body text.", filename=evil_name, uploader_name="user1"
                )
                self.assertNotIn("..", result.title)
                self.assertNotIn("/", result.title)
                self.assertNotIn("\\", result.title)
                root = etree.fromstring(result.xml_bytes)
                header_title = root.findtext(".//titleStmt/title")
                self.assertNotIn("..", header_title)
                self.assertNotIn("/", header_title)
                self.assertNotIn("\\", header_title)
