"""The SafeRoute engine, on small maps made by hand and on the real snapshot. Nothing here uses the network."""

import json
import logging
import re
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from itertools import count
from math import cos, dist, radians
from threading import BoundedSemaphore, Event, Lock
from unittest.mock import patch

import networkx as nx
import numpy as np
import pytest
import shapely
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from backend.api import routes as endpoint
from backend.api.errors import ApiError
from backend.api.geo_deps import get_facility_service, get_store
from backend.config import REPO_ROOT
from backend.database.recent_routes import RecentRoute
from backend.database.reports import Report
from backend.database.users import User
from backend.geo.area import LEEDS_BBOX, snap_to_cell
from backend.geo.store import Coverage, Facility, GeoStore, Manifest
from backend.main import create_app
from backend.schemas.common import Point
from backend.schemas.reports import PublicReport
from backend.schemas.routes import RouteCompareRequest, RouteCompareResponse, RouteOption
from backend.services import recent_route_service, route_service
from backend.services.facility_service import metres_between
from backend.services.rate_limit import RateLimiter
from backend.services.route_service import compare

PREFERENCES = ("shortest", "lower_exposure", "infrastructure", "balanced")
DISCLAIMER = "This comparison uses mapped data that is incomplete. It is not a guarantee of safety."
NO_EXPOSURE_DATA = route_service.NO_EXPOSURE_DATA
TOO_LONG = "The route with more mapped walkways is more than 1.5 times longer."
MAIN_ROADS_WITHOUT = "Main roads marked as having no walkway"
MAIN_ROADS_NOT_KNOWN = "Main roads where the map does not say if there is a walkway"

METRES_NORTH = 111_195  # in one degree
METRES_EAST = METRES_NORTH * cos(radians(53.8))


# A small map, made by hand. Places on it are metres east and north of 53.8, -1.55.


def at(east: float, north: float = 0) -> Point:
    return Point(lat=53.8 + north / METRES_NORTH, lon=-1.55 + east / METRES_EAST)


def metres(p: Point) -> tuple[float, float]:
    return (p.lon + 1.55) * METRES_EAST, (p.lat - 53.8) * METRES_NORTH


def street(name: str | None, *corners: tuple[float, float], one_way: bool = False, **tags) -> dict:
    plain = {
        "highway": "residential", "walkway": "unknown", "lit": "unknown", "near_facility": False, "speed_kph": 30.0,
    }
    return {"corners": corners, "one_way": one_way, "tags": {"name": name} | plain | tags}


def make_graph(streets: list[dict], mode: str) -> nx.MultiDiGraph:
    """Streets that begin or end at the same corner are connected there, and nowhere else."""
    graph = nx.MultiDiGraph()
    junctions: dict[tuple[float, float], int] = {}
    for one in streets:
        corners = one["corners"]
        for corner in (corners[0], corners[-1]):
            junctions.setdefault(corner, len(junctions) + 1)
            graph.add_node(junctions[corner], x=at(*corner).lon, y=at(*corner).lat)
        directions = [corners] if one["one_way"] and mode == "drive" else [corners, corners[::-1]]
        for line in directions:
            graph.add_edge(
                junctions[line[0]], junctions[line[-1]],
                length=sum(map(dist, line, line[1:])),
                geometry=shapely.LineString([(at(*corner).lon, at(*corner).lat) for corner in line]),
                **one["tags"],
            )
    return graph


def make_store(streets: list[dict], facilities: list[Facility] = []) -> GeoStore:
    manifest = Manifest(
        source="© OpenStreetMap contributors", licence="ODbL", osm_timestamp="2026-11-30T20:00:00Z",
        bbox=LEEDS_BBOX, counts={}, coverage=Coverage(walkway=0.1, lit=0.0),
    )
    graphs = {mode: make_graph(streets, mode) for mode in ("walk", "drive")}
    return GeoStore(graphs=graphs, facilities=facilities, places=[], manifest=manifest)


def facility(id: str, type: str, east: float, north: float = 0) -> Facility:
    spot = at(east, north)
    return Facility(
        id=id, type=type, name=f"Name of {id}", name_en=None, name_ur=None, lat=spot.lat, lon=spot.lon,
        phone=None, opening_hours=None, osm_url=f"https://www.openstreetmap.org/{id.replace('-', '/')}",
    )


def report_at(east: float, north: float = 0, category: str = "poor_lighting") -> PublicReport:
    return PublicReport(
        id=f"{east}-{north}-{category}", category=category, cell=snap_to_cell(at(east, north)), month="2026-01",
        time_band="night", verification="unverified",
    )


@pytest.fixture(scope="module", autouse=True)
def no_stats19_on_hand_made_streets():
    real = route_service.collision_evidence

    def evidence(route) -> None | object:
        return None if not route.store.manifest.counts else real(route)

    with patch.object(route_service, "collision_evidence", evidence):
        yield


def ask(
    store: GeoStore | list[dict], start: tuple = (0, 0), end: tuple = (1000, 0), reports: list = [], **choices
) -> RouteCompareResponse:
    store = store if isinstance(store, GeoStore) else make_store(store)
    return compare(RouteCompareRequest(origin=at(*start), destination=at(*end), **choices), store, reports)


def option_for(result: RouteCompareResponse, preference: str) -> RouteOption:
    return next(option for option in result.options if preference in option.matched_preferences)


def names(option: RouteOption) -> list[str | None]:
    return [segment.name for segment in option.segments]


def indicator(option: RouteOption, key: str):
    return next(indicator for indicator in option.indicators if indicator.key == key)


def bend(length: float, end: float = 1000, side: int = 1) -> tuple[tuple[float, float], ...]:
    """A street of this length from (0, 0) to (end, 0), with one corner on the way."""
    return (0, 0), (end / 2, side * ((length / 2) ** 2 - (end / 2) ** 2) ** 0.5), (end, 0)


def short(**tags) -> dict:
    return street("Short Street", (0, 0), (1000, 0), **tags)


def long(length: float = 1300, **tags) -> dict:
    return street("Long Street", *bend(length), **tags)


# Which way a route goes


def test_shortest_takes_the_short_street():
    result = ask([short(walkway="no"), long(walkway="yes")], preference="shortest")
    assert result.recommended_id == "A" == result.options[0].id
    assert names(result.options[0]) == ["Short Street"]
    assert result.options[0].distance_m == pytest.approx(1000, abs=1)


@pytest.mark.parametrize("walkway, chosen", [("no", "Long Street"), ("unknown", "Short Street")])
def test_infrastructure_takes_a_longer_street_with_walkways_only_when_the_short_one_has_none(walkway, chosen):
    result = ask([short(walkway=walkway), long(walkway="yes")], preference="infrastructure")
    assert names(option_for(result, "infrastructure")) == [chosen]


def test_driving_looks_at_facilities_and_not_at_walkways():
    streets = [short(walkway="no"), long(1200, walkway="yes")]
    assert names(option_for(ask(streets, mode="drive"), "infrastructure")) == ["Short Street"]
    streets = [short(walkway="yes"), long(1200, walkway="no", near_facility=True)]
    assert names(option_for(ask(streets, mode="drive"), "infrastructure")) == ["Long Street"]


@pytest.mark.parametrize("preference, factors", [
    # In this order: nothing at all, walkway not known, walkway, facility nearby, both.
    ("shortest", [1, 1, 1, 1, 1]),
    ("infrastructure", [2, 1.65, 1.3, 1.7, 1]),
    ("balanced", [1.5, 1.325, 1.15, 1.35, 1]),
])
def test_the_cost_of_a_metre(preference, factors):
    roads = [("no", False), ("unknown", False), ("yes", False), ("no", True), ("yes", True)]
    tags = [{"walkway": walkway, "near_facility": near} for walkway, near in roads]
    assert [route_service.cost_factor(road, preference, "walk") for road in tags] == pytest.approx(factors)


def without_reports(result: RouteCompareResponse) -> dict:
    found = result.model_dump()
    for option in found["options"]:
        option["indicators"] = [one for one in option["indicators"] if one["key"] != "reports"]
    return found


@pytest.mark.parametrize("mode", ["walk", "drive"])
@pytest.mark.parametrize("preference", PREFERENCES)
def test_reports_change_no_route(preference, mode):
    store = make_store([short(walkway="no"), long(1200, walkway="yes")])
    categories = ("poor_lighting", "street_harassment")
    reports = [report_at(east, category=category) for east in range(0, 1000, 50) for category in categories]
    before = ask(store, preference=preference, mode=mode)
    after = ask(store, preference=preference, mode=mode, reports=reports)
    assert without_reports(after) == without_reports(before)
    assert after != before


