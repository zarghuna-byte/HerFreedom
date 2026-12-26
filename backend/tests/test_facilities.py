"""Place search, nearby facilities and emergency contacts. Nothing here uses the network."""

import json
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from functools import partial
from threading import Event
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from backend.api import geo_deps
from backend.api.errors import ApiError
from backend.api.geo_deps import get_facility_service, get_store
from backend.config import REPO_ROOT
from backend.geo.store import Coverage, Facility, GeoStore, Manifest, Place
from backend.main import create_app
from backend.schemas.common import Point
from backend.schemas.facilities import FacilityOut
from backend.services.facility_service import FacilityService, emergency_contacts, normalise

CONTACTS_FILE = REPO_ROOT / "frontend" / "src" / "content" / "emergency-contacts.json"

HERE = {"lat": 34.0, "lon": 71.5}
METRES_PER_DEGREE = 111_195  # of latitude


# A small map, made by hand


def make_place(id: str, kind: str, name: str, lat: float = 34.0, **names) -> Place:
    return Place(id=id, kind=kind, name=name, lat=lat, lon=71.5, **{"name_en": None, "name_ur": None} | names)


def make_facility(id: str, type: str, name: str | None, metres_north: float = 0, **values) -> Facility:
    empty = {"name_en": None, "name_ur": None, "phone": None, "opening_hours": None}
    return Facility(
        id=id, type=type, name=name, lat=round(34 + metres_north / METRES_PER_DEGREE, 6), lon=71.5,
        osm_url=f"https://www.openstreetmap.org/{id.replace('-', '/')}", **empty | values,
    )


def make_store(places: list[Place] = [], facilities: list[Facility] = []) -> GeoStore:
    manifest = Manifest(
        source="© OpenStreetMap contributors", licence="ODbL", osm_timestamp="2026-11-30T20:00:00Z",
        bbox=(71.38, 33.93, 71.66, 34.07), counts={}, coverage=Coverage(walkway=0.1, lit=0.0),
    )
    return GeoStore(graphs={}, facilities=facilities, places=places, manifest=manifest)


def search(q: str, places: list[Place] = [], facilities: list[Facility] = [], **options) -> list[str]:
    return [found.name for found in FacilityService(make_store(places, facilities)).search_places(q, **options)]


@pytest.fixture
def use_store(app):
    def replace(store: GeoStore) -> None:
        app.dependency_overrides[get_store] = lambda: store

    return replace


def ask_nearby(client, lat=HERE["lat"], lon=HERE["lon"], **options):
    return client.post("/api/facilities/nearby", json={"point": {"lat": lat, "lon": lon}} | options)


@pytest.fixture
def nearby(client, use_store):
    """Asks for the facilities near HERE on a small map."""
    use_store(make_store(facilities=[
        make_facility("node-1", "hospital", "Far Hospital", 1500),
        make_facility("node-2", "police", "Near Police Station", 100, phone="15", opening_hours="24/7"),
        make_facility("way-3", "hospital", None, 700),
        make_facility("node-4", "pharmacy", "دواخانہ", 1999, name_en="Pharmacy One"),
        make_facility("node-5", "clinic", "Too Far Clinic", 2001),
    ]))
    return partial(ask_nearby, client)


def error_message(response, status: int, code: str) -> str:
    assert response.status_code == status
    assert response.json()["detail"]["code"] == code
    return response.json()["detail"]["message"]


# Search


def test_the_closest_match_comes_first_and_streets_come_last():
    places = [
        make_place("node-1", "bank", "Nargul Bank"),
        make_place("node-2", "bank", "New Gul Bank"),
        make_place("road-3", "road", "Gul Lane"),
        make_place("node-4", "bank", "Gul Bank"),
        make_place("node-5", "suburb", "Gul Bahar Colony"),
        make_place("road-6", "road", "Gul"),
        make_place("node-7", "park", "Something Else"),
    ]
    assert search("gul", places) == ["Gul", "Gul Bahar Colony", "Gul Bank", "Gul Lane", "New Gul Bank", "Nargul Bank"]
    assert search("gul", places, limit=2) == ["Gul", "Gul Bahar Colony"]


@pytest.mark.parametrize("q", ["cafe", "CAFÉ", "  Café   Nūr ", "cafe-nur", "women's", "WOMENS", "women’s cafe"])
def test_search_ignores_case_accents_spaces_and_punctuation(q):
    assert search(q, [make_place("node-1", "cafe", "Women's Café - Nur")]) == ["Women's Café - Nur"]


@pytest.mark.parametrize("q", ["university town", "یونیورسٹی ٹاؤن", "یونی"])
def test_search_matches_every_name_the_map_has(q):
    town = make_place("node-1", "town", "UT", name_en="University Town", name_ur="یونیورسٹی ٹاؤن")
    assert search(q, [town]) == ["UT"]


@pytest.mark.parametrize(
    "q",
    [
        "رحیمیہ کلینک",
        "رحيميه كلينك",  # typed on an Arabic keyboard
        "رَحِیمِیّہ کلینک",  # with vowel marks
        "رحیمیہ\u200c \u200fکلینک\u200e",  # with zero-width characters
        "رحیمـــیہ کلینک",  # with stretched letters
    ],
)
@pytest.mark.parametrize("name", ["رحیمیہ کلینک", "رحيميه كلينك"])
def test_an_urdu_query_finds_a_facility_with_only_an_urdu_name(q, name):
    assert search(q, facilities=[make_facility("node-1", "clinic", name)]) == [name]


