"""Place search, facilities near a point, and the emergency contacts."""

import json
import re
import unicodedata
from functools import cache
from math import asin, cos, radians, sin, sqrt
from typing import get_args
from urllib.parse import urlencode

from backend.api.errors import BY_STATUS, ApiError
from backend.config import REPO_ROOT
from backend.geo.area import in_peshawar
from backend.geo.store import Facility, FacilityType, GeoStore, Place
from backend.schemas.common import Evidence, Point
from backend.schemas.facilities import EmergencyContact, FacilityOut, PlaceOut

CONTACTS_FILE = REPO_ROOT / "frontend" / "src" / "content" / "emergency-contacts.json"

EARTH_RADIUS_M = 6_371_009
AREA_KINDS = {"town", "suburb", "quarter", "neighbourhood", "village", "hamlet"}
NEAR_METRES = 3000  # a name from further away does not help. Parts of Hayatabad are this far from its centre
MIN_QUERY_LETTERS = 2

FACILITY_TYPES: tuple[str, ...] = get_args(FacilityType)
TYPE_LABELS: dict[FacilityType, str] = {
    "hospital": "Hospital",
    "clinic": "Clinic",
    "police": "Police",
    "pharmacy": "Pharmacy",
    "transport": "Transport stop",
    "fire_station": "Fire station",
}

# Letters that look the same to a reader but differ between an Arabic and an Urdu keyboard.
SAME_LETTERS = str.maketrans({
    "\u064a": "\u06cc",  # Arabic yeh
    "\u0649": "\u06cc",  # Arabic yeh without dots
    "\u0643": "\u06a9",  # Arabic kaf
    "\u0647": "\u06c1",  # Arabic heh
    "\u0640": None,  # the line that stretches a word
    "'": None,
    "\u2019": None,  # curly apostrophe
})


def normalise(text: str) -> str:
    """The text as search compares it: small letters, no accents or vowel marks, one space between words."""
    letters = "".join(
        character
        for character in unicodedata.normalize("NFKD", text)
        if unicodedata.category(character) not in ("Mn", "Cf")  # marks, and zero-width characters
    )
    return " ".join(re.findall(r"\w+", letters.casefold().translate(SAME_LETTERS)))


def metres_between(a: Point | Place | Facility, b: Point | Place | Facility) -> float:
    """The distance in a straight line."""
    lat_a, lon_a, lat_b, lon_b = map(radians, (a.lat, a.lon, b.lat, b.lon))
    share = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin((lon_b - lon_a) / 2) ** 2
    return 2 * EARTH_RADIUS_M * asin(sqrt(share))


def match_rank(query: str, name: str) -> int | None:
    """0 for the same name, then: starts with the query, has a word that does, has it anywhere."""
    if name == query:
        return 0
    if name.startswith(query):
        return 1
    if f" {query}" in name:
        return 2
    return 3 if query in name else None


def kind_rank(kind: str) -> int:
    if kind == "road":
        return 2
    return 0 if kind in AREA_KINDS or kind in ("city", "hospital") else 1


def as_place(facility: Facility) -> Place | None:
    """The facility as a place for search, or None when the map has no name for it."""
    name = facility.name or facility.name_en or facility.name_ur
    if name is None:
        return None
    return Place(
        id=facility.id, kind=facility.type, name=name, name_en=facility.name_en, name_ur=facility.name_ur,
        lat=facility.lat, lon=facility.lon,
    )


def nearest_name(place: Place, others: list[Place]) -> str | None:
    """The name of the closest one with a different name, or None when all are far away."""
    near = [
        (distance, other.name_en or other.name)
        for other in others
        if other.name != place.name and (distance := metres_between(place, other)) <= NEAR_METRES
    ]
    return min(near)[1] if near else None


