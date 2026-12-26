"""The committed Peshawar snapshot, and the rules that build it. Nothing here uses the network."""

import json
import math
import re
import shutil
import time
import xml.etree.ElementTree as ET

import geopandas as gpd
import networkx as nx
import pytest
import shapely
from pydantic import ValidationError
from shapely.geometry import LineString, Point as Spot, box

from backend.config import REPO_ROOT
from backend.geo import build_peshawar
from backend.geo.area import PESHAWAR_BBOX, in_peshawar
from backend.geo.build_peshawar import (
    SVG_FILE,
    ReviewedEntry,
    agree,
    closed_road_notes,
    find_facilities,
    find_places,
    find_roads,
    lit_status,
    near_facility,
    read_reviewed_entries,
    review_notes,
    street_svg,
    tidy_network,
    walkway_status,
)
from backend.geo.store import GEO_FOLDER, Facility, GeoStore
from backend.schemas.common import Point

SNAPSHOT = REPO_ROOT / "data" / GEO_FOLDER
MODES = ["walk", "drive"]


# The snapshot


@pytest.fixture(scope="module")
def loaded(tmp_path_factory) -> tuple[GeoStore, float]:
    # Loading from a copy shows that the snapshot needs no other file.
    data_dir = tmp_path_factory.mktemp("data")
    shutil.copytree(SNAPSHOT, data_dir / GEO_FOLDER)
    # Processor time, because on a busy computer the loading waits longer for its turn but has no more work to do.
    start = time.process_time()
    store = GeoStore.load(data_dir)
    assert all(store.graph(mode) for mode in MODES)
    return store, time.process_time() - start


@pytest.fixture(scope="module")
def store(loaded) -> GeoStore:
    return loaded[0]


def edges_of(store: GeoStore, mode: str) -> list[dict]:
    return [data for _, _, data in store.graph(mode).edges(data=True)]


def test_both_graphs_load_quickly(loaded):
    assert loaded[1] < 15


def test_the_walk_network_is_large(store):
    assert len(store.graph("walk")) > 5000


def test_there_are_enough_facilities(store):
    types = [facility.type for facility in store.facilities]
    assert types.count("hospital") + types.count("clinic") >= 60
    assert types.count("police") >= 12
    assert set(types) == {"hospital", "clinic", "police", "pharmacy", "transport", "fire_station"}


def test_everything_is_inside_peshawar(store):
    for item in [*store.facilities, *store.places]:
        assert in_peshawar(Point(lat=item.lat, lon=item.lon)), item
    left, bottom, right, top = PESHAWAR_BBOX
    for mode in MODES:
        for _, node in store.graph(mode).nodes(data=True):
            assert left <= node["x"] <= right and bottom <= node["y"] <= top


def test_almost_no_lighting_is_mapped(store):
    assert 0 < store.manifest.coverage.lit < 0.05


def test_the_files_are_small():
    files = [file for file in SNAPSHOT.rglob("*") if file.is_file()] + [SVG_FILE]
    assert sum(file.stat().st_size for file in files) < 30_000_000


@pytest.mark.parametrize("mode", MODES)
def test_every_edge_has_every_attribute(store, mode):
    for edge in edges_of(store, mode):
        assert set(edge) == {
            "length", "geometry", "name", "highway", "walkway", "lit", "near_facility", "speed_kph",
        }
        assert type(edge["length"]) is float and edge["length"] >= 0
        assert isinstance(edge["geometry"], LineString)
        assert edge["name"] is None or (type(edge["name"]) is str and edge["name"])
        assert type(edge["highway"]) is str
        assert edge["walkway"] in ("yes", "no", "unknown")
        assert edge["lit"] in ("yes", "no", "unknown")
        assert type(edge["near_facility"]) is bool
        assert type(edge["speed_kph"]) is float and 0 < edge["speed_kph"] <= 120


@pytest.mark.parametrize("mode", MODES)
def test_edge_geometry_joins_its_two_nodes(store, mode):
    graph = store.graph(mode)
    for start, end, geometry in graph.edges(data="geometry"):
        for node, spot in ((start, geometry.coords[0]), (end, geometry.coords[-1])):
            assert spot == pytest.approx((graph.nodes[node]["x"], graph.nodes[node]["y"]), abs=1e-6)


def test_every_node_can_be_reached(store):
    walk = store.graph("walk")
    assert nx.is_strongly_connected(walk)
    assert all(walk.has_edge(end, start) for start, end in walk.edges())
    assert nx.is_strongly_connected(store.graph("drive"))


