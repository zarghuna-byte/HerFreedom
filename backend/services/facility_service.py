"""Place search, facilities near a point, and the emergency contacts."""

import json
import re
import unicodedata
from functools import cache
from math import asin, cos, radians, sin, sqrt
from typing import NamedTuple, get_args
from urllib.parse import urlencode

from backend.api.errors import BY_STATUS, ApiError
from backend.config import REPO_ROOT
from backend.geo.area import in_leeds
from backend.geo.store import Facility, FacilityType, GeoStore, Place
from backend.schemas.common import Evidence, Point, evidence_level
from backend.schemas.facilities import EmergencyContact, FacilityOut, PlaceOut, SupportDirectory, SupportService

CONTACTS_FILE = REPO_ROOT / "frontend" / "src" / "content" / "emergency-contacts.json"
SUPPORT_FILE = REPO_ROOT / "backend" / "content" / "support_directory.json"

EARTH_RADIUS_M = 6_371_009
AREA_KINDS = {"town", "suburb", "quarter", "neighbourhood", "village", "hamlet"}
NEAR_METRES = 3000  # Search stays local to the Leeds pilot coverage.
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

# Letters that look the same to a reader but differ between an Arabic and an Urdu keyboard, and digits.
SAME_LETTERS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789") | str.maketrans({
    "\u064a": "\u06cc",  # Arabic yeh
    "\u0649": "\u06cc",  # Arabic yeh without dots
    "\u0643": "\u06a9",  # Arabic kaf
    "\u0647": "\u06c1",  # Arabic heh
    "\u06be": "\u06c1",  # the heh of "bh" and "th"
    "\u0640": None,  # the line that stretches a word
    "'": None,
    "\u2019": None,  # curly apostrophe
})

# Words with a short form or a second spelling, as search compares them.
SAME_WORDS = {
    "cantt": "cantonment",
    "کینٹ": "چہاونی",  # the Urdu name on the map, چھاؤنی
    "اڈا": "اڈہ",  # a bus station
}


def normalise(text: str) -> str:
    """The text as search compares it: small letters, no accents or vowel marks, one space between words."""
    letters = "".join(
        character
        for character in unicodedata.normalize("NFKD", text)
        if unicodedata.category(character) not in ("Mn", "Cf")  # marks, and zero-width characters
    )
    words = re.findall(r"\w+", letters.casefold().translate(SAME_LETTERS))
    return " ".join(SAME_WORDS.get(word, word) for word in words)


# With fewer letters, a word is a part of too many names: "nor" for "noor" is in "Northwest" too.
MIN_LETTERS_LEFT = 4


def undouble(text: str) -> str:
    """The text without doubled letters: "qissa" becomes "qisa". People and the map write such names in both ways."""
    pairs = [(word, re.sub(r"([a-z])\1+", r"\1", word)) for word in text.split()]
    return " ".join(short if len(short) >= MIN_LETTERS_LEFT else word for word, short in pairs)


# These do not count when the query has other words.
CITY_NAMES = {normalise(name) for name in ("Leeds", "لیڈز")}
JOINING_WORDS = {
    spelling
    for word in "of the in at near and ka ki ke me mein paas qareeb کا کی کے میں پاس قریب اور آف".split()
    for spelling in (normalise(word), undouble(normalise(word)))
}

# What people type for a type of facility, in English, Roman Urdu and Urdu. Railway stations are on the
# map as a kind of place, and are transport too.
TYPE_WORDS: dict[str, set[str]] = {
    type: {normalise(words) for words in line.split(",")}
    for type, line in {
        "hospital": "hospital, hospitals, haspatal, aspatal, ہسپتال, ہسپتالوں, اسپتال, اسپتالوں, شفاخانہ, شفاخانے",
        "clinic": "clinic, clinics, کلینک, کلینکس, کلینکوں",
        "police": "police, police station, police stations, thana, "
        "پولیس, پولیس اسٹیشن, پولیس سٹیشن, تھانہ, تھانے, تھانوں",
        "pharmacy": "pharmacy, pharmacies, chemist, chemists, medical store, medical stores, dawakhana, "
        "فارمیسی, فارمیسیاں, فارمیسیز, میڈیکل اسٹور, میڈیکل سٹور, دواخانہ, دواخانے",
        "transport": "bus, buses, bus stop, bus stops, bus station, bus stations, brt, station, stations, "
        "بس, بسیں, بس اسٹاپ, بس سٹاپ, بس اڈہ, بی آر ٹی, اسٹیشن, سٹیشن",
        "railway_station": "railway station, railway stations, train station, train stations, "
        "ریلوے اسٹیشن, ریلوے سٹیشن",
        "fire_station": "fire station, fire stations, fire brigade, فائر اسٹیشن, فائر سٹیشن, فائر بریگیڈ",
    }.items()
}

