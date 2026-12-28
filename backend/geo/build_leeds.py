"""Builds the Leeds map snapshot from OpenStreetMap. Run it with `make geo`.

The app never runs this file. It reads the files that this one writes to data/geographic.
"""

import json
import re
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, replace
from statistics import mode as most_common
from typing import Literal, Self

import geopandas as gpd
import networkx as nx
import numpy as np
import osmnx as ox
import pandas as pd
import shapely
from pydantic import BaseModel, ConfigDict, TypeAdapter, model_validator
from shapely.geometry.base import BaseGeometry
from shapely.ops import nearest_points

from backend.config import REPO_ROOT
from backend.geo.area import LEEDS_BBOX, in_leeds
from backend.geo.store import GEO_FOLDER, Coverage, Facility, FacilityType, Manifest, Mode, Place, Status
from backend.schemas.common import Point

DOWNLOADS = REPO_ROOT / "data" / "raw" / "osm"
SNAPSHOT = REPO_ROOT / "data" / GEO_FOLDER
EXCLUSIONS_FILE = SNAPSHOT / "exclusions.json"  # written by hand, not by this file
SVG_FILE = REPO_ROOT / "frontend" / "src" / "content" / "leeds-streets.svg"

DEGREES = "EPSG:4326"
METRES = "EPSG:32630"  # UTM zone 30 north, which holds Leeds

# OSMnx drops every way tag that is not on its list.
WAY_TAGS = [
    "lit", "footway", "sidewalk", "sidewalk:left", "sidewalk:right", "sidewalk:both", "foot", "surface",
    "motor_vehicle", "name:en", "name:ur",
]
FEATURE_TAGS = {
    "place": True, "amenity": True, "healthcare": True, "shop": "mall", "leisure": "park",
    "office": "government", "railway": ["station", "halt"], "highway": "bus_stop",
}

WALKING_KPH = 4.5
NEAR_FACILITY_TYPES = {"hospital", "clinic", "police", "transport"}
NEAR_FACILITY_METRES = 150
SAME_NAME_METRES = 100  # two entries with one name and type this close are one place
ROAD_GAP_METRES = 200  # pieces of road with one name and a larger gap are two roads

EDGE_COLUMNS = [
    "u", "v", "key", "length", "name", "highway", "walkway", "lit", "near_facility", "speed_kph", "geometry",
]

# Line widths in the street picture.
MAIN_STREETS = {"motorway": 3, "trunk": 3, "primary": 2.5, "secondary": 1.75, "tertiary": 1}
SVG_WIDTH = 1200
SVG_DETAIL_METRES = 20


# Tag rules


def walkway_status(tags: Mapping[str, str]) -> Status:
    if tags.get("footway") in ("sidewalk", "crossing") or tags.get("highway") == "pedestrian":
        return "yes"
    street, both, left, right = (tags.get(f"sidewalk{side}") for side in ("", ":both", ":left", ":right"))
    mapped = any(value in ("yes", "both", "left", "right", "separate") for value in (street, both, left, right))
    absent = street == "no" or both == "no" or (left == "no" and right == "no")
    if mapped == absent:  # nothing is mapped, or the tags contradict each other
        return "unknown"
    return "yes" if mapped else "no"


def lit_status(tags: Mapping[str, str]) -> Status:
    value = tags.get("lit")
    return value if value in ("yes", "no") else "unknown"


def agree(values: Iterable[Status]) -> Status:
    """The value for a merged edge: the one that all its parts share, or "unknown"."""
    different = set(values)
    return different.pop() if len(different) == 1 else "unknown"


def is_open(tags: Mapping[str, str], mode: Mode) -> bool:
    """False for roads closed to the public, such as the bus-only road of the Leeds BRT."""
    if tags.get("highway") == "busway":
        return False
    permission = tags.get("foot" if mode == "walk" else "motor_vehicle")
    return tags.get("access") != "no" or permission in ("yes", "designated", "permissive")


def facility_type(tags: Mapping[str, str]) -> FacilityType | None:
    amenity, healthcare = tags.get("amenity"), tags.get("healthcare")
    if amenity in ("hospital", "clinic", "police", "pharmacy", "fire_station"):
        return amenity
    if amenity == "bus_station" or tags.get("highway") == "bus_stop" or tags.get("railway") in ("station", "halt"):
        return "transport"
    if amenity is None and healthcare in ("hospital", "clinic", "pharmacy"):
        return healthcare
    return None