class FacilityService:
    """Answers from one map snapshot. It reads every name when it is made, so make it once."""

    def __init__(self, store: GeoStore):
        self.store = store
        self._facilities = {facility.id: facility for facility in store.facilities}
        # Many bus stops are only in the facilities, and most hospitals are in both lists.
        by_id = {place.id: place for place in map(as_place, store.facilities) if place}
        by_id |= {place.id: place for place in store.places}
        self._search_list = [
            (place, {normalise(name) for name in (place.name, place.name_en, place.name_ur) if name})
            for place in by_id.values()
        ]
        self._areas = [place for place in by_id.values() if place.kind in AREA_KINDS]
        self._landmarks = [place for place in by_id.values() if place.kind not in (*AREA_KINDS, "city", "road")]
        self._evidence = Evidence(
            source="OpenStreetMap",
            collected_on=store.manifest.osm_timestamp.date(),
            coverage=None,
            # The share of real places on the map is unknown. A listed place shows that it is above zero,
            # which is what "low" means. "none" would say that there is no data at all.
            level="low",
            note=(
                "Listed on OpenStreetMap, a map made by volunteers. We have not checked this place ourselves. "
                "We do not know how complete the map is, so other places may be missing and details may be old."
            ),
        )

    def search_places(self, q: str, limit: int = 8) -> list[PlaceOut]:
        """Places and facilities with a matching name, the closest match first."""
        query = normalise(q)
        if len(query) < MIN_QUERY_LETTERS:
            raise ApiError(422, "invalid_input", f"Please type at least {MIN_QUERY_LETTERS} letters.")
        found = []
        for place, names in self._search_list:
            matches = [(rank, len(name)) for name in names if (rank := match_rank(query, name)) is not None]
            if matches:
                rank, length = min(matches)
                found.append(((rank, kind_rank(place.kind), length, place.name, place.id), place))
        found.sort(key=lambda entry: entry[0])
        return [
            PlaceOut(
                **place.model_dump(),
                near_area=nearest_name(place, self._areas),
                near_place=nearest_name(place, self._landmarks),
            )
            for _, place in found[:limit]
        ]

    def nearby(
        self, p: Point, types: list[str] | None, radius_m: float = 2000, limit: int = 30
    ) -> list[FacilityOut]:
        """Facilities within `radius_m` metres of the point, the closest first. `types=None` means every type."""
        if not in_peshawar(p):
            raise ApiError(
                422, "outside_area", "This point is outside Peshawar. SheRoute only has information for Peshawar."
            )
        if types is not None and not set(types) <= set(FACILITY_TYPES):
            raise ApiError(
                422, "invalid_input", f"We do not know this type of place. Choose from: {', '.join(FACILITY_TYPES)}."
            )
        found = [
            (distance, facility)
            for facility in self.store.facilities
            if (types is None or facility.type in types) and (distance := metres_between(p, facility)) <= radius_m
        ]
        found.sort(key=lambda entry: (entry[0], entry[1].id))
        return [self._describe(facility, distance) for distance, facility in found[:limit]]

    def facility(self, facility_id: str) -> FacilityOut:
        if facility_id not in self._facilities:
            raise ApiError(404, *BY_STATUS[404])
        return self._describe(self._facilities[facility_id], None)

    def _describe(self, facility: Facility, distance: float | None) -> FacilityOut:
        name = facility.name_en or facility.name or facility.name_ur
        destination = urlencode({"to": f"{facility.lat},{facility.lon}"})
        return FacilityOut(
            **facility.model_dump(),
            label=name or f"{TYPE_LABELS[facility.type]} (no name on the map)",
            distance_m=None if distance is None else round(distance),
            directions_url=f"https://www.openstreetmap.org/directions?{destination}",
            evidence=self._evidence,
        )


@cache
def emergency_contacts() -> list[EmergencyContact]:
    """The numbers in the frontend's content file, which is the only copy."""
    return [EmergencyContact(**contact) for contact in json.loads(CONTACTS_FILE.read_text(encoding="utf-8"))]
