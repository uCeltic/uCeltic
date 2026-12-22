from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.generics import ListAPIView, RetrieveAPIView
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import NameEntity, TEIDocument
from .serializers import (
    NameEntitySerializer,
    TEIDocumentDetailSerializer,
    TEIDocumentListSerializer,
    TEIDocumentUploadRequestSerializer,
)
from .services.upload import (
    UploadValidationError,
    prepare_upload_tei,
    quota_limit_error,
    size_limit_error,
)

User = get_user_model()


class CanUploadTEIDocument(BasePermission):
    """Require sign-in on Web; future local desktop builds can flip the flag (#227, #229)."""

    def has_permission(self, request, view) -> bool:
        if settings.ALLOW_LOCAL_AUTO_PERSISTENCE:
            return True
        return bool(request.user and request.user.is_authenticated)


# get all the TEI documents visible to the caller (built-in corpus + own uploads)
class TEIDocumentListView(ListAPIView):
    serializer_class = TEIDocumentListSerializer

    def get_queryset(self):
        # select_related: every row serializes its work, and the catalogue is
        # fetched whole each time the opener is used — one join beats one query
        # per document.
        return (
            TEIDocument.objects.visible_to(self.request.user)
            .select_related("work")
            .exclude(parsed_json=None)
        )


# get a single TEI document (or delete an owned upload)
class TEIDocumentDetailView(RetrieveAPIView):
    serializer_class = TEIDocumentDetailSerializer

    def get_queryset(self):
        return (
            TEIDocument.objects.visible_to(self.request.user)
            .select_related("work")
            .exclude(parsed_json=None)
        )

    @extend_schema(
        responses={204: None, 403: None, 404: None},
        description="Delete one of the signed-in user's own uploaded documents.",
    )
    def delete(self, request, pk):
        if not request.user or not request.user.is_authenticated:
            return Response(status=status.HTTP_403_FORBIDDEN)

        with transaction.atomic():
            doc = TEIDocument.objects.filter(pk=pk, owner=request.user).first()
            if doc is None:
                return Response(status=status.HTTP_404_NOT_FOUND)

            file_storage = doc.xml_file.storage if doc.xml_file else None
            file_name = doc.xml_file.name if doc.xml_file else None
            doc.delete()
            if file_storage and file_name:
                transaction.on_commit(lambda: file_storage.delete(file_name))

        return Response(status=status.HTTP_204_NO_CONTENT)


class TEIDocumentUploadView(APIView):
    """Upload, convert/validate, and persist a user-owned searchable document (#227)."""

    permission_classes = [CanUploadTEIDocument]
    parser_classes = [MultiPartParser, FormParser]

    @extend_schema(
        request=TEIDocumentUploadRequestSerializer,
        responses={201: TEIDocumentDetailSerializer, 400: None, 403: None},
        description=(
            "Upload a .txt, .docx, .tei, or .xml file for the signed-in user. "
            "Plain text and Word files are wrapped in minimal TEI XML before parsing."
        ),
    )
    def post(self, request):
        uploaded = request.FILES.get("file")
        if uploaded is None:
            return Response(
                {"error": "Please choose a file to upload."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        max_bytes = settings.MAX_UPLOAD_BYTES
        if uploaded.size is not None and uploaded.size > max_bytes:
            return Response(
                {"error": size_limit_error(max_bytes)},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Bound the stream read so chunked uploads without a Content-Length
        # header can never buffer arbitrary data into worker RAM.
        raw_bytes = uploaded.read(max_bytes + 1)
        if len(raw_bytes) > max_bytes:
            return Response(
                {"error": size_limit_error(max_bytes)},
                status=status.HTTP_400_BAD_REQUEST,
            )

        owner = request.user if request.user.is_authenticated else None
        uploader_name = owner.username if owner is not None else "anonymous"
        # Convert and validate BEFORE acquiring any database lock.
        try:
            prepared = prepare_upload_tei(
                raw_bytes,
                filename=uploaded.name or "document",
                uploader_name=uploader_name,
            )
        except UploadValidationError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        max_uploads = settings.MAX_USER_UPLOADS
        with transaction.atomic():
            if owner is not None:
                # Serialize concurrent uploads per user so quota cannot be bypassed.
                User.objects.select_for_update().get(pk=owner.pk)
                existing_count = TEIDocument.objects.filter(owner=owner).count()
                if existing_count >= max_uploads:
                    return Response(
                        {"error": quota_limit_error(max_uploads)},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

            doc = TEIDocument.objects.create(
                title=prepared.title,
                owner=owner,
                uploaded_by=owner,
                has_skipped_images=prepared.has_skipped_images,
                xml_file=ContentFile(prepared.xml_bytes, name=f"{prepared.local_uuid}.xml"),
            )
            doc.refresh_from_db()

            if doc.parsed_json is None:
                if doc.xml_file:
                    doc.xml_file.delete(save=False)
                doc.delete()
                return Response(
                    {
                        "error": (
                            "This file could not be read. "
                            "Please check that it is a complete TEI XML file."
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

        return Response(
            TEIDocumentDetailSerializer(doc).data,
            status=status.HTTP_201_CREATED,
        )


# The corpus-wide name register the Tag Filter's menu is built from (#163).
#
# Unfiltered on purpose. Which entities are on offer depends on which columns
# are open and which Work is chosen, and both of those already live on the
# frontend — narrowing here would mean re-fetching the whole menu every time a
# column opens, closes or is dragged. The register is 91 rows on the corpus in
# hand and belongs to the corpus, not to a request, so it is fetched once and
# joined against each open document's own `name_index`.
class NameEntityListView(ListAPIView):
    queryset = NameEntity.objects.all()
    serializer_class = NameEntitySerializer
