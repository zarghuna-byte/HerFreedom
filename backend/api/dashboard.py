"""The Command Center. Everyone gets the public part, and a signed-in user also her own trip and routes."""

import asyncio
import logging
from typing import Annotated, NamedTuple

from fastapi import APIRouter, Depends

from backend.api import map as map_api
from backend.api.deps import Database, Now, OptionalUser
from backend.api.errors import ApiError
from backend.api.geo_deps import Store
from backend.api.map import AllReports, Chosen
from backend.schemas.common import Indicator
from backend.schemas.insights import DashboardSummary, MyDashboardSummary, OpenTrip
from backend.schemas.routes import RecentRouteOut
from backend.services import insight_service, recent_route_service, trip_service
from backend.services.report_service import day_in_peshawar

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])
logger = logging.getLogger(__name__)

# With thousands of new reports, the search for hotspots takes longer than anyone waits for a page.
HOTSPOTS_WAIT_S = 3


class Hers(NamedTuple):
    account_id: str
    current_trip: OpenTrip | None
    recent_routes: list[RecentRouteOut] | None  # None while her route history is off


def hers(db: Database, now: Now, user: OptionalUser) -> Hers | None:
    """What belongs to the signed-in user, or None for a guest."""
    if user is None:
        return None
    trip = trip_service.current_trip(db, user.id, now)
    return Hers(
        account_id=user.id,
        current_trip=insight_service.open_trip(trip, trip_service.status_of(trip, now)) if trip else None,
        recent_routes=recent_route_service.recent_routes(db, user.id) if user.route_history else None,
    )


class Prepared(NamedTuple):
    """The whole reply except the hotspots, and what is needed to find them."""

    summary: DashboardSummary
    reports: Chosen
    facts: bytes


# `all_reports` closes the database session, so it comes last of those who read from it.
def prepared(mine: Annotated[Hers | None, Depends(hers)], everything: AllReports, now: Now, store: Store) -> Prepared:
    summary = DashboardSummary(
        indicators=[
            insight_service.reports_indicator(everything),
            insight_service.facilities_indicator(store),
            insight_service.route_options_indicator(mine is not None, mine.recent_routes if mine else None),
            *insight_service.coverage_indicators(store),
        ],
        recent_reports=everything[: insight_service.RECENT_REPORTS],
        trend=insight_service.reports_by_month(everything, day_in_peshawar(now)),
    )
    if mine:
        summary = MyDashboardSummary(**dict(summary), **mine._asdict())
    reports = Chosen(everything, len(everything))
    return Prepared(summary, reports, map_api.hash_of_facts(reports))


async def hotspots_indicator(reports: Chosen, facts: bytes) -> Indicator:
    """The hotspots of the Safety Map. When they are late or fail, only this indicator says so."""
    try:
        async with asyncio.timeout(HOTSPOTS_WAIT_S) as limit:
            found = await map_api.hotspots(reports, facts)
    except Exception as error:
        if limit.expired():  # the calculation goes on, and the map and the next visitors get its result
            return insight_service.hotspots_not_ready(
                "SheRoute is still looking for hotspots in the public reports. Please try again in a few seconds."
            )
        if isinstance(error, ApiError) and error.code == "too_busy":
            return insight_service.hotspots_not_ready(error.detail)
        logger.error("The summary has no hotspots (%s).", type(error).__name__)
        return insight_service.hotspots_failed()
    return insight_service.hotspots_indicator(found)


@router.get("/summary")
async def summary(ready: Annotated[Prepared, Depends(prepared)]) -> MyDashboardSummary | DashboardSummary:
    ready.summary.indicators.insert(1, await hotspots_indicator(ready.reports, ready.facts))
    return ready.summary
