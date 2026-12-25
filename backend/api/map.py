"""What the Safety Map shows: public reports, hotspots, mapped walkways and lighting, and a summary for one point."""

from datetime import date
from threading import Lock
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from backend.api.deps import Database
from backend.api.geo_deps import Facilities, Store
from backend.database.reports import Category, TimeBand
from backend.schemas.common import Indicator, Point
from backend.schemas.reports import PublicReport
from backend.schemas.safety import HotspotResult, Incidents, MapLayers
from backend.services import safety_service
from backend.services.report_service import public_reports
from backend.services.safety_service import StreetMap

router = APIRouter(prefix="/api/map", tags=["map"])

_preparing = Lock()
_latest_street_map: StreetMap | None = None


def get_street_map(store: Store) -> StreetMap:
    """The streets of this map. They are kept, so that they are prepared only once."""
    global _latest_street_map
    # Without the lock, visitors who arrive together would each prepare their own copy.
    with _preparing:
        if _latest_street_map is None or _latest_street_map.store is not store:
            _latest_street_map = StreetMap(store)
        return _latest_street_map


def all_reports(db: Database) -> list[PublicReport]:
    return public_reports(db)


def matching_reports(
    db: Database,
    category: Category | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    time_band: TimeBand | None = None,
) -> list[PublicReport]:
    """The public reports that pass the user's filters. The dates count as whole months."""
    return public_reports(db, category, date_from, date_to, time_band)


AllReports = Annotated[list[PublicReport], Depends(all_reports)]
MatchingReports = Annotated[list[PublicReport], Depends(matching_reports)]
Streets = Annotated[StreetMap, Depends(get_street_map)]


@router.get("/incidents")
def incidents(matching: MatchingReports, everything: AllReports) -> Incidents:
    return safety_service.incidents(matching, len(everything))


@router.get("/hotspots")
def hotspots(matching: MatchingReports, everything: AllReports) -> HotspotResult:
    return safety_service.hotspots(matching, len(everything))


@router.get("/layers", response_model=MapLayers)
def layers(streets: Streets) -> Response:
    # The same for everyone and nothing personal, so browsers may keep it for a day.
    return Response(
        streets.layers_json, media_type="application/json", headers={"Cache-Control": "public, max-age=86400"}
    )


@router.get("/area-summary")
def area_summary(
    everything: AllReports,
    facilities: Facilities,
    streets: Streets,
    lat: float,
    lon: float,
    # From the size of a report's cell. A smaller circle would promise more than the reports can tell.
    radius_m: Annotated[float, Query(ge=250, le=2000)] = 1000,
) -> list[Indicator]:
    return safety_service.area_summary(Point(lat=lat, lon=lon), everything, facilities, streets, radius_m)