def test_lighting_changes_no_route():
    dark = [short(lit="no"), long(1200, lit="yes")]
    lit = [short(lit="yes"), long(1200, lit="no")]
    for preference in PREFERENCES:
        assert [names(o) for o in ask(dark, preference=preference).options] == [
            names(o) for o in ask(lit, preference=preference).options
        ]


# Preferences that are not available


@pytest.mark.parametrize("mode", ["walk", "drive"])
@pytest.mark.parametrize("preference", PREFERENCES)
def test_lower_exposure_is_never_available(preference, mode):
    result = ask([short(), long()], preference=preference, mode=mode)
    [missing] = result.unavailable_preferences
    assert (missing.preference, missing.reason) == ("lower_exposure", NO_EXPOSURE_DATA)
    assert not any("lower_exposure" in option.matched_preferences for option in result.options)


def test_the_page_gives_the_same_reason_before_the_first_comparison():
    page = (REPO_ROOT / "frontend" / "src" / "pages" / "SafeRoute" / "trip.tsx").read_text(encoding="utf-8")
    assert f'"{route_service.NO_EXPOSURE_DATA}"' in page


def test_asking_for_lower_exposure_gives_the_balanced_route_and_says_so():
    result = ask([short(walkway="no"), long(1200, walkway="yes")], preference="lower_exposure")
    recommended = result.options[0]
    assert result.recommended_id == recommended.id
    assert "balanced" in recommended.matched_preferences
    [line] = [line for line in recommended.limitations if "lower exposure" in line]
    assert "not available" in line and "balanced" in line
    assert not any("lower exposure" in line for option in result.options[1:] for line in option.limitations)


@pytest.mark.parametrize("preference", ["infrastructure", "balanced"])
def test_a_route_with_more_walkways_that_is_too_long_is_left_out_and_told(preference):
    streets = [short(walkway="no"), long(1600, walkway="yes", near_facility=True)]
    result = ask(streets, preference=preference)
    assert [(names(o), o.matched_preferences) for o in result.options] == [(["Short Street"], ["shortest", "balanced"])]
    assert result.recommended_id == "A"
    assert {one.preference: one.reason for one in result.unavailable_preferences} == {
        "lower_exposure": NO_EXPOSURE_DATA, "infrastructure": TOO_LONG,
    }
    told = [line for line in result.options[0].limitations if "not available" in line and "balanced" in line]
    assert len(told) == (preference == "infrastructure")


def test_the_reason_for_driving_does_not_speak_of_walkways():
    result = ask([short(), long(1600, near_facility=True)], mode="drive")
    [reason] = [one.reason for one in result.unavailable_preferences if one.preference == "infrastructure"]
    assert "1.5 times longer" in reason and "walkway" not in reason


# How many options


def fork(shared: float, short_part: float = 100) -> list[dict]:
    """One street, then a short way without a walkway and a 1.3 times longer way with one."""
    begin, end = shared, shared + short_part
    middle = (begin + short_part / 2, ((short_part * 0.65) ** 2 - (short_part / 2) ** 2) ** 0.5)
    return [
        street("Shared Street", (0, 0), (shared, 0)),
        street("Short Street", (begin, 0), (end, 0), walkway="no"),
        street("Long Street", (begin, 0), middle, (end, 0), walkway="yes"),
    ]


def test_routes_that_share_nearly_all_streets_become_one():
    result = ask(fork(1300), end=(1400, 0), preference="shortest")  # 1300 of 1430 metres
    assert [option.matched_preferences for option in result.options] == [["shortest", "infrastructure", "balanced"]]
    assert result.options[0].distance_m == pytest.approx(1400, abs=2)  # the one that was asked for


def test_routes_with_a_clear_difference_stay_apart():
    result = ask(fork(1000), end=(1100, 0), preference="shortest")  # 12% more of it has a walkway
    assert [option.matched_preferences for option in result.options] == [["shortest"], ["infrastructure", "balanced"]]


def beside(apart: float, end: float = 1000, **tags) -> dict:
    """A second street from (0, 0) to (end, 0) that runs this many metres beside Short Street."""
    return street("Street Beside", (0, 0), (apart, apart), (end - apart, apart), (end, 0), **tags)


CLOSE = "This route runs close to option {} for most of the way."


@pytest.mark.parametrize("preference, chosen", [
    ("shortest", "Short Street"), ("balanced", "Street Beside"), ("infrastructure", "Street Beside"),
])
def test_two_sides_of_a_road_become_one_and_the_asked_route_stays(preference, chosen):
    for mode in ("walk", "drive"):
        result = ask([short(), beside(20, near_facility=True), long(1300)], preference=preference, mode=mode)
        assert [(names(o), o.matched_preferences) for o in result.options] == [
            ([chosen], ["shortest", "infrastructure", "balanced"]), (["Long Street"], []),
        ]
        assert not any("close to" in line for option in result.options for line in option.why)


def test_a_route_with_clearly_more_walkways_is_not_joined_to_its_neighbour():
    result = ask([short(walkway="no"), beside(20, walkway="yes")], preference="shortest")
    assert [(names(o), o.matched_preferences) for o in result.options] == [
        (["Short Street"], ["shortest"]), (["Street Beside"], ["infrastructure", "balanced"]),
    ]
    assert [option.why for option in result.options] == [
        [
            "A mapped walkway covers 0% of this route and 100% of option B.",
            "Marked as having no walkway: 100% of this route and 0% of option B.",
            CLOSE.format("B"),
        ],
        [
            "A mapped walkway covers 100% of this route and 0% of option A.",
            "Marked as having no walkway: 0% of this route and 100% of option A.",
            CLOSE.format("A"),
        ],
    ]


def test_a_route_marked_as_having_no_walkway_is_not_joined_to_one_that_is_not_known():
    streets = [short(walkway="no"), beside(20)]
    walk = ask(streets, preference="shortest").options
    assert [(names(o), o.matched_preferences) for o in walk] == [
        (["Short Street"], ["shortest"]), (["Street Beside"], ["infrastructure", "balanced"]),
    ]
    assert [option.why for option in walk] == [
        ["Marked as having no walkway: 100% of this route. The map does not say for option B.", CLOSE.format("B")],
        ["Marked as having no walkway: 100% of option A. The map does not say for this route.", CLOSE.format("A")],
    ]
    [drive] = ask(streets, mode="drive", preference="shortest").options
    assert (names(drive), drive.why) == (["Short Street"], [])


def test_walking_beside_a_main_road_is_not_joined_to_walking_along_it():
    streets = [short(highway="trunk"), beside(20, near_facility=True)]
    walk = ask(streets, preference="shortest").options
    assert [names(option) for option in walk] == [["Short Street"], ["Street Beside"]]
    assert [option.why for option in walk] == [
        [f"{MAIN_ROADS_NOT_KNOWN}: 1.0 km of this route and 0 m of option B.", CLOSE.format("B")],
        [f"{MAIN_ROADS_NOT_KNOWN}: 0 m of this route and 1.0 km of option A.", CLOSE.format("A")],
    ]
    [drive] = ask(streets, mode="drive", preference="shortest").options
    assert (names(drive), drive.why) == (["Short Street"], [])


def test_less_than_100_metres_of_main_road_keep_routes_apart_without_a_number():
    streets = [
        street("Main Road", (0, 0), (90, 0), highway="trunk"),
        street("Short Street", (90, 0), (600, 0)),
        beside(12, 600, near_facility=True),
    ]
    options = ask(streets, end=(600, 0), preference="shortest").options
    assert [(names(option), option.why) for option in options] == [
        (["Main Road", "Short Street"], [CLOSE.format("B")]), (["Street Beside"], [CLOSE.format("A")]),
    ]


def test_the_extra_route_must_look_different_too():
    [option] = ask([short(), beside(20)]).options
    assert any("no other route" in line for line in option.limitations)
    # The search finds the other side of the road first, and then goes on.
    options = ask([short(), beside(20), long(1300)]).options
    assert [names(option) for option in options] == [["Short Street"], ["Long Street"]]


def test_a_small_detour_on_one_of_them_keeps_them_apart():
    detour = street("Detour", (0, 0), (150, 0), (150, 45), (155, 45), (155, 0), (300, 0))  # 90 m more
    options = ask([street("Short Street", (0, 0), (300, 0)), detour], end=(300, 0)).options
    assert [(names(option), option.why) for option in options] == [(["Short Street"], []), (["Detour"], [])]


@pytest.mark.parametrize("length, apart, options", [(300, 12, 1), (300, 25, 2), (2000, 25, 1), (2000, 45, 2)])
def test_lanes_on_a_short_trip_must_be_closer_to_look_like_one(length, apart, options):
    streets = [street("Short Street", (0, 0), (length, 0)), beside(apart, length)]
    assert len(ask(streets, end=(length, 0)).options) == options


