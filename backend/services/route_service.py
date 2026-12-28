"""Compares up to three routes between two points and explains how they differ.

A route is chosen by its length, by mapped walkways and by facilities nearby, or for "lower exposure"
by the lowest measured historical collision-record density among the routes actually offered. The
comparison shows historical collision frequency and severity, mapped pedestrian infrastructure,
lighting where it is recorded, verified and unverified community reports, nearby support facilities,
distance and travel time. The saved Random Forest, K-Means and Isolation Forest outputs of the UK
STATS19 road-collision study are shown as supporting road-safety context only. No composite risk or
safety score is computed, no model is presented as predicting harassment or personal safety, and
missing records are never treated as evidence of lower risk. No text here may say that a route is safe.
"""

from collections import Counter
from collections.abc import Callable, Container, Hashable, Iterator, Sequence
from functools import cached_property, lru_cache
from heapq import heappop, heappush
from itertools import chain, combinations, count, groupby
from math import cos, floor, inf, radians
from pathlib import Path
from threading import Lock
from typing import Any, NamedTuple

import networkx as nx
import numpy as np
import shapely
from shapely.ops import substring

from backend.api.errors import ApiError
from backend.api.geo_deps import get_facility_service
from backend.database.recent_routes import Preference
from backend.geo.area import CELL_DEGREES, LEEDS_BBOX, cell_key, in_leeds
from backend.geo.store import Facility, FacilityType, GeoStore, Mode
from backend.schemas.common import Evidence, Indicator, Point, UnavailablePreference, evidence_level
from backend.schemas.facilities import FacilityOut
from backend.schemas.reports import PublicReport
from backend.schemas.routes import RouteCompareRequest, RouteCompareResponse, RouteOption, RouteSegment
from backend.services.safety_service import whole_percent

REPO_ROOT = Path(__file__).resolve().parents[2]

DISCLAIMER = "This comparison uses mapped data that is incomplete. It is not a guarantee of safety."

# Metres in one degree of longitude and of latitude. Leeds is small enough to treat as flat:
# distances are wrong by less than 0.1%.
METRES_PER_DEGREE = np.array([111_195 * cos(radians(53.8)), 111_195])

MAX_METRES_TO_ROAD = 500
FAR_FROM_ROAD_METRES = 50  # from here on the text tells how far the road is
SAME_PLACE_METRES = 10

WALKING_KPH = 4.5
WALKWAY_CREDIT = {"yes": 1.0, "unknown": 0.5, "no": 0.0}
# How much longer a metre without any infrastructure feels, for the preferences that we can offer.
EXTRA_COST: dict[Preference, float] = {"shortest": 0.0, "infrastructure": 1.0, "balanced": 0.5}

# Two lines look like one on the map when nearly all of the longer one is this close to the other.
# The distance grows with the length. Measured on the real map: on trips under 500 m, 15 m joins the
# two sides of most wide roads, and 35 m also joins lanes that are really apart.
NEARLY_ALL = 0.9
CLOSE_SHARE_OF_LENGTH = 0.03
CLOSE_METRES = (15, 35)  # at least and at most

MAX_TIMES_LONGER = 1.5
USED_STREET_COST = 1.5  # makes the search look for other streets
TRIES_FOR_ANOTHER_ROUTE = 2

# Options are compared in words only when they differ by this much.
NOTABLE_DIFFERENCE = 0.1
NOTABLE_METRES = 100
NOTABLE_EXPOSURE_PER_KM = 5.0
COLLISION_CORRIDOR_METRES = 50

FACILITY_WORDS: dict[FacilityType, tuple[str, str]] = {
    "hospital": ("hospital", "hospitals"),
    "clinic": ("clinic", "clinics"),
    "police": ("police station", "police stations"),
    "transport": ("transport stop", "transport stops"),
}
NEAR_ROUTE_METRES = 150
MAX_FACILITIES_LISTED = 20

MAIN_ROADS = {"motorway", "trunk", "primary", "secondary"}
LARGE_SHARE = 0.25
LEAST_MAIN_ROAD_METRES = 10  # a shorter piece is only a corner, and `in_words` would make 10 m of it
# What the map says about the walkway of a main road. A road that is not known must never read like one without.
MAIN_ROAD_WORDS = {
    "no": "marked as having no walkway",
    "unknown": "where the map does not say if there is a walkway",
}

PREFERENCE_WORDS: dict[Preference, str] = {
    "shortest": "shortest",
    "lower_exposure": "lower exposure",
    "infrastructure": "infrastructure",
    "balanced": "balanced",
}
NO_EXPOSURE_DATA = "Historical collision records are unavailable for this area, so this route preference cannot be compared."
INFRASTRUCTURE_TOO_LONG: dict[Mode, str] = {
    "walk": "The route with more mapped walkways is more than 1.5 times longer.",
    "drive": "The route that passes more hospitals, clinics, police stations and transport stops is more than "
    "1.5 times longer.",
}


# The road network


class Piece(NamedTuple):
    """A part of one road, from one share of its length to another. The whole road is 0 to 1."""

    road: int
    begin: float
    end: float


class Stop(NamedTuple):
    """The place on a road that is nearest to a point the user chose."""

    road: int
    share: float  # where on the road, as a share of its length
    metres_away: float