def test_a_facility_with_only_the_separate_urdu_name_is_found():
    facility = make_facility("node-1", "clinic", None, name_ur="رحیمیہ کلینک")
    assert search("رحیمیہ", facilities=[facility]) == ["رحیمیہ کلینک"]


@pytest.mark.parametrize(
    "q",
    [
        "park police station",  # another order
        "police gul bahar park",
        "gulbahar police station",  # another way to put the spaces
        "police station gulbahar",
        "gulbaharpark",
        "gul baharpark poli",
        "gul bahar police station peshawar",
        "پشاور gul bahar police station",
        "پولیس gul bahar",  # the type, in words that the name does not have
        "gul bahar thana",
    ],
)
def test_words_match_in_any_order_and_with_other_spaces(q):
    station = make_facility("node-1", "police", "Police Station Gul Bahar Park")
    assert search(q, facilities=[station]) == ["Police Station Gul Bahar Park"]


def test_a_name_without_spaces_is_found_with_spaces():
    assert search("park gul bahar", [make_place("node-1", "park", "Gulbahar Park")]) == ["Gulbahar Park"]


def test_every_word_of_the_query_counts():
    places = [make_place("node-1", "park", "Gul Bahar Park"), make_place("node-2", "road", "Bahar Road")]
    for q in ("gul bahar school", "ahar gul", "park road", "bahar gul x"):
        assert search(q, places) == []


def test_the_phrase_comes_before_the_words_and_the_words_before_other_spaces():
    places = [
        make_place("node-1", "suburb", "Gul Bahar"),
        make_place("node-2", "park", "Bahar e Gulab"),
        make_place("road-3", "road", "Old Bahar Gul Road"),
    ]
    assert search("bahar gul", places) == ["Old Bahar Gul Road", "Gul Bahar", "Bahar e Gulab"]
    places = [make_place("node-1", "suburb", "Gul Bahar Road"), make_place("road-2", "road", "Road of Gulbahar")]
    assert search("gulbahar road", places) == ["Road of Gulbahar", "Gul Bahar Road"]


def test_the_name_of_the_city_counts_only_when_it_is_alone():
    places = [make_place("node-1", "city", "Peshawar"), make_place("node-2", "museum", "Museum")]
    assert search("peshawar", places) == ["Peshawar"]
    assert search("museum peshawar", places) == search("museum پشاور", places) == ["Museum"]
    places = [make_place("node-1", "museum", "Museum of Peshawar"), make_place("road-2", "road", "Mall Road")]
    places.append(make_place("node-3", "bank", "Mall Road Bank"))
    assert search("mall road peshawar", places) == ["Mall Road", "Mall Road Bank"]
    assert search("museum of peshawar", places) == ["Museum of Peshawar"]


def test_a_place_with_the_city_in_its_name_comes_first_when_the_city_is_asked_for():
    places = [
        make_place("node-1", "museum", "Old Museum"),
        make_place("node-2", "museum", "The Great Museum of Peshawar"),
        make_place("node-3", "museum", "میوزیم آف پشاور", name_en="The Large Museum"),
    ]
    for q in ("peshawar museum", "museum پشاور", "museum in peshawar"):
        assert search(q, places)[2] == "Old Museum"
    assert search("museum", places)[0] == "Old Museum"


@pytest.mark.parametrize("q", ["bagh ka gul", "bagh me gul", "bagh near gul", "gul ke bagh", "گل کا باغ", "باغ آف گل", "gul bagh of"])
def test_joining_words_do_not_count(q):
    assert search(q, [make_place("node-1", "park", "Gul e Bagh", name_ur="گلِ باغ")]) == ["Gul e Bagh"]


def test_a_joining_word_alone_is_searched_for():
    places = [make_place("node-1", "park", "Kabul Park"), make_place("node-2", "park", "Of Course Park")]
    assert search("ka", places) == ["Kabul Park"]
    assert search("of", places) == ["Of Course Park"]


@pytest.mark.parametrize("q", ["امن اسپ", "امن اسپتا", "امن ہسپتا", "اسپتا", "اسپتا امن", "امن ھسپ"])
@pytest.mark.parametrize("name", ["امن اسپتال", "امن ہسپتال"])
def test_both_urdu_spellings_of_hospital_work_while_typing(q, name):
    assert search(q, [make_place("node-1", "school", name)]) == [name]


@pytest.mark.parametrize("q", ["امن اسپتال", "امن ہسپتال", "اسپتال امن", "امن ھسپتال"])
@pytest.mark.parametrize("name", ["امن اسپتال", "امن ہسپتال"])
def test_both_urdu_spellings_of_hospital_are_one_word(q, name):
    assert search(q, [make_place("node-1", "school", name)]) == [name]


@pytest.mark.parametrize(
    ("type", "words"),
    [
        ("hospital", ["hospital", "Hospitals", "ہسپتال", "اسپتال", "ہسپتالوں", "hospital peshawar", "پشاور ہسپتال"]),
        ("hospital", ["haspatal", "Aspatal", "peshawar ka haspatal", "hospital in peshawar", "پشاور کے ہسپتال"]),
        ("clinic", ["clinic", "clinics", "کلینک", "کلینکس"]),
        ("police", ["police", "police station", "police stations", "پولیس", "پولیس اسٹیشن", "تھانہ", "تھانے"]),
        ("pharmacy", ["pharmacy", "pharmacies", "medical store", "فارمیسی", "فارمیسیاں", "میڈیکل اسٹور", "dawakhana"]),
        ("transport", ["bus", "bus stop", "bus stops", "BRT", "station", "بس", "بس اسٹاپ", "اسٹیشن", "بی آر ٹی"]),
        ("fire_station", ["fire station", "fire brigade", "فائر بریگیڈ"]),
    ],
)
def test_a_type_word_puts_that_type_first(type, words):
    for word in words:
        places = [make_place("node-1", "road", word), make_place("node-2", "suburb", f"{word} Colony")]
        found = search(word, places, [make_facility("node-3", type, "Aman")])
        assert found[0] == "Aman" and len(found) == 3, word


