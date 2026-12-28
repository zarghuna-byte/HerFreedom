"""Reports, hotspots, walkways and lighting for the map. All reports here are made up, and only in a test database."""

import asyncio
import json
import logging
import random
import re
import threading
import time
import tracemalloc
from collections import OrderedDict
from collections.abc import Iterable
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import UTC, date, datetime
from itertools import count, product
from math import cos, dist, pi, sin, sqrt
from statistics import mean

import networkx as nx
import numpy as np
import pytest
from shapely.geometry import LineString

from backend.api import map as map_api
from backend.api.errors import ApiError
from backend.api.geo_deps import get_store
from backend.database.reports import Report
from backend.geo.area import CELL_DEGREES, snap_to_cell
from backend.geo.store import Coverage, Facility, GeoStore, Manifest
from backend.schemas.common import Indicator, Point
from backend.schemas.reports import PublicReport
from backend.schemas.safety import Hotspot
from backend.services.facility_service import FacilityService, metres_between
from backend.services.safety_service import (
    CELL_DIAGONAL_M,
    StreetMap,
    area_summary,
    describe_group,
    hotspots,
    in_metres,
    report_distances,
    silhouette,
)

OUTSIDE = "Part of this circle is outside the area that SheRoute covers. Nothing there is counted."

HERE = Point(lat=53.8, lon=-1.55)
FAR_AWAY = (6000, 5000)  # metres east and north of HERE, still in Leeds
NO_REPORTS = "No local reports yet. That does not mean lower risk."
JUDGING_WORDS = re.compile(r"\b(un)?safe|danger", re.IGNORECASE)

ids = (f"{n:032}" for n in count())


def at(east: float, north: float) -> Point:
    """The point this many metres from HERE."""
    return Point(lat=HERE.lat + north / 111_301, lon=HERE.lon + east / 65_890)


def report(east: float = 0, north: float = 0, **values) -> PublicReport:
    usual = {"category": "poor_lighting", "month": "2026-01", "time_band": "evening", "verification": "unverified"}
    return PublicReport(id=next(ids), cell=snap_to_cell(at(east, north)), **usual | values)


def group(size: int, east: float, north: float, spread: float = 120, seed: int = 1, **values) -> list[PublicReport]:
    """Reports around one point, most of them within `spread` metres."""
    dice = random.Random(seed)
    return [report(dice.gauss(east, spread), dice.gauss(north, spread), **values) for _ in range(size)]


def road(size: int, length: float, dice: random.Random, east: float = 0, north: float = 0) -> list[PublicReport]:
    """Reports at random places along a straight road with this middle. No place on it has more than another."""
    angle = dice.uniform(0, pi)
    steps = [dice.uniform(-length / 2, length / 2) for _ in range(size)]
    return [report(east + step * cos(angle), north + step * sin(angle)) for step in steps]


def covers_the_cells(hotspot: Hotspot, reports: Iterable[PublicReport]) -> bool:
    half = CELL_DEGREES / 2
    corners = (
        Point(lat=r.cell.lat + north, lon=r.cell.lon + east)
        for r in reports
        for north, east in product((-half, half), repeat=2)
    )
    return all(metres_between(hotspot.centre, corner) <= hotspot.radius_m + 2 for corner in corners)


# Hotspots: when we can look for them


@pytest.mark.parametrize("size", [0, 1, 29])
def test_under_thirty_reports_there_are_no_hotspots(size):
    result = hotspots(group(size, 0, 0))
    assert (result.available, result.clusters) == (False, [])
    assert "30" in result.reason


def test_without_any_report_no_zero_is_shown():
    reason = hotspots([]).reason
    assert reason.startswith("No local reports yet.")
    assert re.findall(r"\d+", reason) == ["30"]


def test_thirty_reports_are_enough():
    result = hotspots(group(30, 0, 0))
    assert result.available and len(result.clusters) == 1


def test_a_filter_that_leaves_too_few_reports_says_so():
    result = hotspots(group(12, 0, 0), total=45)
    assert (result.available, result.clusters) == (False, [])
    assert re.findall(r"\d+", result.reason) == ["12", "45", "30"]
    assert "filters" in result.reason

    nothing_left = hotspots([], total=45).reason
    assert "None of the 45" in nothing_left and "filters" in nothing_left


def test_the_minimum_counts_all_public_reports_before_the_filters():
    reason = hotspots(group(12, 0, 0), total=29).reason
    assert "29" in reason and "filters" not in reason


def test_the_reason_says_how_many_reports_are_in_the_circles():
    strays = [report(*FAR_AWAY), report(-8000, 3000), report(2000, -5000)]
    several = hotspots([*group(20, -3000, 0, 80), *group(15, 3000, 0, 80), *strays])
    assert len(several.clusters) == 2
    assert several.reason == "We found 2 clear groups in the reports. 35 of the 38 reports are in these circles."
    one = hotspots([*group(40, 0, 0, 80), *strays])
    assert one.reason == "We found one clear group in the reports. 40 of the 43 reports are in this circle."


def test_the_note_explains_busy_places_and_when_sensitive_reports_appear():
    note = hotspots(group(30, 0, 0)).evidence.note
    assert "Busy places get more reports because more people pass there." in note
    assert "Reports about harassment or worrying conditions appear in the next month at the earliest" in note


def test_the_note_says_what_the_search_can_miss():
    limits = "This search finds only small, clearly separate groups and can miss others."
    one_bazaar = hotspots(group(40, 0, 0, 300))
    assert one_bazaar.clusters == [] and limits in one_bazaar.evidence.note
    assert limits in hotspots(group(40, 0, 0, 60)).evidence.note


# Hotspots: finding real groups


def test_three_groups_are_found_near_their_centres():
    centres = [(-3000, 0), (0, 1500), (3000, -1500)]
    result = hotspots([r for n, (east, north) in enumerate(centres) for r in group(20, east, north, seed=n)])
    assert result.available
    assert [hotspot.count for hotspot in result.clusters] == [20, 20, 19]  # one lies far from its group
    for east, north in centres:
        assert min(metres_between(at(east, north), hotspot.centre) for hotspot in result.clusters) <= 300


@pytest.mark.parametrize("seed", range(5))
def test_groups_are_found_among_scattered_reports(seed):
    dice = random.Random(seed)
    scattered = [report(dice.uniform(-9000, 9000), dice.uniform(-6000, 6000)) for _ in range(6)]
    result = hotspots([*group(20, -3000, 0), *group(20, 3000, 0), *scattered])
    assert len(result.clusters) == 2
    for east in (-3000, 3000):
        assert min(metres_between(at(east, 0), hotspot.centre) for hotspot in result.clusters) <= 300


def test_what_a_hotspot_says():
    reports = [
        *(report(category="poor_lighting", time_band="night", month="2025-11") for _ in range(20)),
        *(report(category="street_harassment", time_band="evening", month="2026-01") for _ in range(12)),
        *(report(*FAR_AWAY, category="other", month="2024-01") for _ in range(4)),
    ]
    [hotspot] = hotspots(reports).clusters
    assert hotspot.model_dump() == {
        "centre": snap_to_cell(HERE).model_dump(),
        "radius_m": 250,
        "count": 32,
        "categories": {"poor_lighting": 20, "street_harassment": 12},
        "time_bands": {"night": 20, "evening": 12},
        "first_month": "2025-11",
        "last_month": "2026-01",
    }