def test_routes_that_share_a_street_but_not_the_same_part_of_it_stay_apart():
    # Both routes use nearly nothing but Loop Street, and they leave it at opposite ends.
    streets = [
        street("Loop Street", (0, 0), (0, 1000), (100, 1000), (100, 0)),
        street("West Street", (0, 0), (50, 0), walkway="yes", near_facility=True),
        street("East Street", (100, 0), (50, 0), walkway="no"),
    ]
    result = ask(streets, start=(60, 1000), end=(50, 0), preference="shortest")
    assert [(names(option), option.matched_preferences) for option in result.options] == [
        (["Loop Street", "East Street"], ["shortest", "balanced"]),
        (["Loop Street", "West Street"], ["infrastructure"]),
    ]


def test_a_single_route_gets_another_one_to_compare_with():
    result = ask([short(), long(1200)])
    assert [(names(o), o.matched_preferences) for o in result.options] == [
        (["Short Street"], ["shortest", "infrastructure", "balanced"]), (["Long Street"], []),
    ]
    assert result.recommended_id == "A"


@pytest.mark.parametrize("streets", [
    [short()],
    [short(walkway="no"), long(1600, walkway="yes", near_facility=True)],  # more than 1.5 times longer
])
def test_one_option_is_left_when_there_is_no_fair_alternative(streets):
    [option] = ask(streets, preference="shortest").options
    assert names(option) == ["Short Street"]
    assert option.why == []
    assert any("no other route" in line for line in option.limitations)


THREE_WAYS = [
    short(walkway="no"),
    street("Middle Street", *bend(1250), walkway="yes"),
    street("Long Street", *bend(1450, side=-1), walkway="yes", near_facility=True),
]


@pytest.mark.parametrize("preference, order", [
    ("shortest", ["Short Street", "Middle Street", "Long Street"]),
    ("balanced", ["Middle Street", "Short Street", "Long Street"]),
    ("infrastructure", ["Long Street", "Short Street", "Middle Street"]),
])
def test_the_recommended_option_comes_first_and_the_others_by_distance(preference, order):
    result = ask(THREE_WAYS, preference=preference)
    assert [(option.id, *names(option)) for option in result.options] == list(zip("ABC", order))
    assert result.recommended_id == "A"
    assert result.options[0].matched_preferences == [preference]


def test_recommended_is_explained_on_that_option_only():
    result = ask(THREE_WAYS)
    lines = [[line for line in option.limitations if "Recommended" in line] for option in result.options]
    assert [len(found) for found in lines] == [1, 0, 0]
    assert "matches the preference you chose" in lines[0][0]


# Why


def test_no_reason_for_a_difference_of_five_percent():
    result = ask([short(), long(1050)])
    assert len(result.options) == 2
    assert [option.why for option in result.options] == [[], []]


def test_no_reason_for_a_distance_under_100_metres():
    result = ask([street("Short Street", (0, 0), (300, 0)), street("Long Street", *bend(390, 300))], end=(300, 0))
    assert len(result.options) == 2
    assert [option.why for option in result.options] == [[], []]


def test_a_reason_quotes_the_numbers():
    store = make_store(
        [short(walkway="no"), long(1300, walkway="yes")],
        [
            facility("node-1", "hospital", 500, 400),
            facility("node-2", "police", 400, 350),
            facility("node-3", "clinic", 500, -100),
        ],
    )
    shortest, balanced = ask(store, preference="shortest").options
    assert names(shortest) == ["Short Street"]
    assert shortest.why == [
        "This route is 1.0 km long. Option B is 1.3 km.",
        "A mapped walkway covers 0% of this route and 100% of option B.",
        "Marked as having no walkway: 100% of this route and 0% of option B.",
        "Hospitals, clinics, police stations and transport stops on the map within 150 m: "
        "1 on this route and 2 on option B.",
    ]
    assert balanced.why[0] == "This route is 1.3 km long. Option A is 1.0 km."


def test_a_reason_never_shows_unknown_walkways_as_none():
    result = ask([short(walkway="unknown"), long(1100, walkway="yes", near_facility=True)], preference="shortest")
    assert [names(option)[0] for option in result.options] == ["Short Street", "Long Street"]
    assert [option.why[-1] for option in result.options] == [
        "A mapped walkway covers 100% of option B. The map does not say for this route.",
        "A mapped walkway covers 100% of this route. The map does not say for option A.",
    ]


def test_a_reason_tells_how_much_is_unknown():
    streets = [
        street("First Half", (0, 0), (250, 0), walkway="yes"),
        street("Second Half", (250, 0), (1000, 0), walkway="unknown"),
        long(1100, walkway="yes", near_facility=True),
    ]
    result = ask(streets, preference="shortest")
    assert [option.why[-1] for option in result.options] == [
        "A mapped walkway covers 25% of this route (not known for 75%) and 100% of option B.",
        "A mapped walkway covers 100% of this route and 25% of option A (not known for 75%).",
    ]


def two_parts(name: str, first: dict, second: dict, corner: tuple[float, float] = (480, 0)) -> list[dict]:
    """A way from (0, 0) to (1000, 0) with other details after the corner."""
    return [street(name, (0, 0), corner, **first), street(name, corner, (1000, 0), **second)]


NOT_KNOWN: dict = {}


@pytest.mark.parametrize("known_until, reasons", [
    (60, [
        "Marked as having no walkway: 48% of this route (not known for 52%) and 0% of option B (not known for 92%).",
    ]),
    (300, [
        "A mapped walkway covers 0% of this route (not known for 52%) and 30% of option B (not known for 70%).",
        "Marked as having no walkway: 48% of this route and 0% of option B.",  # the line above tells what is not known
    ]),
])
def test_a_reason_tells_how_much_is_marked_as_having_no_walkway(known_until, reasons):
    streets = [
        *two_parts("Short Street", {"walkway": "no"}, NOT_KNOWN),
        *two_parts("Other Street", {"walkway": "yes"}, NOT_KNOWN, corner=(known_until, 60)),
    ]
    shortest, other = ask(streets, preference="shortest").options
    assert (set(names(shortest)), set(names(other))) == ({"Short Street"}, {"Other Street"})
    assert shortest.why == reasons


@pytest.mark.parametrize("first, second, reasons", [
    # The same road is the reason for both, so it is told once.
    ({"highway": "trunk", "walkway": "no"}, NOT_KNOWN, [
        f"{MAIN_ROADS_WITHOUT}: 480 m of this route and 0 m of option B.",
    ]),
    ({"highway": "trunk"}, {"walkway": "no"}, [
        "Marked as having no walkway: 52% of this route (not known for 48%). The map does not say for option B.",
        f"{MAIN_ROADS_NOT_KNOWN}: 480 m of this route and 0 m of option B.",
    ]),
    # What is not known never counts as a road without a walkway.
    ({"highway": "trunk", "walkway": "no"}, {"highway": "trunk"}, [
        f"{MAIN_ROADS_WITHOUT}: 480 m of this route and 0 m of option B.",
        f"{MAIN_ROADS_NOT_KNOWN}: 520 m of this route and 0 m of option B.",
    ]),
])
def test_a_main_road_without_a_walkway_is_told_once(first, second, reasons):
    options = ask([*two_parts("Short Street", first, second), beside(60)], preference="shortest").options
    assert options[0].why == reasons


def test_a_main_road_that_is_not_known_differs_from_one_without_a_walkway():
    streets = [short(highway="trunk", walkway="no"), beside(60, highway="trunk", near_facility=True)]
    options = ask(streets, preference="shortest").options
    assert options[0].why[:2] == [
        f"{MAIN_ROADS_WITHOUT}: 1.0 km of this route and 0 m of option B.",
        f"{MAIN_ROADS_NOT_KNOWN}: 0 m of this route and 1.0 km of option B.",
    ]


SHARED_ROAD = street("Shared Road", (-500, 0), (0, 0), highway="trunk")


def test_a_main_road_that_is_not_known_on_both_routes_is_told_with_0_m():
    # Both routes have it, so no line of its own compares it. "0 m" alone would read as if the map knew all.
    streets = [SHARED_ROAD, short(highway="trunk", walkway="no"), beside(60)]
    options = ask(streets, start=(-500, 0), preference="shortest").options
    assert [option.why for option in options] == [
        [f"{MAIN_ROADS_WITHOUT}: 1.0 km of this route (not known for 500 m) and 0 m of option B (not known for 500 m)."],
        [f"{MAIN_ROADS_WITHOUT}: 0 m of this route (not known for 500 m) and 1.0 km of option A (not known for 500 m)."],
    ]


