"""Compare routes, and the recent routes of the signed-in user."""

import logging

from fastapi import APIRouter, Request

from backend.api.deps import CurrentUser, Database, Now, OptionalUser
from backend.api.errors import ApiError
from backend.api.geo_deps import Store
from backend.schemas.routes import RecentRouteOut, RouteCompareRequest, RouteCompareResponse
from backend.services import report_service, route_service

router = APIRouter(prefix="/api/routes", tags=["routes"])

logger = logging.getLogger(__name__)


@router.post("/compare")
def compare_routes(
    body: RouteCompareRequest, request: Request, store: Store, db: Database, user: OptionalUser, now: Now
) -> RouteCompareResponse:
    # The address is only in memory, and it is forgotten soon after the minute.
    if not request.app.state.route_limiter.hit(request.client.host if request.client else ""):
        raise ApiError(
            429, "rate_limited", "You compared many routes in a short time. Please wait a minute and try again."
        )
    comparison = route_service.compare(body, store, report_service.public_reports(db))
    if user and user.route_history:
        try:
            route_service.save_recent_route(db, user.id, body, len(comparison.options), now)
            db.commit()
        except Exception:
            # The log leaves out the error's message. See backend/api/crash_log.py.
            logger.exception("A recent route could not be saved.")
            db.rollback()
    return comparison


@router.get("/recent")
def recent_routes(user: CurrentUser, db: Database) -> list[RecentRouteOut]:
    return route_service.recent_routes(db, user.id)


@router.delete("/recent", status_code=204)
def delete_recent_routes(user: CurrentUser, db: Database) -> None:
    route_service.delete_recent_routes(db, user.id)
    db.commit()