def test_a_type_word_shows_well_mapped_ones_first():
    facilities = [
        make_facility("node-1", "hospital", "A"),
        make_facility("node-2", "hospital", "B Hospital"),
        make_facility("node-3", "hospital", "C Hospital", name_ur="ج ہسپتال"),
        make_facility("node-4", "hospital", "D Hospital", name_en="d hospital"),  # not a second name
        make_facility("way-5", "hospital", "Drawn as an Area Hospital"),
        make_facility("relation-6", "hospital", "Hospital with a Second Name", name_ur="ہسپتال"),
        make_facility("way-7", "clinic", "The Hospital Clinic", name_ur="ہسپتال کلینک"),
    ]
    for q in ("hospital", "hospitals"):
        assert search(q, facilities=facilities)[:6] == [
            "Hospital with a Second Name", "Drawn as an Area Hospital", "C Hospital", "B Hospital", "D Hospital", "A",
        ]


def test_a_type_word_shows_names_with_the_same_word_first():
    facilities = [
        make_facility("way-1", "transport", "Haji Camp Bus Terminal", name_ur="حاجی کیمپ"),
        make_facility("node-2", "transport", "BRT Fort Stop"),
    ]
    assert search("brt", facilities=facilities) == ["BRT Fort Stop", "Haji Camp Bus Terminal"]
    assert search("bus", facilities=facilities) == ["Haji Camp Bus Terminal", "BRT Fort Stop"]


def test_names_with_the_typed_words_come_before_places_that_only_have_the_type():
    facilities = [
        make_facility("node-1", "transport", "Gol Chowk"),
        make_facility("node-2", "transport", "BRT Chowk"),
        make_facility("node-3", "transport", "BRT Chowk of the Old Market Stop 5"),
        make_facility("node-4", "transport", "Bab e Peshawar Chowk"),
    ]
    found = ["BRT Chowk of the Old Market Stop 5", "BRT Chowk", "Gol Chowk", "Bab e Peshawar Chowk"]
    assert search("stop chowk brt", facilities=facilities) == found
    # The city is one word of three. It does not lift a stop that has none of the others.
    assert search("brt stop peshawar", facilities=facilities)[0] == found[0]


def test_search_looks_in_places_and_facilities_and_shows_each_feature_once():
    places = [make_place("node-1", "bus_station", "Park Stop")]
    facilities = [
        make_facility("node-1", "transport", "Park Stop"),
        make_facility("node-2", "transport", "Park Stop North"),
        make_facility("node-3", "transport", None),
    ]
    found = FacilityService(make_store(places, facilities)).search_places("park stop")
    assert [(place.id, place.kind) for place in found] == [("node-1", "bus_station"), ("node-2", "transport")]


@pytest.mark.parametrize(
    "q", ["Qissa Khwani", "qisa khwanni bazar", "QISSAKHWANI", "bazar qissa", "Qissa Khwani ke qareeb"]
)
def test_a_doubled_letter_is_the_same_as_a_single_one(q):
    assert search(q, [make_place("node-1", "marketplace", "Qisa Khwani Bazaar")]) == ["Qisa Khwani Bazaar"]


def test_a_doubled_letter_in_the_name_may_be_typed_once():
    assert search("sadar", [make_place("node-1", "suburb", "صدر", name_en="Saddar")]) == ["صدر"]


def test_the_typed_spelling_comes_before_the_other_one():
    places = [
        make_place("node-1", "suburb", "Sadar"),
        make_place("node-2", "road", "Old Saddar Road"),
        make_place("node-3", "suburb", "Saddar"),
    ]
    assert search("saddar", places) == ["Saddar", "Old Saddar Road", "Sadar"]
    assert search("sadar", places) == ["Sadar", "Saddar", "Old Saddar Road"]
    assert search("saddar", places, limit=2) == ["Saddar", "Old Saddar Road"]


@pytest.mark.parametrize(
    ("q", "name"),
    [
        ("street 55", "Street 5"),
        ("اللہ چوک", "الہ چوک"),
        ("aa", "Park"),
        ("Qiss", "Qisa Khwani Bazaar"),  # three letters would be left, and these are in too many names
        ("noor", "Northwest Hospital"),
        ("nor", "Noor Hospital"),
    ],
)
def test_what_a_doubled_letter_does_not_find(q, name):
    assert search(q, [make_place("node-1", "road", name)]) == []


def test_the_nearest_area_tells_streets_with_one_name_apart():
    places = [
        make_place("node-1", "suburb", "صدر", lat=34.001, name_en="Saddar"),
        make_place("node-2", "village", "Regi", lat=34.03),
        make_place("node-3", "city", "Peshawar", lat=34.0),
        make_place("road-1", "road", "Street 5", lat=34.0),
        make_place("road-2", "road", "Street 5", lat=34.031),
        make_place("road-3", "road", "Street 5", lat=34.06),
    ]
    found = FacilityService(make_store(places)).search_places("street 5")
    assert [(place.id, place.near_area) for place in found] == [
        ("road-1", "Saddar"), ("road-2", "Regi"), ("road-3", None),
    ]


