"""Compare routes, and the recent routes of the signed-in user."""

import asyncio
import hmac
import logging
from collections.abc import AsyncIterator
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from hashlib import sha256
from threading import BoundedSemaphore

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from backend.api.deps import CurrentUser, Database, Now, OptionalUser, client_address
from backend.api.errors import ApiError
from backend.api.geo_deps import Store
from backend.schemas.reports import PublicReport
from backend.schemas.routes import RecentRouteOut, RouteCompareRequest, RouteCompareResponse
from backend.services import recent_route_service, report_service, route_service

router = APIRouter(prefix="/api/routes", tags=["routes"])

logger = logging.getLogger(__name__)

# A comparison keeps one processor core busy, and Python uses only one at a time. More at once would
# finish no sooner, and would slow down everyone else.
COMPARING_AT_ONCE = 2
# Those who wait hold no thread and no database connection. More of them would wait too long.
WAITING = 16

# Threads of their own, so that comparisons never use up the server's shared ones.
_comparing = ThreadPoolExecutor(COMPARING_AT_ONCE, thread_name_prefix="compare-routes")
_places = BoundedSemaphore(COMPARING_AT_ONCE + WAITING)


def limiter_key(request: Request) -> str:
    """Names one address without keeping it."""
    secret_key = request.app.state.settings.secret_key
    return hmac.new(secret_key.encode(), f"route comparison\n{client_address(request)}".encode(), sha256).hexdigest()


async def a_place(request: Request) -> AsyncIterator[None]:
    """One of the places for comparisons that run or wait. With none left, the visitor gets 503 at once."""
    # The limiter keeps only a hash of the address, in memory, and forgets it soon after the minute.
    limiter, key = request.app.state.route_limiter, limiter_key(request)
    if not limiter.hit(key):
        raise ApiError(
            429, "rate_limited", "You compared many routes in a short time. Please wait a minute and try again."
        )
    if not _places.acquire(blocking=False):
        limiter.take_back(key)  # nothing was compared
        raise ApiError(
            503, "too_busy", "Many people are comparing routes right now. Please try again in a few seconds."
        )
    try:
        yield
    finally:
        _places.release()


def read_reports(db: Session, today: date) -> list[PublicReport]:
    reports = report_service.public_reports(db, today=today)
    db.close()  # gives the connection back, because the comparison takes long
    return reports


def save_recent_route(db: Session, user_id: str, body: RouteCompareRequest, option_count: int, now: datetime) -> None:
    try:
        recent_route_service.save_recent_route(db, user_id, body, option_count, now)
        db.commit()
    except Exception:
        # The log leaves out the error's message. See backend/api/crash_log.py.
        logger.exception("A recent route could not be saved.")
        db.rollback()


# The place is given back before the reply is sent, so that a slow connection does not hold it.
@router.post("/compare", dependencies=[Depends(a_place, scope="function")])
async def compare_routes(
    body: RouteCompareRequest, store: Store, now: Now, db: Database, user: OptionalUser
) -> RouteCompareResponse:
    history_of = user.id if user and user.route_history else None
    db.close()  # looking up the user opened a connection
    reports = await run_in_threadpool(read_reports, db, report_service.day_in_peshawar(now))
    comparison = await asyncio.get_running_loop().run_in_executor(
        _comparing, route_service.compare, body, store, reports
    )
    if history_of:
        await run_in_threadpool(save_recent_route, db, history_of, body, len(comparison.options), now)
    return comparison


@router.get("/recent")
def recent_routes(user: CurrentUser, db: Database) -> list[RecentRouteOut]:
    return recent_route_service.recent_routes(db, user.id)


@router.delete("/recent", status_code=204)
def delete_recent_routes(user: CurrentUser, db: Database) -> None:
    recent_route_service.delete_recent_routes(db, user.id)
    db.commit()
