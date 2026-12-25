"""Builds the SheRoute web app. Run it with `make dev` or `make start`."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy.orm import sessionmaker

from backend.api import facilities, places
from backend.api.errors import BY_STATUS, ApiError, add_error_handlers
from backend.api.geo_deps import load_in_background
from backend.api.security_headers import SecurityHeadersMiddleware
from backend.config import REPO_ROOT, Settings
from backend.db import Base, make_engine

FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"


def create_app(settings: Settings | None = None) -> FastAPI:
    is_real_server = settings is None  # tests give their own settings, and most of them need no map
    settings = settings or Settings()
    engine = make_engine(settings.database_url)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        Base.metadata.create_all(engine)
        if is_real_server:
            load_in_background(settings.data_dir)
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
    app.add_middleware(SecurityHeadersMiddleware, tile_host=settings.tile_host)
    add_error_handlers(app)

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(places.router)
    app.include_router(facilities.router)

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