def test_the_nearest_landmark_tells_streets_in_one_area_apart():
    places = [
        make_place("node-1", "suburb", "Hayatabad", lat=34.005),
        make_place("node-2", "school", "سکول", lat=34.001, name_en="School"),
        make_place("road-3", "road", "Other Street", lat=34.0101),
        make_place("road-1", "road", "Street 5", lat=34.0),
        make_place("road-2", "road", "Street 5", lat=34.01),
    ]
    facilities = [make_facility("node-4", "transport", "Bus Stop", 1200), make_facility("node-5", "clinic", None, 1100)]
    found = FacilityService(make_store(places, facilities)).search_places("street 5")
    assert [(place.near_area, place.near_place) for place in found] == [
        ("Hayatabad", "School"), ("Hayatabad", "Bus Stop"),
    ]


def test_real_streets_with_one_name_can_be_told_apart(client):
    found = client.get("/api/places/search", params={"q": "street 5", "limit": 20}).json()
    streets = [(place["near_area"], place["near_place"]) for place in found if place["name_en"] == "Street 5"]
    assert len(streets) > 5
    assert len(set(streets)) == len(streets)


def test_an_area_is_never_near_itself_or_its_namesake():
    places = [
        make_place("node-1", "suburb", "Saeed Abad", lat=34.0),
        make_place("node-2", "suburb", "Saeed Abad", lat=34.002),
        make_place("node-3", "suburb", "Khwaja Town", lat=34.01),
    ]
    found = FacilityService(make_store(places)).search_places("saeed")
    assert [place.near_area for place in found] == ["Khwaja Town", "Khwaja Town"]


def test_normalise():
    assert normalise("  Thāna\t-  GULBERG, No. 5 ") == "thana gulberg no 5"
    assert normalise("ي ك ه ھ") == "ی ک ہ ہ"
    assert normalise("۰۱۲۳۴۵۶۷۸۹ ٠١٢٣٤٥٦٧٨٩") == "0123456789 0123456789"
    assert normalise("آباد") == normalise("اباد")
    assert normalise("- 🔺 .") == ""
    assert normalise("Peshawar Cantt") == "peshawar cantonment"
    assert normalise("پشاور کینٹ") == normalise("پشاور چھاؤنی")
    assert normalise("بس اڈا") == normalise("بس اڈہ")


@pytest.mark.parametrize("q", ["a", " a ", "", "  ", "ک\u200c", "کَ", "--", "."])
def test_a_query_of_less_than_two_characters_is_refused(client, use_store, q):
    use_store(make_store([make_place("node-1", "cafe", "a")]))
    assert "2 letters" in error_message(client.get("/api/places/search", params={"q": q}), 422, "invalid_input")


def test_the_search_answer(client, use_store):
    use_store(make_store([
        make_place("node-1", "suburb", "صدر", lat=34.001, name_en="Saddar", name_ur="صدر"),
        make_place("road-2", "road", "Mall Road"),
    ]))
    response = client.get("/api/places/search", params={"q": "mall"})
    assert response.status_code == 200
    assert response.json() == [{
        "id": "road-2", "kind": "road", "name": "Mall Road", "name_en": None, "name_ur": None,
        "lat": 34.0, "lon": 71.5, "near_area": "Saddar", "near_place": None,
    }]
    assert client.get("/api/places/search", params={"q": "zzz"}).json() == []


@pytest.mark.parametrize("params", [{}, {"q": "x" * 101}, {"q": "mall", "limit": 0}, {"q": "mall", "limit": 21}])
def test_search_limits(client, use_store, params):
    use_store(make_store())
    error_message(client.get("/api/places/search", params=params), 422, "invalid_input")


# Nearby


def test_results_are_sorted_by_distance_and_inside_the_radius(nearby):
    found = nearby().json()
    assert [facility["id"] for facility in found] == ["node-2", "way-3", "node-1", "node-4"]
    assert [facility["distance_m"] for facility in found] == pytest.approx([100, 700, 1500, 1999], abs=1)
    assert [facility["id"] for facility in nearby(radius_m=701).json()] == ["node-2", "way-3"]
    assert [facility["id"] for facility in nearby(limit=1).json()] == ["node-2"]


def test_distance_to_the_east(client, use_store):
    clinic = make_facility("node-1", "clinic", "East").model_copy(update={"lon": 71.51})
    use_store(make_store(facilities=[clinic]))
    [found] = ask_nearby(client).json()
    assert found["distance_m"] == pytest.approx(922, abs=2)  # a degree of longitude is shorter here


def test_type_filter(nearby):
    assert [facility["id"] for facility in nearby(types=["hospital"]).json()] == ["way-3", "node-1"]
    assert [facility["id"] for facility in nearby(types=["police", "pharmacy"]).json()] == ["node-2", "node-4"]
    assert nearby(types=["fire_station"]).json() == []
    assert nearby(types=None).json() == nearby().json()


@pytest.mark.parametrize("types", [["school"], [""], ["police", "typed-by-user"]])
def test_an_unknown_type_names_the_allowed_ones(nearby, types):
    message = error_message(nearby(types=types), 422, "invalid_input")
    for allowed in ("hospital", "clinic", "police", "pharmacy", "transport", "fire_station"):
        assert allowed in message
    assert "typed-by-user" not in message


@pytest.mark.parametrize("point", [{"lat": 33.6, "lon": 73.0}, {"lat": "nan"}, {"lon": "inf"}])
def test_a_point_outside_peshawar(nearby, point):
    assert "Peshawar" in error_message(nearby(**point), 422, "outside_area")


@pytest.mark.parametrize(
    "params",
    [
        {"radius_m": 0},
        {"radius_m": 10_001},
        {"limit": 0},
        {"limit": 101},
        {"lat": "x"},
        {"point": None},
        {"types": []},  # an empty answer would look as if there were nothing around her
        {"types": "hospital"},
    ],
)
def test_nearby_limits(nearby, params):
    error_message(nearby(**params), 422, "invalid_input")