def metres_between(a: Point | Place | Facility, b: Point | Place | Facility) -> float:
    """The distance in a straight line."""
    lat_a, lon_a, lat_b, lon_b = map(radians, (a.lat, a.lon, b.lat, b.lon))
    share = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin((lon_b - lon_a) / 2) ** 2
    return 2 * EARTH_RADIUS_M * asin(sqrt(share))


class SearchEntry(NamedTuple):
    """A place with its names prepared for search."""

    place: Place
    types: set[str]  # keys of TYPE_WORDS. Empty for a place that is not a facility
    names: set[str]
    words: set[str]  # of all names
    joined: set[str]  # each name from the start of each word, without spaces
    type_words: set[str]
    detail: tuple[bool, bool, bool]  # sorts facilities of one type, see `search_entry`


def search_entry(place: Place, type: FacilityType | None) -> SearchEntry:
    names = {normalise(name) for name in (place.name, place.name_en, place.name_ur) if name}
    if place.kind == "railway_station":
        names |= {f"{name} station" for name in names if not name.endswith("station")}  # the map says only "Leeds"
    types = TYPE_WORDS.keys() & {type, place.kind}
    type_words = {word for type in types for words in TYPE_WORDS[type] for word in words.split()}
    detail = (
        # The map has no measure of size, so these stand in for it. The first is about the type:
        # some places that the map calls a hospital are a clinic by name.
        not any(word in type_words for name in names for word in name.split()),
        place.id.startswith("node-"),  # one point. Larger places are more often drawn as an area
        len(names) < 2,  # no second name, such as one in Urdu
    )
    # Urdu has two spellings of "hospital". With both here, a half-typed word finds the place too.
    names |= {name.replace("ہسپتال", "اسپتال") for name in names} | {name.replace("اسپتال", "ہسپتال") for name in names}
    return SearchEntry(place, types, names, *parts_of(names), type_words=type_words, detail=detail)


def parts_of(names: set[str]) -> tuple[set[str], set[str]]:
    """The fields `words` and `joined` of a `SearchEntry`."""
    split_names = [name.split() for name in names]
    joined = {"".join(words[start:]) for words in split_names for start in range(len(words))}
    return set().union(*split_names), joined


def undoubled_entry(entry: SearchEntry) -> SearchEntry:
    names = {undouble(name) for name in entry.names}
    words, joined = parts_of(names)
    return entry._replace(names=names, words=words, joined=joined)


def match_rank(query: str, name: str) -> int | None:
    """0 for the same name, then: starts with the query, has a word that does, has it anywhere."""
    if name == query:
        return 0
    if name.startswith(query):
        return 1
    if f" {query}" in name:
        return 2
    return 3 if query in name else None


def starts_one(text: str, known: set[str]) -> bool:
    return any(word.startswith(text) for word in known)


def word_rank(words: list[str], entry: SearchEntry) -> int | None:
    """4 when every word of the query starts a word of the names or for the type. 5 when spaces differ too."""
    if all(starts_one(word, entry.words | entry.type_words) for word in words):
        return 4
    # "gulbahar" starts the joined name "gulbaharpark". Up to three words of the query can also be one
    # word in the name. `matched` holds how many words from the start of the query fit so far.
    matched = {0}
    for end in range(1, len(words) + 1):
        for start in matched & {end - 1, end - 2, end - 3}:
            if starts_one("".join(words[start:end]), entry.joined | entry.type_words):
                matched.add(end)
                break
    return 5 if len(words) in matched else None