def place_kind(tags: Mapping[str, str]) -> str | None:
    if kind := tags.get("amenity") or tags.get("healthcare"):
        return kind
    if tags.get("shop") == "mall":
        return "mall"
    if tags.get("leisure") == "park":
        return "park"
    if tags.get("office") == "government":
        return "government_office"
    if tags.get("railway") in ("station", "halt"):
        return "railway_station"
    return tags.get("place")


# Road networks


def tidy_network(raw: nx.MultiDiGraph, mode: Mode) -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    """Nodes and edges of the roads that are open and connected, with one edge between junctions."""
    is_usable = [edge[:3] for edge in raw.edges(keys=True, data=True) if is_open(edge[3], mode)]
    graph = raw.edge_subgraph(is_usable).copy()
    graph = ox.truncate.largest_component(graph, strongly=mode == "drive")

    # Set these before edges are merged. OSMnx ignores a missing tag when it merges, so a
    # walkway on one part of a street would count for the whole street.
    for _, _, tags in graph.edges(data=True):
        tags["walkway"] = walkway_status(tags)
        tags["lit"] = lit_status(tags)
    graph = ox.simplify_graph(
        graph,
        edge_attrs_differ=["name", "highway"],  # so that every edge has one name and one class
        edge_attr_aggs={
            "length": sum, "walkway": agree, "lit": agree, "osmid": min,
            "name:en": most_common, "name:ur": most_common,
        },
    )

    if mode == "walk":
        nx.set_edge_attributes(graph, WALKING_KPH, "speed_kph")
    else:
        # The mapped speed limit, or the average limit of the same class of road.
        graph = ox.add_edge_speeds(graph)
    nodes, edges = ox.graph_to_gdfs(graph)
    edges = edges.reset_index().reindex(columns=[*EDGE_COLUMNS, "osmid", "name:en", "name:ur"])
    for column in ("name", "name:en", "name:ur"):
        edges[column] = edges[column].astype(object).where(edges[column].notna(), None)
    return nodes, edges


def closed_road_notes(raw: nx.MultiDiGraph, mode: Mode) -> list[str]:
    """The roads that `is_open` drops, for a person to check. The bus-only road is expected, so it is not listed."""
    closed = {
        tags["osmid"]: tags.get("name", "no name")
        for _, _, tags in raw.edges(data=True)
        if not is_open(tags, mode) and tags["highway"] != "busway"
    }
    return [
        f"Closed road left out of the {mode} network: {name}, https://www.openstreetmap.org/way/{way}"
        for way, name in sorted(closed.items())
    ]


def near_facility(edges: gpd.GeoDataFrame, facilities: list[Facility]) -> pd.Series:
    """True for each edge with at least half of its length close to a hospital, clinic, police or transport."""
    helpful = [facility for facility in facilities if facility.type in NEAR_FACILITY_TYPES]
    spots = gpd.GeoSeries.from_xy([f.lon for f in helpful], [f.lat for f in helpful], crs=DEGREES).to_crs(METRES)
    # Overlapping circles become one zone, so that no part of an edge counts twice.
    zones = shapely.get_parts(spots.buffer(NEAR_FACILITY_METRES, quad_segs=32).union_all())
    lines = edges.geometry.to_crs(METRES)
    zone, edge = lines.sindex.query(zones, predicate="intersects")
    metres_inside = shapely.length(shapely.intersection(lines.values[edge], zones[zone]))
    return np.bincount(edge, weights=metres_inside, minlength=len(lines)) / lines.length >= 0.5


def known_share(edges: gpd.GeoDataFrame, column: str) -> float:
    known = edges.loc[edges[column] != "unknown", "length"].sum()
    return round(float(known / edges["length"].sum()), 5)


# Facilities and places


