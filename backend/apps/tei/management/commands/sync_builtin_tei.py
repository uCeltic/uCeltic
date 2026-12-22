"""Idempotently sync built-in TEI XML files into the database (#229)."""
from django.core.management.base import BaseCommand

from apps.tei.services.builtin_sync import sync_builtin_corpus


class Command(BaseCommand):
    help = "Idempotently sync bundled built-in TEI XML files into the database."

    def add_arguments(self, parser):
        parser.add_argument(
            "--corpus-dir",
            dest="corpus_dir",
            default=None,
            help="Override directory containing built-in TEI XML files (defaults to backend/tei/).",
        )

    def handle(self, *args, **options):
        summary = sync_builtin_corpus(corpus_dir=options["corpus_dir"])
        self.stdout.write(
            self.style.SUCCESS(
                "Built-in TEI sync complete: "
                f"created={summary.created}, updated={summary.updated}, "
                f"skipped={summary.skipped}, removed={summary.removed}, "
                f"failed={summary.failed}."
            )
        )
