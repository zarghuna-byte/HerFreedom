"""Builds the SheRoute web app. Run it with `make dev` or `make start`."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy.orm import sessionmaker

from backend.api import (
    account,
    auth,
    chatbot,
    contacts,
    dashboard,
    facilities,
    insights,
    map,
    models,
    moderation,
    places,
    reports,
    research,
    routes,
    shared_trips,
    trips,
)
from backend.api.body_limit import BodyLimitMiddleware
from backend.api.crash_log import hide_background_error_messages, hide_error_messages
from backend.api.errors import BY_STATUS, ApiError, add_error_handlers
from backend.api.geo_deps import load_in_background
from backend.api.origin_check import OriginCheckMiddleware
from backend.api.security_headers import SecurityHeadersMiddleware
from backend.config import REPO_ROOT, Settings
from backend.db import Base, add_missing_columns, make_engine
from backend.geo.store import GeoStore
from backend.services import housekeeping, notification_service
from backend.services import route_service
from backend.services.rate_limit import RateLimiter
from backend.services.report_service import ReportLimit

FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"

logger = logging.getLogger(__name__)


def prepare_streets(store: GeoStore) -> None:
    """Prepare local walking/driving networks for route and map requests."""
    for prepare in (route_service.prepare_networks, map.get_street_map):
        try:
            prepare(store)
        except Exception:
            logger.exception("Some map networks could not be prepared; the next request will retry.")


def create_app(settings: Settings | None = None) -> FastAPI:
    hide_error_messages()
    is_real_server = settings is None
    settings = settings or Settings()
    engine = make_engine(settings.database_url)
    notification_service.configure(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        hide_background_error_messages()
        Base.metadata.create_all(engine)
        add_missing_columns(engine)
        if is_real_server:
            load_in_background(settings.data_dir, prepare_streets)
        async with housekeeping.running(app.state.session_factory):
            yield
        engine.dispose()

    app = FastAPI(
        title="SheRoute",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        # FastAPI's own telemetry can record paths and exceptions. SheRoute keeps no such record.
        telemetry={"tracing": False, "metrics": False, "logs": False},
    )
    app.state.settings = settings
    app.state.session_factory = sessionmaker(engine)
    app.state.login_limiter = RateLimiter(limit=10, window_s=15 * 60)
    app.state.report_limit = ReportLimit()
    app.state.route_limiter = RateLimiter(limit=30, window_s=60)
    app.state.shared_trip_limiter = RateLimiter(limit=60, window_s=60)
    # The last one here sees a request first.
    app.add_middleware(BodyLimitMiddleware)
    app.add_middleware(OriginCheckMiddleware, allowed_origins=settings.allowed_origins)
    app.add_middleware(SecurityHeadersMiddleware, tile_host=settings.tile_host)
    add_error_handlers(app)

    @app.head("/api/health", include_in_schema=False)
    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(auth.router)
    app.include_router(account.router)
    app.include_router(places.router)
    app.include_router(facilities.router)
    app.include_router(reports.router)
    app.include_router(moderation.router)
    app.include_router(map.router)
    app.include_router(research.router)
    app.include_router(contacts.router)
    app.include_router(trips.router)
    app.include_router(trips.public_router)
    app.include_router(shared_trips.router)
    app.include_router(routes.router)
    app.include_router(models.router)
    app.include_router(chatbot.router)
    app.include_router(dashboard.router)
    app.include_router(insights.router)

    # Add API routers above this line. This route answers every /api path that is left,
    # so that an unknown one gets a JSON error and never the frontend's index.html.
    @app.api_route(
        "/api/{path:path}",
        methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        include_in_schema=False,
    )
    async def unknown_api_path() -> None:
        raise ApiError(404, *BY_STATUS[404])

    if (FRONTEND_DIST / "index.html").is_file():
        app.frontend("/", directory=FRONTEND_DIST, fallback="index.html")

    return app
