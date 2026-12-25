"""Facilities on the map, and the emergency contacts."""

from typing import Annotated

from fastapi import APIRouter, Query

from backend.api.geo_deps import Facilities
from backend.schemas.common import Point
from backend.schemas.facilities import EmergencyContact, FacilityOut
from backend.services import facility_service

router = APIRouter(prefix="/api")


@router.get("/facilities/nearby")
def nearby(
    service: Facilities,
    lat: float,
    lon: float,
    types: Annotated[list[str] | None, Query()] = None,
    radius_m: Annotated[float, Query(gt=0, le=10_000)] = 2000,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> list[FacilityOut]:
    return service.nearby(Point(lat=lat, lon=lon), types, radius_m, limit)


@router.get("/facilities/{facility_id}")
def facility(service: Facilities, facility_id: str) -> FacilityOut:
    return service.facility(facility_id)


@router.get("/emergency-contacts")
async def emergency_contacts() -> list[EmergencyContact]:
    # `async`, because the threads for the other endpoints can all be waiting for the map.
    return facility_service.emergency_contacts()