def test_the_largest_hotspot_comes_first():
    result = hotspots([*group(10, -3000, 0), *group(25, 3000, 0), *group(15, 0, 3000)])
    assert [hotspot.count for hotspot in result.clusters] == [25, 15, 10]


@pytest.mark.parametrize("groups, reason", [
    (8, "We found 8 clear groups in the reports. 124 of the 124 reports are in these circles."),
    (10, "We found 10 clear groups in the reports, and only the 8 largest are shown. "
         "140 of the 165 reports are in these circles."),
])
def test_the_eight_largest_groups_are_shown(groups, reason):
    # The groups have 12, 13, 14 and so on reports.
    places = [(east, north) for north in (-3000, 3000) for east in range(-8000, 8001, 4000)][:groups]
    result = hotspots([r for n, place in enumerate(places) for r in group(12 + n, *place, 80, seed=n)])
    assert [hotspot.count for hotspot in result.clusters] == [12 + n for n in reversed(range(groups))][:8]
    assert result.reason == reason


def test_reports_all_in_one_cell_are_one_hotspot():
    [hotspot] = hotspots([report() for _ in range(40)]).clusters
    assert (hotspot.centre, hotspot.count, hotspot.radius_m) == (snap_to_cell(HERE), 40, 250)


@pytest.mark.parametrize("spread", [40, 60, 80])
def test_one_tight_group_is_one_hotspot(spread):
    # K-Means starts at two clusters, so it cannot say this by itself.
    reports = group(60, 0, 0, spread)
    [hotspot] = hotspots(reports).clusters
    assert hotspot.count == 60
    assert metres_between(HERE, hotspot.centre) <= 300
    assert covers_the_cells(hotspot, reports)


def test_a_group_and_a_few_strays():
    near = group(40, 0, 0, 80)
    strays = [report(*FAR_AWAY), report(-8000, 3000), report(2000, -5000)]
    [hotspot] = hotspots([*near, *strays]).clusters
    assert hotspot.count == 40
    assert covers_the_cells(hotspot, near)


def test_a_circle_holds_every_report_it_counts():
    for seed in range(5):
        reports = [*group(25, -2500, 0, 80, seed), *group(25, 2500, 0, 80, seed + 50)]
        found = hotspots(reports).clusters
        assert len(found) == 2
        for hotspot in found:
            side = [r for r in reports if metres_between(hotspot.centre, r.cell) < 2000]
            assert hotspot.count == len(side)
            assert covers_the_cells(hotspot, side)
            assert 250 <= hotspot.radius_m <= 650


def test_a_hotspot_is_no_finer_than_the_public_list():
    [first, second] = hotspots([*group(20, -2000, 0), *group(20, 2000, 0)]).clusters
    for hotspot in (first, second):
        assert hotspot.centre == snap_to_cell(hotspot.centre)
        assert set(hotspot.model_dump()) == {
            "centre", "radius_m", "count", "categories", "time_bands", "first_month", "last_month",
        }


def test_the_order_of_the_reports_does_not_matter():
    reports = [*group(20, -1500, 0), *group(20, 1500, 0), *group(9, 0, 4000, 900)]
    expected = hotspots(reports)
    assert expected.clusters
    for seed in range(5):
        random.Random(seed).shuffle(reports)
        assert hotspots(reports) == expected


# Hotspots: inventing nothing


def assert_no_concentration(reports: list[PublicReport]) -> None:
    result = hotspots(reports)
    assert (result.available, result.clusters) == (True, [])
    assert result.reason == "No clear concentration in the reports. That does not mean lower risk."


def test_reports_spread_evenly_over_an_area_are_no_hotspot():
    assert_no_concentration([report(-1000 + 2000 * i / 9, -1000 + 2000 * j / 5) for i in range(10) for j in range(6)])


@pytest.mark.parametrize("seed", range(5))
def test_reports_scattered_over_an_area_are_no_hotspot(seed):
    dice = random.Random(seed)
    assert_no_concentration([report(dice.uniform(-1000, 1000), dice.uniform(-1000, 1000)) for _ in range(60)])


@pytest.mark.parametrize("east, north", [(1, 0), (0, 1), (0.7, 0.7)])
def test_reports_along_one_road_are_no_hotspot(east, north):
    steps = [-2000 + 4000 * n / 199 for n in range(200)]
    assert_no_concentration([report(east * step, north * step) for step in steps])


@pytest.mark.parametrize("length", [1500, 2000])
@pytest.mark.parametrize("middles", [[(0, 0)], [(-2500, 0), (2500, 1000)], [(-3000, 0), (0, 3500), (3000, -1500)]])
def test_busy_roads_that_are_used_evenly_are_hardly_ever_hotspots(middles, length):
    # Chance can still put most reports of one road close together. Over many sets that is 0 to 3 in 100
    # for one road or for 2 km, and about 5 to 10 in 100 for three roads of 1.5 km, so another seed can give
    # more than two here. Without the rule about what lies around a circle, all 20 sets have a hotspot.
    dice = random.Random(7)
    size = 30 if len(middles) == 1 else 20
    sets = [[r for middle in middles for r in road(size, length, dice, *middle)] for _ in range(20)]
    assert sum(bool(hotspots(reports).clusters) for reports in sets) <= 2


def test_a_group_with_over_a_tenth_just_outside_its_circle_is_no_hotspot():
    just_outside = [report(800, 0), report(-800, 0), report(0, 800), report(0, -800)]
    far = [report(*FAR_AWAY) for _ in range(9)]

    def describe(reports: list[PublicReport]) -> Hotspot | None:
        return describe_group(reports, in_metres(r.cell for r in reports))

    assert describe([*(report() for _ in range(36)), *just_outside]).count == 36
    assert describe([*(report() for _ in range(35)), *just_outside]) is None
    assert describe([*(report() for _ in range(35)), *far]).count == 35


def test_two_groups_that_are_near_each_other_are_two_hotspots():
    # The other group is not "just outside". It has its own circle.
    result = hotspots([*group(20, -600, 0, 60, seed=1), *group(20, 600, 0, 60, seed=2)])
    assert [hotspot.count for hotspot in result.clusters] == [20, 20]