def test_a_main_road_that_is_not_known_is_told_once():
    streets = [SHARED_ROAD, short(highway="trunk", walkway="no"), beside(60),
               street("Third Street", *bend(1230, side=-1), highway="trunk", near_facility=True)]
    options = ask(streets, start=(-500, 0), preference="shortest").options
    assert [names(option)[1:] for option in options] == [["Short Street"], ["Street Beside"], ["Third Street"]]
    # The second line has this route and option C, so the first line tells it for option B only.
    assert options[0].why[1:] == [
        f"{MAIN_ROADS_WITHOUT}: 1.0 km of this route, 0 m of option B (not known for 500 m) and 0 m of option C.",
        f"{MAIN_ROADS_NOT_KNOWN}: 500 m of this route and 1.7 km of option C.",
    ]


def test_a_reason_names_only_the_options_that_differ():
    streets = [short(walkway="no"), street("Second Street", *bend(1050), walkway="yes"),
               street("Third Street", *bend(1360, side=-1), walkway="yes", near_facility=True)]
    result = ask(streets, preference="shortest")
    assert [names(option)[0] for option in result.options] == ["Short Street", "Second Street", "Third Street"]
    assert result.options[0].why[0] == "This route is 1.0 km long. Option C is 1.4 km."


def test_driving_gives_no_reason_about_walkways():
    for option in ask([short(walkway="no"), long(walkway="yes")], mode="drive").options:
        assert not any("walkway" in line for line in option.why)


# From the chosen points to the road


def test_a_route_begins_and_ends_at_the_nearest_points_on_the_roads():
    store = make_store([street("First Street", (0, 0), (1000, 0)), street("Second Street", (1000, 0), (1000, 800))])
    for start, end, line in [
        ((300, 20), (1020, 600), [(300, 0), (1000, 0), (1000, 600)]),
        ((1020, 600), (300, 20), [(1000, 600), (1000, 0), (300, 0)]),
        ((300, 20), (700, -20), [(300, 0), (700, 0)]),
        ((700, -20), (300, 20), [(700, 0), (300, 0)]),
    ]:
        [option] = ask(store, start, end).options
        points = [metres(p) for segment in option.segments for p in segment.geometry]
        points = [p for p, before in zip(points, [None, *points]) if p != before]
        assert points == [pytest.approx(corner, abs=0.2) for corner in line]
        assert option.distance_m == pytest.approx(sum(map(dist, line, line[1:])), abs=0.5)


def test_two_points_on_a_bent_street_can_be_closer_by_another_street():
    streets = [
        street("Bent Street", (0, 0), (0, 900), (200, 900), (200, 0)),
        street("Straight Street", (0, 0), (200, 0)),
    ]
    result = ask(streets, start=(0, 100), end=(200, 100), preference="shortest")
    assert names(result.options[0]) == ["Bent Street", "Straight Street", "Bent Street"]
    assert result.options[0].distance_m == pytest.approx(400, abs=1)


ONE_WAY = [
    street("One Way", (0, 0), (1000, 0), one_way=True),
    street("Way Back", (1000, 0), (1000, 300), (0, 300), (0, 0)),
]


def test_one_way_streets_count_for_driving_only():
    [walk] = ask(ONE_WAY, start=(700, 0), end=(300, 0), mode="walk").options
    assert (names(walk), walk.distance_m) == (["One Way"], pytest.approx(400, abs=1))
    [drive] = ask(ONE_WAY, start=(700, 0), end=(300, 0), mode="drive").options
    assert names(drive) == ["One Way", "Way Back", "One Way"]
    assert drive.distance_m == pytest.approx(300 + 1600 + 300, abs=2)


@pytest.mark.parametrize("start, end, distance", [((0, -20), (0, 200), 200), ((1000, 200), (1000, -20), 200)])
def test_a_junction_on_a_one_way_street_can_be_left_and_reached_by_every_street(start, end, distance):
    assert ask(ONE_WAY, start, end, mode="drive").options[0].distance_m == pytest.approx(distance, abs=1)


def test_the_limit_of_500_metres_is_measured_to_the_road_and_not_to_the_junction():
    streets = [street("Long Road", (-3000, 0), (3000, 0))]
    assert ask(streets, start=(0, 495), end=(1000, 0)).options[0].distance_m == pytest.approx(1000, abs=1)
    assert refusal(streets, start=(0, 505), end=(1000, 0)) == "no_road_nearby"
    assert refusal(streets, start=(1000, 0), end=(0, 505)) == "no_road_nearby"


def test_a_long_way_to_the_road_is_told():
    [option] = ask([short()], start=(200, 45), end=(900, 123)).options
    [line] = [line for line in option.limitations if "120 m" in line]
    assert "ends" in line
    assert not any("starts" in line for line in option.limitations)
    [option] = ask([short()], start=(200, -260), end=(900, 0)).options
    [line] = [line for line in option.limitations if "260 m" in line]
    assert "starts" in line


# Refusals


def refusal(streets: list[dict], **points) -> str:
    with pytest.raises(ApiError) as error:
        ask(streets, **points)
    assert error.value.status_code == 422
    return error.value.code


def test_places_that_are_not_connected():
    islands = [street("Here", (0, 0), (500, 0)), street("There", (2000, 0), (2500, 0))]
    assert refusal(islands, start=(100, 0), end=(2100, 0)) == "no_route"


@pytest.mark.parametrize("end", [(300, 0), (304, 0), (300, 200)])
def test_the_same_place(end):
    assert refusal([short()], start=(300, 0), end=end) == "same_place"


@pytest.mark.parametrize("points", [{"start": (-30_000, 0)}, {"end": (0, 30_000)}])
def test_a_point_outside_the_area(points):
    assert refusal([short()], **points) == "outside_area"


# What an option says


def test_streets_with_the_same_details_become_one_segment():
    streets = [
        street("Main Street", (0, 0), (200, 0)),
        street("Main Street", (200, 0), (400, 0), near_facility=True, speed_kph=50.0),
        street("Main Street", (400, 0), (600, 0), lit="yes"),
        street("Main Street", (600, 0), (800, 0), lit="yes", walkway="yes"),
        street(None, (800, 0), (1000, 0), lit="yes", walkway="yes"),
        street(None, (1000, 0), (1200, 0), lit="yes", walkway="yes", highway="footway"),
    ]
    [option] = ask(streets, end=(1200, 0)).options
    assert [(s.name, s.highway, s.walkway, s.lit, round(s.length_m)) for s in option.segments] == [
        ("Main Street", "residential", "unknown", "unknown", 400),
        ("Main Street", "residential", "unknown", "yes", 200),
        ("Main Street", "residential", "yes", "yes", 200),
        (None, "residential", "yes", "yes", 200),
        (None, "footway", "yes", "yes", 200),
    ]
    assert len(option.segments[0].geometry) == 3
    for segment, after in zip(option.segments, option.segments[1:]):
        assert segment.geometry[-1] == after.geometry[0]


def test_duration():
    streets = [street("Slow", (0, 0), (500, 0), speed_kph=30.0), street("Fast", (500, 0), (1000, 0), speed_kph=60.0)]
    [walk] = ask(streets).options
    assert walk.duration_s == pytest.approx(800, abs=1)  # 4.5 km/h
    [drive] = ask(streets, mode="drive").options
    assert drive.duration_s == pytest.approx(60 + 30, abs=1)
    assert "Estimate without traffic." in drive.limitations
    assert "Estimate without traffic." not in walk.limitations


def test_every_option_has_the_six_indicators():
    for mode in ("walk", "drive"):
        for option in ask([short(), long()], mode=mode).options:
            keys = [one.key for one in option.indicators]
            assert keys == ["reports", "lighting", "pedestrian", "facilities", "coverage", "historical_collision_exposure"]
            for one in option.indicators:
                assert (one.value is not None) == one.available
                assert one.label and one.plain and one.why and one.evidence.source and one.evidence.note


def test_details_that_nobody_mapped_are_not_zero():
    [option] = ask([short()]).options
    for key in ("lighting", "pedestrian"):
        one = indicator(option, key)
        assert (one.available, one.value, one.evidence.coverage, one.evidence.level) == (False, None, 0, "none")
        assert "map does not say" in one.plain
        assert not re.search(r"\d", one.plain + one.why)
    coverage = indicator(option, "coverage")
    assert (coverage.available, coverage.value, coverage.unit) == (True, 0, "%")
    unknown = [line for line in option.limitations if "the map does not say" in line]
    assert len(unknown) == 2
    assert "100%" in unknown[0] and "100%" in unknown[1]


