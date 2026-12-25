"""What the API says about places, facilities and emergency contacts."""

from datetime import date
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from backend.geo.store import Facility, Place
from backend.schemas.common import Evidence, Point


class PlaceOut(Place):
    """A search result. `kind` is `road` for streets."""

    # The closest named area and landmark, to tell apart places that share a name.
    near_area: str | None
    near_place: str | None


class NearbySearch(BaseModel):
    point: Point
    types: Annotated[list[str], Field(min_length=1)] | None = None  # None means every type
    radius_m: float = Field(2000, gt=0, le=10_000)
    limit: int = Field(30, ge=1, le=100)


class FacilityOut(Facility):
    label: str  # the name to show, also when the map has none
    distance_m: int | None = Field(
        description="Metres in a straight line, not along streets. Null when there is no starting point."
    )
    directions_url: str  # holds the destination only
    evidence: Evidence


class EmergencyContact(BaseModel):
    model_config = ConfigDict(frozen=True, serialize_by_alias=True)

    id: str
    name: str
    number: str
    for_: str = Field(alias="for")
    hours_label: str | None  # a short warning to show beside the number, or None when the note is enough
    hours_note: str
    hours_source_url: str | None  # where the hours in the note come from, or None when it gives none
    source_url: str
    checked_on: date
    confirmed: bool  # True only when an official government page shows the number