def cost_factor(tags: dict[str, Any], preference: Preference, mode: Mode) -> float:
    """What one metre of a road counts for. Reports and lighting must never be part of this."""
    infrastructure = float(tags["near_facility"])
    if mode == "walk":
        infrastructure = 0.7 * WALKWAY_CREDIT[tags["walkway"]] + 0.3 * infrastructure
    return 1 + EXTRA_COST[preference] * (1 - infrastructure)


class RoadNetwork:
    """The roads for one mode, prepared for searches. Nothing changes it, so all requests can share it.

    A road is one direction of a street between two junctions, known by its number.
    """

    def __init__(self, graph: nx.MultiDiGraph, mode: Mode):
        edges = list(graph.edges(data=True))
        lines = np.array([tags["geometry"] for _, _, tags in edges], dtype=object)
        self.ends: list[tuple[Hashable, Hashable]] = [(tail, head) for tail, head, _ in edges]
        self.tags: list[dict[str, Any]] = [tags for _, _, tags in edges]
        self.lengths: list[float] = [tags["length"] for tags in self.tags]
        self.lines = shapely.transform(lines, lambda degrees: degrees * METRES_PER_DEGREE)
        self.costs: dict[Preference, list[float]] = {
            preference: [tags["length"] * cost_factor(tags, preference, mode) for tags in self.tags]
            for preference in EXTRA_COST
        }

        # The same street in the other direction, or None for a one-way street.
        numbers = {(*ends, line): road for road, (ends, line) in enumerate(zip(self.ends, shapely.to_wkb(lines)))}
        self.back: list[int | None] = [
            numbers.get((head, tail, line))
            for (tail, head), line in zip(self.ends, shapely.to_wkb(shapely.reverse(lines)))
        ]

        self._leaving: dict[Hashable, list[tuple[Hashable, Piece]]] = {}
        for road, (tail, head) in enumerate(self.ends):
            self._leaving.setdefault(tail, []).append((head, Piece(road, 0, 1)))
        self._tree = shapely.STRtree(self.lines)

    def nearest(self, p: Point) -> Stop | None:
        """The nearest place on any road, or None when it is too far away."""
        spot = shapely.Point(np.array([p.lon, p.lat]) * METRES_PER_DEGREE)
        roads, metres_away = self._tree.query_nearest(spot, max_distance=MAX_METRES_TO_ROAD, return_distance=True)
        if not len(roads):
            return None
        road = self.street(int(roads.min()))
        # Rounded, so that the end of a road is exactly 0 or 1.
        share = round(self.lines[road].project(spot, normalized=True), 9)
        return Stop(road, share, float(metres_away[0]))

    def street(self, road: int) -> int:
        """One number for both directions of a street."""
        back = self.back[road]
        return road if back is None else min(road, back)

    def shape(self, piece: Piece) -> np.ndarray:
        """The corners of the piece in metres, in the direction of travel."""
        line = self.lines[piece.road]
        if (piece.begin, piece.end) != (0, 1):
            line = substring(line, piece.begin, piece.end, normalized=True)
        return shapely.get_coordinates(line)

    def find(self, start: Stop, end: Stop, costs: Sequence[float]) -> list[Piece] | None:
        """The way with the lowest cost, by Dijkstra's method, or None when there is no way.

        Written here because the stops lie between junctions. NetworkX would need them in the graph,
        and all requests share that.
        """
        links: dict[Hashable, list[tuple[Hashable, Piece]]] = {"start": [*self._from_stop(start)]}
        for junction, piece in self._to_stop(end):
            links.setdefault(junction, []).append(("end", piece))
        links["start"] += [("end", piece) for piece in self._between(start, end)]

        lowest: dict[Hashable, float] = {"start": 0.0}
        reached_by: dict[Hashable, tuple[Hashable, Piece]] = {}
        order = count()  # decides between equal costs
        queue: list[tuple[float, int, Hashable]] = [(0.0, next(order), "start")]
        while queue:
            cost, _, place = heappop(queue)
            if place == "end":
                break
            if cost > lowest[place]:
                continue  # a cheaper way here came first
            for after, piece in chain(self._leaving.get(place, ()), links.get(place, ())):
                total = cost + costs[piece.road] * (piece.end - piece.begin)
                if total < lowest.get(after, inf):
                    lowest[after] = total
                    reached_by[after] = place, piece
                    heappush(queue, (total, next(order), after))
        else:
            return None

        pieces = []
        while place != "start":
            place, piece = reached_by[place]
            if piece.end > piece.begin:
                pieces.append(piece)
        return pieces[::-1]

    # A stop that is exactly on a junction can also use the other streets there. Without that, the
    # one-way street it was found on would decide.

    def _from_stop(self, stop: Stop) -> Iterator[tuple[Hashable, Piece]]:
        (tail, head), back = self.ends[stop.road], self.back[stop.road]
        yield head, Piece(stop.road, stop.share, 1)
        if back is not None:
            yield tail, Piece(back, 1 - stop.share, 1)
        elif stop.share == 0:
            yield tail, Piece(stop.road, 0, 0)

    def _to_stop(self, stop: Stop) -> Iterator[tuple[Hashable, Piece]]:
        (tail, head), back = self.ends[stop.road], self.back[stop.road]
        yield tail, Piece(stop.road, 0, stop.share)
        if back is not None:
            yield head, Piece(back, 0, 1 - stop.share)
        elif stop.share == 1:
            yield head, Piece(stop.road, 1, 1)

    def _between(self, start: Stop, end: Stop) -> Iterator[Piece]:
        """The way along one street, when both stops are on it."""
        if start.road != end.road:
            return
        back = self.back[start.road]
        if start.share <= end.share:
            yield Piece(start.road, start.share, end.share)
        elif back is not None:
            yield Piece(back, 1 - start.share, 1 - end.share)


