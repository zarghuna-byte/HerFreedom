"""What the route endpoints take and return."""

from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from backend.database.recent_routes import MAX_PLACE_NAME, Preference
from backend.geo.store import Mode
from backend.schemas.common import Indicator, Point, UnavailablePreference
from backend.schemas.facilities import FacilityOut

PlaceName = Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_PLACE_NAME)]


Weight = Annotated[int, Field(ge=0, le=3)]


class Priorities(BaseModel):
    """What matters to her: 0 is not at all, and 3 is the most."""

    time: Weight = 2
    collisions: Weight = 2
    infrastructure: Weight = 2
    community: Weight = 0


class RouteCompareRequest(BaseModel):
    origin: Point
    destination: Point
    mode: Mode = "walk"
    preference: Preference = "balanced"
    # With it, the options are put in order by these weights, and the reply shows how.
    priorities: Priorities | None = None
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


class RouteStep(BaseModel):
    """One line of the directions."""

    turn: Literal["start", "straight", "slight_left", "left", "sharp_left", "slight_right", "right", "sharp_right", "back"]
    text: str
    distance_m: float
    point: Point


class CollisionEvidence(BaseModel):
    """Past injury collisions within 50 m of the route, as the police recorded them."""

    total: int
    fatal: int
    serious: int
    slight: int
    per_km: float
    unusual: int  # rare combinations of details, from the Isolation Forest. It does not mean dangerous
    groups: list[int]  # the K-Means groups of the Leeds study that these records belong to


class RankingFactor(BaseModel):
    key: Literal["time", "collisions", "infrastructure", "community"]
    label: str
    weight: int
    counts: bool  # False when she gave it no weight, or when it cannot be compared
    value: str
    gap: float  # 0 for the best option here, 1 at most
    points: float
    is_best: bool
    note: str | None  # why it cannot be compared


class RankedOption(BaseModel):
    id: Literal["A", "B", "C"]
    rank: int
    points: float
    factors: list[RankingFactor]
    reason: str


class Ranking(BaseModel):
    """How the options were put in order. The points are no safety score."""

    options: list[RankedOption]
    summary: str
    method: str
    is_close: bool


class RouteSource(BaseModel):
    """Where a part of the comparison comes from, and how new it is."""

    name: str
    used_for: str
    as_of: date | None
    period: str | None
    coverage: str


class RouteOption(BaseModel):
    id: Literal["A", "B", "C"]
    matched_preferences: list[Preference]  # empty for a route that is only there to compare with
    distance_m: float
    duration_s: float
    indicators: list[Indicator]
    why: list[str]  # how it differs from the other options
    limitations: list[str]
    segments: list[RouteSegment]
    directions: list[RouteStep] = []
    collisions: CollisionEvidence | None = None
    facilities: list[FacilityOut]  # in the order of the route. `distance_m` is the distance from the route


class RouteCompareResponse(BaseModel):
    options: list[RouteOption]  # the recommended one first
    recommended_id: str  # it matches the asked preference, or balanced when that is not available
    unavailable_preferences: list[UnavailablePreference]
    disclaimer: str
    ranking: Ranking | None = None  # only when she sent `priorities`
    sources: list[RouteSource] = []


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
