"""Facilities on the map, and the emergency contacts."""

from fastapi import APIRouter

from backend.api.geo_deps import Facilities
from backend.schemas.facilities import EmergencyContact, FacilityOut, NearbySearch, SupportDirectory
from backend.services import facility_service

router = APIRouter(prefix="/api")


# It only reads. It is a POST because servers on the way log addresses, and the position must not be in one.
@router.post("/facilities/nearby")
def nearby(service: Facilities, search: NearbySearch) -> list[FacilityOut]:
    return service.nearby(search.point, search.types, search.radius_m, search.limit)


@router.get("/facilities/{facility_id}")
def facility(service: Facilities, facility_id: str) -> FacilityOut:
    return service.facility(facility_id)


@router.get("/support-directory")
async def support_directory() -> SupportDirectory:
    return facility_service.support_directory()


@router.get("/emergency-contacts")
async def emergency_contacts() -> list[EmergencyContact]:
    # `async`, because the threads for the other endpoints can all be waiting for the map.
    return facility_service.emergency_contacts()