_building = Lock()


@lru_cache(maxsize=4)  # the two modes, with room for the small maps in tests
def _build_network(graph: nx.MultiDiGraph, mode: Mode) -> RoadNetwork:
    return RoadNetwork(graph, mode)


def road_network(store: GeoStore, mode: Mode) -> RoadNetwork:
    # Without the lock, visitors who arrive together would each build their own.
    with _building:
        return _build_network(store.graph(mode), mode)


def prepare_networks(store: GeoStore) -> None:
    """Builds both networks before the first visitor needs them."""
    for mode in store.graphs:
        road_network(store, mode)


class CollisionEvidence(NamedTuple):
    """Measured historical road-collision evidence inside one route corridor; no population risk implied."""

    count: int
    per_km: float
    serious: int
    anomalies: int
    hotspots: int


@lru_cache(maxsize=2)
def _leeds_collision_evidence(
    path: str, modified: int
) -> tuple[shapely.STRtree, np.ndarray, np.ndarray, np.ndarray]:
    """A spatial index of actual Leeds STATS19 collision points with their severity and model context.

    Loaded once per artifact version. The K-Means clusters and Isolation Forest flags are the saved
    descriptive outputs of the UK road-collision study, not predictions about harassment or safety.
    """
    del modified
    import pandas as pd

    table = pd.read_parquet(
        path,
        columns=[
            "latitude", "longitude", "local_authority_ons_district",
            "collision_severity", "is_anomaly", "hotspot_cluster",
        ],
    )
    local = table[table["local_authority_ons_district"] == "E08000035"].dropna(subset=["latitude", "longitude"])
    xy = local[["longitude", "latitude"]].to_numpy() * METRES_PER_DEGREE
    return (
        shapely.STRtree(shapely.points(xy)),
        local["collision_severity"].fillna(3).to_numpy(),
        local["is_anomaly"].fillna(False).to_numpy(dtype=bool),
        local["hotspot_cluster"].notna().to_numpy(),
    )


def collision_evidence(route: "Route") -> CollisionEvidence | None:
    """Historical collision frequency, severity and saved study context within a 50 m route corridor.

    Returns None when the data are missing or the route lies outside the Leeds area that those data cover,
    so that an unmeasured zero is never read as proof of lower risk.
    """
    path = REPO_ROOT / "data" / "processed" / "collision_explorer.parquet"
    try:
        tree, severity, anomalies, clusters = _leeds_collision_evidence(str(path), path.stat().st_mtime_ns)
    except (OSError, ValueError, KeyError):
        return None
    left, bottom, right, top = LEEDS_BBOX
    leeds_area = shapely.box(
        left * METRES_PER_DEGREE[0], bottom * METRES_PER_DEGREE[1],
        right * METRES_PER_DEGREE[0], top * METRES_PER_DEGREE[1],
    )
    corridor = route.line.buffer(COLLISION_CORRIDOR_METRES)
    if not corridor.intersects(leeds_area):
        return None
    near = tree.query(corridor)
    count = len(near)
    return CollisionEvidence(
        count=count,
        per_km=count / (route.length / 1000),
        serious=int(np.sum(severity[near] <= 2)),
        anomalies=int(np.sum(anomalies[near])),
        hotspots=int(np.sum(clusters[near])),
    )


def collision_exposure(route: "Route") -> tuple[int, float] | None:
    """Historic collisions within a 50 m route corridor, per route kilometre; no population risk implied."""
    evidence = collision_evidence(route)
    return None if evidence is None else (evidence.count, evidence.per_km)


# Routes


def is_main_road(tags: dict[str, Any]) -> bool:
    return tags["highway"].removesuffix("_link") in MAIN_ROADS