def kind_rank(kind: str) -> int:
    if kind in ("road", "transport"):  # a stop often has the name of the place that it is for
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
            search_entry(place, self._facilities[id].type if id in self._facilities else None)
            for id, place in by_id.items()
        ]
        self._undoubled_list = [undoubled_entry(entry) for entry in self._search_list]
        self._areas = [place for place in by_id.values() if place.kind in AREA_KINDS]
        self._landmarks = [place for place in by_id.values() if place.kind not in (*AREA_KINDS, "city", "road")]
        self._evidence = Evidence(
            source="OpenStreetMap",
            collected_on=store.manifest.osm_timestamp.date(),
            coverage=None,  # nobody has counted which share of the real places is on the map
            level=evidence_level(None),
            note=(
                "Listed on OpenStreetMap, a map made by volunteers. We have not checked this place ourselves. "
                "We do not know how complete the map is, so other places may be missing and details may be old."
            ),
        )

    def search_places(self, q: str, limit: int = 8) -> list[PlaceOut]:
        """Places and facilities with a matching name, the closest match first.

        A word for a type, such as "hospital", gives the facilities of that type first.
        """
        query = normalise(q)
        if len(query) < MIN_QUERY_LETTERS:
            raise ApiError(422, "invalid_input", f"Please type at least {MIN_QUERY_LETTERS} letters.")
        found = self._matches(query, self._search_list)
        # Then those where only a doubled letter differs, as in "Qissa Khwani" and "Qisa Khwani".
        if len(found) < limit:
            known = {place.id for place in found}
            others = self._matches(undouble(query), self._undoubled_list)
            found += [place for place in others if place.id not in known]
        return [
            PlaceOut(
                **place.model_dump(),
                near_area=nearest_name(place, self._areas),
                near_place=nearest_name(place, self._landmarks),
            )
            for place in found[:limit]
        ]

    def _matches(self, query: str, entries: list[SearchEntry]) -> list[Place]:
        """The places that match a normalised query, the closest match first."""
        typed = query.split()
        without_city = " ".join(word for word in typed if word not in CITY_NAMES)
        words = (
            [word for word in typed if word not in CITY_NAMES | JOINING_WORDS]
            or [word for word in typed if word not in JOINING_WORDS]
            or typed
        )
        main_words = " ".join(words)
        wanted_type = next((type for type, known in TYPE_WORDS.items() if main_words in known), None)
        if wanted_type:
            query = main_words  # "bus stop in Leeds" is the same question as "bus stop"
        found = []
        for entry in entries:
            place = entry.place
            matches = [(rank, len(name)) for name in entry.names if (rank := match_rank(query, name)) is not None]
            if without_city in entry.names:
                matches.append((0, len(without_city)))
            if not matches and (rank := word_rank(words, entry)) is not None:
                # "cmh hospital" has the whole name "cmh" in it, so that place comes before "CMH Family Wing".
                whole_names = [len(word) for word in words if word in entry.names]
                matches.append((rank, min(whole_names, default=len(place.name))))
            if matches:
                rank, length = min(matches)
                lacks_city = not CITY_NAMES.isdisjoint(typed) and CITY_NAMES.isdisjoint(entry.words)
                # Every stop matches the word "brt" by its type. Those with the word in their name come first.
                missing = sum(not starts_one(word, entry.joined) for word in words)
                if wanted_type in entry.types and " ".join(typed) in entry.names:
                    order = (-1,)  # "leeds station" is also the name of a place, and not only any station in Leeds
                elif wanted_type in entry.types:
                    order = (0, missing, *entry.detail, lacks_city)
                else:
                    order = (1, rank, missing + lacks_city, lacks_city, kind_rank(place.kind), length)
                found.append(((*order, place.name, place.id), place))
        found.sort(key=lambda entry: entry[0])
        return [place for _, place in found]

    def nearby(
        self, p: Point, types: list[str] | None, radius_m: float = 2000, limit: int = 30
    ) -> list[FacilityOut]:
        """Facilities within `radius_m` metres of the point, the closest first. `types=None` means every type."""
        if not in_leeds(p):
            raise ApiError(
                422, "outside_area", "This point is outside Leeds. SheRoute only has information for Leeds."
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

    def every_facility(self) -> list[FacilityOut]:
        """All of them, for the map. `nearby` ends at a radius and at a number of places."""
        return [self._describe(facility, None) for facility in self.store.facilities]

    def evidence_for_all(self) -> Evidence:
        """For the list of all facilities. The usual note is about one place."""
        note = (
            "This list holds what OpenStreetMap has, a map made by volunteers. We have not checked these places "
            "ourselves. We do not know how complete the map is: details may be old, and a missing place is not proof "
            "that there is none."
        )
        return self._evidence.model_copy(update={"note": note})


@cache
def emergency_contacts() -> list[EmergencyContact]:
    """The numbers in the frontend's content file, which is the only copy."""
    return [EmergencyContact(**contact) for contact in json.loads(CONTACTS_FILE.read_text(encoding="utf-8"))]


@cache
def support_directory() -> SupportDirectory:
    """The services that were checked by hand. They are separate from the places on OpenStreetMap."""
    services = [SupportService(**one) for one in json.loads(SUPPORT_FILE.read_text(encoding="utf-8"))]
    return SupportDirectory(
        services=services,
        note=(
            "We checked each entry against the page that it links to, on the date shown. Hours and numbers can change "
            "after that, and this list does not have every service."
        ),
    )
