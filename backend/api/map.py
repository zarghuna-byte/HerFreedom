"""What the Safety Map shows: public reports, hotspots, mapped walkways and lighting, and a summary for one point."""

from asyncio import get_running_loop
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from threading import Lock
from typing import Annotated, NamedTuple

from fastapi import APIRouter, Depends, Request, Response

from backend.api.deps import Database, Now
from backend.api.geo_deps import Facilities, Store
from backend.database.reports import Category, TimeBand
from backend.schemas.common import Indicator
from backend.schemas.reports import PublicReport
from backend.schemas.safety import AreaQuestion, HotspotResult, Incidents, MapFacilities, MapFacility, MapLayers
from backend.services import safety_service
from backend.services.report_service import day_in_peshawar, public_reports
from backend.services.safety_service import StreetMap

router = APIRouter(prefix="/api/map", tags=["map"])

_preparing = Lock()
_latest_street_map: StreetMap | None = None

# Hotspots are calculated in this one thread, one after another. In the threads that all pages share,
# many visitors at once would leave none for the emergency contacts.
_calculator = ThreadPoolExecutor(1, thread_name_prefix="hotspots")
_latest_hotspots: OrderedDict[tuple, HotspotResult] = OrderedDict()
KEPT_HOTSPOTS = 20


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
    found = public_reports(db, today=day_in_peshawar(now))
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
    matching = public_reports(db, *filters, today=day_in_peshawar(now))
    db.close()
    # A decision between the two queries must not give more matches than there are reports.
    public = {report.id for report in everything}
    return Chosen([report for report in matching if report.id in public], len(everything))


ChosenReports = Annotated[Chosen, Depends(chosen_reports)]
Streets = Annotated[StreetMap, Depends(get_street_map)]


@router.get("/incidents")
def incidents(chosen: ChosenReports) -> Incidents:
    return safety_service.incidents(chosen.reports, chosen.total)


def get_hotspots(chosen: Chosen) -> HotspotResult:
    """The hotspots in these reports. The last few results are kept. Only `_calculator` may call this."""
    # All that a result depends on, so a new, changed or withdrawn report never gets an old one.
    facts = tuple((r.category, r.cell.lat, r.cell.lon, r.month, r.time_band) for r in chosen.reports)
    key = (chosen.total, facts)
    if key not in _latest_hotspots:
        _latest_hotspots[key] = safety_service.hotspots(chosen.reports, chosen.total)
    _latest_hotspots.move_to_end(key)
    if len(_latest_hotspots) > KEPT_HOTSPOTS:
        _latest_hotspots.popitem(last=False)
    return _latest_hotspots[key]


@router.get("/hotspots")
async def hotspots(chosen: ChosenReports) -> HotspotResult:
    return await get_running_loop().run_in_executor(_calculator, get_hotspots, chosen)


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
    if "gzip" in request.headers.get("Accept-Encoding", ""):
        headers["Content-Encoding"] = "gzip"
        return Response(streets.layers_gzip, media_type="application/json", headers=headers)
    return Response(streets.layers_json, media_type="application/json", headers=headers)


@router.get("/facilities")
def map_facilities(facilities: Facilities, response: Response) -> MapFacilities:
    """All of them, because a list around one point would leave some out without a word."""
    response.headers["Cache-Control"] = "public, max-age=600"  # as for the layers
    every = [MapFacility.model_validate(facility) for facility in facilities.every_facility()]
    return MapFacilities(facilities=every, evidence=facilities.evidence_for_all())


@router.post("/area-summary")
def area_summary(
    body: AreaQuestion, everything: AllReports, facilities: Facilities, streets: Streets
) -> list[Indicator]:
    """It only reads. It is a POST, so that the point is not in the address, and no browser or proxy keeps it."""
    return safety_service.area_summary(body.point, everything, facilities, streets, body.radius_m)
