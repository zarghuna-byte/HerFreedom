"""What the Safety Map shows: public reports, hotspots, mapped walkways and lighting, and a summary for one point."""

import logging
import re
from asyncio import Future as AsyncFuture
from asyncio import shield, wrap_future
from collections import OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import date
from functools import partial
from hashlib import sha256
from threading import BoundedSemaphore, Lock
from typing import Annotated, NamedTuple

from fastapi import APIRouter, Depends, Request, Response

from backend.api.deps import Database, Now
from backend.api.errors import ApiError
from backend.api.geo_deps import Facilities, Store
from backend.database.reports import Category, TimeBand
from backend.geo.area import MIN_LOCAL_REPORTS
from backend.schemas.common import Indicator
from backend.schemas.reports import PublicReport
from backend.schemas.safety import AreaQuestion, HotspotResult, Incidents, MapCollisions, MapFacilities, MapFacility, MapLayers
from backend.services import collision_service, safety_service
from backend.services.report_service import day_in_leeds, public_reports
from backend.services.safety_service import StreetMap

router = APIRouter(prefix="/api/map", tags=["map"])
logger = logging.getLogger(__name__)

_preparing = Lock()
_latest_street_map: StreetMap | None = None

# Hotspots are calculated in this one thread, one after another. In the threads that all pages share,
# many visitors at once would leave none for the emergency contacts.
_calculator = ThreadPoolExecutor(1, thread_name_prefix="hotspots")
# Calculations that run or wait. Visitors who need the same one share it, so only different ones count.
# With more of them, the last visitor would wait too long.
CALCULATIONS_AT_MOST = 20
_places = BoundedSemaphore(CALCULATIONS_AT_MOST)
# The last results, and those on their way. The key is a hash, so that no report stays in memory as a key.
KEPT_HOTSPOTS = 200
_latest_hotspots: OrderedDict[bytes, Future[HotspotResult]] = OrderedDict()


def get_street_map(store: Store) -> StreetMap:
    """The streets of this map. They are kept, so that they are prepared only once."""
    global _latest_street_map
    # Without the lock, visitors who arrive together would each prepare their own copy.
    with _preparing:
        if _latest_street_map is None or _latest_street_map.store is not store:
            _latest_street_map = StreetMap(store)
        return _latest_street_map


# `today` must never be an argument of the next two functions. FastAPI would let visitors choose it, and
# so see reports about harassment that still wait for their month.


def all_reports(db: Database, now: Now) -> list[PublicReport]:
    found = public_reports(db, today=day_in_leeds(now))
    db.close()  # so that no request holds a connection while it waits or calculates
    return found


AllReports = Annotated[list[PublicReport], Depends(all_reports)]


class Chosen(NamedTuple):
    """The public reports that pass the user's filters, and how many there are without the filters."""

    reports: list[PublicReport]
    total: int


def chosen_reports(
    db: Database,
    now: Now,
    everything: AllReports,
    category: Category | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    time_band: TimeBand | None = None,
) -> Chosen:
    """The dates count as whole months."""
    filters = (category, date_from, date_to, time_band)
    if not any(filters):
        return Chosen(everything, len(everything))
    matching = public_reports(db, *filters, today=day_in_leeds(now))
    db.close()
    # A decision between the two queries must not give more matches than there are reports.
    public = {report.id for report in everything}
    return Chosen([report for report in matching if report.id in public], len(everything))


ChosenReports = Annotated[Chosen, Depends(chosen_reports)]
Streets = Annotated[StreetMap, Depends(get_street_map)]


@router.get("/incidents")
def incidents(chosen: ChosenReports) -> Incidents:
    return safety_service.incidents(chosen.reports, chosen.total)


def hash_of_facts(chosen: ChosenReports) -> bytes:
    """Names all that the hotspots depend on, so a new, changed or withdrawn report never gets an old result."""
    facts = [(r.category, r.cell.lat, r.cell.lon, r.month, r.time_band) for r in chosen.reports]
    return sha256(repr((chosen.total, facts)).encode()).digest()


