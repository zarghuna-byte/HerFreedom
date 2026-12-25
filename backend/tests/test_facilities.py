"""Place search, nearby facilities and emergency contacts. Nothing here uses the network."""

import json
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import pytest

from backend.api.errors import ApiError
from backend.api.geo_deps import get_facility_service, get_store
from backend.config import REPO_ROOT
from backend.geo.store import Coverage, Facility, GeoStore, Manifest, Place
from backend.schemas.common import Point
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
    return lambda **params: client.get("/api/facilities/nearby", params=HERE | params)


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


def test_search_looks_in_places_and_facilities_and_shows_each_feature_once():
    places = [make_place("node-1", "bus_station", "Park Stop")]
    facilities = [
        make_facility("node-1", "transport", "Park Stop"),
        make_facility("node-2", "transport", "Park Stop North"),
        make_facility("node-3", "transport", None),
    ]
    found = FacilityService(make_store(places, facilities)).search_places("park stop")
    assert [(place.id, place.kind) for place in found] == [("node-1", "bus_station"), ("node-2", "transport")]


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
    assert normalise("ي ك ه") == "ی ک ہ"
    assert normalise("آباد") == normalise("اباد")
    assert normalise("- 🔺 .") == ""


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
    [found] = client.get("/api/facilities/nearby", params=HERE).json()
    assert found["distance_m"] == pytest.approx(922, abs=2)  # a degree of longitude is shorter here


def test_type_filter(nearby):
    assert [facility["id"] for facility in nearby(types="hospital").json()] == ["way-3", "node-1"]
    assert [facility["id"] for facility in nearby(types=["police", "pharmacy"]).json()] == ["node-2", "node-4"]
    assert nearby(types="fire_station").json() == []


@pytest.mark.parametrize("types", ["school", "", ["police", "typed-by-user"]])
def test_an_unknown_type_names_the_allowed_ones(nearby, types):
    message = error_message(nearby(types=types), 422, "invalid_input")
    for allowed in ("hospital", "clinic", "police", "pharmacy", "transport", "fire_station"):
        assert allowed in message
    assert "typed-by-user" not in message


@pytest.mark.parametrize("point", [{"lat": 33.6, "lon": 73.0}, {"lat": "nan"}, {"lon": "inf"}])
def test_a_point_outside_peshawar(nearby, point):
    assert "Peshawar" in error_message(nearby(**point), 422, "outside_area")


@pytest.mark.parametrize("params", [{"radius_m": 0}, {"radius_m": 10_001}, {"limit": 0}, {"limit": 101}, {"lat": "x"}])
def test_nearby_limits(nearby, params):
    error_message(nearby(**params), 422, "invalid_input")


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
    response = client.get("/api/facilities/nearby", params={"lat": 34.00123, "lon": 71.50456})
    [found] = response.json()
    link = urlsplit(found["directions_url"])
    assert (link.scheme, link.netloc, link.path) == ("https", "www.openstreetmap.org", "/directions")
    assert parse_qs(link.query) == {"to": [f"{found['lat']},{found['lon']}"]}
    assert "34.00123" not in response.text and "71.50456" not in response.text


def test_evidence_says_what_is_not_known(nearby):
    for facility in nearby().json():
        evidence = facility["evidence"]
        assert (evidence["source"], evidence["collected_on"]) == ("OpenStreetMap", "2026-11-30")
        assert (evidence["coverage"], evidence["level"]) == (None, "low")
        assert "may be missing" in evidence["note"]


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


@pytest.mark.parametrize("q", ["BRT - Khyber Park Stop", "brt khyber park", "khyber park"])
def test_a_bus_stop_that_is_only_in_the_facilities_is_found(client, q):
    found = client.get("/api/places/search", params={"q": q}).json()
    assert ("BRT - Khyber Park Stop", "transport") in [(place["name"], place["kind"]) for place in found]


def test_help_near_the_old_city(client):
    found = client.get("/api/facilities/nearby", params={"lat": 34.0095, "lon": 71.5695}).json()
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


def test_the_contacts_file_lists_the_five_numbers(contacts_by_number):
    assert list(contacts_by_number) == ["1122", "15", "911", "1099", "0800-22227"]
    assert len({contact["id"] for contact in contacts_by_number.values()}) == 5


def test_every_contact_says_where_and_when_it_was_checked(contacts_by_number):
    for contact in contacts_by_number.values():
        assert list(contact) == ["id", "name", "number", "for", "hours_note", "source_url", "checked_on", "confirmed"]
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
    for number in ("1099", "0800-22227"):
        assert "not clear" in contacts_by_number[number]["hours_note"]


def test_911_is_not_confirmed_and_says_who_reports_the_hours(contacts_by_number):
    contact = contacts_by_number["911"]
    assert contact["confirmed"] is False
    assert "News reports" in contact["hours_note"]
    for service in ("police", "Rescue 1122", "domestic violence"):
        assert service in contact["for"]


def test_the_api_gives_the_contacts_from_the_file(client, contacts_by_number):
    response = client.get("/api/emergency-contacts")
    assert response.status_code == 200
    assert response.json() == list(contacts_by_number.values())


def test_contacts_keep_the_json_key_for():
    contact = emergency_contacts()[0]
    assert contact.for_ == contact.model_dump()["for"] == "Ambulance, fire and rescue"
