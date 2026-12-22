"""Validation and minimal TEI XML conversion for user-uploaded files (#227)."""
from dataclasses import dataclass
from datetime import datetime, timezone
import io
from pathlib import Path
import re
import uuid
import zipfile
from xml.sax.saxutils import escape as xml_escape

import docx
from lxml import etree

from .meta_extract import extract_meta
from .parse import make_xml_parser, parse_tei, strip_ns

ALLOWED_EXTENSIONS = {".txt", ".docx", ".tei", ".xml"}
MAX_DOCX_ENTRIES = 1000
MAX_DOCX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024

ERR_LEGACY_DOC = (
    "Please save as .docx first. This older Word format isn't supported. "
    "Open it in Word and choose Save As → .docx."
)
ERR_NO_TEXT = (
    "No text found in this file. This file looks like scanned images. "
    "Only documents with selectable text can be opened."
)
ERR_UNSUPPORTED = (
    "Unsupported file type. Please choose a .txt, .docx, .tei, or .xml file."
)
ERR_MALFORMED_TEI = (
    "This file could not be read. Please check that it is a complete TEI XML file."
)
ERR_DAMAGED_DOCX = (
    "This Word file could not be read. Please check that it is not damaged and try again."
)

# XML 1.0 forbids these control characters even when entity-escaped.
_ILLEGAL_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0B\x0C\x0E-\x1F]")
_BLANK_LINE_SPLIT_RE = re.compile(r"\n[ \t]*\n+")
_DOCX_IMAGE_TAGS = {"drawing", "pict", "blip", "chart", "imagedata", "object"}
_XML_DTD_OR_ENTITY_RE = re.compile(rb"<!\s*(DOCTYPE|ENTITY)\b", re.IGNORECASE)


class UploadValidationError(ValueError):
    """Plain-English validation failure suitable for direct display to users."""


@dataclass(frozen=True)
class PreparedUpload:
    xml_bytes: bytes
    title: str
    local_uuid: str
    has_skipped_images: bool


def size_limit_error(max_bytes: int) -> str:
    mb = max_bytes / (1024 * 1024)
    label = f"{int(mb)} MB" if mb.is_integer() else f"{mb:.1f} MB"
    return (
        f"File is too large (max {label}). "
        "Please split this file into smaller parts and try again."
    )


def quota_limit_error(max_uploads: int) -> str:
    return (
        f"Upload limit reached ({max_uploads} files). "
        "Delete an older upload in My Uploads to add a new one."
    )


def _clean_xml_text(text: str) -> str:
    return _ILLEGAL_XML_CTRL_RE.sub("", text)


def _build_minimal_tei(
    paragraphs: list[str],
    *,
    original_filename: str,
    source_format: str,
    uploader_name: str,
    local_uuid: str,
) -> bytes:
    safe_filename = xml_escape(_clean_xml_text(original_filename))
    safe_uploader = xml_escape(_clean_xml_text(uploader_name.strip() or "anonymous"))
    timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    body_lines = [
        f"      <p>{xml_escape(_clean_xml_text(p))}</p>"
        for p in paragraphs
    ]
    body_xml = "\n".join(body_lines)

    tei_xml = (
        "<TEI>\n"
        "  <teiHeader>\n"
        "    <fileDesc>\n"
        "      <titleStmt>\n"
        f"        <title>{safe_filename}</title>\n"
        "        <respStmt>\n"
        "          <resp>uploaded by</resp>\n"
        f"          <name>{safe_uploader}</name>\n"
        "        </respStmt>\n"
        "      </titleStmt>\n"
        "      <publicationStmt>\n"
        f'        <idno type="local-uuid">{local_uuid}</idno>\n'
        f'        <date when="{timestamp}"/>\n'
        "      </publicationStmt>\n"
        "      <sourceDesc>\n"
        f"        <p>Converted from local {source_format} ({safe_filename})</p>\n"
        "      </sourceDesc>\n"
        "    </fileDesc>\n"
        "  </teiHeader>\n"
        "  <text>\n"
        "    <body>\n"
        f"{body_xml}\n"
        "    </body>\n"
        "  </text>\n"
        "</TEI>\n"
    )
    return tei_xml.encode("utf-8")