@dataclass(frozen=True)
class Feature:
    id: str
    tags: dict[str, str]
    shape: BaseGeometry  # in metres
    spot: shapely.Point  # in metres, always inside the shape
    lat: float
    lon: float

    @property
    def name(self) -> str | None:
        """The local name, or the English one when the map has no other."""
        return self.tags.get("name") or self.tags.get("name:en")

    def is_same_place(self, other: "Feature") -> bool:
        """Compares two features of one type."""
        inside = self.shape.contains(other.spot) or other.shape.contains(self.spot)
        if not (self.name and other.name):
            return inside
        close = inside or self.shape.distance(other.shape) <= SAME_NAME_METRES
        return close and any(
            mine == theirs or (inside and (mine <= theirs or theirs <= mine))
            for mine in self.name_words()
            for theirs in other.name_words()
        )

    def name_words(self) -> list[set[str]]:
        names = (self.tags.get("name"), self.tags.get("name:en"))
        return [set(re.findall(r"\w+", name.casefold())) for name in names if name]


def read_features(frame: gpd.GeoDataFrame) -> list[Feature]:
    shapes = frame.geometry.to_crs(METRES)
    spots = shapes.representative_point()
    in_degrees = spots.to_crs(DEGREES)
    rows = frame.drop(columns="geometry").to_dict("records")
    features = [
        Feature(
            id=f"{element}-{osm_id}",
            tags={key: value.strip() for key, value in row.items() if isinstance(value, str) and value.strip()},
            shape=shape,
            spot=spot,
            lat=round(point.y, 6),
            lon=round(point.x, 6),
        )
        for (element, osm_id), row, shape, spot, point in zip(frame.index, rows, shapes, spots, in_degrees)
    ]
    return [feature for feature in features if in_leeds(Point(lat=feature.lat, lon=feature.lon))]


def each_place_once(features: Iterable[Feature]) -> list[Feature]:
    """Joins features of one type that show the same real place, such as a point in its own building."""
    kept: list[Feature] = []
    # Named features come first and areas before points, so the better entry is the one that stays.
    for feature in sorted(features, key=lambda f: (f.name is None, -f.shape.area, f.id)):
        twin = next((i for i, other in enumerate(kept) if other.is_same_place(feature)), None)
        if twin is None:
            kept.append(feature)
        elif feature.name:
            kept[twin] = replace(kept[twin], tags=feature.tags | kept[twin].tags)
    return kept


class ReviewedEntry(BaseModel):
    """A map entry whose type a person has corrected. It is either left out or shown as another type."""

    model_config = ConfigDict(extra="forbid")

    osm_id: str
    name: str
    reason: str
    keep_as_place: bool | None = None  # left out of the facilities, but True keeps it as a place
    show_as: Literal["hospital", "clinic", "police", "pharmacy", "fire_station"] | None = None

    @model_validator(mode="after")
    def has_one_decision(self) -> Self:
        if (self.keep_as_place is None) == (self.show_as is None):
            raise ValueError("Set either keep_as_place or show_as.")
        return self

    @model_validator(mode="after")
    def says_what_it_is_and_why(self) -> Self:
        if not self.name.strip() or not self.reason.strip():
            raise ValueError(f"The entry {self.osm_id} needs a name and a reason.")
        return self


def first_phone(tags: Mapping[str, str]) -> str | None:
    """One number. The map often has several in one tag, with ";" between them."""
    values = [tags.get(key, "") for key in ("phone", "contact:phone", "mobile")]
    return next((number.strip() for value in values for number in value.split(";") if number.strip()), None)


def find_facilities(frame: gpd.GeoDataFrame, reviewed: Mapping[str, ReviewedEntry] = {}) -> list[Facility]:
    by_type: dict[FacilityType, list[Feature]] = {}
    for feature in read_features(frame):
        entry = reviewed.get(feature.id)
        if kind := entry.show_as if entry else facility_type(feature.tags):
            by_type.setdefault(kind, []).append(feature)
    return [
        Facility(
            id=feature.id,
            type=kind,
            name=feature.name,
            name_en=feature.tags.get("name:en"),
            name_ur=feature.tags.get("name:ur"),
            lat=feature.lat,
            lon=feature.lon,
            phone=first_phone(feature.tags),
            opening_hours=feature.tags.get("opening_hours"),
            osm_url=f"https://www.openstreetmap.org/{feature.id.replace('-', '/')}",
        )
        for kind, features in sorted(by_type.items())
        for feature in sorted(each_place_once(features), key=lambda f: f.id)
    ]