class Route:
    """A way through the network, and the preferences that lead to it."""

    def __init__(
        self, network: RoadNetwork, pieces: list[Piece], store: GeoStore, preferences: Sequence[Preference] = ()
    ):
        self.network = network
        self.pieces = pieces
        self.store = store
        self.preferences = list(preferences)
        self.lengths = [network.lengths[piece.road] * (piece.end - piece.begin) for piece in pieces]
        self.length = sum(self.lengths)

    def share(self, tag: str, *values: str) -> float:
        """The share of the length, 0 to 1, where the tag has one of these values."""
        return self.share_where(lambda tags: tags[tag] in values)

    def share_where(self, fits: Callable[[dict[str, Any]], bool]) -> float:
        """The share of the length, 0 to 1, on roads with fitting tags."""
        tags = self.network.tags
        return sum(length for piece, length in zip(self.pieces, self.lengths) if fits(tags[piece.road])) / self.length

    def is_unclear(self, tag: str) -> bool:
        """No street has a "yes", and most are not known. Next to that, a 0 would read as a fact."""
        return not self.share(tag, "yes") and self.share(tag, "unknown") > 0.5

    def percentages(self, tag: str) -> dict[str, str]:
        """The shares with yes, no and unknown in words that add up to 100%, and those with yes or no together.

        What is known is rounded down like the coverage badge, and what is unknown takes the rest.
        """
        yes, no, unknown = (self.share(tag, value) for value in ("yes", "no", "unknown"))
        known = self.share(tag, "yes", "no")
        known_points = whole_percent(known)
        yes_points, no_points = whole_percents([yes, no], known_points)
        return {
            "yes": percent(yes, yes_points),
            "no": percent(no, no_points),
            "unknown": percent(unknown, 100 - known_points),
            "known": percent(known, known_points),
        }

    @cached_property
    def main_road_share(self) -> float:
        """The share of the length along main roads without a mapped walkway."""
        return self.share_where(lambda tags: is_main_road(tags) and tags["walkway"] != "yes")

    def main_road_metres(self, walkway: str) -> float:
        """The length along main roads where the map says this about a walkway."""
        return self.length * self.share_where(lambda tags: is_main_road(tags) and tags["walkway"] == walkway)

    def seconds(self, mode: Mode) -> float:
        if mode == "walk":
            return self.length / WALKING_KPH * 3.6
        speeds = (self.network.tags[piece.road]["speed_kph"] for piece in self.pieces)
        return sum(length / kph * 3.6 for length, kph in zip(self.lengths, speeds))

    @cached_property
    def line(self) -> shapely.LineString:
        """The whole way in metres."""
        return shapely.LineString(np.concatenate([self.network.shape(piece) for piece in self.pieces]))

    @cached_property
    def facilities(self) -> list[tuple[float, Facility]]:
        """Hospitals, clinics, police and transport by the route, in its order, with their distance from it."""
        helpful = [facility for facility in self.store.facilities if facility.type in FACILITY_WORDS]
        spots = shapely.points(np.array([(f.lon, f.lat) for f in helpful]).reshape(-1, 2) * METRES_PER_DEGREE)
        distances = shapely.distance(self.line, spots)
        places = shapely.line_locate_point(self.line, spots)
        near = sorted(
            (place, facility.id, distance, facility)
            for place, distance, facility in zip(places.tolist(), distances.tolist(), helpful)
            if distance <= NEAR_ROUTE_METRES
        )
        return [(distance, facility) for _, _, distance, facility in near]

    def segments(self) -> list[RouteSegment]:
        """The way in parts. Neighbouring roads with the same details become one part."""
        details = ("name", "highway", "walkway", "lit")
        steps = []
        for piece, length in zip(self.pieces, self.lengths):
            corners = (self.network.shape(piece) / METRES_PER_DEGREE).round(6).tolist()
            line = [corner for corner, _ in groupby(corners)]
            if len(line) > 1:  # a shorter one is only a point, and its neighbours meet there
                tags = self.network.tags[piece.road]
                steps.append((tuple(tags[detail] for detail in details), length, line))

        segments = []
        for values, group in groupby(steps, lambda step: step[0]):
            _, lengths, lines = zip(*group)
            corners = [corner for corner, _ in groupby(chain(*lines))]  # two roads share the corner where they meet
            segments.append(
                RouteSegment(
                    **dict(zip(details, values)),
                    length_m=round(sum(lengths), 1),
                    geometry=[Point(lat=lat, lon=lon) for lon, lat in corners],
                )
            )
        return segments


def look_alike(one: Route, other: Route) -> bool:
    """True when the two are so close to each other, nearly all the way, that they look like one on the map."""
    if one.pieces == other.pieces:
        return True
    longer, shorter = (one.line, other.line) if one.length >= other.length else (other.line, one.line)
    least, most = CLOSE_METRES
    close = min(most, max(least, CLOSE_SHARE_OF_LENGTH * longer.length))
    return longer.intersection(shorter.buffer(close)).length > NEARLY_ALL * longer.length


def are_one_option(one: Route, other: Route, mode: Mode) -> bool:
    """True when two routes look alike and we also know nothing that tells them apart."""
    if mode == "walk" and abs(one.main_road_share - other.main_road_share) >= NOTABLE_DIFFERENCE:
        return False
    return not make_reasons("A", {"A": one, "B": other}, mode) and look_alike(one, other)


def find_routes(
    network: RoadNetwork, start: Stop, end: Stop, asked: Preference, mode: Mode, store: GeoStore
) -> tuple[list[Route], bool]:
    """One to three routes that differ, the recommended one first and the others by length.

    The second value tells whether the infrastructure route was left out for its length.
    """

    def search(costs: Sequence[float], *preferences: Preference) -> Route:
        pieces = network.find(start, end, costs)
        if pieces is None:
            raise ApiError(
                422, "no_route", "Our map shows no way between these two places. Please try a place close by."
            )
        return Route(network, pieces, store, preferences)

    found = {preference: search(network.costs[preference], preference) for preference in EXTRA_COST}
    longest = MAX_TIMES_LONGER * found["shortest"].length
    too_long = found["infrastructure"].length > longest
    if too_long:
        del found["infrastructure"]  # `balanced` can never be this long, by its cost

    candidates = [found.get(asked, found["balanced"])]
    for route in found.values():
        if route is candidates[0]:
            continue
        # The first one stays, so an option is never a stand-in for the route that was asked for.
        same = next((other for other in candidates if are_one_option(other, route, mode)), None)
        if same:
            same.preferences += route.preferences
        else:
            candidates.append(route)

    # Look for another way that avoids the streets of all routes so far. On a wide road the first try
    # often finds only the other side of it, so that one is avoided next.
    costs, avoid = list(network.costs["balanced"]), list(found.values())
    for _ in range(TRIES_FOR_ANOTHER_ROUTE if len(candidates) == 1 else 0):
        for street in {network.street(piece.road) for route in avoid for piece in route.pieces}:
            for road in {street, network.back[street]} - {None}:
                costs[road] *= USED_STREET_COST
        other = search(costs)
        if other.length > longest:
            break
        if not are_one_option(other, candidates[0], mode):
            candidates.append(other)
            break
        avoid = [other]

    recommended = candidates[0]
    if asked == "lower_exposure":
        measured = [(route, collision_exposure(route)) for route in candidates]
        available = [(route, result) for route, result in measured if result is not None]
        if available:
            recommended, _ = min(available, key=lambda item: (item[1][1], item[0].length))
            recommended.preferences.append("lower_exposure")

    rest = sorted((route for route in candidates if route is not recommended), key=lambda route: route.length)
    return [recommended, *rest], too_long


