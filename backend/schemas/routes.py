"""What the route endpoints take and return."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints

from backend.database.recent_routes import MAX_PLACE_NAME, Preference
from backend.geo.store import Mode
from backend.schemas.common import Indicator, Point, UnavailablePreference
from backend.schemas.facilities import FacilityOut

PlaceName = Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_PLACE_NAME)]


class RouteCompareRequest(BaseModel):
    origin: Point
    destination: Point
    mode: Mode = "walk"
    preference: Preference = "balanced"
    # Only for the list of recent routes. The comparison does not use them.
    origin_name: PlaceName | None = None
    destination_name: PlaceName | None = None


class RouteSegment(BaseModel):
    """A part of a route where the street and its details stay the same."""

    name: str | None
    length_m: float
    highway: str
    walkway: str
    lit: str
    geometry: list[Point]


class RouteOption(BaseModel):
    id: Literal["A", "B", "C"]
    matched_preferences: list[Preference]  # empty for a route that is only there to compare with
    distance_m: float
    duration_s: float
    indicators: list[Indicator]
    why: list[str]  # how it differs from the other options
    limitations: list[str]
    segments: list[RouteSegment]
    facilities: list[FacilityOut]  # in the order of the route. `distance_m` is the distance from the route


class RouteCompareResponse(BaseModel):
    options: list[RouteOption]  # the recommended one first
    recommended_id: str  # it matches the asked preference, or balanced when that is not available
    unavailable_preferences: list[UnavailablePreference]
    disclaimer: str


class RecentRouteOut(BaseModel):
    """One comparison that a signed-in user made. It has all that is needed to repeat it."""

    model_config = ConfigDict(from_attributes=True)

    origin: Point
    destination: Point
    origin_name: str | None
    destination_name: str | None
    mode: Mode
    preference: Preference
    option_count: int
    compared_at: datetime
