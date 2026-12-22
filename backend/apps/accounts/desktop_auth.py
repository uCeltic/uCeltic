"""Single-user local authentication for offline desktop mode (#229).

In desktop mode (DESKTOP_MODE=true), uCeltic runs locally for a single
researcher with no login, registration, or SMTP verification. Requests that
are not already authenticated (e.g. an explicit /admin staff session) are
automatically bound to the idempotent local default user `local_researcher` so
search history, .docx export, profile, and user uploads (with
`TEIDocument.owner = local_researcher`, separate from `owner = None` built-in
corpus documents) all work out-of-the-box.
"""
from allauth.account.models import EmailAddress
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.middleware.csrf import get_token

from .models import Profile

DESKTOP_USERNAME = "local_researcher"
DESKTOP_EMAIL = "local_researcher@uceltic.local"
DESKTOP_DISPLAY_NAME = "Local Researcher"


def ensure_desktop_user():
    """Idempotently create and return the verified local desktop user."""
    User = get_user_model()

    try:
        with transaction.atomic():
            user, created = User.objects.get_or_create(
                username=DESKTOP_USERNAME,
                defaults={
                    "email": DESKTOP_EMAIL,
                    "is_active": True,
                },
            )
            if created:
                user.set_unusable_password()
                user.save(update_fields=["password"])
            elif user.email != DESKTOP_EMAIL:
                user.email = DESKTOP_EMAIL
                user.save(update_fields=["email"])

            EmailAddress.objects.update_or_create(
                user=user,
                email=DESKTOP_EMAIL,
                defaults={"verified": True, "primary": True},
            )
            Profile.objects.get_or_create(
                user=user,
                defaults={"display_name": DESKTOP_DISPLAY_NAME},
            )
            return user
    except IntegrityError:
        return User.objects.get(username=DESKTOP_USERNAME)


def get_desktop_user():
    """Fast read path for per-request auto-auth; creates lazily if absent."""
    User = get_user_model()
    user = User.objects.filter(username=DESKTOP_USERNAME).first()
    if user is None:
        return ensure_desktop_user()
    return user


class DesktopAutoAuthMiddleware:
    """Authenticate requests as the local desktop user when DESKTOP_MODE is True."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if not getattr(settings, "DESKTOP_MODE", False):
            return self.get_response(request)

        if not request.user.is_authenticated:
            request.user = get_desktop_user()

        # Desktop mode has no sign-in flow to call /api/auth/csrf/ before the
        # workspace searches or saves history. Plant the readable CSRF cookie on
        # the first safe request so same-origin POST/DELETE calls from the SPA
        # include X-CSRFToken while full CSRF enforcement stays intact.
        if (
            request.method in ("GET", "HEAD")
            and settings.CSRF_COOKIE_NAME not in request.COOKIES
        ):
            get_token(request)

        return self.get_response(request)