# Words


def in_words(metres: float) -> str:
    if not metres:
        return "0 m"
    return f"{metres / 1000:.1f} km" if metres >= 995 else f"{max(10, round(metres, -1)):.0f} m"


def whole_percents(shares: list[float], total: int) -> list[int]:
    """Shares as whole percentages that are `total` together, or more when a little, which counts as 1, is added."""
    points = [max(1, whole_percent(share)) if share else 0 for share in shares]
    # Rounding down leaves some of the total. They go to the shares that lost most.
    lost_most = sorted(range(len(shares)), key=lambda n: points[n] - 100 * shares[n])
    for n in lost_most[: max(0, total - sum(points))]:
        points[n] += 1
    return points


def percent(share: float, points: int) -> str:
    """Never "0%" for a little, or "100%" for not quite all."""
    if 0 < share < 0.01:
        return "less than 1%"
    if 0.99 < share < 1:
        return "more than 99%"
    return f"{points}%"


def percent_value(share: float) -> float:
    """The number for a card, with one decimal. Rounded down like the coverage badge, but a little is never 0."""
    return 100 * share if share in (0, 1) else max(0.1, floor(1000 * share + 1e-9) / 10)


def capitalised(text: str) -> str:
    return text[0].upper() + text[1:]


def shares_in_words(route: Route, tag: str, marked_yes: str, marked_no: str) -> str:
    """Like "40% of this route is marked as lit. 10% is marked as not lit. For 50% the map does not say.\""""
    words = route.percentages(tag)
    lines = [f"{words['yes']} of this route {marked_yes}."]
    if route.share(tag, "no"):
        lines.append(f"{words['no']} {marked_no}.")
    if route.share(tag, "unknown"):
        lines.append(f"For {words['unknown']} the map does not say.")
    return " ".join(map(capitalised, lines))


def unclear_in_words(route: Route, tag: str, marked_no: str) -> str:
    """Like "The map does not say for 99% of this route. 1% is marked as not lit.\""""
    words = route.percentages(tag)
    return f"The map does not say for {words['unknown']} of this route. {capitalised(words['no'])} {marked_no}."


def joined(words: list[str]) -> str:
    return " and ".join(filter(None, [", ".join(words[:-1]), words[-1]]))


# What an option shows


def facilities_to_list(near: list[tuple[float, Facility]], store: GeoStore) -> list[FacilityOut]:
    """At most 20 of them. When there are more, transport stops and the ones further away are left out."""
    by_need = sorted(near, key=lambda entry: (entry[1].type == "transport", entry[0]))
    listed = {facility.id for _, facility in by_need[:MAX_FACILITIES_LISTED]}
    service = get_facility_service(store)
    return [
        service.facility(facility.id).model_copy(update={"distance_m": round(distance)})
        for distance, facility in near
        if facility.id in listed
    ]


def count_reports(route: Route, reports: list[PublicReport], verified_only: bool = False) -> int:
    """The public reports in the cells that the route crosses, optionally only those verified by a moderator."""
    chosen = [report for report in reports if not verified_only or report.verification == "verified"]
    total = 0
    for (row, column), number in Counter(cell_key(report.cell) for report in chosen).items():
        corners = np.array([[column, row], [column + 1, row + 1]]) * CELL_DEGREES * METRES_PER_DEGREE
        if route.line.distance(shapely.box(*corners.ravel())) < 1e-6:
            total += number
    return total