def test_the_position_is_not_in_the_address_and_the_answer_is_not_stored(client, nearby):
    answer = nearby()
    assert answer.status_code == 200
    assert answer.headers.get_list("Cache-Control") == ["no-store"]
    # The servers on the way write addresses to their logs, so there is no way to send a position in one.
    error_message(client.get("/api/facilities/nearby", params=HERE), 404, "not_found")


def test_missing_phone_and_hours_stay_empty(nearby):
    police, hospital = nearby().json()[:2]
    assert (police["phone"], police["opening_hours"]) == ("15", "24/7")
    assert (hospital["phone"], hospital["opening_hours"]) == (None, None)


def test_a_facility_with_no_name_is_labelled_by_type(nearby):
    assert [(facility["name"], facility["label"]) for facility in nearby().json()] == [
        ("Near Police Station", "Near Police Station"),
        (None, "Hospital (no name on the map)"),
        ("Far Hospital", "Far Hospital"),
        ("دواخانہ", "Pharmacy One"),
    ]


def test_directions_carry_the_destination_only(client, use_store):
    use_store(make_store(facilities=[make_facility("node-1", "clinic", "Clinic", 500)]))
    response = ask_nearby(client, lat=34.00123, lon=71.50456)
    [found] = response.json()
    link = urlsplit(found["directions_url"])
    assert (link.scheme, link.netloc, link.path) == ("https", "www.openstreetmap.org", "/directions")
    assert parse_qs(link.query) == {"to": [f"{found['lat']},{found['lon']}"]}
    assert "34.00123" not in response.text and "71.50456" not in response.text


def test_evidence_says_what_is_not_known(nearby):
    for facility in nearby().json():
        evidence = facility["evidence"]
        assert (evidence["source"], evidence["collected_on"]) == ("OpenStreetMap", "2026-11-30")
        assert (evidence["coverage"], evidence["level"]) == (None, "none")
        assert "do not know how complete the map is" in evidence["note"]


def test_the_distance_is_described_as_a_straight_line():
    assert "in a straight line" in FacilityOut.model_json_schema()["properties"]["distance_m"]["description"]


def test_one_facility(client, nearby):
    response = client.get("/api/facilities/way-3")
    assert response.status_code == 200
    listed = next(facility for facility in nearby().json() if facility["id"] == "way-3")
    assert response.json() == listed | {"distance_m": None}
    assert set(listed) == {
        "id", "type", "label", "name", "name_en", "name_ur", "lat", "lon", "phone", "opening_hours",
        "osm_url", "distance_m", "directions_url", "evidence",
    }


@pytest.mark.parametrize("id", ["node-999", "way/3", "%20"])
def test_an_unknown_facility(client, nearby, id):
    error_message(client.get(f"/api/facilities/{id}"), 404, "not_found")


def test_the_service_checks_its_input_for_every_caller():
    service = FacilityService(make_store())
    for ask in (
        lambda: service.search_places("a"),
        lambda: service.nearby(Point(lat=51.5, lon=-0.1), None),
        lambda: service.nearby(Point(**HERE), ["school"]),
    ):
        with pytest.raises(ApiError) as error:
            ask()
        assert error.value.status_code == 422


# Loading


def test_the_map_loads_once_for_many_visitors(tmp_path, monkeypatch):
    loads = []

    def slow_load(data_dir):
        loads.append(data_dir)
        time.sleep(0.05)
        return make_store()

    monkeypatch.setattr(GeoStore, "load", slow_load)
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(settings=SimpleNamespace(data_dir=tmp_path))))
    with ThreadPoolExecutor(4) as visitors:
        stores = list(visitors.map(lambda _: get_store(request), range(8)))
    assert loads == [tmp_path]
    assert all(store is stores[0] for store in stores)


def test_names_are_prepared_once_for_each_map():
    first, second = make_store(), make_store()
    service = get_facility_service(first)
    assert get_facility_service(first) is service
    assert get_facility_service(second).store is second


def test_names_are_prepared_once_for_visitors_who_arrive_together(monkeypatch):
    built = []

    class SlowService(FacilityService):
        def __init__(self, store):
            built.append(store)
            time.sleep(0.05)
            super().__init__(store)

    monkeypatch.setattr(geo_deps, "FacilityService", SlowService)
    store = make_store()
    with ThreadPoolExecutor(8) as visitors:
        services = list(visitors.map(get_facility_service, [store] * 8))
    assert len(built) == 1
    assert all(service is services[0] for service in services)


@pytest.fixture
def slow_map(monkeypatch, tmp_path):
    """A map that finishes loading when the test says so."""
    slow = SimpleNamespace(started=Event(), finish=Event(), loads=0)

    def load(data_dir):
        slow.loads += 1
        slow.started.set()
        slow.finish.wait(60)
        return make_store([make_place("node-1", "cafe", "Cafe")])

    monkeypatch.setattr(GeoStore, "load", load)
    monkeypatch.setenv("SHEROUTE_DATA_DIR", str(tmp_path))  # a new folder, so it is not loaded yet
    monkeypatch.setenv("SHEROUTE_SECRET_KEY", "only-for-tests-0123456789-0123456789")
    monkeypatch.setenv("SHEROUTE_DATABASE_URL", f"sqlite:///{tmp_path / 'start.db'}")
    monkeypatch.setattr("backend.main.FRONTEND_DIST", tmp_path / "no-build")
    yield slow
    slow.finish.set()