def forget_if_failed(facts: bytes, calculation: Future[HotspotResult], waiting: AsyncFuture[HotspotResult]) -> None:
    """Every visitor's wait ends with this, also when she has left. So a failure never stays."""
    error = None if waiting.cancelled() else waiting.exception()
    # Another visitor may have started a new one already, and that one must stay.
    if error is not None and _latest_hotspots.get(facts) is calculation:
        del _latest_hotspots[facts]
        logger.error("The search for hotspots failed (%s).", type(error).__name__)


@router.get("/hotspots")
async def hotspots(chosen: ChosenReports, facts: Annotated[bytes, Depends(hash_of_facts)]) -> HotspotResult:
    if len(chosen.reports) < MIN_LOCAL_REPORTS:  # no search follows, so it needs no place in the queue
        return safety_service.hotspots(chosen.reports, chosen.total)
    # No lock is needed here: between two `await`s, no other request can change what is kept.
    calculation = _latest_hotspots.get(facts)
    if calculation is None:
        if not _places.acquire(blocking=False):
            raise ApiError(
                503, "too_busy", "Many people are using the map right now. Please try again in a few seconds."
            )
        try:
            calculation = _calculator.submit(safety_service.hotspots, chosen.reports, chosen.total)
        except Exception:
            _places.release()
            raise
        calculation.add_done_callback(lambda _: _places.release())
        _latest_hotspots[facts] = calculation
    _latest_hotspots.move_to_end(facts)
    if len(_latest_hotspots) > KEPT_HOTSPOTS:
        _latest_hotspots.popitem(last=False)
    waiting = wrap_future(calculation)
    waiting.add_done_callback(partial(forget_if_failed, facts, calculation))
    # Without the shield, a visitor who leaves would stop the calculation for the others too.
    return await shield(waiting)


@router.get("/layers", response_model=MapLayers)
def layers(request: Request, streets: Streets) -> Response:
    # The same for everyone and nothing personal, so browsers may keep it. After ten minutes they ask
    # again, and get the whole answer only when the map has changed.
    headers = {
        "Cache-Control": "public, max-age=600",
        "ETag": f"W/{streets.layers_tag}",  # weak, because it is the same with and without compression
        "Vary": "Accept-Encoding",
    }
    if streets.layers_tag in request.headers.get("If-None-Match", ""):
        return Response(status_code=304, headers=headers)
    if re.search(r"gzip(?!\s*;\s*q=0(\.0*)?\s*(,|$))", request.headers.get("Accept-Encoding", "")):  # q=0 means no
        headers["Content-Encoding"] = "gzip"
        return Response(streets.layers_gzip, media_type="application/json", headers=headers)
    return Response(streets.layers_json, media_type="application/json", headers=headers)


@router.get("/facilities")
def map_facilities(facilities: Facilities, response: Response) -> MapFacilities:
    """All of them, because a list around one point would leave some out without a word."""
    response.headers["Cache-Control"] = "public, max-age=600"  # as for the layers
    every = [MapFacility.model_validate(facility) for facility in facilities.every_facility()]
    return MapFacilities(facilities=every, evidence=facilities.evidence_for_all())


@router.get("/collisions")
def map_collisions(response: Response) -> MapCollisions:
    """Past road collisions. They are a layer of their own, and never mixed with community reports."""
    found = collision_service.map_collisions()
    if found is None:
        raise ApiError(503, "results_missing", "The past road collisions are not available on this server.")
    response.headers["Cache-Control"] = "public, max-age=600"
    return found


@router.post("/area-summary")
def area_summary(
    body: AreaQuestion, everything: AllReports, facilities: Facilities, streets: Streets
) -> list[Indicator]:
    """It only reads. It is a POST, so that the point is not in the address, and no browser or proxy keeps it."""
    return safety_service.area_summary(body.point, everything, facilities, streets, body.radius_m)