def make_indicators(
    route: Route, reports: list[PublicReport], evidence: CollisionEvidence | None = None
) -> list[Indicator]:
    def from_the_map(coverage: float | None, note: str) -> Evidence:
        return Evidence(
            source="OpenStreetMap", collected_on=route.store.manifest.osm_timestamp.date(), coverage=coverage,
            level=evidence_level(coverage), note=note,
        )

    tags_note = (
        "Volunteers make this map. Most streets in Leeds have no such details yet, and some details may be old. "
        "We have not checked them on the street."
    )

    report_count = count_reports(route, reports)
    verified_count = count_reports(route, reports, verified_only=True)
    reports_indicator = Indicator(
        key="reports",
        label="Community reports",
        available=report_count > 0,
        value=report_count or None,
        unit="report" if report_count == 1 else "reports",
        plain=(
            f"The areas that this route passes through have {report_count} public "
            f"{'report' if report_count == 1 else 'reports'} "
            f"({verified_count} verified against a second source, {report_count - verified_count} unverified)."
            if report_count
            else "No local reports here. That does not mean lower risk."
        ),
        why=(
            "We count the public reports in each square of the map that this route crosses, and say how many "
            "moderators verified against a second source. A square is about a street block or two wide, so a "
            "report can also be about a street next to your route. Unverified reports are shown as reports, not "
            "as confirmed facts. Reports do not change which routes you see."
        ),
        evidence=Evidence(
            source="SheRoute community reports", collected_on=None, coverage=None, level=evidence_level(None),
            note=(
                "People choose what they report, and a moderator reads every report first. Most things that happen "
                "are never reported. Reports about harassment or worrying conditions appear only when there are "
                "several in the same area."
            ),
        ),
    )

    lit_known = route.share("lit", "yes", "no")
    lighting_unclear = route.is_unclear("lit")
    if not lit_known:
        about_lighting = "The map does not say if there is street lighting on this route."
    elif lighting_unclear:
        about_lighting = unclear_in_words(route, "lit", "is marked as not lit")
    else:
        about_lighting = shares_in_words(route, "lit", "is marked as lit", "is marked as not lit")
    lighting = Indicator(
        key="lighting",
        label="Street lighting",
        available=not lighting_unclear,
        value=None if lighting_unclear else percent_value(route.share("lit", "yes")),
        unit="%",
        plain=about_lighting,
        why=(
            "Almost no street in Leeds has lighting details on the map, so we cannot compare routes by light. "
            "Not mapped does not mean dark, and it does not mean lit."
        ),
        evidence=from_the_map(lit_known, tags_note),
    )

    walkway_known = route.share("walkway", "yes", "no")
    walkway_unclear = route.is_unclear("walkway")
    if not walkway_known:
        about_walkways = "The map does not say if the streets on this route have a walkway."
    elif walkway_unclear:
        about_walkways = unclear_in_words(route, "walkway", "is marked as having no walkway")
    else:
        about_walkways = shares_in_words(route, "walkway", "has a mapped walkway", "is marked as having none")
    pedestrian = Indicator(
        key="pedestrian",
        label="Mapped walkways",
        available=not walkway_unclear,
        value=None if walkway_unclear else percent_value(route.share("walkway", "yes")),
        unit="%",
        plain=about_walkways,
        why=(
            "Sidewalks, crossings and streets for people on foot count as walkways. "
            "Not mapped does not mean that there is no walkway."
        ),
        evidence=from_the_map(walkway_known, tags_note),
    )

    near = route.facilities
    by_type = Counter(facility.type for _, facility in near)
    listed = [f"{by_type[type]} {words[by_type[type] > 1]}" for type, words in FACILITY_WORDS.items() if by_type[type]]
    facilities = Indicator(
        key="facilities",
        label="Facilities by the route",
        available=True,
        value=len(near),
        unit="place" if len(near) == 1 else "places",
        plain=(
            f"The map shows {joined(listed)} within {NEAR_ROUTE_METRES} m of this route."
            + (f" The list has {MAX_FACILITIES_LISTED} of them." if len(near) > MAX_FACILITIES_LISTED else "")
            if near
            else f"The map shows no hospital, clinic, police station or transport stop within {NEAR_ROUTE_METRES} m of "
            "this route. There may be some that are not on the map."
        ),
        why=(
            "These are places where you could stop or ask for help on the way. We measure in a straight line from the "
            f"route, and we do not know which places are open. The list has at most {MAX_FACILITIES_LISTED} places, "
            "and hospitals, clinics and police stations go before transport stops."
        ),
        evidence=from_the_map(
            None, "We do not know how complete the map is, so other places may be missing and details may be old."
        ),
    )

    known = (walkway_known + lit_known) / 2
    coverage = Indicator(
        key="coverage",
        label="Map details on this route",
        available=True,
        value=percent_value(known),
        unit="%",
        plain=(
            f"The map has walkway details for {route.percentages('walkway')['known']} of this route and lighting "
            f"details for {route.percentages('lit')['known']}."
        ),
        why=(
            "The number is the average of the two. A low number means that this comparison knows little about "
            "the streets on the route."
        ),
        evidence=from_the_map(known, tags_note),
    )
    historical = evidence if evidence is not None else collision_evidence(route)
    exposure = Indicator(
        key="historical_collision_exposure",
        label="Historical collision records near this route",
        available=historical is not None,
        value=round(historical.per_km, 2) if historical is not None else None,
        unit="records per route km",
        plain=(
            f"{historical.count} police-recorded injury collisions were within {COLLISION_CORRIDOR_METRES} m of this "
            f"route in the 2021–2025 Leeds dataset ({historical.per_km:.2f} records per route kilometre), including "
            f"{historical.serious} fatal or serious collisions. Within this corridor, {historical.hotspots} records "
            f"fall in a K-Means hotspot cluster and {historical.anomalies} were flagged by Isolation Forest as "
            "unusual in the historical records."
            if historical is not None
            else "STATS19 route-corridor data are unavailable for this comparison. Missing records are not treated "
            "as evidence of lower risk."
        ),
            why=(
                "This is a count of past recorded road collisions near the route, divided by route length, with the "
                "number of fatal or serious ones. K-Means clusters and Isolation Forest flags are saved descriptive "
                "outputs of the UK STATS19 road-collision study: they group or single out unusual historical records, "
                "not risk classifications. None of these are adjusted for traffic or pedestrian volumes, none describe "
                "harassment, and none predict future collisions or personal safety."
            ),
        evidence=Evidence(
            source="UK STATS19 collision records, 2021–2025", collected_on=None, coverage=None,
            level=evidence_level(None),
            note=(
                "Police-recorded injury collisions are incomplete evidence and the route corridor is a simple "
                "spatial filter. K-Means and Isolation Forest outputs of the same road-collision study are "
                "supporting context only, not risk classifications."
            ),
        ),
    )
    return [reports_indicator, lighting, pedestrian, facilities, coverage, exposure]