def test_shares_of_the_route():
    streets = [
        street("One", (0, 0), (400, 0), walkway="yes", lit="yes"),
        street("Two", (400, 0), (500, 0), walkway="no", lit="no"),
        street("Three", (500, 0), (1000, 0)),
    ]
    [option] = ask(streets).options
    lighting, pedestrian, coverage = (indicator(option, key) for key in ("lighting", "pedestrian", "coverage"))
    assert (lighting.value, lighting.unit) == (40, "%")
    assert lighting.evidence.coverage == pytest.approx(0.5)
    assert lighting.plain == (
        "40% of this route is marked as lit. 10% is marked as not lit. For 50% the map does not say."
    )
    assert (pedestrian.value, pedestrian.unit) == (40, "%")
    assert pedestrian.plain == (
        "40% of this route has a mapped walkway. 10% is marked as having none. For 50% the map does not say."
    )
    assert (coverage.value, coverage.evidence.coverage, coverage.evidence.level) == (50, 0.5, "partial")
    for one in (lighting, pedestrian, coverage):
        assert (one.evidence.source, str(one.evidence.collected_on)) == ("OpenStreetMap", "2026-11-30")


def test_no_number_for_walkways_when_none_is_mapped_and_most_is_not_known():
    def pedestrian(yes: float, no: float):
        corners = [(0, yes, "yes"), (yes, yes + no, "no"), (yes + no, 1000, "unknown")]
        streets = [street(None, (begin, 0), (end, 0), walkway=value) for begin, end, value in corners if begin < end]
        return indicator(ask(streets).options[0], "pedestrian")

    unclear = pedestrian(yes=0, no=400)
    assert (unclear.available, unclear.value, unclear.evidence.coverage) == (False, None, pytest.approx(0.4))
    assert unclear.plain == (
        "The map does not say for 60% of this route. 40% is marked as having no walkway."
    )
    assert pedestrian(yes=0, no=5).plain == (
        "The map does not say for more than 99% of this route. Less than 1% is marked as having no walkway."
    )
    mostly_known = pedestrian(yes=0, no=600)
    assert (mostly_known.available, mostly_known.value) == (True, 0)
    assert mostly_known.plain == (
        "0% of this route has a mapped walkway. 60% is marked as having none. For 40% the map does not say."
    )
    a_little = pedestrian(yes=20, no=0)
    assert (a_little.available, a_little.value) == (True, 2)


def test_no_number_for_lighting_when_none_is_marked_as_lit_and_most_is_not_known():
    def lighting(yes: float, no: float):
        corners = [(0, yes, "yes"), (yes, yes + no, "no"), (yes + no, 1000, "unknown")]
        streets = [street(None, (begin, 0), (end, 0), lit=value) for begin, end, value in corners if begin < end]
        return indicator(ask(streets).options[0], "lighting")

    unclear = lighting(yes=0, no=400)
    assert (unclear.available, unclear.value, unclear.evidence.coverage) == (False, None, pytest.approx(0.4))
    assert unclear.plain == "The map does not say for 60% of this route. 40% is marked as not lit."
    assert lighting(yes=0, no=5).plain == (
        "The map does not say for more than 99% of this route. Less than 1% is marked as not lit."
    )
    mostly_known = lighting(yes=0, no=600)
    assert (mostly_known.available, mostly_known.value) == (True, 0)
    assert mostly_known.plain == (
        "0% of this route is marked as lit. 60% is marked as not lit. For 40% the map does not say."
    )
    a_little = lighting(yes=20, no=0)
    assert (a_little.available, a_little.value) == (True, 2)


def test_a_little_known_lighting_does_not_look_like_a_lit_route():
    [option] = ask([street("One", (0, 0), (40, 0), lit="yes"), street("Two", (40, 0), (1000, 0))]).options
    lighting = indicator(option, "lighting")
    assert (lighting.value, lighting.unit) == (4, "%")
    assert lighting.plain == "4% of this route is marked as lit. For 96% the map does not say."


def test_a_very_small_share_is_not_written_as_zero():
    tags = {"lit": "yes", "walkway": "no"}
    [option] = ask([street("One", (0, 0), (2, 0), **tags), street("Two", (2, 0), (1000, 0), walkway="yes")]).options
    lighting, pedestrian = indicator(option, "lighting"), indicator(option, "pedestrian")
    assert lighting.plain == (
        "Less than 1% of this route is marked as lit. For more than 99% the map does not say."
    )
    assert lighting.value > 0
    assert pedestrian.plain == (
        "More than 99% of this route has a mapped walkway. Less than 1% is marked as having none."
    )
    assert any("more than 99%" in line for line in option.limitations)


def test_not_quite_all_is_never_100():
    streets = [
        street("Long Road", (-6_000, 0), (6_499.6, 0), walkway="yes", lit="yes"),
        street("Last Step", (6_499.6, 0), (6_500, 0)),
    ]
    [option] = ask(streets, start=(-6_000, 0), end=(6_500, 0)).options
    for key in ("lighting", "pedestrian", "coverage"):
        one = indicator(option, key)
        assert (one.value, one.evidence.coverage < 1) == (99.9, True)
        assert "ore than 99%" in one.plain and "100%" not in one.plain


@pytest.mark.parametrize("known, words, value", [(346, "34%", 34.6), (349.7, "34%", 34.9), (149.53, "14%", 14.9)])
def test_what_is_known_is_rounded_down_like_the_badge_beside_it(known, words, value):
    tags = {"lit": "yes", "walkway": "no"}
    [option] = ask([street("One", (0, 0), (known, 0), **tags), street("Two", (known, 0), (1000, 0))]).options
    coverage = indicator(option, "coverage")
    assert (coverage.value, coverage.evidence.coverage) == (value, pytest.approx(known / 1000))
    assert coverage.plain == (
        f"The map has walkway details for {words} of this route and lighting details for {words}."
    )
    assert indicator(option, "lighting").value == value
    assert indicator(option, "lighting").plain.startswith(f"{words} of this route is marked as lit.")


