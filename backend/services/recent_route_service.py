"""The last routes that a signed-in user compared, kept only while she has route history on.

Nothing here commits. The endpoint does that.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend.database.recent_routes import RecentRoute
from backend.database.users import User
from backend.schemas.accounts import Preferences
from backend.schemas.routes import RecentRouteOut, RouteCompareRequest
from backend.services.auth_service import on_preference_change, register_erase, register_export

KEPT_RECENT_ROUTES = 10


def save_recent_route(
    db: Session, user_id: str, req: RouteCompareRequest, option_count: int, now: datetime
) -> None:
    """Keep this comparison for a user with route history on, and forget all but her last ten."""
    route = RecentRoute(
        user_id=user_id,
        origin_lat=req.origin.lat,
        origin_lon=req.origin.lon,
        destination_lat=req.destination.lat,
        destination_lon=req.destination.lon,
        origin_name=req.origin_name or None,
        destination_name=req.destination_name or None,
        mode=req.mode,
        preference=req.preference,
        option_count=option_count,
        compared_at=now,
    )
    db.add(route)
    # Written before the check. SQLite then lets no other change in until the commit, so a history
    # that was turned off during the comparison cannot get a late entry.
    db.flush()
    if not db.scalar(select(User.route_history).where(User.id == user_id)):
        db.delete(route)
        db.flush()
        return
    mine = RecentRoute.user_id == user_id
    kept = select(RecentRoute.id).where(mine).order_by(RecentRoute.id.desc()).limit(KEPT_RECENT_ROUTES)
    db.execute(delete(RecentRoute).where(mine, RecentRoute.id.not_in(kept)))


def recent_routes(db: Session, user_id: str) -> list[RecentRouteOut]:
    """The newest first."""
    mine = select(RecentRoute).where(RecentRoute.user_id == user_id).order_by(RecentRoute.id.desc())
    return [RecentRouteOut.model_validate(route) for route in db.scalars(mine)]


def delete_recent_routes(db: Session, user_id: str) -> None:
    db.execute(delete(RecentRoute).where(RecentRoute.user_id == user_id))


def export_recent_routes(db: Session, user_id: str) -> list[dict[str, Any]]:
    return [route.model_dump(mode="json") for route in recent_routes(db, user_id)]


def forget_when_history_is_off(db: Session, user_id: str, preferences: Preferences) -> None:
    if not preferences.route_history:
        delete_recent_routes(db, user_id)


register_export("recent_routes", export_recent_routes)
register_erase(delete_recent_routes)
on_preference_change(forget_when_history_is_off)