def differ(a: float, b: float, at_least: float = 0) -> bool:
    """True when the larger value is at least 10% above the smaller one."""
    return a != b and abs(a - b) >= max(at_least, NOTABLE_DIFFERENCE * min(a, b))


def make_reasons(
    this: str,
    routes: dict[str, Route],
    mode: Mode,
    evidence: dict[str, CollisionEvidence | None] | None = None,
) -> list[str]:
    """How this option differs from the others, in numbers. Small differences are left out."""
    route, others = routes[this], {id: other for id, other in routes.items() if id != this}
    lines = []
    if longer_or_shorter := [
        f"Option {id} is {in_words(other.length)}."
        for id, other in others.items()
        if differ(route.length, other.length, NOTABLE_METRES)
    ]:
        lines.append(" ".join([f"This route is {in_words(route.length)} long.", *longer_or_shorter]))

    if mode == "walk":  # walkways are no part of the choice for driving
        lines += walkway_reasons(route, {f"option {id}": other for id, other in others.items()})

    if more_or_fewer := [
        f"{len(other.facilities)} on option {id}"
        for id, other in others.items()
        if differ(len(route.facilities), len(other.facilities))
    ]:
        lines.append(
            f"Hospitals, clinics, police stations and transport stops on the map within {NEAR_ROUTE_METRES} m: "
            f"{joined([f'{len(route.facilities)} on this route', *more_or_fewer])}."
        )

    if evidence and (mine := evidence[this]) is not None:
        compared = [
            f"{measured.per_km:.1f} on option {id} ({measured.serious} serious or fatal)"
            for id in others
            if (measured := evidence.get(id)) is not None
            and differ(mine.per_km, measured.per_km, NOTABLE_EXPOSURE_PER_KM)
        ]
        if compared:
            lines.append(
                f"Historical collision records within {COLLISION_CORRIDOR_METRES} m: "
                f"{mine.per_km:.1f} per km on this route ({mine.serious} serious or fatal) and "
                f"{joined(compared)}. These counts are not a personal safety score."
            )
    return lines


def walkway_reasons(this: Route, others: dict[str, Route]) -> list[str]:
    """Compares what the map says about walkways. A walkway that is not known counts neither as mapped nor as none."""

    def differing(share: Callable[[Route], float]) -> dict[str, Route]:
        return {name: other for name, other in others.items() if abs(share(other) - share(this)) >= NOTABLE_DIFFERENCE}

    def by_main_road(value: str) -> dict[str, Route]:
        return {
            name: other
            for name, other in differing(lambda route: route.main_road_metres(value) / route.length).items()
            if abs(other.main_road_metres(value) - this.main_road_metres(value)) >= NOTABLE_METRES
        }

    mapped = differing(lambda route: route.share("walkway", "yes"))
    main_roads_without = by_main_road("no")
    # The line about main roads is clearer, so the same roads are not told again as a share without a walkway.
    elsewhere = differing(
        lambda route: route.share_where(lambda tags: tags["walkway"] == "no" and not is_main_road(tags))
    )
    none = {
        name: other
        for name, other in differing(lambda route: route.share("walkway", "no")).items()
        if name not in main_roads_without or name in elsewhere
    }

    lines = []
    if mapped:
        mapped = {"this route": this} | mapped
        lines.append(f"A mapped walkway covers {walkway_shares('yes', mapped)}")
    if none:
        lines.append(f"Marked as having no walkway: {walkway_shares('no', {'this route': this} | none, told=mapped)}")
    main_roads_not_known = by_main_road("unknown")
    told_below = {"this route", *main_roads_not_known} if main_roads_not_known else set()
    if main_roads_without:
        metres = []
        for name, route in ({"this route": this} | main_roads_without).items():
            metres.append(f"{in_words(route.main_road_metres('no'))} of {name}")
            unknown = route.main_road_metres("unknown")
            if unknown >= LEAST_MAIN_ROAD_METRES and name not in told_below:
                metres[-1] += f" (not known for {in_words(unknown)})"  # else "0 m" would hide it
        lines.append(f"Main roads {MAIN_ROAD_WORDS['no']}: {joined(metres)}.")
    if main_roads_not_known:
        metres = [
            f"{in_words(route.main_road_metres('unknown'))} of {name}"
            for name, route in ({"this route": this} | main_roads_not_known).items()
        ]
        lines.append(f"Main roads {MAIN_ROAD_WORDS['unknown']}: {joined(metres)}.")
    return lines


def walkway_shares(value: str, routes: dict[str, Route], told: Container[str] = ()) -> str:
    """The share of each route with this value, and what is not known, unless a line before has told that."""
    known, unknown = [], []
    for name, route in routes.items():
        shares = route.percentages("walkway")
        if not route.share("walkway", "yes", "no"):
            unknown.append(name)
        elif name not in told and route.share("walkway", "unknown") >= NOTABLE_DIFFERENCE:
            known.append(f"{shares[value]} of {name} (not known for {shares['unknown']})")
        else:
            known.append(f"{shares[value]} of {name}")
    line = f"{joined(known)}."
    return f"{line} The map does not say for {joined(unknown)}." if unknown else line