@pytest.mark.parametrize(
    "yes, no",
    [(335, 335), (334, 333), (4, 498), (206, 207), (6, 8), (604, 390), (290, 710), (173, 173), (176, 176), (5, 13)],
)
def test_the_percentages_of_one_detail_add_up_to_100(yes, no):
    def detail(status: str) -> dict:
        return {"walkway": status, "lit": status}

    corners = [((0, 0), (yes, 0), "yes"), ((yes, 0), (yes + no, 0), "no"), ((yes + no, 0), (1000, 0), "unknown")]
    streets = [street(status, begin, end, **detail(status)) for begin, end, status in corners if begin != end]
    [option] = ask(streets).options
    for key in ("lighting", "pedestrian"):
        plain = indicator(option, key).plain
        numbers = [int(number) for number in re.findall(r"(\d+)%", plain)]
        # Each "less than 1%" is something between 0 and 1.
        littles = len(re.findall("ess than 1%", plain))
        assert sum(numbers) - littles <= 100 <= sum(numbers), plain
    known = re.findall(r"(\d+)%", indicator(option, "coverage").plain)
    assert [int(number) for number in known] == [(yes + no) // 10] * 2
    unknown = [re.search(r"(\d+)%", line)[1] for line in option.limitations if "the map does not say" in line]
    assert [int(number) for number in known] == [100 - int(number) for number in unknown or ["0", "0"]]


def test_a_street_too_short_to_draw_is_left_out():
    streets = [
        street("Main Street", (0, 0), (500, 0)),
        street("Tiny Street", (500, 0), (500.03, 0)),
        street("Main Street", (500.03, 0), (800, 0)),
        street("Last Street", (800, 0), (1000, 0)),
    ]
    [option] = ask(streets).options
    assert names(option) == ["Main Street", "Last Street"]
    assert all(len(segment.geometry) > 1 for segment in option.segments)
    assert option.segments[0].geometry[-1] == option.segments[1].geometry[0]


def test_the_number_of_reports_near_the_route():
    reports = [report_at(300), report_at(300, category="other"), report_at(700), report_at(500, 900)]
    [option] = ask([short()], reports=reports).options
    one = indicator(option, "reports")
    assert (one.available, one.value, one.unit) == (True, 3, "reports")
    assert one.evidence.source == "SheRoute community reports"
    assert (one.evidence.coverage, one.evidence.level) == (None, "none")


def test_no_reports_is_not_shown_as_zero():
    [option] = ask([short()], reports=[report_at(500, 900)]).options
    one = indicator(option, "reports")
    assert (one.available, one.value) == (False, None)
    assert one.plain == "No local reports here. That does not mean lower risk."


def test_every_square_that_the_line_crosses_counts():
    # The street has no corner inside the squares in its middle.
    wide = [street("Diagonal", (0, 0), (3000, 3000))]
    reports = [report_at(n, n) for n in range(100, 3000, 100)]
    [option] = ask(wide, end=(3000, 3000), reports=reports).options
    assert indicator(option, "reports").value == len(reports)


def test_facilities_near_the_route_are_listed_in_its_order():
    facilities = [
        facility("node-1", "transport", 900, 140), facility("node-2", "hospital", 100, -140),
        facility("node-3", "police", 500), facility("node-4", "clinic", 300, 160),
        facility("node-5", "pharmacy", 400), facility("node-6", "fire_station", 600),
    ]
    store = make_store([short()], facilities)
    [option] = ask(store).options
    assert [(f.id, f.distance_m) for f in option.facilities] == [("node-2", 140), ("node-3", 0), ("node-1", 140)]
    one = indicator(option, "facilities")
    assert (one.available, one.value, one.unit) == (True, 3, "places")
    assert "1 hospital, 1 police station and 1 transport stop" in one.plain
    assert (one.evidence.coverage, one.evidence.level) == (None, "none")
    [back] = ask(store, (1000, 0), (0, 0)).options
    assert [f.id for f in back.facilities] == ["node-1", "node-3", "node-2"]


def test_no_facility_on_the_map_is_told_with_care():
    [option] = ask([short()]).options
    one = indicator(option, "facilities")
    assert (one.value, option.facilities) == (0, [])
    assert "not on the map" in one.plain


def test_a_long_list_of_facilities_is_cut_and_the_text_says_so():
    stops = [facility(f"node-{n}", "transport", n * 30) for n in range(1, 31)]
    store = make_store([short()], [*stops, facility("node-99", "hospital", 990, 100)])
    [option] = ask(store).options
    assert len(option.facilities) == 20
    assert option.facilities[-1].id == "node-99"  # hospitals, clinics and police go before bus stops
    one = indicator(option, "facilities")
    assert one.value == 31
    assert "20 of them" in one.plain


def test_walking_along_main_roads_without_a_mapped_walkway_is_told():
    def warned(mode="walk", **tags) -> list[str]:
        streets = [street("Main Road", (0, 0), (600, 0), **tags), street("Lane", (600, 0), (1000, 0))]
        [option] = ask(streets, mode=mode).options
        return [line for line in option.limitations if "main road" in line]

    for highway in ("trunk", "primary", "secondary", "primary_link"):
        [line] = warned(highway=highway)
        assert "600 m" in line
        assert "does not say" in line and "no walkway" not in line
    [line] = warned(highway="trunk", walkway="no")
    assert "marked as having no walkway" in line
    assert not warned(highway="trunk", walkway="yes")
    assert not warned(highway="residential")
    assert not warned(highway="trunk", mode="drive")


@pytest.mark.parametrize("length, told", [(0.4, False), (9, False), (11, True)])
def test_a_few_steps_of_a_main_road_are_not_told_as_10_metres(length, told):
    streets = [
        street("Main Road", (0, 0), (600, 0), highway="trunk", walkway="no"),
        street("Corner", (600, 0), (600 + length, 0), highway="trunk"),
        street("Lane", (600 + length, 0), (1000, 0)),
        beside(60),
    ]
    option = ask(streets, preference="shortest").options[0]
    assert names(option)[0] == "Main Road"
    lines = [line for line in option.limitations if "main road" in line]
    assert ["10 m" in line for line in lines] == ([False, True] if told else [False])
    [reason] = [line for line in option.why if line.startswith(MAIN_ROADS_WITHOUT)]
    assert ("(not known for 10 m)" in reason) == told


def test_the_limits_of_the_map_are_told():
    for mode, word in (("walk", "cross"), ("drive", "turn")):
        [option] = ask([short()], mode=mode).options
        assert any("missing" in line and "map" in line for line in option.limitations)
        assert any(word in line for line in option.limitations)


def test_nothing_says_that_a_route_is_safe():
    store = make_store(THREE_WAYS, [facility("node-1", "hospital", 500)])
    for preference in PREFERENCES:
        for mode in ("walk", "drive"):
            result = ask(store, preference=preference, mode=mode, reports=[report_at(500)])
            assert result.disclaimer == DISCLAIMER
            text = result.model_dump_json()
            assert not re.search(r"\b(safe|safer|safest|safely|unsafe|secure|danger\w*)\b", text, re.IGNORECASE)


# One index for the whole process


def test_visitors_share_one_index_and_leave_the_map_as_it_is(monkeypatch):
    def content(graph: nx.MultiDiGraph) -> str:
        return f"{list(graph.nodes(data=True))} {list(graph.edges(keys=True, data=True))}"

    store = make_store(THREE_WAYS)
    before = content(store.graph("walk"))
    built = []
    build = route_service.RoadNetwork.__init__

    def slow_build(self, graph, mode):
        built.append(mode)
        time.sleep(0.05)
        build(self, graph, mode)

    monkeypatch.setattr(route_service.RoadNetwork, "__init__", slow_build)
    starts = [(east, 0) for east in range(100, 900, 50)]
    with ThreadPoolExecutor(8) as visitors:
        together = list(visitors.map(lambda start: ask(store, start), starts))
    assert built == ["walk"]
    assert together == [ask(store, start) for start in starts]
    assert content(store.graph("walk")) == before


# The endpoint


HOME, WORK = at(100), at(900)
PASSWORD = "a long test password"


@pytest.fixture
def small_map(app, client, clock) -> GeoStore:
    store = make_store(THREE_WAYS, [facility("node-1", "hospital", 500)])
    app.dependency_overrides[get_store] = lambda: store
    return store


def trip(**changes) -> dict:
    return {"origin": HOME.model_dump(), "destination": WORK.model_dump()} | changes


@pytest.fixture
def send(client, small_map):
    def send(browser: TestClient = client, **changes):
        return browser.post("/api/routes/compare", json=trip(**changes))

    return send


def error_message(response, code: str, status: int = 422) -> str:
    assert response.status_code == status
    detail = response.json()["detail"]
    assert (set(detail), detail["code"]) == ({"code", "message"}, code)
    return detail["message"]


def test_a_guest_can_compare_routes(send):
    response = send()
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"options", "recommended_id", "unavailable_preferences", "disclaimer"}
    option = body["options"][0]
    assert set(option) == {
        "id", "matched_preferences", "distance_m", "duration_s", "indicators", "why", "limitations", "segments",
        "facilities",
    }
    assert set(option["segments"][0]) == {"name", "length_m", "highway", "walkway", "lit", "geometry"}
    assert set(option["segments"][0]["geometry"][0]) == {"lat", "lon"}
    assert option["facilities"][0]["id"] == "node-1"


def test_walking_and_balanced_are_the_defaults(send):
    assert send().json() == send(mode="walk", preference="balanced").json()


@pytest.mark.parametrize("changes", [
    {"origin": None}, {"destination": {"lat": 34}}, {"origin": {"lat": "x", "lon": 71}}, {"mode": "bike"},
    {"preference": "safest"}, {"origin_name": "x" * 121}, {"destination_name": 5},
])
def test_input_that_is_not_valid(send, changes):
    error_message(send(**changes), "invalid_input")


def test_refusals_say_which_point_to_change(send, client):
    islamabad, far_from_roads = {"lat": 33.6844, "lon": 73.0479}, at(0, 3000).model_dump()
    # The page finds the field to mark by these words.
    start, destination = "your starting point", "your destination"
    assert start in error_message(send(origin=islamabad), "outside_area")
    assert destination in error_message(send(destination=islamabad), "outside_area")
    assert start in error_message(send(origin=far_from_roads), "no_road_nearby")
    assert destination in error_message(send(destination=far_from_roads), "no_road_nearby")
    error_message(send(destination=trip()["origin"]), "same_place")
    not_a_number = json.dumps(trip()).replace(str(HOME.lat), "NaN", 1)
    response = client.post("/api/routes/compare", content=not_a_number, headers={"Content-Type": "application/json"})
    error_message(response, "outside_area")


def test_only_public_reports_reach_the_comparison(send, db):
    def add(category: str, status: str, number: int, public_from: date | None = None) -> None:
        cell = snap_to_cell(at(500))
        db.add_all(
            Report(
                category=category, cell_lat=cell.lat, cell_lon=cell.lon, happened_on=date(2026, 1, 10),
                time_band="night", submitted_on=date(2026, 1, 11), status=status,
                verification="unverified" if status == "approved" else None, public_from=public_from,
            )
            for _ in range(number)
        )
        db.commit()

    nothing = send(preference="shortest").json()
    this_month, next_month = date(2026, 1, 1), date(2026, 2, 1)  # by the clock of the test
    add("street_harassment", "approved", 2, public_from=this_month)  # too few to show
    add("street_harassment", "approved", 1, public_from=next_month)
    add("poor_lighting", "pending", 4)
    assert send(preference="shortest").json() == nothing
    add("street_harassment", "approved", 1, public_from=this_month)
    after = send(preference="shortest").json()
    [reports] = [one for one in after["options"][0]["indicators"] if one["key"] == "reports"]
    assert (reports["available"], reports["value"]) == (True, 3)
    assert without_reports(RouteCompareResponse(**after)) == without_reports(RouteCompareResponse(**nothing))