def _decode_txt(raw_bytes: bytes) -> str:
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            return raw_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _split_txt_paragraphs(text: str) -> list[str]:
    normalized = _clean_xml_text(text).replace("\r\n", "\n").replace("\r", "\n")
    if _BLANK_LINE_SPLIT_RE.search(normalized):
        raw_parts = _BLANK_LINE_SPLIT_RE.split(normalized)
    else:
        raw_parts = normalized.split("\n")
    return [part.strip() for part in raw_parts if part.strip()]


def _paragraph_text(p_el) -> str:
    # python-docx's CT_P overrides `.text` (and CT_R overrides `.text` too),
    # so lxml's `.itertext()` would triple-count each run. Reading `p_el.text`
    # returns the exact paragraph text while skipping drawing/media nodes.
    return p_el.text or ""


def _extract_docx_table_rows(tbl_el) -> list[str]:
    rows: list[str] = []
    for child in tbl_el:
        if strip_ns(child.tag) != "tr":
            continue
        cell_texts: list[str] = []
        seen_tcs: set[int] = set()
        for cell in child:
            if strip_ns(cell.tag) != "tc" or id(cell) in seen_tcs:
                continue
            seen_tcs.add(id(cell))
            cell_parts: list[str] = []
            for cell_child in cell:
                tag = strip_ns(cell_child.tag)
                if tag == "p":
                    cleaned = _clean_xml_text(_paragraph_text(cell_child)).strip()
                    if cleaned:
                        cell_parts.append(cleaned)
                elif tag == "tbl":
                    cell_parts.extend(_extract_docx_table_rows(cell_child))
            if cell_parts:
                cell_texts.append(" ".join(cell_parts))
        if cell_texts:
            rows.append("  ".join(cell_texts))
    return rows


def _docx_has_embedded_media(document) -> bool:
    if len(document.inline_shapes) > 0:
        return True
    for el in document.element.body.iter():
        if isinstance(el.tag, str) and strip_ns(el.tag) in _DOCX_IMAGE_TAGS:
            return True
    for rel in document.part.rels.values():
        reltype = getattr(rel, "reltype", "") or ""
        if reltype.endswith("/image") or reltype.endswith("/chart"):
            return True
    return False


def _validate_docx_archive(raw_bytes: bytes) -> None:
    """Reject corrupt, encrypted, or zip-bomb .docx archives before python-docx reads them."""
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            infos = zf.infolist()
            if len(infos) > MAX_DOCX_ENTRIES:
                raise UploadValidationError(ERR_DAMAGED_DOCX)
            total_uncompressed = 0
            for info in infos:
                if info.flag_bits & 0x1:
                    raise UploadValidationError(ERR_DAMAGED_DOCX)
                total_uncompressed += info.file_size
                if total_uncompressed > MAX_DOCX_UNCOMPRESSED_BYTES:
                    raise UploadValidationError(ERR_DAMAGED_DOCX)
    except UploadValidationError:
        raise
    except (zipfile.BadZipFile, OSError) as exc:
        raise UploadValidationError(ERR_DAMAGED_DOCX) from exc


def _reject_untrusted_xml_declarations(raw_bytes: bytes) -> None:
    """Block DOCTYPE and ENTITY declarations in untrusted user XML uploads."""
    if _XML_DTD_OR_ENTITY_RE.search(raw_bytes):
        raise UploadValidationError(ERR_MALFORMED_TEI)
    try:
        root = etree.fromstring(raw_bytes, parser=make_xml_parser(resolve_entities=False))
    except etree.XMLSyntaxError as exc:
        raise UploadValidationError(ERR_MALFORMED_TEI) from exc
    docinfo = root.getroottree().docinfo
    if docinfo.doctype or docinfo.internalDTD is not None:
        raise UploadValidationError(ERR_MALFORMED_TEI)


