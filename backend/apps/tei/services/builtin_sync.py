"""Idempotent built-in TEI corpus synchronization for desktop mode (#229).

Scans the bundled corpus directory (default `backend/tei/`), computes each XML
file's SHA-256 digest, and syncs ONLY built-in corpus documents
(`owner=None`, `builtin_key != None`):

- First launch: imports and parses every bundled XML so texts are searchable
  immediately with zero manual setup.
- Subsequent launches: compares SHA-256 hashes and skips unchanged files in
  milliseconds without re-parsing or writing to disk.
- App upgrades: re-parses modified built-in XMLs in place (preserving PK) and
  prunes retired built-in XMLs, while NEVER modifying or deleting user uploads
  (`owner != None`), manual admin records (`builtin_key=None`), or search
  history.
"""
from dataclasses import dataclass
import hashlib
import logging
from pathlib import Path
import re

from django.conf import settings
from django.core.files.base import ContentFile
from django.db import transaction
from lxml import etree

from ..models import TEIDocument, Work
from .parse import make_xml_parser, parse_tei

logger = logging.getLogger(__name__)

SUPPORTED_EXTENSIONS = {".xml", ".tei"}
ACALLAM_WORK_SLUG = "acallam-na-senorach"
XML_LANG_ATTR = "{http://www.w3.org/XML/1998/namespace}lang"
_WHITESPACE_RE = re.compile(r"\s+")


@dataclass
class SyncSummary:
    created: int = 0
    updated: int = 0
    skipped: int = 0
    removed: int = 0
    failed: int = 0


def _collapse_ws(value: str) -> str:
    return _WHITESPACE_RE.sub(" ", value).strip()


def _extract_header_info(raw_bytes: bytes, fallback_title: str) -> tuple[str, str]:
    """Extract clean (title, language) from TEI XML header without external entities.

    Raises `etree.XMLSyntaxError` on malformed XML so sync never overwrites a
    valid built-in document with corrupt input.
    """
    root = etree.fromstring(raw_bytes, parser=make_xml_parser(resolve_entities=False))
    language = (
        root.attrib.get(XML_LANG_ATTR) or root.attrib.get("lang") or ""
    ).strip()

    title = ""
    headers = root.xpath("./*[local-name()='teiHeader']")
    if headers:
        titles = headers[0].xpath(".//*[local-name()='title']")
        if titles:
            title = _collapse_ws("".join(titles[0].itertext()))

    final_title = (title or fallback_title)[:500]
    final_lang = language[:50]
    return final_title, final_lang


def _resolve_work(filename: str, acallam_work: Work | None) -> Work | None:
    """Assign bundled Acallam witnesses to the Acallam na Senórach Work."""
    if filename.startswith("AcS_"):
        return acallam_work
    return None


def sync_builtin_corpus(corpus_dir: Path | str | None = None) -> SyncSummary:
    """Idempotently sync bundled TEI XML files into built-in TEIDocument rows."""
    target_dir = (
        Path(corpus_dir)
        if corpus_dir is not None
        else Path(getattr(settings, "DESKTOP_CORPUS_DIR", settings.BASE_DIR / "tei"))
    )
    summary = SyncSummary()

    if not target_dir.is_dir():
        logger.warning("Built-in TEI corpus directory does not exist: %s", target_dir)
        return summary

    files = sorted(
        p
        for p in target_dir.iterdir()
        if p.is_file()
        and not p.name.startswith(".")
        and p.suffix.lower() in SUPPORTED_EXTENSIONS
    )
    acallam_work = Work.objects.filter(slug=ACALLAM_WORK_SLUG).first()
    seen_keys: set[str] = set()

    for file_path in files:
        key = file_path.name
        seen_keys.add(key)

        raw_bytes = file_path.read_bytes()
        digest = hashlib.sha256(raw_bytes).hexdigest()

        existing = TEIDocument.objects.filter(
            owner__isnull=True, builtin_key=key
        ).first()

        if (
            existing is not None
            and existing.builtin_sha256 == digest
            and existing.parsed_json is not None
        ):
            summary.skipped += 1
            continue

        try:
            title, language = _extract_header_info(
                raw_bytes, fallback_title=file_path.stem
            )
            # Pre-validate with the full TEI parser before mutating DB or disk
            # so a well-formed non-TEI or unparseable V2 never leaves an existing
            # V1 row with stale parsed_json and V2's hash/file (#229).
            parse_tei(raw_bytes)
        except (etree.XMLSyntaxError, ValueError) as exc:
            logger.error("Built-in TEI sync skipped invalid XML %s: %s", key, exc)
            summary.failed += 1
            continue
        work = _resolve_work(key, acallam_work)

        if existing is None:
            with transaction.atomic():
                doc = TEIDocument(
                    title=title,
                    language=language,
                    work=work,
                    owner=None,
                    builtin_key=key,
                    builtin_sha256=digest,
                )
                doc.xml_file.save(key, ContentFile(raw_bytes), save=False)
                doc.save()
                doc.refresh_from_db()

                if doc.parsed_json is None:
                    logger.error("Built-in TEI sync failed to parse %s", key)
                    if doc.xml_file:
                        doc.xml_file.delete(save=False)
                    doc.delete()
                    summary.failed += 1
                else:
                    summary.created += 1
        else:
            with transaction.atomic():
                old_storage = existing.xml_file.storage if existing.xml_file else None
                old_name = existing.xml_file.name if existing.xml_file else None

                existing.title = title
                existing.language = language
                existing.work = work
                existing.builtin_sha256 = digest
                existing.xml_file.save(key, ContentFile(raw_bytes), save=False)
                existing.save()
                existing.refresh_from_db()

                if existing.parsed_json is None:
                    logger.error("Built-in TEI re-sync failed to parse %s", key)
                    TEIDocument.objects.filter(pk=existing.pk).update(builtin_sha256="")
                    summary.failed += 1
                else:
                    new_name = existing.xml_file.name if existing.xml_file else None
                    if old_storage and old_name and old_name != new_name:
                        transaction.on_commit(
                            lambda s=old_storage, n=old_name: s.delete(n)
                        )
                    summary.updated += 1

    # Prune retired built-in documents only: never touch user uploads (owner!=None)
    # or manual/non-synced records (builtin_key=None).
    retired_qs = TEIDocument.objects.filter(
        owner__isnull=True,
        builtin_key__isnull=False,
    ).exclude(builtin_key__in=seen_keys)

    for retired in list(retired_qs):
        with transaction.atomic():
            storage = retired.xml_file.storage if retired.xml_file else None
            name = retired.xml_file.name if retired.xml_file else None
            retired.delete()
            if storage and name:
                transaction.on_commit(lambda s=storage, n=name: s.delete(n))
            summary.removed += 1

    return summary