def test_thirty_comparisons_a_minute(app, send, monkeypatch):
    now = time.monotonic()
    monkeypatch.setattr("backend.services.rate_limit.monotonic", lambda: now)
    same = trip()["origin"]  # refused quickly, and it counts as well
    assert {send(destination=same).status_code for _ in range(30)} == {422}
    assert "minute" in error_message(send(), "rate_limited", 429)
    assert send(TestClient(app, client=("198.51.100.7", 50000))).status_code == 200
    now += 61
    assert send().status_code == 200


def test_the_limit_does_not_keep_the_address(app, send):
    for address in ("2001:db8:1:2::3", "2001:db8:1:2::4"):  # one customer
        assert send(TestClient(app, client=(address, 50000))).status_code == 200
    [key] = app.state.route_limiter._hits
    assert "2001" not in key


# Many visitors at once


def wait_until(happened: Callable[[], bool]) -> None:
    for _ in range(500):
        if happened():
            return
        time.sleep(0.01)
    raise AssertionError("This took more than five seconds.")


VISITORS = 40  # as many as the server has worker threads, and more than it has database connections


@pytest.fixture
def crowd(client, app, small_map):
    """Many signed-in visitors who compare at the same time. Gives a function that starts them."""
    app.state.route_limiter = RateLimiter(limit=1000, window_s=60)
    account = {"email": "user@example.org", "password": PASSWORD, "display_name": "Amina"}
    client.post("/api/auth/register", json=account)
    client.patch("/api/account/preferences", json={"route_history": True})
    with ThreadPoolExecutor(VISITORS) as visitors:
        yield lambda: [visitors.submit(client.post, "/api/routes/compare", json=trip()) for _ in range(VISITORS)]


def assert_quick_for_others(client: TestClient, app) -> None:
    began = time.perf_counter()
    assert client.get("/api/health").status_code == 200
    login = client.post("/api/auth/login", json={"email": "user@example.org", "password": PASSWORD})
    assert login.status_code == 200
    assert client.get("/api/account/export").status_code == 200
    assert time.perf_counter() - began < 2
    assert app.state.session_factory.kw["bind"].pool.checkedout() == 0


def test_many_comparisons_at_once_leave_room_for_everyone_else(client, app, crowd, monkeypatch):
    go_on, lock = Event(), Lock()
    running, most = 0, 0

    def slow_compare(*args):
        nonlocal running, most
        with lock:
            running += 1
            most = max(most, running)
        go_on.wait(5)
        with lock:
            running -= 1
        return compare(*args)

    monkeypatch.setattr(route_service, "compare", slow_compare)
    replies = crowd()
    places = endpoint.COMPARING_AT_ONCE + endpoint.WAITING
    try:
        wait_until(lambda: sum(reply.done() for reply in replies) == VISITORS - places)
        assert_quick_for_others(client, app)
    finally:
        go_on.set()
    responses = [reply.result() for reply in replies]
    assert most == endpoint.COMPARING_AT_ONCE
    assert sorted(response.status_code for response in responses) == [200] * places + [503] * (VISITORS - places)
    refused = next(response for response in responses if response.status_code == 503)
    assert "try again" in error_message(refused, "too_busy", 503)
    assert len(recent(client)) == 10
    assert client.post("/api/routes/compare", json=trip()).status_code == 200


def test_visitors_who_wait_for_the_map_leave_room_too(client, app, crowd):
    loaded, store = Event(), app.dependency_overrides[get_store]()

    def slow_store() -> GeoStore:
        loaded.wait(5)
        return store

    app.dependency_overrides[get_store] = slow_store
    replies = crowd()
    try:
        wait_until(lambda: any(reply.done() for reply in replies))  # the first one that found no place
        assert_quick_for_others(client, app)
    finally:
        loaded.set()
    assert {reply.result().status_code for reply in replies} == {200, 503}


def test_a_comparison_waits_for_a_thread_without_a_connection(app, member, send, monkeypatch):
    in_use, read_reports = [], endpoint.read_reports

    def recorded(*args):
        in_use.append(app.state.session_factory.kw["bind"].pool.checkedout())
        return read_reports(*args)

    monkeypatch.setattr(endpoint, "read_reports", recorded)
    assert (send(member()).status_code, in_use) == (200, [0])


def test_a_slow_phone_does_not_keep_the_place(app, send):
    free = []

    async def watched(scope, receive, reply):
        async def look_and_reply(message):
            free.append(endpoint._places._value)
            await reply(message)

        await app(scope, receive, look_and_reply)

    assert send(TestClient(watched)).status_code == 200
    assert set(free) == {endpoint.COMPARING_AT_ONCE + endpoint.WAITING}


def test_a_request_over_the_limit_takes_no_place(app, send, monkeypatch):
    app.state.route_limiter = RateLimiter(limit=1, window_s=60)
    assert send().status_code == 200
    monkeypatch.setattr(endpoint, "_places", BoundedSemaphore(0))
    error_message(send(), "rate_limited", 429)


def test_a_request_without_a_place_does_not_count_for_the_limit(app, send, monkeypatch):
    app.state.route_limiter = RateLimiter(limit=2, window_s=60)
    assert send().status_code == 200
    with monkeypatch.context() as full:
        full.setattr(endpoint, "_places", BoundedSemaphore(0))
        for _ in range(3):
            error_message(send(), "too_busy", 503)
    assert [send().status_code for _ in range(2)] == [200, 429]


def test_a_refused_comparison_gives_its_place_back(app, send):
    app.state.route_limiter = RateLimiter(limit=1000, window_s=60)
    for _ in range(endpoint.COMPARING_AT_ONCE + endpoint.WAITING + 1):
        assert send(destination=trip()["origin"]).status_code == 422
        assert send(mode="bike").status_code == 422
    assert send().status_code == 200


# The start of the server


@pytest.fixture
def real_start(settings, tmp_path, monkeypatch):
    """The app as `make start` makes it, but with the settings of the tests and a map of its own."""
    monkeypatch.setattr("backend.main.Settings", lambda: settings.model_copy(update={"data_dir": tmp_path}))
    monkeypatch.setattr("backend.main.FRONTEND_DIST", tmp_path / "no-build")
    return create_app


def test_the_first_visitors_share_the_load_that_the_server_began(real_start, monkeypatch):
    loads, built = [], []
    build = route_service.RoadNetwork.__init__

    def slow_load(data_dir):
        loads.append(data_dir)
        time.sleep(0.2)
        return make_store(THREE_WAYS)

    def recorded_build(self, graph, mode):
        built.append(mode)
        build(self, graph, mode)

    monkeypatch.setattr(GeoStore, "load", slow_load)
    monkeypatch.setattr(route_service.RoadNetwork, "__init__", recorded_build)
    with TestClient(real_start()) as client, ThreadPoolExecutor(4) as visitors:
        modes = ["walk", "drive"] * 2
        replies = [visitors.submit(client.post, "/api/routes/compare", json=trip(mode=mode)) for mode in modes]
        assert [reply.result().status_code for reply in replies] == [200] * 4
    assert (len(loads), sorted(built)) == (1, ["drive", "walk"])


def test_the_server_prepares_both_road_networks_before_anyone_asks(real_start, monkeypatch):
    built = []
    build = route_service.RoadNetwork.__init__

    def recorded_build(self, graph, mode):
        build(self, graph, mode)
        built.append(mode)

    monkeypatch.setattr(GeoStore, "load", lambda data_dir: make_store(THREE_WAYS))
    monkeypatch.setattr(route_service.RoadNetwork, "__init__", recorded_build)
    with TestClient(real_start()):
        wait_until(lambda: sorted(built) == ["drive", "walk"])


def test_a_map_that_does_not_load_is_reported_without_details(real_start, monkeypatch, caplog, capfd):
    def broken_load(data_dir):
        raise RuntimeError("private-" + "words")

    monkeypatch.setattr(GeoStore, "load", broken_load)
    with TestClient(real_start()):
        wait_until(lambda: "The map could not be loaded" in caplog.text)
    assert "broken_load" in caplog.text
    assert "private-words" not in caplog.text + "".join(capfd.readouterr())


# Recent routes