def _extract_docx_content(raw_bytes: bytes) -> tuple[list[str], bool]:
    _validate_docx_archive(raw_bytes)
    try:
        document = docx.Document(io.BytesIO(raw_bytes))
    except Exception as exc:
        raise UploadValidationError(ERR_DAMAGED_DOCX) from exc

    paragraphs: list[str] = []
    for child in document.element.body:
        if not isinstance(child.tag, str):
            continue
        tag = strip_ns(child.tag)
        if tag == "p":
            cleaned = _clean_xml_text(_paragraph_text(child)).strip()
            if cleaned:
                paragraphs.append(cleaned)
        elif tag == "tbl":
            paragraphs.extend(_extract_docx_table_rows(child))

    has_skipped_images = _docx_has_embedded_media(document)
    return paragraphs, has_skipped_images


def prepare_upload_tei(
    raw_bytes: bytes,
    *,
    filename: str,
    uploader_name: str = "anonymous",
) -> PreparedUpload:
    """Validate and prepare an uploaded file as TEI XML bytes + metadata."""
    clean_name = filename.replace("\\", "/").rsplit("/", 1)[-1] or "document"
    path = Path(clean_name)
    ext = path.suffix.lower()

    if ext == ".doc":
        raise UploadValidationError(ERR_LEGACY_DOC)
    if ext not in ALLOWED_EXTENSIONS:
        raise UploadValidationError(ERR_UNSUPPORTED)

    local_uuid = str(uuid.uuid4())
    fallback_title = _clean_xml_text(path.stem or clean_name).strip() or "Untitled"

    if ext == ".txt":
        paragraphs = _split_txt_paragraphs(_decode_txt(raw_bytes))
        if not paragraphs:
            raise UploadValidationError(ERR_NO_TEXT)
        xml_bytes = _build_minimal_tei(
            paragraphs,
            original_filename=clean_name,
            source_format="TXT",
            uploader_name=uploader_name,
            local_uuid=local_uuid,
        )
        return PreparedUpload(
            xml_bytes=xml_bytes,
            title=fallback_title[:500],
            local_uuid=local_uuid,
            has_skipped_images=False,
        )

    if ext == ".docx":
        paragraphs, has_skipped_images = _extract_docx_content(raw_bytes)
        if not paragraphs:
            raise UploadValidationError(ERR_NO_TEXT)
        xml_bytes = _build_minimal_tei(
            paragraphs,
            original_filename=clean_name,
            source_format="DOCX",
            uploader_name=uploader_name,
            local_uuid=local_uuid,
        )
        return PreparedUpload(
            xml_bytes=xml_bytes,
            title=fallback_title[:500],
            local_uuid=local_uuid,
            has_skipped_images=has_skipped_images,
        )

    # .tei / .xml: skip wrapping, reject DOCTYPE/ENTITY declarations, and
    # validate directly through parse_tei().
    if not raw_bytes.strip():
        raise UploadValidationError(ERR_NO_TEXT)
    _reject_untrusted_xml_declarations(raw_bytes)
    try:
        tree, _anchors, word_array = parse_tei(raw_bytes)
    except (etree.XMLSyntaxError, ValueError) as exc:
        raise UploadValidationError(ERR_MALFORMED_TEI) from exc

    if not word_array:
        raise UploadValidationError(ERR_NO_TEXT)

    meta = extract_meta(tree)
    title = (meta.get("title") or fallback_title).strip()[:500]
    return PreparedUpload(
        xml_bytes=raw_bytes,
        title=title or fallback_title[:500],
        local_uuid=local_uuid,
        has_skipped_images=False,
    )