def find_places(frame: gpd.GeoDataFrame, reviewed: Mapping[str, ReviewedEntry] = {}) -> list[Place]:
    by_kind: dict[str, list[Feature]] = {}
    for feature in read_features(frame):
        kind = place_kind(feature.tags)
        if entry := reviewed.get(feature.id):
            kind = entry.show_as or ("office" if entry.keep_as_place else None)
        if kind and is_name(feature.name):
            by_kind.setdefault(kind, []).append(feature)
    return [
        Place(
            id=feature.id,
            kind=kind,
            name=feature.name,
            name_en=feature.tags.get("name:en"),
            name_ur=feature.tags.get("name:ur"),
            lat=feature.lat,
            lon=feature.lon,
        )
        for kind, features in sorted(by_kind.items())
        for feature in sorted(each_place_once(features), key=lambda f: f.id)
    ]


def is_name(text: str | None) -> bool:
    """A name has a letter. Many plots on the map have only a number."""
    return text is not None and any(character.isalpha() for character in text)


def review_notes(frame: gpd.GeoDataFrame, facilities: list[Facility], reviewed: Collection[str]) -> list[str]:
    """What a person should check after a rebuild. The build removes nothing on its own."""
    on_the_map = {f"{element}-{osm_id}" for element, osm_id in frame.index}
    notes = [
        f"In {EXCLUSIONS_FILE.name} but no longer on the map: {osm_id.replace('-', '/')}"
        for osm_id in sorted(set(reviewed) - on_the_map)
    ]
    for facility in facilities:
        names = f"{facility.name} {facility.name_en}".casefold()
        if facility.type == "police" and ("check" in names or "jail" in names):
            notes.append(f"Police entry that may not be a police station: {facility.name}, {facility.osm_url}")
        if facility.type in ("hospital", "clinic") and facility.name and not is_name(facility.name):
            notes.append(f"Hospital or clinic with no letters in its name: {facility.name}, {facility.osm_url}")
    return notes


def find_roads(edges: gpd.GeoDataFrame) -> list[Place]:
    """One place for each named road, at a point on the road near its middle."""
    roads = []
    for name, pieces in edges.to_crs(METRES).groupby("name"):
        if not is_name(name):
            continue
        zones = pieces.buffer(ROAD_GAP_METRES / 2).union_all()
        for zone in shapely.get_parts(zones):
            road = pieces[pieces.intersects(zone)]
            line = road.union_all()
            middle = gpd.GeoSeries([nearest_points(line, line.centroid)[0]], crs=METRES).to_crs(DEGREES).iloc[0]
            english, urdu = road["name:en"].dropna(), road["name:ur"].dropna()
            roads.append(
                Place(
                    id=f"road-{road['osmid'].min()}",
                    kind="road",
                    name=name,
                    name_en=most_common(english) if len(english) else None,
                    name_ur=most_common(urdu) if len(urdu) else None,
                    lat=round(middle.y, 6),
                    lon=round(middle.x, 6),
                )
            )
    # One long way can reach into two zones, and both would have its number. The first one stays.
    return sorted({road.id: road for road in reversed(roads)}.values(), key=lambda road: road.id)


# Street picture


def street_svg(edges: gpd.GeoDataFrame) -> str:
    """The main streets as line art. The page sets the colour with CSS `color`."""
    main = edges[edges["highway"].isin(MAIN_STREETS)].to_crs(METRES)
    left, bottom, right, top = main.total_bounds
    scale = SVG_WIDTH / (right - left)

    paths = []
    for highway, width in MAIN_STREETS.items():
        # The union also removes the copy of each street that runs the other way.
        streets = shapely.line_merge(main[main["highway"] == highway].union_all())
        steps = []
        for line in shapely.get_parts(shapely.simplify(streets, SVG_DETAIL_METRES)):
            points = [(round((x - left) * scale), round((top - y) * scale)) for x, y in line.coords]
            moves = [(x2 - x1, y2 - y1) for (x1, y1), (x2, y2) in zip(points, points[1:]) if (x1, y1) != (x2, y2)]
            if moves:
                steps.append(f"M{points[0][0]} {points[0][1]}l" + " ".join(f"{x} {y}" for x, y in moves))
        if steps:
            paths.append(f'<path stroke-width="{width}" d="{"".join(steps)}"/>')
    height = round((top - bottom) * scale)
    return "\n".join([
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SVG_WIDTH} {height}" fill="none" '
        'color="#C45F88" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">',
        "<!-- Main streets of Leeds. © OpenStreetMap contributors, ODbL 1.0. Made by `make geo`. -->",
        *paths,
        "</svg>\n",
    ])