@pytest.mark.parametrize("mode", MODES)
def test_no_route_can_use_the_bus_only_road(store, mode):
    classes = {edge["highway"] for edge in edges_of(store, mode)}
    assert "residential" in classes
    assert "busway" not in classes


def test_paths_and_tracks_earn_no_walkway_credit(store):
    status = {edge["walkway"] for edge in edges_of(store, "walk") if edge["highway"] in ("path", "track")}
    assert "yes" not in status


def test_walking_has_one_speed(store):
    assert {edge["speed_kph"] for edge in edges_of(store, "walk")} == {4.5}
    assert len({edge["speed_kph"] for edge in edges_of(store, "drive")}) > 1


def test_near_facility_agrees_with_the_listed_facilities(store):
    # A second way to measure: the share of evenly spaced points on the edge that are close enough.
    scale = 111_195 * math.cos(math.radians(34)), 111_195
    helpful = [f for f in store.facilities if f.type in ("hospital", "clinic", "police", "transport")]
    spots = shapely.MultiPoint([(f.lon * scale[0], f.lat * scale[1]) for f in helpful])
    edges = edges_of(store, "walk")
    seen = set()
    for edge in edges[:: len(edges) // 1500]:
        line = LineString((x * scale[0], y * scale[1]) for x, y in edge["geometry"].coords)
        points = shapely.line_interpolate_point(line, [(i + 0.5) / 100 for i in range(100)], normalized=True)
        share = (shapely.distance(points, spots) < 150).mean()
        if abs(share - 0.5) > 0.05:  # this check measures a little less exactly than the build
            assert edge["near_facility"] == (share > 0.5)
            seen.add(edge["near_facility"])
    assert seen == {True, False}


def test_the_manifest_describes_the_files(store):
    manifest = store.manifest
    assert manifest.osm_timestamp.utcoffset() is not None
    assert manifest.osm_timestamp.year >= 2026
    assert manifest.bbox == PESHAWAR_BBOX
    assert manifest.counts["places"] == len(store.places)
    for mode in MODES:
        assert manifest.counts[f"{mode}_nodes"] == len(store.graph(mode))
        assert manifest.counts[f"{mode}_edges"] == store.graph(mode).number_of_edges()
    for kind in {facility.type for facility in store.facilities}:
        assert manifest.counts[kind] == sum(facility.type == kind for facility in store.facilities)


@pytest.mark.parametrize("key", ["walkway", "lit"])
def test_coverage_is_the_share_of_length_with_a_known_value(store, key):
    edges = edges_of(store, "walk")
    known = sum(edge["length"] for edge in edges if edge[key] != "unknown")
    assert getattr(store.manifest.coverage, key) == pytest.approx(known / sum(e["length"] for e in edges), abs=1e-4)


def test_ids_are_unique_and_fit_in_a_web_address(store):
    for items in (store.facilities, store.places):
        ids = [item.id for item in items]
        assert len(set(ids)) == len(ids)
        assert all(re.fullmatch(r"(node|way|relation|road)-\d+", item_id) for item_id in ids)
    for facility in store.facilities:
        assert facility.osm_url == f"https://www.openstreetmap.org/{facility.id.replace('-', '/')}"


def test_places_that_cannot_help_are_left_out(store):
    left_out = {osm_id: entry for osm_id, entry in read_reviewed_entries().items() if entry.show_as is None}
    assert len(left_out) >= 29
    assert [facility for facility in store.facilities if facility.id in left_out] == []
    listed = [place for place in store.places if place.id in left_out]
    assert {place.id for place in listed} == {osm_id for osm_id, entry in left_out.items() if entry.keep_as_place}
    assert {place.kind for place in listed} == {"office"}


def named_as_small_health_centres(facilities: list[Facility]) -> list[str]:
    """The ids. A visitor sees all three names, and each one can be the only one that says it."""
    small = r"clinic|dispensary|(health|medical|rehabilitation) cent(re|er)|maternity home|r\.h\.c|کلینک|ڈسپنسری"
    return [
        facility.id
        for facility in facilities
        if any(re.search(small, name or "", re.I) for name in (facility.name, facility.name_en, facility.name_ur))
    ]


def test_small_health_centres_are_not_listed_as_hospitals(store):
    assert named_as_small_health_centres([f for f in store.facilities if f.type == "hospital"]) == []


@pytest.mark.parametrize(
    ("key", "name"), [("name", "Skin Clinic"), ("name_en", "City Dispensary"), ("name_ur", "سکن کلینک")]
)
def test_each_name_of_a_small_health_centre_is_read(store, key, name):
    hospital = next(f for f in store.facilities if f.name == "Lady Reading Hospital")
    assert named_as_small_health_centres([hospital, hospital.model_copy(update={key: name})]) == [hospital.id]


def test_entries_shown_as_another_type_have_it_in_both_files(store):
    shown_as = {osm_id: entry.show_as for osm_id, entry in read_reviewed_entries().items() if entry.show_as}
    assert len(shown_as) >= 10
    assert {f.id: f.type for f in store.facilities if f.id in shown_as} == shown_as
    assert {place.id: place.kind for place in store.places if place.id in shown_as} == shown_as


def test_good_entries_next_to_an_excluded_one_stay(store):
    # A police station, a clinic and a bus station, each within 60 m of an excluded entry.
    good = {"node-4515365490", "node-6450693687", "way-851309847"}
    assert good <= {facility.id for facility in store.facilities}


def test_the_central_jail_is_one_place(store):
    jails = [(place.id, place.kind) for place in store.places if "Central Jail" in place.name]
    assert jails == [("way-1238332921", "prison")]


def test_a_place_that_is_a_facility_has_the_same_id(store):
    facilities = {facility.id for facility in store.facilities}
    kinds = {"hospital", "clinic", "police", "pharmacy", "fire_station", "bus_station", "railway_station"}
    shared = [place for place in store.places if place.kind in kinds]
    assert len(shared) > 100
    assert [place for place in shared if place.id not in facilities] == []


def test_places_have_names_and_cover_every_group(store):
    assert all(re.search(r"[^\W\d_]", place.name) for place in store.places)
    assert {
        "suburb", "village", "hospital", "school", "marketplace", "mall", "university", "park",
        "government_office", "railway_station", "bus_station", "road",
    } <= {place.kind for place in store.places}


def test_urdu_names_are_kept_and_missing_details_stay_empty(store):
    assert any(re.search(r"[\u0600-\u06ff]", f.name or "") for f in store.facilities)
    for key in ("name", "name_en", "name_ur", "phone", "opening_hours"):
        values = [getattr(facility, key) for facility in store.facilities]
        assert None in values
        assert "" not in values and "nan" not in values


def test_the_largest_hospital_has_its_urdu_name(store):
    for items in (store.facilities, store.places):
        [hospital] = [item for item in items if item.name == "Lady Reading Hospital"]
        assert hospital.name_ur == "لیڈی ریڈنگ ہسپتال"


def test_large_hospitals_appear_once(store):
    names = [f.name for f in store.facilities if f.type == "hospital"]
    for name in ("Lady Reading Hospital", "Hayatabad Medical Complex"):
        assert names.count(name) == 1


def test_the_street_picture_is_small_and_valid():
    text = SVG_FILE.read_text(encoding="utf-8")
    assert len(text.encode()) < 60_000
    assert "OpenStreetMap" in text
    root = ET.fromstring(text)
    assert root.tag == "{http://www.w3.org/2000/svg}svg"
    assert root.get("viewBox")
    assert len(root.findall("{http://www.w3.org/2000/svg}path")) >= 3


# Tag rules


@pytest.mark.parametrize(
    ("tags", "expected"),
    [
        ({"highway": "residential", "sidewalk": "both"}, "yes"),
        ({"highway": "residential", "sidewalk": "left"}, "yes"),
        ({"highway": "residential", "sidewalk": "right"}, "yes"),
        ({"highway": "residential", "sidewalk": "yes"}, "yes"),
        ({"highway": "residential", "sidewalk:both": "yes"}, "yes"),
        ({"highway": "residential", "sidewalk:left": "yes", "sidewalk:right": "no"}, "yes"),
        ({"highway": "footway", "footway": "sidewalk"}, "yes"),
        ({"highway": "footway", "footway": "crossing"}, "yes"),
        ({"highway": "pedestrian"}, "yes"),
        ({"highway": "residential", "sidewalk": "no"}, "no"),
        ({"highway": "residential", "sidewalk:both": "no"}, "no"),
        ({"highway": "residential", "sidewalk:left": "no", "sidewalk:right": "no"}, "no"),
        ({"highway": "residential"}, "unknown"),
        ({"highway": "residential", "sidewalk:right": "no"}, "unknown"),
        ({"highway": "residential", "sidewalk": "no", "sidewalk:left": "yes"}, "unknown"),
        ({"highway": "residential", "sidewalk": "something else"}, "unknown"),
        ({"highway": "path"}, "unknown"),
        ({"highway": "track"}, "unknown"),
        ({"highway": "footway"}, "unknown"),
    ],
)
def test_walkway_rule(tags, expected):
    assert walkway_status(tags) == expected


@pytest.mark.parametrize(
    ("tags", "expected"),
    [({"lit": "yes"}, "yes"), ({"lit": "no"}, "no"), ({}, "unknown"), ({"lit": "something else"}, "unknown")],
)
def test_lit_rule(tags, expected):
    assert lit_status(tags) == expected


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        (["yes", "yes"], "yes"),
        (["no"], "no"),
        (["yes", "no"], "unknown"),
        (["yes", "unknown"], "unknown"),
        (["no", "unknown"], "unknown"),
    ],
)
def test_merged_values_must_agree(values, expected):
    assert agree(values) == expected


