from django.urls import path
from .views import (
    NameEntityListView,
    TEIDocumentDetailView,
    TEIDocumentListView,
    TEIDocumentUploadView,
)

urlpatterns = [
    path("", TEIDocumentListView.as_view()),  # get all visible TEI docs from the database
    # Before the `<int:pk>` route, or "names"/"upload" would be matched as a document id.
    path("names/", NameEntityListView.as_view()),  # the corpus-wide name register
    path("upload/", TEIDocumentUploadView.as_view()),  # upload a user-owned document
    path("<int:pk>/", TEIDocumentDetailView.as_view()),  # get or delete a single TEI doc
]
