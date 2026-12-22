"""
URL configuration for config project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/6.0/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from apps.accounts.desktop_spa import DesktopSPAView
from apps.accounts.views import HealthView

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", HealthView.as_view(), name="health"),
    # allauth headless lives under /api/ so the existing proxy rules (Caddy, Vite) route
    # it to Django unchanged — hence /api/auth/browser/v1/* rather than allauth's /_allauth/*.
    path("api/auth/", include("allauth.headless.urls")),
    path("api/auth/", include("apps.accounts.urls")),
    path("api/tei/", include("apps.tei.urls")),
    path("api/search/", include("apps.search.urls")),
    path("api/", include("apps.analytics.urls")),
    path("api/", include("apps.history.urls")),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
]

if settings.DESKTOP_MODE:
    # Serve the built React SPA on / with router fallback (/workspace, /guide, ...)
    # while never swallowing /api, /admin, /static, or /media routes (#229).
    urlpatterns.append(
        re_path(
            r"^(?!api(?:/|$)|admin(?:/|$)|static(?:/|$)|media(?:/|$)).*$",
            DesktopSPAView.as_view(),
            name="desktop-spa",
        )
    )

# The DRF exception handler (REST_FRAMEWORK["EXCEPTION_HANDLER"]) covers the API; this
# covers everything else that can 500 — allauth's pages and the admin (#135, ADR-0013).
handler500 = "apps.analytics.error_capture.handler500"