# Road networks


def raw_graph(*ways: tuple[list[int], dict]) -> nx.MultiDiGraph:
    """A small network as OSMnx downloads it. Each way is a list of nodes and its tags."""
    graph = nx.MultiDiGraph(crs="EPSG:4326")
    for osm_id, (nodes, tags) in enumerate(ways, start=1):
        for start, end in zip(nodes, nodes[1:]):
            for node in (start, end):
                graph.add_node(node, x=71.5 + (node % 10) / 1000, y=34.0 + (node // 10) / 1000)
            directions = [(start, end)] if tags.get("oneway") == "yes" else [(start, end), (end, start)]
            for u, v in directions:
                graph.add_edge(u, v, osmid=osm_id, length=100.0, **{"highway": "residential", **tags})
    return graph


# Three streets around a block, and a dead end so that the block is not a closed ring.
LIMIT = {"maxspeed": "40"}
BLOCK = ([1, 2], LIMIT), ([2, 12], LIMIT), ([12, 1], LIMIT), ([1, 11], LIMIT)


def edge_between(edges: gpd.GeoDataFrame, start: int, end: int):
    [edge] = edges[(edges["u"] == start) & (edges["v"] == end)].to_dict("records")
    return edge


def test_a_walkway_on_part_of_a_street_does_not_count_for_all_of_it():
    # OSMnx alone would drop the missing tag and report a walkway for the whole street.
    _, edges = tidy_network(raw_graph(([1, 2], {"sidewalk": "both", "lit": "yes"}), ([2, 3], {})), "walk")
    edge = edge_between(edges, 1, 3)
    assert edge["length"] == 200
    assert (edge["walkway"], edge["lit"]) == ("unknown", "unknown")


def test_parts_that_agree_keep_their_value():
    ways = ([1, 2], {"sidewalk": "both", "lit": "no"}), ([2, 3], {"sidewalk": "left", "lit": "no"})
    _, edges = tidy_network(raw_graph(*ways), "walk")
    edge = edge_between(edges, 1, 3)
    assert (edge["walkway"], edge["lit"]) == ("yes", "no")


def test_an_edge_never_mixes_two_streets():
    ways = ([1, 2], {"name": "A"}), ([2, 3], {"name": "B"}), ([3, 4], {}), ([4, 5], {"highway": "footway"})
    nodes, edges = tidy_network(raw_graph(*ways), "walk")
    assert set(nodes.index) == {1, 2, 3, 4, 5}
    assert edge_between(edges, 1, 2)["name"] == "A"
    assert edge_between(edges, 2, 3)["name"] == "B"
    assert edge_between(edges, 3, 4)["name"] is None


@pytest.mark.parametrize(
    ("tags", "walk", "drive"),
    [
        ({"highway": "busway", "access": "no", "bus": "designated"}, False, False),
        ({"highway": "busway"}, False, False),
        ({"access": "no"}, False, False),
        ({"access": "no", "foot": "yes"}, True, False),
        ({"access": "no", "motor_vehicle": "yes"}, False, True),
        ({"access": "permissive"}, True, True),
    ],
)
def test_closed_roads_are_left_out(tags, walk, drive):
    graph = raw_graph(*BLOCK, ([2, 3], tags))
    for mode, expected in (("walk", walk), ("drive", drive)):
        nodes, _ = tidy_network(graph, mode)
        assert (3 in nodes.index) == expected


def test_the_build_lists_closed_roads_that_are_not_bus_roads():
    closed = {"access": "no"}
    graph = raw_graph(
        *BLOCK, ([2, 3, 4], {**closed, "name": "Depot Road"}), ([4, 5], closed), ([5, 6], {"highway": "busway"}),
        ([6, 7], {**closed, "foot": "yes"}),
    )
    walk, drive = closed_road_notes(graph, "walk"), closed_road_notes(graph, "drive")
    assert [re.search(r"way/\d+", note).group() for note in walk] == ["way/5", "way/6"]
    assert "Depot Road" in walk[0]
    assert [re.search(r"way/\d+", note).group() for note in drive] == ["way/5", "way/6", "way/8"]


def test_only_the_largest_connected_part_is_kept():
    walk_nodes, _ = tidy_network(raw_graph(*BLOCK, ([5, 6], {})), "walk")
    assert set(walk_nodes.index) == {1, 11}
    # A driver who enters a one-way dead end can never leave it. On foot it is fine.
    graph = raw_graph(*BLOCK, ([2, 3], {"oneway": "yes"}))
    assert 3 not in tidy_network(graph, "drive")[0].index
    assert 3 in tidy_network(graph, "walk")[0].index


def test_speeds_come_from_mapped_limits():
    ways = ([1, 2], {"maxspeed": "30"}), ([2, 12], {"maxspeed": "50"}), ([12, 1], {}), ([2, 3], {})
    _, edges = tidy_network(raw_graph(*ways), "drive")
    assert edge_between(edges, 2, 3)["speed_kph"] == 40
    _, edges = tidy_network(raw_graph(*ways), "walk")
    assert set(edges["speed_kph"]) == {4.5}


# Facilities and places


def features(*rows: tuple[str, object, dict]) -> gpd.GeoDataFrame:
    """Map features as OSMnx returns them. Each row is an id like "way/5", a shape and its tags."""
    frame = gpd.GeoDataFrame([{**tags, "geometry": shape} for _, shape, tags in rows], crs="EPSG:4326")
    frame.index = [(row[0].split("/")[0], int(row[0].split("/")[1])) for row in rows]
    return frame


def area(x: float, y: float, size: float = 0.002):
    return box(71.5 + x, 34.0 + y, 71.5 + x + size, 34.0 + y + size)


def spot(x: float, y: float) -> Spot:
    return Spot(71.5 + x, 34.0 + y)


HOSPITAL = {"amenity": "hospital"}


def test_facility_details_are_copied_and_never_guessed():
    [facility] = find_facilities(
        features(("node/7", spot(0, 0), {**HOSPITAL, "name": " لیڈی ریڈنگ ہسپتال ", "phone": "091 123"}))
    )
    assert facility == Facility(
        id="node-7", type="hospital", name="لیڈی ریڈنگ ہسپتال", name_en=None, name_ur=None, lat=34.0, lon=71.5,
        phone="091 123", opening_hours=None, osm_url="https://www.openstreetmap.org/node/7",
    )


@pytest.mark.parametrize(
    ("tags", "phone"),
    [
        ({"phone": "091 123; 0300 456"}, "091 123"),
        ({"phone": "091 123;0300 456;"}, "091 123"),
        ({"phone": " ; 091 123"}, "091 123"),
        ({"phone": ";", "contact:phone": "091 123;0300 456"}, "091 123"),
        ({"mobile": "0300 456"}, "0300 456"),
        ({"phone": ";"}, None),
        ({}, None),
    ],
)
def test_a_facility_has_one_phone_number(tags, phone):
    # The map often has several in one tag. As one number, nobody can read or call them.
    [facility] = find_facilities(features(("node/7", spot(0, 0), {**HOSPITAL, "name": "Mission", **tags})))
    assert facility.phone == phone


@pytest.mark.parametrize(
    ("tags", "expected"),
    [
        ({"amenity": "clinic"}, "clinic"),
        ({"amenity": "police"}, "police"),
        ({"amenity": "pharmacy"}, "pharmacy"),
        ({"amenity": "fire_station"}, "fire_station"),
        ({"amenity": "bus_station"}, "transport"),
        ({"highway": "bus_stop"}, "transport"),
        ({"railway": "station"}, "transport"),
        ({"healthcare": "hospital"}, "hospital"),
        ({"amenity": "laboratory", "healthcare": "clinic"}, None),
        ({"amenity": "doctors", "healthcare": "doctor"}, None),
        ({"amenity": "taxi"}, None),
    ],
)
def test_facility_type_rule(tags, expected):
    found = find_facilities(features(("node/1", spot(0, 0), tags)))
    assert [facility.type for facility in found] == ([expected] if expected else [])


def test_an_area_gets_a_point_inside_it():
    # The centre of this L shape is outside it.
    shape = area(0, 0, 0.004).difference(area(0.0005, 0.0005, 0.004))
    assert not shape.contains(shape.centroid)
    [facility] = find_facilities(features(("way/1", shape, HOSPITAL)))
    assert shape.contains(Spot(facility.lon, facility.lat))


def test_a_facility_outside_the_area_is_left_out():
    assert find_facilities(features(("node/1", Spot(72.5, 34.0), HOSPITAL))) == []


def test_a_facility_without_a_name_stays():
    [facility] = find_facilities(features(("node/1", spot(0, 0), HOSPITAL)))
    assert facility.name is None


@pytest.mark.parametrize(
    ("first", "second", "expected"),
    [
        # The point lies inside the building.
        (("way/1", area(0, 0), {"name": "Mission Hospital"}),
         ("node/2", spot(0.001, 0.001), {"name": "mission hospital peshawar"}), ["way-1"]),
        (("way/1", area(0, 0), {}), ("node/2", spot(0.001, 0.001), {"name": "Mission Hospital"}), ["node-2"]),
        (("way/1", area(0, 0), {"name": "Mission Hospital"}), ("node/2", spot(0.001, 0.001), {}), ["way-1"]),
        # A department has its own name and stays.
        (("way/1", area(0, 0), {"name": "MTI-KTH"}),
         ("node/2", spot(0.001, 0.001), {"name": "Khyber Teaching Hospital - Accident and Emergency"}),
         ["node-2", "way-1"]),
        # The same name close by, about 50 m away, and far away, about 900 m.
        (("node/1", spot(0, 0), {"name": "Civil Dispensary"}),
         ("node/2", spot(0.0005, 0), {"name": "Civil dispensary"}), ["node-1"]),
        (("node/1", spot(0, 0), {"name": "بورڈ بازار", "name:en": "Board Bazar"}),
         ("node/2", spot(0.0005, 0), {"name": "board bazar"}), ["node-1"]),
        (("node/1", spot(0, 0), {"name": "Civil Dispensary"}),
         ("node/2", spot(0.01, 0), {"name": "Civil Dispensary"}), ["node-1", "node-2"]),
        # Different names, or no name, next to each other.
        (("node/1", spot(0, 0), {"name": "Aman Hospital"}),
         ("node/2", spot(0.0001, 0), {"name": "Mission Hospital"}), ["node-1", "node-2"]),
        (("node/1", spot(0, 0), {}), ("node/2", spot(0.0001, 0), {}), ["node-1", "node-2"]),
    ],
)
def test_one_real_place_appears_once(first, second, expected):
    rows = [(row_id, shape, {**HOSPITAL, **tags}) for row_id, shape, tags in (first, second)]
    for order in (rows, rows[::-1]):
        assert sorted(facility.id for facility in find_facilities(features(*order))) == expected


def test_a_second_mapping_fills_missing_details():
    building = {**HOSPITAL, "name": "Mission Hospital", "phone": "1"}
    point = {**HOSPITAL, "name": "Mission Hospital", "name:en": "Mission", "phone": "2", "opening_hours": "24/7"}
    [facility] = find_facilities(features(("way/1", area(0, 0), building), ("node/2", spot(0.001, 0.001), point)))
    assert (facility.name_en, facility.phone, facility.opening_hours) == ("Mission", "1", "24/7")


def reviewed(**decisions: dict) -> dict[str, ReviewedEntry]:
    """Reviewed entries by id, such as `reviewed(node_1={"keep_as_place": False})`."""
    return {
        key.replace("_", "-"): ReviewedEntry(osm_id=key.replace("_", "/"), name="Name", reason="Reason", **decision)
        for key, decision in decisions.items()
    }


LEAVE_OUT = {"keep_as_place": False}


def test_an_excluded_entry_never_replaces_or_hides_a_good_one():
    # Without the list, the point would join the larger area of the same name.
    frame = features(
        ("way/1", area(0, 0), {**HOSPITAL, "name": "Mission", "phone": "1"}),
        ("node/2", spot(0.001, 0.001), {**HOSPITAL, "name": "Mission"}),
    )
    assert [facility.id for facility in find_facilities(frame)] == ["way-1"]
    excluded = reviewed(way_1=LEAVE_OUT)
    [facility] = find_facilities(frame, excluded)
    assert (facility.id, facility.phone) == ("node-2", None)
    assert [place.id for place in find_places(frame, excluded)] == ["node-2"]


def test_an_excluded_entry_can_stay_as_a_place_that_is_not_police():
    frame = features(
        ("node/1", spot(0, 0), {"amenity": "police", "name": "Central Jail"}),
        ("node/2", spot(0.01, 0), {"amenity": "police", "name": "Check Post"}),
    )
    excluded = reviewed(node_1={"keep_as_place": True}, node_2=LEAVE_OUT)
    assert find_facilities(frame, excluded) == []
    assert [(place.id, place.kind) for place in find_places(frame, excluded)] == [("node-1", "office")]


def test_an_entry_can_be_shown_as_another_type():
    frame = features(
        ("node/1", spot(0, 0), {**HOSPITAL, "name": "Skin Clinic", "phone": "1"}),
        ("node/2", spot(0.01, 0), {**HOSPITAL, "name": "Mission Hospital"}),
    )
    changed = reviewed(node_1={"show_as": "clinic"})
    assert [(f.id, f.type, f.phone) for f in find_facilities(frame, changed)] == [
        ("node-1", "clinic", "1"), ("node-2", "hospital", None),
    ]
    assert [(p.id, p.kind) for p in find_places(frame, changed)] == [("node-1", "clinic"), ("node-2", "hospital")]


@pytest.mark.parametrize(
    "decision", [{}, {"keep_as_place": False, "show_as": "clinic"}, {"show_as": "bakery"}, {"shown_as": "clinic"}]
)
def test_a_reviewed_entry_is_left_out_or_shown_as_another_type(decision):
    with pytest.raises(ValidationError):
        reviewed(node_1=decision)


@pytest.fixture
def reviewed_list(tmp_path, monkeypatch):
    """Writes the list that the build reads. Each entry needs only what is special about it."""

    def write(*entries: dict) -> None:
        usual = {"osm_id": "node/1", "name": "Name", "reason": "Reason", "keep_as_place": False}
        file = tmp_path / "exclusions.json"
        file.write_text(json.dumps([usual | entry for entry in entries]), encoding="utf-8")
        monkeypatch.setattr(build_peshawar, "EXCLUSIONS_FILE", file)

    return write


def test_the_reviewed_list_has_each_id_once(reviewed_list):
    reviewed_list({}, {"osm_id": "way/1"})
    assert list(read_reviewed_entries()) == ["node-1", "way-1"]
    # The second one would silently win, also when it is written in the other way. The message has what the file has.
    for second, written in (("node/1", "node/1"), ("node-1", "node-1, node/1")):
        reviewed_list({}, {"osm_id": "way/1"}, {"osm_id": second, "keep_as_place": True})
        with pytest.raises(ValueError, match=rf"exclusions\.json has more than one entry for {written}\."):
            read_reviewed_entries()


@pytest.mark.parametrize("key", ["name", "reason"])
@pytest.mark.parametrize("text", ["", "  "])
def test_each_reviewed_entry_has_a_name_and_a_reason(reviewed_list, key, text):
    reviewed_list({}, {"osm_id": "way/2", key: text})
    with pytest.raises(ValueError, match="way/2 needs a name and a reason"):
        read_reviewed_entries()


def test_the_build_lists_entries_for_a_person_to_review():
    police = {"amenity": "police"}
    frame = features(
        ("node/1", spot(0, 0), {**police, "name": "Army Check Point"}),
        ("node/2", spot(0.01, 0), {**police, "name": "جیل", "name:en": "City Jail"}),
        ("node/3", spot(0.02, 0), {**police, "name": "Town Police Station"}),
        ("way/4", area(0.03, 0), {**HOSPITAL, "name": "34"}),
        ("way/5", area(0.04, 0), HOSPITAL),
        ("way/6", area(0.05, 0), {**HOSPITAL, "name": "Mission Hospital"}),
        ("node/7", spot(0.06, 0), {**police, "name": "Old check post"}),
    )
    excluded = reviewed(node_7=LEAVE_OUT, node_99=LEAVE_OUT)
    notes = review_notes(frame, find_facilities(frame, excluded), excluded)
    assert [re.search(r"(node|way)/\d+", note).group() for note in notes] == ["node/99", "way/4", "node/1", "node/2"]
    assert "node-1" in {facility.id for facility in find_facilities(frame, excluded)}  # listed, not removed


def test_two_named_hospitals_in_one_unnamed_area_both_stay():
    found = find_facilities(features(
        ("way/1", area(0, 0), HOSPITAL),
        ("node/2", spot(0.0005, 0.001), {**HOSPITAL, "name": "First"}),
        ("node/3", spot(0.0015, 0.001), {**HOSPITAL, "name": "Second"}),
    ))
    assert sorted(facility.id for facility in found) == ["node-2", "node-3"]


@pytest.mark.parametrize(
    ("tags", "expected"),
    [
        ({"place": "suburb"}, "suburb"),
        ({"amenity": "school"}, "school"),
        ({"healthcare": "laboratory"}, "laboratory"),
        ({"shop": "mall"}, "mall"),
        ({"leisure": "park"}, "park"),
        ({"office": "government"}, "government_office"),
        ({"railway": "station"}, "railway_station"),
        ({"highway": "bus_stop"}, None),
    ],
)
def test_place_kind_rule(tags, expected):
    names = {"name": "Naam", "name:en": "Name", "name:ur": "نام"}
    found = find_places(features(("node/1", spot(0, 0), {**tags, **names})))
    assert [(p.kind, p.name, p.name_en, p.name_ur) for p in found] == (
        [(expected, "Naam", "Name", "نام")] if expected else []
    )


@pytest.mark.parametrize("name", [None, "100", "۳۴"])
def test_a_place_needs_a_real_name(name):
    tags = {"place": "plot"} | ({"name": name} if name else {})
    assert find_places(features(("way/1", area(0, 0), tags))) == []


def test_an_english_name_is_used_when_it_is_the_only_one():
    [place] = find_places(features(("node/1", spot(0, 0), {"amenity": "cafe", "name:en": "Tikka"})))
    assert (place.name, place.name_en) == ("Tikka", "Tikka")


def roads(*rows: tuple[int, str | None, str | None, LineString]) -> gpd.GeoDataFrame:
    return gpd.GeoDataFrame(
        [
            {"osmid": i, "name": name, "name:en": english, "name:ur": None, "geometry": line}
            for i, name, english, line in rows
        ],
        crs="EPSG:4326",
    )


def test_a_road_is_one_place_on_the_road():
    line = LineString([(71.500, 34.0), (71.505, 34.0), (71.505, 34.005)])
    [road] = find_roads(roads(
        (9, "ریلوے روڈ", None, line),
        (4, "ریلوے روڈ", "Railway Road", LineString([(71.505, 34.005), (71.505, 34.006)])),
        (5, None, None, line),
    ))
    assert (road.id, road.kind, road.name, road.name_en) == ("road-4", "road", "ریلوے روڈ", "Railway Road")
    assert line.distance(Spot(road.lon, road.lat)) < 1e-5


def test_a_road_keeps_its_urdu_name():
    ways = ([1, 2], {"name": "Railway Road", "name:ur": "ریلوے روڈ"}), ([2, 3], {"name": "Railway Road"})
    _, edges = tidy_network(raw_graph(*ways), "walk")
    [road] = find_roads(edges)
    assert (road.name, road.name_en, road.name_ur) == ("Railway Road", None, "ریلوے روڈ")


def test_streets_that_share_a_name_in_two_places_stay_apart():
    near = LineString([(71.50, 34.0), (71.501, 34.0)])
    far = LineString([(71.52, 34.0), (71.521, 34.0)])
    assert len(find_roads(roads((1, "Street 3", None, near), (2, "Street 3", None, far)))) == 2


def facility_at(kind: str, metres_east: float, metres_north: float) -> Facility:
    return Facility(
        id="node-1", type=kind, name=None, name_en=None, name_ur=None,
        lat=34.0 + metres_north / 110_920, lon=71.5 + metres_east / 92_400,
        phone=None, opening_hours=None, osm_url="",
    )


def street(metres: float) -> gpd.GeoDataFrame:
    """A straight street that starts at 71.5, 34.0 and runs east."""
    return roads((1, "A", None, LineString([(71.5, 34.0), (71.5 + metres / 92_400, 34.0)])))


def test_near_facility_needs_the_right_type_within_150_metres():
    for kind, expected in {"hospital": True, "clinic": True, "police": True, "transport": True,
                           "pharmacy": False, "fire_station": False}.items():
        assert near_facility(street(20), [facility_at(kind, 10, 145)]).tolist() == [expected]
    assert near_facility(street(20), [facility_at("hospital", 10, 155)]).tolist() == [False]
    assert near_facility(street(20), []).tolist() == [False]


@pytest.mark.parametrize(
    ("metres", "facilities", "expected"),
    [
        (1000, [facility_at("hospital", 0, 0)], False),  # 150 of 1000 metres
        (310, [facility_at("hospital", 0, 0)], False),  # 150 of 310 metres
        (290, [facility_at("hospital", 0, 0)], True),  # 150 of 290 metres
        (1000, [facility_at("hospital", 200, 0), facility_at("police", 800, 0)], True),  # 300 at each end
        (1000, [facility_at("hospital", 200, 0), facility_at("police", 210, 0)], False),  # the same 310 metres
    ],
)
def test_near_facility_needs_half_of_the_edge(metres, facilities, expected):
    assert near_facility(street(metres), facilities).tolist() == [expected]


def test_the_street_picture_shows_main_streets_only():
    line = LineString([(71.40, 34.0), (71.60, 34.02)])
    edges = roads((1, "Warsak Road", None, line), (2, "Street 3", None, LineString([(71.4, 34.05), (71.6, 34.05)])))
    edges["highway"] = ["primary", "residential"]
    paths = ET.fromstring(street_svg(edges)).findall("{http://www.w3.org/2000/svg}path")
    assert [path.get("d", "").count("M") for path in paths] == [1]
    assert "Warsak" not in street_svg(edges)