@pytest.mark.parametrize("cells", [6, 7, 8])
def test_a_row_of_cells_is_not_a_row_of_hotspots(cells):
    # Each cell is one point. As exact points they would make perfect clusters, one for each cell.
    row = [report(n * 280, 0) for n in range(-cells // 2, cells // 2) for _ in range(10)]
    assert len(hotspots(row).clusters) <= 1


def test_a_wide_group_is_no_hotspot():
    assert_no_concentration([*group(30, -5000, 0, 900), *group(30, 5000, 0, 900)])


def test_groups_of_under_five_are_dropped():
    # Ten clear groups of four.
    places = [(east, north) for east in range(-8000, 8001, 4000) for north in (-4000, 4000)]
    assert_no_concentration([report(*place) for place in places for _ in range(4)])


def mean_silhouette(spots: list[tuple[float, float]], labels: list[int]) -> float:
    """By its definition, report by report, and slowly."""
    def metres(a: int, b: int) -> float:  # reports of one cell are not at the same point
        return sqrt(dist(spots[a], spots[b]) ** 2 + CELL_DIAGONAL_M**2 / 6)

    clusters = {label: [n for n, own in enumerate(labels) if own == label] for label in set(labels)}
    scores = []
    for n, label in enumerate(labels):
        others = [other for other in clusters[label] if other != n]
        if not others:
            scores.append(0)  # as Rousseeuw defines it for a cluster of one
            continue
        inside = mean(metres(n, other) for other in others)
        outside = min(mean(metres(n, m) for m in members) for own, members in clusters.items() if own != label)
        scores.append((outside - inside) / max(inside, outside))
    return mean(scores)


@pytest.mark.parametrize("sizes", [(1, 1), (1, 12), (20, 40)])
def test_the_clearness_of_clusters_is_the_mean_silhouette_of_all_reports(sizes):
    dice = random.Random(3)
    for _ in range(20):
        places = dice.sample(range(400), dice.randint(4, 12))
        cells = np.array([(230.0 * (place % 20), 277.0 * (place // 20)) for place in places])
        reports_in = np.array([dice.randint(*sizes) for _ in cells])
        labels = np.array([0, 1, *(dice.randrange(4) for _ in cells[2:])])
        # The first cluster holds one report only.
        labels[1:] = np.maximum(labels[1:], 1)
        reports_in[0] = 1
        labels[-1] = 2
        expected = mean_silhouette(
            [tuple(cell) for cell, size in zip(cells, reports_in) for _ in range(size)],
            [int(label) for label, size in zip(labels, reports_in) for _ in range(size)],
        )
        assert silhouette(report_distances(cells), reports_in, labels) == pytest.approx(expected, abs=1e-12)


def test_many_reports_need_little_memory():
    reports = [*group(1500, -3000, 0, 80), *group(1500, 3000, 0, 80)]
    hotspots(reports[:40])  # loads what the search needs
    tracemalloc.start()
    try:
        found = hotspots(reports)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert len(found.clusters) == 2
    assert peak < 20_000_000  # a table of all reports against all reports has 72 MB


def test_the_size_of_a_cell_in_leeds():
    cell = snap_to_cell(HERE)
    opposite = Point(lat=cell.lat + CELL_DEGREES, lon=cell.lon + CELL_DEGREES)
    assert CELL_DIAGONAL_M == pytest.approx(metres_between(cell, opposite), abs=2)


# A small map, made by hand


def street(start: tuple[float, float], end: tuple[float, float], walkway: str = "unknown", lit: str = "unknown"):
    line = LineString([(p.lon, p.lat) for p in (at(*start), at(*end))])
    return line, {"walkway": walkway, "lit": lit, "name": "Private Lane", "highway": "residential", "length": 1.0}


def facility(kind: str, east: float, north: float = 0) -> Facility:
    spot = at(east, north)
    return Facility(
        id=f"node-{next(ids)}", type=kind, name=None, name_en=None, name_ur=None, lat=spot.lat, lon=spot.lon,
        phone=None, opening_hours=None, osm_url="https://www.openstreetmap.org/node/1",
    )


def small_map(*streets, facilities: Iterable[Facility] = (), walkway: float = 0.15, lit: float = 0.0002) -> GeoStore:
    graph = nx.MultiDiGraph()
    for n, (line, tags) in enumerate(streets):
        # As in the real walking network, a street has one edge for each direction.
        graph.add_edge((n, "a"), (n, "b"), geometry=line, **tags)
        graph.add_edge((n, "b"), (n, "a"), geometry=line.reverse(), **tags)
    manifest = Manifest(
        source="© OpenStreetMap contributors", licence="ODbL", osm_timestamp="2026-11-30T20:00:00Z",
        bbox=(-1.68, 53.75, -1.45, 53.88), counts={}, coverage=Coverage(walkway=walkway, lit=lit),
    )
    return GeoStore(graphs={"walk": graph}, facilities=list(facilities), places=[], manifest=manifest)


@pytest.fixture
def use_map(app):
    def replace(store: GeoStore) -> None:
        app.dependency_overrides[get_store] = lambda: store

    return replace


# The area summary


def summary(
    store: GeoStore | None = None, reports: Iterable[PublicReport] = (), p: Point = HERE, **options
) -> dict[str, Indicator]:
    store = store or small_map()
    found = area_summary(p, list(reports), FacilityService(store), StreetMap(store), **options)
    return {indicator.key: indicator for indicator in found}


def test_the_summary_covers_reports_facilities_walkways_and_lighting():
    assert list(summary()) == [
        "reports", "medical", "police", "pharmacy", "transport", "fire_station", "walkways", "lighting",
    ]


def test_an_area_without_reports_is_not_shown_as_zero():
    # "No local reports yet" would be false when there are reports in another part of the city.
    elsewhere = "No public report within 1 km. That does not mean lower risk."
    for reports, plain in (([], NO_REPORTS), ([report(*FAR_AWAY)], elsewhere)):
        found = summary(reports=reports)["reports"]
        assert (found.available, found.value, found.unit) == (False, None, None)
        assert found.plain == plain
        assert found.why
        assert not re.search(r"\b0\b", found.model_dump_json())
    assert summary(reports=[report(500, 0)], radius_m=300)["reports"].plain == (
        "No public report within 300 m. That does not mean lower risk."
    )


def test_what_is_not_known_is_never_a_number():
    everywhere = [
        summary(),
        summary(small_map(street((-500, 0), (500, 0)))),
        summary(small_map(street((-500, 0), (500, 0), "no", "no"), facilities=[facility("police", 10)]), [report()]),
    ]
    for indicators in everywhere:
        for indicator in indicators.values():
            assert indicator.available == (indicator.value is not None) == (indicator.unit is not None)
            assert indicator.plain and indicator.why and indicator.evidence.note


def test_reports_are_counted_inside_the_radius():
    reports = [
        report(category="poor_lighting", month="2025-11"), report(category="poor_lighting"),
        report(500, 0, category="street_harassment"), report(1500, 0, category="other"),
    ]
    found = summary(reports=reports)["reports"]
    assert (found.available, found.value, found.unit) == (True, 3, "reports")
    assert found.plain == (
        "3 reports within 1 km, from November 2025 to January 2026: 2 about poor lighting, 1 about street harassment."
    )
    assert summary(reports=reports, radius_m=2000)["reports"].value == 4
    assert summary(reports=reports[:1], radius_m=300)["reports"].plain == (
        "1 report within 300 m, from November 2025: 1 about poor lighting."
    )


def test_report_evidence_says_how_little_is_known():
    evidence = summary(reports=[report()])["reports"].evidence
    assert (evidence.source, evidence.coverage, evidence.level) == ("SheRoute community reports", None, "none")
    assert "never reported" in evidence.note


def test_facilities_on_the_map_are_counted_by_kind():
    store = small_map(facilities=[
        facility("hospital", 100), facility("clinic", 200), facility("police", 300), facility("transport", 1100),
    ])
    found = summary(store)
    assert {key: found[key].value for key in ("medical", "police", "pharmacy", "transport")} == {
        "medical": 2, "police": 1, "pharmacy": 0, "transport": 0,
    }
    assert found["medical"].plain == "2 hospitals or clinics on the map within 1 km."
    assert found["police"].plain == "1 police station on the map within 1 km."
    assert summary(store, radius_m=1200)["transport"].value == 1


def test_none_on_the_map_is_a_real_zero_and_says_that_the_map_may_be_incomplete():
    found = summary()["police"]
    assert (found.available, found.value) == (True, 0)
    assert found.plain == (
        "No police station on the map within 1 km. "
        "The map may be incomplete, so there may be one that it does not show."
    )
    evidence = found.evidence
    assert (evidence.source, str(evidence.collected_on)) == ("© OpenStreetMap contributors", "2026-11-30")
    assert (evidence.coverage, evidence.level) == (None, "none")


def test_many_facilities_are_all_counted():
    store = small_map(facilities=[facility("transport", n) for n in range(150)])
    assert summary(store)["transport"].value == 150


def test_streets_are_measured_inside_the_circle_and_once():
    store = small_map(
        street((-3000, 0), (3000, 0), "yes"),  # 2 km of it is inside
        street((0, 100), (500, 100), "no"),
        street((0, 200), (700, 200)),
        street((0, 5000), (500, 5000), "yes"),
    )
    found = summary(store)["walkways"]
    assert (found.available, found.unit) == (True, "m")
    assert found.value == pytest.approx(2000, abs=5)
    assert found.plain == (
        "2 km of the 3.2 km of streets within 1 km is mapped with a walkway, and 500 m is mapped without one. "
        "For the rest, nobody has mapped it."
    )
    assert found.evidence.coverage == pytest.approx(2500 / 3200, abs=0.01)
    assert found.evidence.level == "partial"


def test_streets_that_are_mapped_without_a_walkway_are_a_real_zero():
    found = summary(small_map(street((-100, 0), (100, 0), "no")))["walkways"]
    assert (found.available, found.value) == (True, 0)
    assert found.plain == (
        "None of the 200 m of streets within 1 km is mapped with a walkway, and 200 m is mapped without one."
    )


@pytest.mark.parametrize(
    "streets", [[], [street((-500, 0), (500, 0))], [street((0, 5000), (500, 5000), "yes", "yes")]]
)
def test_walkways_and_lighting_are_unavailable_where_nothing_is_mapped(streets):
    found = summary(small_map(*streets))
    for key in ("walkways", "lighting"):
        assert (found[key].available, found[key].value, found[key].unit) == (False, None, None)
        assert found[key].plain.startswith("We do not know")
        assert found[key].evidence.level == "none"
    assert "does not mean that they are dark" in found["lighting"].plain


@pytest.mark.parametrize(
    "key, unknown, known",
    [
        ("walkways", "We do not know whether the streets here have walkways.", "is mapped without one."),
        (
            "lighting",
            "We do not know how the streets here are lit. "
            "That does not mean that they are dark, or that they are lit.",
            "is mapped as not lit.",
        ),
    ],
)
def test_no_zero_where_most_streets_are_not_mapped(key, unknown, known):
    mostly_unknown = [street((0, 0), (490, 0), "no", "no"), street((0, 100), (510, 100))]
    found = summary(small_map(*mostly_unknown))[key]
    assert (found.available, found.value, found.unit) == (False, None, None)
    # What is known stays in the text.
    assert found.plain == (
        f"{unknown} 490 m of the 1 km of streets within 1 km {known} For the rest, nobody has mapped it."
    )
    assert "most of the streets within 1 km" in found.why
    assert found.evidence.coverage == pytest.approx(0.49, abs=0.001)

    half_known = [street((0, 0), (510, 0), "no", "no"), street((0, 100), (490, 100))]
    found = summary(small_map(*half_known))[key]
    assert (found.available, found.value, found.unit) == (True, 0, "m")
    # A street that is mapped as "yes" is never hidden.
    found = summary(small_map(*mostly_unknown, street((0, 200), (20, 200), "yes", "yes")))[key]
    assert (found.available, found.value) == (True, 20)


def test_a_little_lighting_is_never_rounded_to_nothing():
    found = summary(small_map(street((0, 0), (0.3, 0), lit="yes"), street((-900, 0), (900, 0))))["lighting"]
    assert found.available and found.value == 1
    assert found.evidence.level == "low"
    assert 0 < found.evidence.coverage < 0.001
    assert "not a dark street" in found.evidence.note


@pytest.mark.parametrize("p", [Point(lat=33.6, lon=73.0), Point(lat=float("nan"), lon=-1.55)])
def test_the_summary_refuses_points_outside_leeds(p):
    with pytest.raises(ApiError) as error:
        summary(p=p)
    assert (error.value.status_code, error.value.code) == (422, "outside_area")


@pytest.mark.parametrize(
    "p, radius_m, outside",
    [
        (Point(lat=53.75, lon=-1.68), 1000, True),
        (Point(lat=53.8, lon=-1.46396), 1000, True),  # about 920 m from the eastern side
        (Point(lat=53.8, lon=-1.46396), 900, False),
        (Point(lat=53.87003, lon=-1.55), 1200, True),  # about 1110 m from the northern side
        (Point(lat=53.87003, lon=-1.55), 1000, False),
        (HERE, 2000, False),
    ],
)
def test_the_summary_says_when_part_of_the_circle_is_outside_leeds(p, radius_m, outside):
    for indicator in summary(p=p, radius_m=radius_m).values():
        assert indicator.plain.endswith(f" {OUTSIDE}") == outside
        assert (OUTSIDE in indicator.plain) == outside


# The endpoints


@pytest.fixture
def publish(db):
    """Store approved reports. The decision is an old one, so that nothing waits for its month."""

    def publish(size: int = 1, east: float = 0, north: float = 0, **values) -> None:
        cell = snap_to_cell(at(east, north))
        usual = {
            "category": "poor_lighting", "happened_on": date(2026, 1, 14), "time_band": "evening",
            "submitted_on": date(2025, 1, 1), "moderated_on": date(2025, 1, 1), "status": "approved",
            "verification": "unverified", "public_from": date(2025, 2, 1),
        }
        db.add_all(Report(cell_lat=cell.lat, cell_lon=cell.lon, **usual | values) for _ in range(size))
        db.commit()

    return publish


AROUND_HERE = {"point": {"lat": HERE.lat, "lon": HERE.lon}}


def call(client, what: str, body: dict | None = None, **params):
    """Ask a map endpoint. A question about a point has a body, all others are only an address."""
    url = f"/api/map/{what}"
    if body is None:
        return client.get(url, params=params or None)
    return client.post(url, json=body, params=params or None)


@pytest.fixture
def ask(client):
    def ask(what: str, body: dict | None = None, **params) -> dict:
        response = call(client, what, body, **params)
        assert response.status_code == 200, response.text
        return response.json()

    return ask


@pytest.fixture
def mixed_reports(publish):
    publish(category="poor_lighting", happened_on=date(2025, 12, 31), time_band="night")
    publish(category="broken_facility", happened_on=date(2026, 1, 1), time_band="night")
    publish(category="broken_facility", happened_on=date(2026, 1, 31), time_band="morning")


@pytest.mark.parametrize(
    "filters, months",
    [
        ({}, ["2026-01", "2026-01", "2025-12"]),
        ({"category": "broken_facility"}, ["2026-01", "2026-01"]),
        ({"time_band": "night"}, ["2026-01", "2025-12"]),
        ({"date_from": "2026-01-20"}, ["2026-01", "2026-01"]),
        ({"date_to": "2025-12-01"}, ["2025-12"]),
        (
            {"date_from": "2026-01-01", "date_to": "2026-01-31", "time_band": "night", "category": "broken_facility"},
            ["2026-01"],
        ),
        ({"category": "other"}, []),
    ],
)
def test_incidents_honour_every_filter(ask, mixed_reports, filters, months):
    found = ask("incidents", **filters)
    assert [r["month"] for r in found["reports"]] == months
    assert all(r["category"] == filters.get("category", r["category"]) for r in found["reports"])
    assert all(r["time_band"] == filters.get("time_band", r["time_band"]) for r in found["reports"])


def test_incidents_say_what_they_show(ask, mixed_reports):
    assert ask("incidents")["plain"] == "3 public reports."
    assert ask("incidents", time_band="night")["plain"] == "2 of the 3 public reports match these filters."
    assert ask("incidents", time_band="morning")["plain"] == "1 of the 3 public reports matches these filters."
    nothing = ask("incidents", category="other")
    assert nothing["plain"] == "No public report matches these filters. That does not mean lower risk."
    assert nothing["evidence"]["note"] and nothing["evidence"]["level"] == "none"


def test_incidents_without_any_report(ask):
    found = ask("incidents")
    assert (found["reports"], found["plain"]) == ([], NO_REPORTS)
    assert ask("incidents", category="other")["plain"] == NO_REPORTS


def test_an_incident_shows_only_the_public_facts(ask, publish):
    publish(description="private-words", happened_on=date(2026, 1, 14))
    found = ask("incidents")
    assert set(found) == {"reports", "plain", "evidence"}
    [shown] = found["reports"]
    assert set(shown) == {"id", "category", "cell", "month", "time_band", "verification"}
    assert "private-words" not in json.dumps(found) and "2026-01-14" not in json.dumps(found)


def test_hotspots_honour_the_filters(ask, publish):
    publish(35, -3000, 0, time_band="night")
    publish(31, 3000, 0, time_band="morning", category="other")
    assert [hotspot["count"] for hotspot in ask("hotspots")["clusters"]] == [35, 31]
    [night] = ask("hotspots", time_band="night")["clusters"]
    assert (night["count"], night["time_bands"]) == (35, {"night": 35})
    assert [hotspot["count"] for hotspot in ask("hotspots", category="other")["clusters"]] == [31]
    assert ask("hotspots", date_to="2025-12-31")["reason"].startswith("None of the 66 public reports")


def test_a_filter_that_is_too_narrow_is_not_an_all_clear(ask, publish):
    publish(20, time_band="night")
    publish(20, time_band="evening")
    assert ask("hotspots")["available"] is True
    narrow = ask("hotspots", time_band="night")
    assert (narrow["available"], narrow["clusters"]) == (False, [])
    assert narrow["reason"].startswith("20 of the 40 public reports match these filters. That is too few")


def test_the_hotspots_answer(ask, publish):
    empty = ask("hotspots")
    assert set(empty) == {"available", "reason", "clusters", "evidence"}
    assert empty["available"] is False
    publish(30)
    found = ask("hotspots")
    assert (found["available"], len(found["clusters"])) == (True, 1)
    for answer in (empty, found):
        assert "pattern in the reports, not proof about a place" in answer["evidence"]["note"]


def test_hidden_reports_change_no_answer(client, publish, use_map):
    use_map(small_map())
    publish(30)
    questions = [
        ("incidents",), ("incidents?category=street_harassment",), ("hotspots",),
        ("hotspots?category=street_harassment",), ("area-summary", AROUND_HERE),
    ]
    before = [call(client, *question).content for question in questions]
    assert {call(client, *question).status_code for question in questions} == {200}
    publish(2, 500, 0, category="street_harassment")
    publish(1, 0, 0, category="concerning_conditions")
    publish(5, 0, 0, status="pending", verification=None)
    assert [call(client, *question).content for question in questions] == before


def test_nobody_can_ask_for_reports_that_still_wait_for_their_month(client, publish, clock, use_map):
    use_map(small_map())
    publish(30)
    publish(4, category="street_harassment", public_from=date(2026, 2, 1))
    questions = [("incidents?",), ("incidents?category=street_harassment",), ("hotspots?",),
                 ("hotspots?time_band=evening",), ("area-summary?", AROUND_HERE), ("layers?",)]
    for path, *body in questions:
        plain, later = (call(client, path + more, *body) for more in ("", "&today=2030-01-01"))
        assert plain.status_code == 200 and later.content == plain.content, path
    in_the_body = call(client, "area-summary", AROUND_HERE | {"today": "2030-01-01"})
    assert in_the_body.content == call(client, "area-summary", AROUND_HERE).content
    before = client.get("/api/map/incidents").json()
    clock.now = datetime(2026, 2, 1, 0, 0, tzinfo=UTC)  # midnight of 1 February in Leeds
    after = client.get("/api/map/incidents").json()
    assert (len(before["reports"]), len(after["reports"])) == (30, 34)
    assert client.get("/api/map/hotspots").json()["clusters"][0]["count"] == 34
    assert call(client, "area-summary", AROUND_HERE).json()[0]["value"] == 34


def test_a_decision_between_two_queries_never_gives_more_matches_than_reports(ask, monkeypatch):
    lists = []

    def one_more_each_time(*_args, **_options):
        lists.append([*(lists[-1] if lists else [report() for _ in range(29)]), report()])
        return lists[-1]

    monkeypatch.setattr(map_api, "public_reports", one_more_each_time)
    assert ask("incidents")["plain"] == "30 public reports."
    assert len(lists) == 1
    found = ask("incidents", category="poor_lighting")  # the first query finds 31, the second one 32
    assert (len(found["reports"]), found["plain"]) == (31, "31 public reports.")


# Many visitors at once


@pytest.fixture
def kept(monkeypatch) -> OrderedDict:
    """The kept hotspots, without those of other tests."""
    empty = OrderedDict()
    monkeypatch.setattr(map_api, "_latest_hotspots", empty, raising=False)
    return empty


@pytest.fixture
def calculations(monkeypatch, kept) -> list[int]:
    """The number of reports in each calculation that was really made."""
    made = []

    def counted(reports, total):
        made.append(len(reports))
        return hotspots(reports, total)

    monkeypatch.setattr(map_api.safety_service, "hotspots", counted)
    return made


def test_hotspots_are_calculated_once_until_a_report_changes(ask, db, publish, calculations):
    publish(30)
    first = ask("hotspots")
    assert ask("hotspots") == first and ask("hotspots", category="poor_lighting") == first
    assert calculations == [30]

    publish(1)
    assert ask("hotspots")["clusters"][0]["count"] == 31
    assert ask("hotspots", time_band="night")["reason"].startswith("None of the 31 ")

    db.query(Report).first().status = "rejected"
    db.commit()
    assert ask("hotspots")["clusters"][0]["count"] == 30
    assert ask("hotspots", time_band="night")["reason"].startswith("None of the 30 ")

    # The same number of reports, but one says something else.
    db.query(Report).filter_by(status="approved").first().time_band = "night"
    db.commit()
    assert ask("hotspots")["clusters"][0]["time_bands"] == {"evening": 29, "night": 1}


def test_only_the_last_hotspots_are_kept(ask, publish, calculations, kept, monkeypatch):
    assert map_api.KEPT_HOTSPOTS == 200
    monkeypatch.setattr(map_api, "KEPT_HOTSPOTS", 5)
    publish(30)
    ask("hotspots")
    for n in range(1, 8):
        publish(1)
        ask("hotspots")
        ask("hotspots", date_from="2026-01-01", date_to="2026-01-31")  # the same reports, so nothing new
        assert len(kept) == min(n + 1, 5)
    assert len(calculations) == 8
    # The keys are hashes, so that no report stays in memory as a key.
    assert all(isinstance(key, bytes) and len(key) == 32 for key in kept)


def test_a_failed_calculation_is_not_kept(client, publish, kept, monkeypatch):
    publish(30)

    def fail(*_args):
        raise RuntimeError("made up")

    with monkeypatch.context() as broken:
        broken.setattr(map_api.safety_service, "hotspots", fail)
        for _ in range(map_api.CALCULATIONS_AT_MOST + 1):
            with pytest.raises(RuntimeError, match="made up"):
                client.get("/api/map/hotspots")
    assert client.get("/api/map/hotspots").json()["clusters"][0]["count"] == 30


def test_a_calculation_that_fails_when_nobody_waits_is_not_kept(kept, monkeypatch, caplog):
    reports, may_finish = group(30, 0, 0, 60), threading.Event()
    chosen, facts = map_api.Chosen(reports, 30), b"facts"

    def fail(*_args):
        assert may_finish.wait(30)
        raise RuntimeError("private-words")

    async def leave_and_come_back():
        leaves = asyncio.create_task(map_api.hotspots(chosen, facts))
        await asyncio.sleep(0.05)
        leaves.cancel()
        await asyncio.sleep(0.05)
        assert facts in kept
        may_finish.set()
        for _ in range(500):
            if facts not in kept:
                break
            await asyncio.sleep(0.01)
        assert facts not in kept
        monkeypatch.undo()
        monkeypatch.setattr(map_api, "_latest_hotspots", kept)
        return await map_api.hotspots(chosen, facts)

    monkeypatch.setattr(map_api.safety_service, "hotspots", fail)
    assert asyncio.run(leave_and_come_back()) == hotspots(reports, 30)
    assert "RuntimeError" in caplog.text  # nobody saw it fail, so the log has to say it
    assert "private-words" not in caplog.text


def test_a_calculation_that_fails_removes_only_itself(kept, monkeypatch):
    may_finish, newer = threading.Event(), Future()

    def fail(*_args):
        assert may_finish.wait(30)
        raise RuntimeError("made up")

    async def replaced_while_it_runs():
        visitor = asyncio.create_task(map_api.hotspots(map_api.Chosen(group(30, 0, 0), 30), b"facts"))
        await asyncio.sleep(0.05)
        kept[b"facts"] = newer
        may_finish.set()
        with pytest.raises(RuntimeError):
            await visitor

    monkeypatch.setattr(map_api.safety_service, "hotspots", fail)
    asyncio.run(replaced_while_it_runs())
    assert kept == {b"facts": newer}


def test_a_calculation_that_cannot_start_gives_its_place_back(client, publish, kept, monkeypatch):
    publish(30)

    class NoThread:
        def submit(self, *_args):
            raise RuntimeError("made up")

    monkeypatch.setattr(map_api, "_places", threading.BoundedSemaphore(1))
    with monkeypatch.context() as broken:
        broken.setattr(map_api, "_calculator", NoThread())
        for _ in range(2):
            with pytest.raises(RuntimeError, match="made up"):
                client.get("/api/map/hotspots")
    assert client.get("/api/map/hotspots").json()["clusters"][0]["count"] == 30


def wait_until(is_true) -> None:
    for _ in range(500):
        if is_true():
            return
        time.sleep(0.01)
    raise AssertionError("It did not happen within 5 seconds.")


def test_too_many_different_calculations_at_once_are_refused(client, publish, kept, monkeypatch):
    publish(30)
    may_finish = threading.Event()

    def slow(reports, total):
        assert may_finish.wait(30)
        return hotspots(reports, total)

    monkeypatch.setattr(map_api.safety_service, "hotspots", slow)
    with ThreadPoolExecutor(map_api.CALCULATIONS_AT_MOST + 11) as visitors:
        try:
            waiting = []
            for n in range(map_api.CALCULATIONS_AT_MOST):
                publish(1)  # so that each visitor needs another calculation
                waiting.append(visitors.submit(client.get, "/api/map/hotspots"))
                wait_until(lambda: len(kept) == n + 1)
            # Others who need one that is already on its way only wait with the first.
            waiting += [visitors.submit(client.get, "/api/map/hotspots") for _ in range(10)]
            time.sleep(0.3)
            publish(1)
            refused = visitors.submit(client.get, "/api/map/hotspots").result(timeout=10)
            assert (refused.status_code, refused.json()["detail"]["code"]) == (503, "too_busy")
            assert "try again" in refused.json()["detail"]["message"]
            assert refused.headers["Cache-Control"] == "no-store"
            assert not any(visitor.done() for visitor in waiting)
        finally:
            may_finish.set()
        assert {visitor.result(timeout=30).status_code for visitor in waiting} == {200}
    assert client.get("/api/map/hotspots").json()["clusters"][0]["count"] == 31 + map_api.CALCULATIONS_AT_MOST


def test_a_filter_that_leaves_too_few_reports_needs_no_place(client, publish, kept, monkeypatch):
    publish(30)
    monkeypatch.setattr(map_api, "_places", threading.BoundedSemaphore(1))
    assert map_api._places.acquire()  # the only place is taken
    try:
        assert client.get("/api/map/hotspots").status_code == 503
        few = client.get("/api/map/hotspots?time_band=night")
    finally:
        map_api._places.release()
    assert (few.status_code, few.json()["available"]) == (200, False)
    assert few.json()["reason"].startswith("None of the 30 public reports match these filters.")
    assert not kept


def test_a_visitor_who_leaves_does_not_stop_the_calculation_for_others(kept, monkeypatch):
    reports, may_finish = group(30, 0, 0, 60), threading.Event()

    def slow(*args):
        assert may_finish.wait(30)
        return hotspots(*args)

    monkeypatch.setattr(map_api.safety_service, "hotspots", slow)

    async def two_visitors():
        chosen = map_api.Chosen(reports, 30)
        facts = map_api.hash_of_facts(chosen)
        # One calculation is already running, so the one of these two still waits and could be cancelled.
        busy = asyncio.create_task(map_api.hotspots(chosen, b"another"))
        leaves, stays = (asyncio.create_task(map_api.hotspots(chosen, facts)) for _ in range(2))
        await asyncio.sleep(0.05)
        leaves.cancel()
        await asyncio.sleep(0.05)
        may_finish.set()
        await busy
        return await stays

    assert asyncio.run(two_visitors()) == hotspots(reports, 30)


def test_other_pages_still_answer_while_many_wait_for_hotspots(client, publish, use_map, monkeypatch, kept):
    use_map(small_map())
    publish(30)
    started, may_finish, calculated = threading.Event(), threading.Event(), []

    def slow(reports, total):
        calculated.append(total)
        started.set()
        assert may_finish.wait(30)
        return hotspots(reports, total)

    monkeypatch.setattr(map_api.safety_service, "hotspots", slow)
    # More visitors than the server has threads and database connections.
    with ThreadPoolExecutor(110) as visitors:
        try:
            waiting = [visitors.submit(client.get, "/api/map/hotspots") for _ in range(100)]
            assert started.wait(10)
            time.sleep(0.5)  # so that the others are waiting too
            for path in ("health", "reports", "map/incidents"):
                assert visitors.submit(client.get, f"/api/{path}").result(timeout=5).status_code == 200
            around_here = visitors.submit(call, client, "area-summary", AROUND_HERE)
            assert around_here.result(timeout=5).status_code == 200
            assert not any(visitor.done() for visitor in waiting)
        finally:
            may_finish.set()
        assert {visitor.result(timeout=30).status_code for visitor in waiting} == {200}
    assert calculated == [30]


def test_the_area_summary_answer(ask, publish, use_map):
    use_map(small_map(street((-500, 0), (500, 0), "yes"), facilities=[facility("police", 100)]))
    publish(2)
    publish(1, 1500, 0)
    found = {indicator["key"]: indicator for indicator in ask("area-summary", AROUND_HERE)}
    assert {key: indicator["value"] for key, indicator in found.items()} == {
        "reports": 2, "medical": 0, "police": 1, "pharmacy": 0, "transport": 0, "fire_station": 0,
        "walkways": pytest.approx(1000, abs=3), "lighting": None,
    }
    assert set(found["reports"]) == {"key", "label", "available", "value", "unit", "plain", "why", "evidence"}
    assert ask("area-summary", AROUND_HERE | {"radius_m": 1000}) == list(found.values())
    assert ask("area-summary", AROUND_HERE | {"radius_m": 2000})[0]["value"] == 3


@pytest.mark.parametrize("question", ["incidents?category", "incidents?date_from", "hotspots?time_band"])
def test_wrong_filters(client, question):
    response = client.get(f"/api/map/{question}=private-words")
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "invalid_input"
    assert "private-words" not in response.text


@pytest.mark.parametrize(
    "body, code",
    [
        ('{"point": {"lat": 33.60987, "lon": 73.0}}', "outside_area"),
        ('{"point": {"lat": NaN, "lon": -1.54013}}', "outside_area"),
        ('{"point": {"lat": 53.80987}}', "invalid_input"),
        ('{"lat": 53.80987, "lon": -1.54013}', "invalid_input"),
        ('{"radius_m": 1000}', "invalid_input"),
        ('{"point": {"lat": 53.80987, "lon": -1.54013}, "radius_m": 249}', "invalid_input"),
        ('{"point": {"lat": 53.80987, "lon": -1.54013}, "radius_m": 2001}', "invalid_input"),
        ('{"point": {"lat": 53.80987, "lon": -1.54013}, "radius_m": NaN}', "invalid_input"),
        ('{"point": {"lat": 53.80987, "lon": -1.54013}', "invalid_input"),
        ("", "invalid_input"),
    ],
)
def test_wrong_questions_about_an_area(client, use_map, body, code):
    use_map(small_map())
    response = client.post("/api/map/area-summary", content=body, headers={"Content-Type": "application/json"})
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == code
    assert response.headers["Cache-Control"] == "no-store"
    assert "0987" not in response.text


def test_a_point_is_never_part_of_an_address(client, use_map):
    # A proxy in front of the server may write every address into its log.
    use_map(small_map())
    old = client.get("/api/map/area-summary?lat=53.80987&lon=-1.54013")
    assert (old.status_code, old.json()["detail"]["code"]) == (404, "not_found")
    in_the_address = client.post("/api/map/area-summary?lat=53.80987&lon=-1.54013")
    assert in_the_address.status_code == 422
    paths = {path: methods for path, methods in client.app.openapi()["paths"].items() if path.startswith("/api/map/")}
    names = {
        parameter["name"] for methods in paths.values() for method in methods.values()
        for parameter in method.get("parameters", [])
    }
    assert len(paths) == 6 and names == {"category", "date_from", "date_to", "time_band"}


# The layers


def test_layers_hold_only_what_is_mapped_and_each_street_once(ask, use_map):
    use_map(small_map(
        street((0, 0), (100, 0), "yes"),
        street((0, 50), (100, 50), "yes"),
        street((0, 100), (100, 100), "no"),
        street((0, 200), (100, 200), lit="no"),
        street((0, 300), (100, 300)),
    ))
    found = ask("layers")
    assert found["type"] == "FeatureCollection"
    lines = {
        (feature["properties"]["walkway"], feature["properties"]["lit"]): feature["geometry"]["coordinates"]
        for feature in found["features"]
    }
    assert {kind: len(coordinates) for kind, coordinates in lines.items()} == {
        ("yes", "unknown"): 2, ("no", "unknown"): 1, ("unknown", "no"): 1,
    }
    for feature in found["features"]:
        assert set(feature) == {"type", "properties", "geometry"}
        assert (feature["type"], feature["geometry"]["type"]) == ("Feature", "MultiLineString")
        assert set(feature["properties"]) == {"walkway", "lit"}
    assert lines["yes", "unknown"][0] == [[-1.55, 53.8], [-1.54848, 53.8]]
    assert "Private Lane" not in json.dumps(found)


def test_layers_say_how_much_is_mapped(ask, use_map):
    use_map(small_map(walkway=0.45, lit=0.0002))
    evidence = ask("layers")["evidence"]
    for layer, coverage, level in (("walkway", 0.45, "partial"), ("lit", 0.0002, "low")):
        assert (evidence[layer]["coverage"], evidence[layer]["level"]) == (coverage, level)
        assert evidence[layer]["source"] == "© OpenStreetMap contributors"
        assert evidence[layer]["collected_on"] == "2026-11-30"
    assert "45%" in evidence["walkway"]["note"]
    assert "nearly nothing" in evidence["lit"]["note"] and "less than 1%" in evidence["lit"]["note"]
    assert "A street without a mark is not a dark street." in evidence["lit"]["note"]


def test_lighting_is_not_called_nearly_nothing_when_much_is_mapped(ask, use_map):
    use_map(small_map(lit=0.6))
    note = ask("layers")["evidence"]["lit"]["note"]
    assert "60%" in note and "nearly nothing" not in note


def test_only_the_layers_may_be_kept_by_the_browser(client, use_map):
    use_map(small_map(street((0, 0), (100, 0), "yes")))
    layers = client.get("/api/map/layers")
    assert layers.headers["Cache-Control"] == "public, max-age=600"
    assert layers.headers["Content-Type"] == "application/json"
    assert "set-cookie" not in layers.headers
    outside = {"point": {"lat": 1, "lon": 1}}
    for question in (("incidents",), ("hotspots",), ("area-summary", AROUND_HERE), ("area-summary", outside)):
        answer = call(client, *question)
        assert answer.headers["Cache-Control"] == "no-store" and "ETag" not in answer.headers


def test_only_the_layers_are_compressed(client, use_map, publish):
    use_map(small_map(*(street((n, 0), (n, 100), "yes") for n in range(100))))
    publish(40)
    plain = client.get("/api/map/layers", headers={"Accept-Encoding": "identity"})
    small = client.get("/api/map/layers", headers={"Accept-Encoding": "gzip, br"})
    assert "Content-Encoding" not in plain.headers and small.headers["Content-Encoding"] == "gzip"
    assert small.json() == plain.json()
    assert int(small.headers["Content-Length"]) < int(plain.headers["Content-Length"]) / 3
    assert plain.headers["Vary"] == small.headers["Vary"] == "Accept-Encoding"
    # The length of a compressed answer can give away what is in it, so nothing private is compressed.
    client.headers["Accept-Encoding"] = "gzip"
    for question in (("incidents",), ("hotspots",), ("area-summary", AROUND_HERE)):
        answer = call(client, *question)
        assert answer.status_code == 200 and "Content-Encoding" not in answer.headers


@pytest.mark.parametrize(
    "accepts, compressed",
    [
        ("gzip", True), ("gzip, deflate, br, zstd", True), ("br;q=1.0, gzip;q=0.8", True), ("gzip;q=0.05, br", True),
        ("", False), ("br", False), ("gzip;q=0", False), ("br, gzip; q=0.0, deflate", False),
    ],
)
def test_layers_are_compressed_only_for_browsers_that_want_it(client, use_map, accepts, compressed):
    use_map(small_map(street((0, 0), (100, 0), "yes")))
    answer = client.get("/api/map/layers", headers={"Accept-Encoding": accepts})
    assert answer.json()["type"] == "FeatureCollection"
    assert answer.headers.get("Content-Encoding") == ("gzip" if compressed else None)


def test_a_browser_asks_again_and_gets_new_layers_only_when_the_map_changed(client, use_map):
    use_map(small_map(street((0, 0), (100, 0), "yes")))
    first = client.get("/api/map/layers")
    known = {"If-None-Match": first.headers["ETag"]}
    same = client.get("/api/map/layers", headers=known)
    assert (same.status_code, same.content) == (304, b"")
    for name in ("ETag", "Cache-Control", "Vary"):
        assert same.headers[name] == first.headers[name]
    # A proxy may send several, or drop the mark for "weak".
    several = f'"other", {first.headers["ETag"].removeprefix("W/")}'
    assert client.get("/api/map/layers", headers={"If-None-Match": several}).status_code == 304

    use_map(small_map(street((0, 0), (100, 0), "no")))
    new = client.get("/api/map/layers", headers=known)
    assert new.status_code == 200 and new.headers["ETag"] != first.headers["ETag"]
    assert new.json()["features"][0]["properties"]["walkway"] == "no"


def test_the_streets_are_prepared_once_for_many_visitors(monkeypatch):
    prepared = []

    class SlowStreetMap(StreetMap):
        def __init__(self, store):
            prepared.append(store)
            time.sleep(0.05)
            super().__init__(store)

    monkeypatch.setattr(map_api, "StreetMap", SlowStreetMap)
    first, second = small_map(), small_map()
    with ThreadPoolExecutor(4) as visitors:
        maps = list(visitors.map(lambda _: map_api.get_street_map(first), range(8)))
    assert len(prepared) == 1 and all(found is maps[0] for found in maps)
    assert map_api.get_street_map(second) is not maps[0]


# The facilities


def test_the_map_names_every_facility_as_the_list_around_a_point_does(ask, client, use_map):
    named = facility("hospital", 100).model_copy(
        update={"name": "روغتون", "name_en": "City Hospital", "name_ur": "ہسپتال", "phone": "1", "opening_hours": "24/7"}
    )
    use_map(small_map(facilities=[named, facility("transport", 200)]))
    found = ask("facilities")["facilities"]
    assert found == [
        {"id": named.id, "type": "hospital", "name": "روغتون", "name_en": "City Hospital", "name_ur": "ہسپتال",
         "label": "City Hospital", "lat": named.lat, "lon": named.lon},
        {**found[1], "type": "transport", "name": None, "label": "Transport stop (no name on the map)"},
    ]
    for place in found:
        other = client.get(f"/api/facilities/{place['id']}").json()
        assert place == {key: other[key] for key in place}


def test_the_facilities_say_that_a_missing_place_proves_nothing(ask, use_map):
    use_map(small_map())
    evidence = ask("facilities")["evidence"]
    assert (evidence["source"], evidence["collected_on"]) == ("OpenStreetMap", "2026-11-30")
    assert (evidence["coverage"], evidence["level"]) == (None, "none")
    assert "holds what OpenStreetMap has" in evidence["note"]
    assert "a missing place is not proof that there is none" in evidence["note"]


def test_no_real_facility_is_left_out(ask):
    # The list around a point ends at 10 km and at 100 places. The map must not lose any that way.
    kinds = [place["type"] for place in ask("facilities")["facilities"]]
    assert len(kinds) > 200 and kinds.count("transport") > 100


def test_the_browser_may_keep_the_facilities_as_long_as_the_layers(client, use_map):
    use_map(small_map())
    kept = [client.get(f"/api/map/{what}").headers["Cache-Control"] for what in ("facilities", "layers")]
    assert kept == ["public, max-age=600"] * 2


# Words and privacy


def test_no_text_judges_a_place(client, publish, use_map):
    use_map(small_map(street((0, 0), (100, 0), "yes", "no")))
    places = [(53.8, -1.55), (53.83, -1.45), (53.75, -1.68), (1, 1)]
    areas = [{"point": {"lat": lat, "lon": lon}} for lat, lon in places]
    questions = [("incidents",), ("incidents?category=other",), ("hotspots",), ("layers",), ("facilities",)]
    questions += [("area-summary", area) for area in areas]
    for size in (0, 12, 30):
        publish(size)
        for question in questions:
            answer = call(client, *question)
            assert answer.status_code != 404 and not JUDGING_WORDS.search(answer.text), question


def test_points_and_filters_are_not_logged(client, publish, use_map, caplog, capfd):
    use_map(small_map(street((0, 0), (100, 0), "yes")))
    publish(20, -3000)
    publish(20, 3000, category="broken_facility")
    caplog.set_level(logging.DEBUG)
    for lat, status in ((53.80987, 200), (35.00987, 422), ("private-words", 422)):
        assert call(client, "area-summary", {"point": {"lat": lat, "lon": -1.54013}}).status_code == status
    client.get("/api/map/hotspots?date_from=2026-01-01")
    client.get("/api/map/incidents?category=broken_facility")
    client.get("/api/map/incidents?category=private-words")
    # The test client logs its own requests. The app must not.
    lines = [record.getMessage() for record in caplog.records if not record.name.startswith("http")]
    printed = capfd.readouterr()
    for line in (*lines, printed.out, printed.err):
        assert not re.search(r"00987|broken_facility|private-words|2026-01-01", line)


# The real snapshot


def test_the_real_layers_are_small_and_correct(client):
    response = client.get("/api/map/layers")
    assert len(response.content) < 2_000_000
    assert int(response.headers["Content-Length"]) < 400_000  # compressed
    found = response.json()
    kinds = {(feature["properties"]["walkway"], feature["properties"]["lit"]) for feature in found["features"]}
    assert len(kinds) == len(found["features"]) and ("unknown", "unknown") not in kinds
    lines = [line for feature in found["features"] for line in feature["geometry"]["coordinates"]]
    assert len(lines) > 5000
    assert len({min(str(line), str(line[::-1])) for line in lines}) == len(lines)
    for lon, lat in (spot for line in lines for spot in line):
        assert -1.68 <= lon <= -1.45 and 53.75 <= lat <= 53.88
        assert (lon, lat) == (round(lon, 5), round(lat, 5))
    assert found["evidence"]["walkway"]["coverage"] == pytest.approx(0.15, abs=0.05)
    assert "15%" in found["evidence"]["lit"]["note"] and "nearly nothing" not in found["evidence"]["lit"]["note"]


def test_the_real_city_centre(ask):
    old_city = {"point": {"lat": 53.7997, "lon": -1.5492}}
    found = {indicator["key"]: indicator for indicator in ask("area-summary", old_city)}
    assert found["reports"]["plain"] == NO_REPORTS
    assert found["medical"]["value"] >= 1
    assert found["walkways"]["available"] and found["walkways"]["value"] > 0
    assert found["lighting"]["available"] and found["lighting"]["value"] > 0
