"""Place search."""

from typing import Annotated

from fastapi import APIRouter, Query

from backend.api.geo_deps import Facilities
from backend.schemas.facilities import PlaceOut

router = APIRouter(prefix="/api/places")


@router.get("/search")
def search_places(
    service: Facilities,
    q: Annotated[str, Query(max_length=100)],
    limit: Annotated[int, Query(ge=1, le=20)] = 8,
) -> list[PlaceOut]:
    return service.search_places(q, limit)