def test_the_real_server_loads_the_map_before_the_first_visitor(slow_map):
    with TestClient(create_app()) as client:  # as uvicorn makes it
        assert slow_map.started.wait(20)
        assert client.get("/api/health").status_code == 200  # the server does not wait for the map
        slow_map.finish.set()
        assert client.get("/api/places/search", params={"q": "cafe"}).json()[0]["name"] == "Cafe"
    assert slow_map.loads == 1


@pytest.mark.parametrize("broken", [None, "routes", "streets"])
def test_the_start_prepares_routes_and_streets_and_no_failure_stops_the_rest(slow_map, monkeypatch, caplog, broken):
    started = {"routes": Event(), "streets": Event()}

    def step(name):
        def prepare(store):
            started[name].set()
            if name == broken:
                raise RuntimeError("private-words")

        return prepare

    monkeypatch.setattr("backend.services.route_service.prepare_networks", step("routes"))
    monkeypatch.setattr("backend.api.map.get_street_map", step("streets"))
    slow_map.finish.set()
    with TestClient(create_app()) as client:
        assert all(event.wait(20) for event in started.values())
        assert client.get("/api/places/search", params={"q": "cafe"}).json()[0]["name"] == "Cafe"
    assert "The map could not be loaded" not in caplog.text


def test_an_app_made_for_a_test_does_not_load_the_map(slow_map, client):
    assert client.get("/api/health").status_code == 200
    assert not slow_map.started.wait(0.2)


def test_emergency_contacts_never_wait_for_the_map(slow_map):
    with TestClient(create_app()) as client, ThreadPoolExecutor(61) as visitors:
        # More visitors than the server has threads, all waiting for the map.
        waiting = [visitors.submit(client.get, "/api/places/search?q=cafe") for _ in range(60)]
        time.sleep(0.5)
        try:
            contacts = visitors.submit(client.get, "/api/emergency-contacts").result(timeout=20)
            assert contacts.status_code == 200
            assert not any(answer.done() for answer in waiting)
        finally:
            slow_map.finish.set()
        assert {answer.result().status_code for answer in waiting} == {200}


# Privacy


def test_search_text_and_position_are_not_logged(client, nearby, caplog):
    caplog.set_level(logging.DEBUG)
    client.get("/api/places/search", params={"q": "private-words"})
    client.get("/api/places/search", params={"q": "ф"})
    nearby(lat=34.00987, lon=71.50987)
    nearby(lat=35.00987, lon=71.50987)
    # The test client logs its own requests. The app must not.
    lines = [record.getMessage() for record in caplog.records if not record.name.startswith("http")]
    assert not [line for line in lines if "private-words" in line or "ф" in line or "00987" in line]


# The real snapshot


@pytest.mark.parametrize("q", ["Lady Reading", "لیڈی ریڈنگ ہسپتال", "ليڈي ريڈنگ هسپتال"])
def test_lady_reading_hospital_is_found(client, q):
    found = client.get("/api/places/search", params={"q": q}).json()
    assert (found[0]["name"], found[0]["kind"]) == ("Lady Reading Hospital", "hospital")


LADY_READING, HAYATABAD_COMPLEX = "relation-4468928", "way-1237187905"
KHYBER_TEACHING, KHYBER_TEACHING_EMERGENCY = "relation-13838308", "node-1226398110"
COMBINED_MILITARY, REHMAN = "way-838453554", "node-12176304844"
CITY_STATION, CANTONMENT_STATION = "node-2432067850", "node-307633246"


@pytest.mark.parametrize(
    ("q", "ids"),
    [
        ("gulbahar police station", ["node-4515365490"]),
        ("faqirabad police station", ["node-4456939994"]),
        ("police station hayatabad", ["node-1224854852", "node-4186870399"]),
        ("kuwait hospital", ["way-273259880"]),
        ("khyber hospital", [KHYBER_TEACHING, KHYBER_TEACHING_EMERGENCY, "node-12448048670"]),
        ("lady reading hospital peshawar", [LADY_READING]),
        ("hospital lady reading", [LADY_READING]),
        ("لیڈی ریڈنگ اسپتال", [LADY_READING]),
        ("حیات\u200cآباد", ["relation-13906072"]),
        ("hayat abad", ["node-4186879891", "relation-13906072"]),  # a taxi stand has it written like this
        ("فیز 3", ["way-906519870"]),
        # The map says "Hosptial", "Hospita" and "Shah Qabool Police".
        ("peshawar general hospital", ["node-12176430221"]),
        ("cantonment board hospital", ["way-907260872"]),
        ("shah qabool police station", ["node-8424760923"]),
        ("fire station", ["node-4496776893"]),
        ("gulbahar thana", ["node-4515365490"]),
        ("gulbahar ka thana", ["node-4515365490"]),
        ("lady reading haspatal", [LADY_READING]),
        ("hospital in hayatabad", [HAYATABAD_COMPLEX]),
        ("حیات آباد کا اسپتال", [HAYATABAD_COMPLEX]),
        ("لیڈی ریڈنگ اسپتا", [LADY_READING]),
        ("bus stop near khyber park", ["node-11052336428"]),
        ("saddar bus stop", ["way-906013646"]),
        ("brt station", ["way-906519866"]),
        ("station road", ["way-1238350999"]),  # Kohat Road Gas station
        ("railway station", [CITY_STATION, CANTONMENT_STATION]),
        ("train station", [CITY_STATION, CANTONMENT_STATION]),
        ("ریلوے اسٹیشن", [CITY_STATION, CANTONMENT_STATION]),
        ("peshawar cantt", ["node-7819496891", CANTONMENT_STATION]),  # the town and the station
        ("پشاور کینٹ", ["node-7819496891", CANTONMENT_STATION]),
        ("cantt station", [CANTONMENT_STATION]),
        ("cantt railway station", [CANTONMENT_STATION]),
    ],
)
def test_ordinary_wording_finds_the_right_place(client, q, ids):
    found = [place["id"] for place in client.get("/api/places/search", params={"q": q}).json()]
    assert set(found[: len(ids)]) == set(ids)