# Download and write


def read_osm_timestamp() -> str:
    """The age of the oldest answer from the map server, after a check that all three are there."""
    answers = [json.loads(file.read_text(encoding="utf-8")) for file in DOWNLOADS.glob("*.json")]
    if len(answers) != 3:  # OSMnx does not save an answer that the server cut short
        raise SystemExit(
            f"Expected 3 map downloads in {DOWNLOADS.relative_to(REPO_ROOT)}, found {len(answers)}. "
            "Delete that folder and run `make geo` again."
        )
    return min(answer["osm3s"]["timestamp_osm_base"] for answer in answers)


def read_reviewed_entries() -> dict[str, ReviewedEntry]:
    entries = TypeAdapter(list[ReviewedEntry]).validate_json(EXCLUSIONS_FILE.read_bytes())
    ids = [entry.osm_id.replace("/", "-") for entry in entries]
    if repeated := sorted({entry.osm_id for osm_id, entry in zip(ids, entries) if ids.count(osm_id) > 1}):
        raise ValueError(f"{EXCLUSIONS_FILE.name} has more than one entry for {', '.join(repeated)}.")
    return dict(zip(ids, entries))


def write_rows(filename: str, rows: list[BaseModel]) -> None:
    lines = ",\n".join(json.dumps(row.model_dump(), ensure_ascii=False) for row in rows)
    (SNAPSHOT / filename).write_text(f"[\n{lines}\n]\n", encoding="utf-8")


def main() -> None:
    ox.settings.cache_folder = DOWNLOADS
    ox.settings.useful_tags_way += WAY_TAGS

    print("Downloading from OpenStreetMap. This can take a few minutes when the server is busy.")
    raw = {
        mode: ox.graph_from_bbox(LEEDS_BBOX, network_type=mode, simplify=False, retain_all=True)
        for mode in ("walk", "drive")
    }
    features = ox.features_from_bbox(LEEDS_BBOX, FEATURE_TAGS)
    osm_timestamp = read_osm_timestamp()

    networks = {mode: tidy_network(graph, mode) for mode, graph in raw.items()}
    reviewed = read_reviewed_entries()
    facilities = find_facilities(features, reviewed)
    all_edges = pd.concat([edges for _, edges in networks.values()], ignore_index=True)
    places = find_places(features, reviewed) + find_roads(all_edges)

    SNAPSHOT.mkdir(parents=True, exist_ok=True)
    counts = {"places": len(places)}
    for kind in sorted({facility.type for facility in facilities}):
        counts[kind] = sum(facility.type == kind for facility in facilities)
    for mode, (nodes, edges) in networks.items():
        edges["near_facility"] = near_facility(edges, facilities)
        counts |= {f"{mode}_nodes": len(nodes), f"{mode}_edges": len(edges)}
        nodes = nodes.reset_index()[["osmid", "geometry"]].sort_values("osmid")
        edges = edges[EDGE_COLUMNS].sort_values(["u", "v", "key"])
        nodes.to_parquet(SNAPSHOT / f"{mode}_nodes.parquet", index=False, compression="zstd")
        edges.to_parquet(SNAPSHOT / f"{mode}_edges.parquet", index=False, compression="zstd")
    write_rows("facilities.json", facilities)
    write_rows("places.json", places)

    walk_edges = networks["walk"][1]
    manifest = Manifest(
        source="© OpenStreetMap contributors",
        licence="Open Database License (ODbL) 1.0",
        osm_timestamp=osm_timestamp,
        bbox=LEEDS_BBOX,
        counts=counts,
        coverage=Coverage(walkway=known_share(walk_edges, "walkway"), lit=known_share(walk_edges, "lit")),
    )
    (SNAPSHOT / "manifest.json").write_text(manifest.model_dump_json(indent=2) + "\n", encoding="utf-8")

    SVG_FILE.parent.mkdir(parents=True, exist_ok=True)
    SVG_FILE.write_text(street_svg(networks["drive"][1]), encoding="utf-8")
    print(manifest.model_dump_json(indent=2))
    closed_roads = [note for mode, graph in raw.items() for note in closed_road_notes(graph, mode)]
    for note in review_notes(features, facilities, reviewed) + closed_roads:
        print("Please review.", note)


if __name__ == "__main__":
    main()