@pytest.fixture
def member(app, small_map):
    """Sign up in a new browser, with route history on."""
    numbers = count(1)

    def member(route_history: bool = True) -> TestClient:
        number = next(numbers)
        browser = TestClient(app, client=(f"203.0.113.{number}", 50000))
        account = {"email": f"user{number}@example.org", "password": PASSWORD, "display_name": "Amina"}
        assert browser.post("/api/auth/register", json=account).status_code == 201
        if route_history:
            assert browser.patch("/api/account/preferences", json={"route_history": True}).status_code == 200
        return browser

    return member


@pytest.fixture
def rows(db):
    def rows() -> list[RecentRoute]:
        db.rollback()  # see what the app has saved since the last look
        return list(db.scalars(select(RecentRoute).order_by(RecentRoute.id)))

    return rows


def recent(browser: TestClient) -> list[dict]:
    response = browser.get("/api/routes/recent")
    assert response.status_code == 200
    return response.json()


def test_a_comparison_is_kept_for_a_user_with_history_on(send, member):
    browser = member()
    assert recent(browser) == []
    result = send(
        browser, mode="drive", preference="infrastructure", origin_name="  Home ", destination_name="یونیورسٹی",
    ).json()
    assert recent(browser) == [{
        "origin": HOME.model_dump(), "destination": WORK.model_dump(), "origin_name": "Home",
        "destination_name": "یونیورسٹی", "mode": "drive", "preference": "infrastructure",
        "option_count": len(result["options"]), "compared_at": "2026-01-15T07:00:00Z",
    }]


def test_nothing_is_kept_without_history_or_without_an_account(send, member, rows):
    assert send().status_code == 200
    assert send(member(route_history=False)).status_code == 200
    assert rows() == []


def test_a_refused_comparison_is_not_kept(send, member, rows):
    assert send(member(), destination=trip()["origin"]).status_code == 422
    assert rows() == []


def test_names_can_be_left_out(send, member):
    browser = member()
    send(browser, origin_name=" ")
    assert [(route["origin_name"], route["destination_name"]) for route in recent(browser)] == [(None, None)]


def test_the_last_ten_are_kept_for_each_user(send, member, clock, rows):
    first, second = member(), member()
    send(second, origin_name="Other")
    for number in range(12):
        clock.now += timedelta(minutes=1)
        send(first, origin_name=f"Trip {number}")
    assert [route["origin_name"] for route in recent(first)] == [f"Trip {number}" for number in range(11, 1, -1)]
    assert [route["origin_name"] for route in recent(second)] == ["Other"]
    assert len(rows()) == 11


def test_turning_history_off_deletes_that_users_routes(send, member):
    first, second = member(), member()
    send(first), send(second)
    first.patch("/api/account/preferences", json={"route_history": True})
    assert len(recent(first)) == 1
    first.patch("/api/account/preferences", json={"route_history": False})
    assert (len(recent(first)), len(recent(second))) == (0, 1)


def test_a_user_can_delete_her_routes_and_keep_history_on(send, member):
    first, second = member(), member()
    send(first), send(second)
    assert first.delete("/api/routes/recent").status_code == 204
    assert (len(recent(first)), len(recent(second))) == (0, 1)
    send(first)
    assert len(recent(first)) == 1


@pytest.mark.parametrize("method", ["GET", "DELETE"])
def test_a_guest_has_no_recent_routes(client, method):
    error_message(client.request(method, "/api/routes/recent"), "sign_in_required", 401)


def test_recent_routes_are_in_the_export_and_go_with_the_account(send, member, rows):
    first, second = member(), member()
    send(first, origin_name="Home"), send(second)
    assert first.get("/api/account/export").json()["recent_routes"] == recent(first)
    assert first.request("DELETE", "/api/account", json={"password": PASSWORD}).status_code == 204
    assert len(rows()) == 1


def test_history_that_is_turned_off_during_a_comparison_gets_no_late_entry(send, member, db, rows, monkeypatch):
    browser = member()

    def slow_compare(*args):
        db.execute(update(User).values(route_history=False))
        db.commit()
        return compare(*args)

    monkeypatch.setattr(route_service, "compare", slow_compare)
    assert send(browser).status_code == 200
    assert rows() == []


def test_a_failure_to_save_does_not_break_the_comparison(send, member, rows, monkeypatch, caplog):
    browser = member()
    expected = send().json()

    def broken(*args):
        raise RuntimeError("private-" + "words")

    monkeypatch.setattr(recent_route_service, "save_recent_route", broken)
    response = send(browser, origin_name="private-words")
    assert (response.status_code, response.json()) == (200, expected)
    assert rows() == []
    assert "could not be saved" in caplog.text
    assert "private-words" not in caplog.text


def test_nothing_about_a_route_is_logged(send, member, caplog, capfd):
    caplog.set_level(logging.DEBUG)
    browser = member()
    points = {"origin": {"lat": 34.00012, "lon": 71.50112}, "destination": {"lat": 34.00013, "lon": 71.50913}}
    send(browser, **points, origin_name="private-words")
    recent(browser)
    send(browser, **points | {"origin": {"lat": 33.60012, "lon": 71.50112}}, origin_name="private-words")
    send(browser, **points, origin_name="private-words" * 20)
    # The test client logs its own requests. The app must not.
    lines = [record.getMessage() for record in caplog.records if not record.name.startswith("http")]
    logged = "\n".join(lines) + "".join(capfd.readouterr())
    assert not re.search(r"private-words|\d\d\.\d{4}", logged)


# The real snapshot


@pytest.fixture(scope="module")
def peshawar() -> GeoStore:
    return GeoStore.load(REPO_ROOT / "data")


def hospital(store: GeoStore, name: str) -> Point:
    found = next(one for one in store.facilities if one.name == name and one.type == "hospital")
    return Point(lat=found.lat, lon=found.lon)


def assert_continuous(option: RouteOption, start: Point, end: Point) -> None:
    for segment, after in zip(option.segments, option.segments[1:]):
        assert segment.geometry[-1] == after.geometry[0]
    line = [p for segment in option.segments for p in segment.geometry]
    # A jump would make the drawn line longer than the streets.
    drawn = sum(map(metres_between, line, line[1:]))
    assert drawn == pytest.approx(option.distance_m, rel=0.002)
    assert sum(segment.length_m for segment in option.segments) == pytest.approx(option.distance_m, abs=5)
    assert metres_between(line[0], start) < 500 and metres_between(line[-1], end) < 500


@pytest.mark.parametrize("mode", ["walk", "drive"])
def test_from_one_hospital_to_another(peshawar, mode):
    start, end = hospital(peshawar, "Leeds General Infirmary"), hospital(peshawar, "Seacroft Hospital")
    straight = metres_between(start, end)
    assert straight >= 3000
    # The shared network and facility index are prepared once at startup, not for each comparison.
    route_service.prepare_networks(peshawar)
    get_facility_service(peshawar)
    # Processor time, because on a busy computer the comparison waits longer for its turn but has no more work to do.
    began = time.process_time()
    result = compare(RouteCompareRequest(origin=start, destination=end, mode=mode), peshawar, [])
    assert time.process_time() - began < 4
    assert 1 <= len(result.options) <= 3
    shortest = min(option.distance_m for option in result.options)
    for option in result.options:
        assert straight <= option.distance_m <= 1.5 * shortest
        assert_continuous(option, start, end)


@pytest.mark.parametrize("mode", ["walk", "drive"])
def test_refusals_on_the_real_map(peshawar, mode):
    here = hospital(peshawar, "Leeds General Infirmary")
    islamabad = Point(lat=33.6844, lon=73.0479)
    left, bottom, right, top = LEEDS_BBOX
    lines = [
        shapely.transform(tags["geometry"], lambda degrees: degrees * route_service.METRES_PER_DEGREE)
        for _, _, tags in peshawar.graph(mode).edges(data=True)
    ]
    grid = [(left + (right - left) * n / 100, bottom + (top - bottom) * m / 100) for n in range(101) for m in range(101)]
    _, distances = shapely.STRtree(lines).query_nearest(
        shapely.points(np.array(grid) * route_service.METRES_PER_DEGREE), return_distance=True, all_matches=False
    )
    lon, lat = grid[distances.argmax()]
    away_from_roads = Point(lat=lat, lon=lon)
    for end, code in [(islamabad, "outside_area"), (away_from_roads, "no_road_nearby"), (here, "same_place")]:
        with pytest.raises(ApiError) as error:
            compare(RouteCompareRequest(origin=here, destination=end, mode=mode), peshawar, [])
        assert (error.value.status_code, error.value.code) == (422, code)


def test_every_walking_street_can_be_used_both_ways(peshawar):
    network = route_service.road_network(peshawar, "walk")
    assert None not in network.back
    assert None in route_service.road_network(peshawar, "drive").back