@pytest.mark.parametrize(
    ("q", "name"),
    [
        ("Qissa Khwani", "Qisa Khwani Bazaar"),
        ("Hajji Camp", "Haji Camp Adda"),
        ("Jinah Park", "Jinnah Park"),
        ("Shahi Baagh", "Shahi Bagh"),
        ("Mahabbat Khan", "Mahabat Khan Mosque"),
    ],
)
def test_a_well_known_place_is_found_with_another_spelling(client, q, name):
    first = client.get("/api/places/search", params={"q": q}).json()[0]
    assert (first["name_en"] or first["name"]) == name


@pytest.mark.parametrize("q", ["Noor", "Cool", "Neem", "Hoor", "Moon", "Deen"])
def test_a_short_word_finds_only_names_that_have_all_its_letters(client, q):
    # With one letter less, "noor" is in "Northwest", "cool" in "College" and "neem" in "Cinema".
    for place in client.get("/api/places/search", params={"q": q, "limit": 20}).json():
        names = [normalise(place[key] or "").replace(" ", "") for key in ("name", "name_en", "name_ur")]
        assert any(q.lower() in name for name in names), names


@pytest.mark.parametrize(
    ("short", "full", "id"),
    [
        ("LRH", "Lady Reading Hospital", LADY_READING),
        ("HMC", "Hayatabad Medical Complex", HAYATABAD_COMPLEX),
        ("KTH", "Khyber Teaching Hospital", KHYBER_TEACHING),
        ("CMH", "Combined Military Hospital", COMBINED_MILITARY),
        ("RMI", "Rehman Medical Institute", REHMAN),
    ],
)
def test_the_short_and_full_names_of_large_hospitals(client, short, full, id):
    for q in (short, short.lower(), f"{short} hospital", f"{short} Peshawar", full):
        assert client.get("/api/places/search", params={"q": q}).json()[0]["id"] == id, q


@pytest.mark.parametrize("q", ["hospital", "hospitals", "hospital peshawar", "ہسپتال", "اسپتال", "haspatal", "aspatal"])
def test_the_word_hospital_shows_the_five_large_ones_first(client, q):
    found = client.get("/api/places/search", params={"q": q}).json()
    assert [place["kind"] for place in found] == ["hospital"] * 8
    five = [LADY_READING, HAYATABAD_COMPLEX, KHYBER_TEACHING, COMBINED_MILITARY, REHMAN]
    assert [place["id"] for place in found[:5]] == five


@pytest.mark.parametrize("q", ["brt stop", "BRT stop peshawar", "stop brt"])
def test_brt_stops_come_before_other_stops(client, q):
    found = client.get("/api/places/search", params={"q": q}).json()
    assert len(found) == 8
    for place in found:
        assert "BRT" in place["name"] and "Stop" in place["name"]


def test_both_urdu_spellings_of_a_bus_station_give_the_same(client):
    one, other = (client.get("/api/places/search", params={"q": q}).json() for q in ("بس اڈا", "بس اڈہ"))
    assert one == other
    assert one[0]["name"] == "گلبہار بسونو اڈہ"


def test_near_me_is_no_name(client):
    # Search knows no position. "me" must not find the "Medical Centre" either.
    for q in ("hospital", "clinic"):
        near_me, plain = (client.get("/api/places/search", params={"q": text}).json() for text in (f"{q} near me", q))
        assert near_me == plain


def test_a_half_typed_urdu_hospital_finds_hospitals(client):
    for q in ("اسپتا", "اسپت"):
        found = client.get("/api/places/search", params={"q": q}).json()
        assert "hospital" in [place["kind"] for place in found]


@pytest.mark.parametrize("q", ["peshawar university", "university of peshawar", "university peshawar", "پشاور یونیورسٹی"])
def test_the_university_of_peshawar_is_near_the_top(client, q):
    found = client.get("/api/places/search", params={"q": q}).json()
    assert "way-451765356" in [place["id"] for place in found[:3]]


@pytest.mark.parametrize(
    ("q", "word"),
    [("bus stop", "bus stop"), ("bus", "bus"), ("BRT", "brt"), ("station", "station"), ("بس", "بس")],
)
def test_a_word_for_transport_shows_stops_that_have_it_in_their_name_first(client, q, word):
    found = client.get("/api/places/search", params={"q": q}).json()
    assert len(found) == 8
    service = get_facility_service(get_store(SimpleNamespace(app=client.app)))
    assert {service.facility(place["id"]).type for place in found} == {"transport"}
    first = found[0]
    assert word in " ".join(filter(None, (first["name"], first["name_en"], first["name_ur"]))).lower()


@pytest.mark.parametrize(
    ("q", "kind"),
    [("police", "police"), ("تھانہ", "police"), ("clinics", "clinic"), ("کلینک", "clinic"), ("فارمیسی", "pharmacy")],
)
def test_a_type_word_on_the_real_map(client, q, kind):
    assert [place["kind"] for place in client.get("/api/places/search", params={"q": q}).json()] == [kind] * 8