def make_limitations(route: Route, start: Stop, end: Stop, mode: Mode) -> list[str]:
    lines = []
    for stop, verb in ((start, "starts"), (end, "ends")):
        if stop.metres_away > FAR_FROM_ROAD_METRES:
            lines.append(
                f"This route {verb} on the nearest road we know, about {in_words(stop.metres_away)} from the point "
                "you chose. The way between them is not part of the route."
            )
    for tag, detail in (("walkway", "a walkway"), ("lit", "street lighting")):
        if route.share(tag, "unknown"):
            unknown = route.percentages(tag)["unknown"]
            lines.append(f"For {unknown} of this route, the map does not say if there is {detail}.")

    if mode == "walk":
        if route.main_road_share >= LARGE_SHARE:
            for value, words in MAIN_ROAD_WORDS.items():
                if (metres := route.main_road_metres(value)) >= LEAST_MAIN_ROAD_METRES:
                    lines.append(f"{in_words(metres)} of this route goes along main roads {words}.")
        lines.append("The map does not show every place where you can cross a road. Please look for crossings.")
        lines.append(f"The time is for walking {WALKING_KPH} km in an hour without stops.")
    else:
        lines.append("Estimate without traffic.")
        lines.append("The route does not know about turns that are not allowed. Please follow the road signs.")
    lines.append("Some real roads are missing from the map data, so there may be other ways to go.")
    return lines


def about_the_recommendation(asked: Preference, is_available: bool) -> str:
    if is_available:
        return (
            f'Recommended means that this route matches the preference you chose, "{PREFERENCE_WORDS[asked]}". '
            "It says nothing about safety."
        )
    return (
        f'The preference you chose, "{PREFERENCE_WORDS[asked]}", is not available here, so this is the "balanced" '
        "route. Recommended says nothing about safety."
    )


# The comparison


def find_stop(network: RoadNetwork, p: Point, words: str) -> Stop:
    stop = network.nearest(p)
    if stop is None:
        raise ApiError(
            422, "no_road_nearby",
            f"Our map has no road within {MAX_METRES_TO_ROAD} m of {words}. Please choose a point closer to a road.",
        )
    return stop


def compare(req: RouteCompareRequest, store: GeoStore, reports: list[PublicReport]) -> RouteCompareResponse:
    """One to three routes with their differences. `reports` come from `public_reports()`."""
    chosen = [(req.origin, "your starting point"), (req.destination, "your destination")]
    for p, words in chosen:
        if not in_leeds(p):
            raise ApiError(
                422, "outside_area",
                f"SheRoute covers Leeds only, and {words} is outside it. Please choose a place inside the city.",
            )
    network = road_network(store, req.mode)
    start, end = (find_stop(network, p, words) for p, words in chosen)
    spots = [network.lines[stop.road].interpolate(stop.share, normalized=True) for stop in (start, end)]
    if spots[0].distance(spots[1]) < SAME_PLACE_METRES:
        raise ApiError(
            422, "same_place",
            "Your starting point and your destination are at the same place on the road. "
            "Please choose two places that are further apart.",
        )

    found, infrastructure_too_long = find_routes(network, start, end, req.preference, req.mode, store)
    routes = dict(zip("ABC", found))
    recommended = next(iter(routes.values()))
    evidence = {id: collision_evidence(route) for id, route in routes.items()}
    available = {id: result for id, result in evidence.items() if result is not None}
    unavailable = (
        [] if available else [UnavailablePreference(preference="lower_exposure", reason=NO_EXPOSURE_DATA)]
    )
    if infrastructure_too_long:
        unavailable.append(
            UnavailablePreference(preference="infrastructure", reason=INFRASTRUCTURE_TOO_LONG[req.mode])
        )
    neighbours: dict[str, list[str]] = {id: [] for id in routes}
    for one, other in combinations(routes, 2):
        if look_alike(routes[one], routes[other]):
            neighbours[one].append(other)
            neighbours[other].append(one)
    options = [
        RouteOption(
            id=id,
            matched_preferences=sorted(route.preferences, key=list(PREFERENCE_WORDS).index),
            distance_m=round(route.length, 1),
            duration_s=round(route.seconds(req.mode)),
            indicators=make_indicators(route, reports, evidence[id]),
            why=[
                *make_reasons(id, routes, req.mode, evidence),
                *(
                    [
                        "This option had the lowest measured historical collision-record density among the routes "
                        f"found ({available[id].per_km:.2f} records per km, {available[id].serious} serious or fatal)."
                    ]
                    if req.preference == "lower_exposure" and route is recommended and id in available
                    else []
                ),
                *(f"This route runs close to option {other} for most of the way." for other in neighbours[id]),
            ],
            limitations=make_limitations(route, start, end, req.mode),
            segments=route.segments(),
            facilities=facilities_to_list(route.facilities, store),
        )
        for id, route in routes.items()
    ]
    is_available = req.preference in options[0].matched_preferences
    options[0].limitations.insert(0, about_the_recommendation(req.preference, is_available))
    if len(options) == 1:
        options[0].limitations.append("We found no other route that is different enough and not much longer.")
    return RouteCompareResponse(
        options=options,
        recommended_id=options[0].id,
        unavailable_preferences=unavailable,
        disclaimer=DISCLAIMER,
    )
