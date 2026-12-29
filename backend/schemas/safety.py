"""What the map endpoints say about reports, hotspots, walkways and lighting."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from backend.database.reports import Category, TimeBand
from backend.geo.store import FacilityType, Status
from backend.schemas.common import Evidence, Point
from backend.schemas.reports import PublicReport


class Incidents(BaseModel):
    reports: list[PublicReport]
    plain: str
    evidence: Evidence


class Hotspot(BaseModel):
    """A circle that holds a group of reports. Like the public list, it shows cells and months only."""

    centre: Point  # the centre of a 250 m cell
    radius_m: int  # all of the counted reports' cells are inside
    count: int
    categories: dict[Category, int]  # the most common first
    time_bands: dict[TimeBand, int]
    first_month: str  # YYYY-MM
    last_month: str


class HotspotResult(BaseModel):
    """`available` is False when there are too few reports to look. With no clusters, we looked and found none."""

    available: bool
    reason: str
    clusters: list[Hotspot]  # at most 8, the one with the most reports first
    evidence: Evidence


class AreaQuestion(BaseModel):
    """A point that someone chose. It comes in a body, because servers often write addresses into a log."""

    point: Point
    # From the size of a report's cell. A smaller circle would promise more than the reports can tell.
    radius_m: float = Field(default=1000, ge=250, le=2000)


class LayerProperties(BaseModel):
    walkway: Status
    lit: Status


class LayerGeometry(BaseModel):
    type: Literal["MultiLineString"] = "MultiLineString"
    coordinates: list[list[tuple[float, float]]]  # longitude first, as GeoJSON wants it


class LayerFeature(BaseModel):
    """All streets that share these two values."""

    type: Literal["Feature"] = "Feature"
    properties: LayerProperties
    geometry: LayerGeometry


class LayerEvidence(BaseModel):
    walkway: Evidence
    lit: Evidence


class MapLayers(BaseModel):
    """GeoJSON, with one more field for the evidence."""

    type: Literal["FeatureCollection"] = "FeatureCollection"
    features: list[LayerFeature]
    evidence: LayerEvidence


class MapFacility(BaseModel):
    """A facility as the map shows it. Phone numbers and opening hours are on the page for nearby help."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    type: FacilityType
    name: str | None
    name_en: str | None
    name_ur: str | None
    label: str  # the name to show, also when the map has none
    lat: float
    lon: float


class MapFacilities(BaseModel):
    facilities: list[MapFacility]
    evidence: Evidence


class MapCollisions(BaseModel):
    """All past collisions on the Leeds map, as columns, because there are thousands of them."""

    lat: list[float]
    lon: list[float]
    year: list[int]
    severity: list[int]  # 1 fatal, 2 serious, 3 slight
    years: list[int]
    evidence: Evidence
    note: str