@pytest.mark.parametrize("q", ["BRT - Khyber Park Stop", "brt khyber park", "khyber park"])
def test_a_bus_stop_that_is_only_in_the_facilities_is_found(client, q):
    found = client.get("/api/places/search", params={"q": q}).json()
    assert ("BRT - Khyber Park Stop", "transport") in [(place["name"], place["kind"]) for place in found]


def test_help_near_the_old_city(client):
    found = ask_nearby(client, lat=34.0095, lon=71.5695).json()
    distances = [facility["distance_m"] for facility in found]
    assert distances == sorted(distances) and distances[-1] <= 2000
    hospital = next(facility for facility in found if facility["name"] == "Lady Reading Hospital")
    assert hospital["phone"] is None
    assert hospital["evidence"]["collected_on"] is not None
    assert client.get(f"/api/facilities/{hospital['id']}").json() == hospital | {"distance_m": None}


def test_every_facility_can_be_opened_and_every_named_one_found(client):
    client.get("/api/facilities/none")  # loads the real map
    service = get_facility_service(get_store(SimpleNamespace(app=client.app)))
    for facility in service.store.facilities:
        assert "/" not in facility.id
        assert service.facility(facility.id).osm_url == facility.osm_url
        if facility.name:
            found = service.search_places(facility.name, limit=1000)
            assert [place.id for place in found].count(facility.id) == 1, facility.name


# Emergency contacts


@pytest.fixture
def contacts_by_number() -> dict[str, dict]:
    return {contact["number"]: contact for contact in json.loads(CONTACTS_FILE.read_text(encoding="utf-8"))}


def test_the_contacts_file_lists_the_six_numbers(contacts_by_number):
    # An ambulance comes first, and the line that is not for emergencies comes last.
    assert list(contacts_by_number) == ["1122", "15", "911", "1099", "0800-22227", "0800-22444"]
    assert len({contact["id"] for contact in contacts_by_number.values()}) == 6


def test_every_contact_says_where_and_when_it_was_checked(contacts_by_number):
    for contact in contacts_by_number.values():
        assert list(contact) == [
            "id", "name", "number", "for", "hours_label", "hours_note", "hours_source_url", "source_url", "checked_on",
            "confirmed",
        ]
        assert contact["name"] and contact["for"]
        assert contact["source_url"].startswith("https://")
        assert date.fromisoformat(contact["checked_on"]) >= date(2026, 12, 25)
        assert type(contact["confirmed"]) is bool


def test_only_a_government_page_confirms_a_number(contacts_by_number):
    for contact in contacts_by_number.values():
        if contact["confirmed"]:
            assert urlsplit(contact["source_url"]).hostname.endswith(".gov.pk")
    assert urlsplit(contacts_by_number["1122"]["source_url"]).hostname == "rescuekp.gov.pk"


def test_unclear_hours_are_said_plainly(contacts_by_number):
    labels = {number: contact["hours_label"] for number, contact in contacts_by_number.items() if contact["hours_label"]}
    assert labels == {
        "1099": "Hours not clear", "0800-22227": "Hours not clear", "0800-22444": "Only on weekdays, during the day",
    }
    for number, contact in contacts_by_number.items():
        assert ("The hours are not clear." in contact["hours_note"]) is (labels.get(number) == "Hours not clear")
    assert "may be office hours" in contacts_by_number["1099"]["hours_note"]


def test_hours_from_the_directory_say_how_old_they_are(contacts_by_number):
    for number, hours in (("15", "24 hours a day"), ("1099", "10 am to 10 pm"), ("0800-22227", "24 hours a day")):
        contact = contacts_by_number[number]
        for words in (hours, "directory", "collected up to April 2023", "may be out of date"):
            assert words in contact["hours_note"]
        assert contact["hours_source_url"] == (
            "https://wdd.punjab.gov.pk/system/files/Referral%20Directory%20KPK_UNTF_0.pdf"
        )


def test_notes_are_short_and_have_their_link_in_its_own_field(contacts_by_number):
    for contact in contacts_by_number.values():
        assert "http" not in contact["hours_note"] and len(contact["hours_note"]) <= 260
        assert "no date" not in contact["hours_note"]
    assert contacts_by_number["1122"]["hours_source_url"] is None  # its note gives no hours


def test_911_is_confirmed_and_says_that_its_hours_are_not(contacts_by_number):
    contact = contacts_by_number["911"]
    assert contact["confirmed"] is True
    assert (contact["source_url"], contact["checked_on"]) == ("https://hd.kp.gov.pk/home", "2026-12-26")
    assert "News reports" in contact["hours_note"] and "Dawn" in contact["hours_note"]
    assert "On a government page we could check only the number, not the hours." in contact["hours_note"]
    assert contact["hours_source_url"] == "https://www.dawn.com/news/2012368"
    for service in ("police", "Rescue 1122", "domestic violence"):
        assert service in contact["for"]


def test_the_counselling_line_is_not_shown_as_an_emergency_line(contacts_by_number):
    contact = contacts_by_number["0800-22444"]
    assert contact["confirmed"] is False
    assert "Not an emergency line and not a suicide crisis line." in contact["for"]
    for words in ("Monday to Friday", "9:30 to 17:00", "In Ramadan", "15:00"):
        assert words in contact["hours_note"]
    assert contact["hours_source_url"] == contact["source_url"] == "https://rozan.org/rozan-counseling-helpline/"


def test_the_api_gives_the_contacts_from_the_file(client, contacts_by_number):
    response = client.get("/api/emergency-contacts")
    assert response.status_code == 200
    assert response.json() == list(contacts_by_number.values())


def test_contacts_keep_the_json_key_for():
    contact = emergency_contacts()[0]
    assert contact.for_ == contact.model_dump()["for"] == "Ambulance, fire and rescue"
