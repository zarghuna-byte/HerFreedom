"""Compares up to three routes between two points and explains how they differ.

A route is chosen by its length, by mapped walkways and by facilities nearby. Community reports and
lighting are shown, but they never decide where a route goes, because there is too little data.
No text here may say that a route is safe.
"""

from collections import Counter
from collections.abc import Hashable, Iterator, Sequence
from datetime import datetime
from functools import cached_property, lru_cache
from heapq import heappop, heappush
from itertools import chain, count, groupby
from math import cos, inf, radians
from threading import Lock
from typing import Any, NamedTuple

import networkx as nx
import numpy as np
import shapely
from shapely.ops import substring
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend.api.errors import ApiError
from backend.api.geo_deps import get_facility_service
from backend.database.recent_routes import Preference, RecentRoute
from backend.database.users import User
from backend.geo.area import CELL_DEGREES, cell_key, in_peshawar
from backend.geo.store import Facility, FacilityType, GeoStore, Mode
from backend.schemas.accounts import Preferences
from backend.schemas.common import Evidence, Indicator, Point, UnavailablePreference, evidence_level
from backend.schemas.facilities import FacilityOut
from backend.schemas.reports import PublicReport
from backend.schemas.routes import (
    RecentRouteOut,
    RouteCompareRequest,
    RouteCompareResponse,
    RouteOption,
    RouteSegment,
)
from backend.services.auth_service import on_preference_change, register_erase, register_export

DISCLAIMER = "This comparison uses mapped data that is incomplete. It is not a guarantee of safety."

# Metres in one degree of longitude and of latitude. Peshawar is small enough to treat as flat:
# distances are wrong by less than 0.1%.
METRES_PER_DEGREE = np.array([111_195 * cos(radians(34)), 111_195])

MAX_METRES_TO_ROAD = 500
FAR_FROM_ROAD_METRES = 50  # from here on the text tells how far the road is
SAME_PLACE_METRES = 10

WALKING_KPH = 4.5
WALKWAY_CREDIT = {"yes": 1.0, "unknown": 0.5, "no": 0.0}
# How much longer a metre without any infrastructure feels, for the preferences that we can offer.
EXTRA_COST: dict[Preference, float] = {"shortest": 0.0, "infrastructure": 1.0, "balanced": 0.5}

SAME_ROUTE_SHARE = 0.9
MAX_TIMES_LONGER = 1.5
USED_STREET_COST = 1.5  # makes the search look for other streets

# Options are compared in words only when they differ by this much.
NOTABLE_DIFFERENCE = 0.1
NOTABLE_METRES = 100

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

PREFERENCE_WORDS: dict[Preference, str] = {
    "shortest": "shortest",
    "lower_exposure": "lower exposure",
    "infrastructure": "infrastructure",
    "balanced": "balanced",
}
NO_EXPOSURE_DATA = "SheRoute does not have enough incident records for Peshawar to compare routes this way."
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
        road, _ = self.one_direction(int(roads.min()))
        # Rounded, so that the end of a road is exactly 0 or 1.
        share = round(self.lines[road].project(spot, normalized=True), 9)
        return Stop(road, share, float(metres_away[0]))

    def one_direction(self, road: int) -> tuple[int, bool]:
        """One number for both directions of a street, and whether that is the other direction."""
        back = self.back[road]
        return (road, False) if back is None or road < back else (back, True)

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


# Routes


class Route:
    """A way through the network, and the preferences that lead to it."""

    def __init__(self, network: RoadNetwork, pieces: list[Piece], preferences: Sequence[Preference] = ()):
        self.network = network
        self.pieces = pieces
        self.preferences = list(preferences)
        self.lengths = [network.lengths[piece.road] * (piece.end - piece.begin) for piece in pieces]
        self.length = sum(self.lengths)
        # The parts that are used of each street, whatever the direction.
        self.used: dict[int, list[tuple[float, float]]] = {}
        for road, begin, end in pieces:
            street, turned = network.one_direction(road)
            self.used.setdefault(street, []).append((1 - end, 1 - begin) if turned else (begin, end))

    def is_like(self, other: "Route") -> bool:
        """True when the two share over 90% of the longer one."""
        shared = sum(
            max(0.0, min(end, other_end) - max(begin, other_begin)) * self.network.lengths[street]
            for street, parts in self.used.items()
            for begin, end in parts
            for other_begin, other_end in other.used.get(street, ())
        )
        return shared > SAME_ROUTE_SHARE * max(self.length, other.length)

    def share(self, tag: str, *values: str) -> float:
        """The share of the length, 0 to 1, where the tag has one of these values."""
        tags = self.network.tags
        part = sum(length for piece, length in zip(self.pieces, self.lengths) if tags[piece.road][tag] in values)
        return round(part / self.length, 4)

    def seconds(self, mode: Mode) -> float:
        if mode == "walk":
            return self.length / WALKING_KPH * 3.6
        speeds = (self.network.tags[piece.road]["speed_kph"] for piece in self.pieces)
        return sum(length / kph * 3.6 for length, kph in zip(self.lengths, speeds))

    @cached_property
    def line(self) -> shapely.LineString:
        """The whole way in metres."""
        return shapely.LineString(np.concatenate([self.network.shape(piece) for piece in self.pieces]))

    def segments(self) -> list[RouteSegment]:
        """The way in parts. Neighbouring roads with the same details become one part."""
        details = ("name", "highway", "walkway", "lit")

        def details_of(step: tuple[Piece, float]) -> tuple[str | None, ...]:
            tags = self.network.tags[step[0].road]
            return tuple(tags[detail] for detail in details)

        segments = []
        for values, group in groupby(zip(self.pieces, self.lengths), details_of):
            steps = list(group)
            corners = np.concatenate([self.network.shape(piece) for piece, _ in steps])
            degrees = (corners / METRES_PER_DEGREE).round(6).tolist()
            line = [corner for corner, _ in groupby(degrees)]  # two roads share the corner where they meet
            segments.append(
                RouteSegment(
                    **dict(zip(details, values)),
                    length_m=round(sum(length for _, length in steps), 1),
                    geometry=[Point(lat=lat, lon=lon) for lon, lat in line],
                )
            )
        return segments


def find_routes(
    network: RoadNetwork, start: Stop, end: Stop, asked: Preference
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
        return Route(network, pieces, preferences)

    found = {preference: search(network.costs[preference], preference) for preference in EXTRA_COST}
    longest = MAX_TIMES_LONGER * found["shortest"].length
    too_long = found["infrastructure"].length > longest
    if too_long:
        del found["infrastructure"]  # `balanced` can never be this long, by its cost

    recommended = found.get(asked, found["balanced"])
    routes = [recommended]
    for route in found.values():
        if route is recommended:
            continue
        # The first one stays, so an option is never a stand-in for the route that was asked for.
        same = next((other for other in routes if other.is_like(route)), None)
        if same:
            same.preferences += route.preferences
        else:
            routes.append(route)

    if len(routes) == 1:
        costs = list(network.costs["balanced"])
        for street in recommended.used:
            for road in {street, network.back[street]} - {None}:
                costs[road] *= USED_STREET_COST
        other = search(costs)
        if other.length <= longest and not other.is_like(recommended):
            routes.append(other)
    return [recommended, *sorted(routes[1:], key=lambda route: route.length)], too_long


# Words


def in_words(metres: float) -> str:
    return f"{metres / 1000:.1f} km" if metres >= 995 else f"{max(10, round(metres, -1)):.0f} m"


def percent(share: float) -> str:
    """Never "0%" for a little, or "100%" for not quite all."""
    if 0 < share < 0.01:
        return "less than 1%"
    if 0.99 < share < 1:
        return "more than 99%"
    return f"{share:.0%}"


def joined(words: list[str]) -> str:
    return " and ".join(filter(None, [", ".join(words[:-1]), words[-1]]))


# What an option shows


def facilities_near(route: Route, store: GeoStore) -> list[tuple[float, Facility]]:
    """Hospitals, clinics, police and transport by the route, in its order, with their distance from it."""
    helpful = [facility for facility in store.facilities if facility.type in FACILITY_WORDS]
    spots = shapely.points(np.array([(f.lon, f.lat) for f in helpful]).reshape(-1, 2) * METRES_PER_DEGREE)
    distances = shapely.distance(route.line, spots)
    places = shapely.line_locate_point(route.line, spots)
    near = sorted(
        (place, facility.id, distance, facility)
        for place, distance, facility in zip(places.tolist(), distances.tolist(), helpful)
        if distance <= NEAR_ROUTE_METRES
    )
    return [(distance, facility) for _, _, distance, facility in near]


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


def count_reports(route: Route, reports: list[PublicReport]) -> int:
    """The public reports in the cells that the route crosses."""
    total = 0
    for (row, column), number in Counter(cell_key(report.cell) for report in reports).items():
        corners = np.array([[column, row], [column + 1, row + 1]]) * CELL_DEGREES * METRES_PER_DEGREE
        if route.line.intersects(shapely.box(*corners.ravel())):
            total += number
    return total


def make_indicators(
    route: Route, near: list[tuple[float, Facility]], reports: list[PublicReport], store: GeoStore
) -> list[Indicator]:
    def from_the_map(coverage: float | None, note: str) -> Evidence:
        return Evidence(
            source="OpenStreetMap", collected_on=store.manifest.osm_timestamp.date(), coverage=coverage,
            level=evidence_level(coverage), note=note,
        )

    tags_note = (
        "Volunteers make this map. Most streets in Peshawar have no such details yet, and some details may be old. "
        "We have not checked them on the street."
    )

    report_count = count_reports(route, reports)
    reports_indicator = Indicator(
        key="reports",
        label="Community reports",
        available=report_count > 0,
        value=report_count or None,
        unit="report" if report_count == 1 else "reports",
        plain=(
            f"The areas that this route passes through have {report_count} public "
            f"{'report' if report_count == 1 else 'reports'}."
            if report_count
            else "No local reports here. That does not mean lower risk."
        ),
        why=(
            "We count the public reports in each square of the map that this route crosses. A square is about "
            "a street block or two wide, so a report can also be about a street next to your route. "
            "Reports do not change which routes you see."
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
    lit = route.share("lit", "yes") / lit_known if lit_known else None
    lighting = Indicator(
        key="lighting",
        label="Street lighting",
        available=lit is not None,
        value=None if lit is None else round(100 * lit, 1),
        unit="% of the mapped part",
        plain=(
            "The map does not say if there is street lighting on this route."
            if lit is None
            else f"The map has lighting details for {percent(lit_known)} of this route. "
            f"{percent(round(lit, 4))} of that part is marked as lit."
        ),
        why=(
            "Almost no street in Peshawar has lighting details on the map, so we cannot compare routes by light. "
            "Not mapped does not mean dark, and it does not mean lit."
        ),
        evidence=from_the_map(lit_known, tags_note),
    )

    walkway, no_walkway = route.share("walkway", "yes"), route.share("walkway", "no")
    walkway_known = route.share("walkway", "yes", "no")
    walkway_unknown = route.share("walkway", "unknown")
    pedestrian = Indicator(
        key="pedestrian",
        label="Mapped walkways",
        available=walkway_known > 0,
        value=round(100 * walkway, 1) if walkway_known else None,
        unit="%",
        plain=(
            f"{percent(walkway)} of this route has a mapped walkway."
            + (f" {percent(no_walkway)} is marked as having none." if no_walkway else "")
            + (f" For {percent(walkway_unknown)} the map does not say." if walkway_unknown else "")
            if walkway_known
            else "The map does not say if the streets on this route have a walkway."
        ),
        why=(
            "Sidewalks, crossings and streets for people on foot count as walkways. "
            "Not mapped does not mean that there is no walkway."
        ),
        evidence=from_the_map(walkway_known, tags_note),
    )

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

    known = round((walkway_known + lit_known) / 2, 4)
    coverage = Indicator(
        key="coverage",
        label="Map details on this route",
        available=True,
        value=round(100 * known, 1),
        unit="%",
        plain=(
            f"The map has walkway details for {percent(walkway_known)} of this route and lighting details for "
            f"{percent(lit_known)}."
        ),
        why=(
            "The number is the average of the two. A low number means that this comparison knows little about "
            "the streets on the route."
        ),
        evidence=from_the_map(known, tags_note),
    )
    return [reports_indicator, lighting, pedestrian, facilities, coverage]


def differ(a: float, b: float, at_least: float = 0) -> bool:
    """True when the larger value is at least 10% above the smaller one."""
    return a != b and abs(a - b) >= max(at_least, NOTABLE_DIFFERENCE * min(a, b))


def make_reasons(this: str, routes: dict[str, Route], facility_counts: dict[str, int], mode: Mode) -> list[str]:
    """How this option differs from the others, in numbers. Small differences are left out."""
    route, others = routes[this], [(id, other) for id, other in routes.items() if id != this]
    lines = []
    if longer_or_shorter := [
        f"Option {id} is {in_words(other.length)}."
        for id, other in others
        if differ(route.length, other.length, NOTABLE_METRES)
    ]:
        lines.append(" ".join([f"This route is {in_words(route.length)} long.", *longer_or_shorter]))

    # Walkways are no part of the choice for driving.
    walkway = route.share("walkway", "yes")
    if mode == "walk" and (
        more_or_less := [
            f"{percent(share)} of option {id}"
            for id, other in others
            if abs((share := other.share("walkway", "yes")) - walkway) >= NOTABLE_DIFFERENCE
        ]
    ):
        lines.append(f"A mapped walkway covers {joined([f'{percent(walkway)} of this route', *more_or_less])}.")

    if more_or_fewer := [
        f"{facility_counts[id]} on option {id}"
        for id, _ in others
        if differ(facility_counts[this], facility_counts[id])
    ]:
        lines.append(
            f"Hospitals, clinics, police stations and transport stops on the map within {NEAR_ROUTE_METRES} m: "
            f"{joined([f'{facility_counts[this]} on this route', *more_or_fewer])}."
        )
    return lines


def make_limitations(route: Route, start: Stop, end: Stop, mode: Mode) -> list[str]:
    lines = []
    for stop, verb in ((start, "starts"), (end, "ends")):
        if stop.metres_away > FAR_FROM_ROAD_METRES:
            lines.append(
                f"This route {verb} on the nearest road we know, about {in_words(stop.metres_away)} from the point "
                "you chose. The way between them is not part of the route."
            )
    for tag, detail in (("walkway", "a walkway"), ("lit", "street lighting")):
        if unknown := route.share(tag, "unknown"):
            lines.append(f"For {percent(unknown)} of this route, the map does not say if there is {detail}.")

    if mode == "walk":
        by_main_road = sum(
            length
            for piece, length in zip(route.pieces, route.lengths)
            if (tags := route.network.tags[piece.road])["highway"].removesuffix("_link") in MAIN_ROADS
            and tags["walkway"] != "yes"
        )
        if by_main_road >= LARGE_SHARE * route.length:
            lines.append(
                f"{in_words(by_main_road)} of this route goes along main roads where the map shows no walkway."
            )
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
        if not in_peshawar(p):
            raise ApiError(
                422, "outside_area",
                f"SheRoute covers Peshawar only, and {words} is outside it. Please choose a place inside the city.",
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

    found, infrastructure_too_long = find_routes(network, start, end, req.preference)
    unavailable = [UnavailablePreference(preference="lower_exposure", reason=NO_EXPOSURE_DATA)]
    if infrastructure_too_long:
        unavailable.append(
            UnavailablePreference(preference="infrastructure", reason=INFRASTRUCTURE_TOO_LONG[req.mode])
        )

    routes = dict(zip("ABC", found))
    near = {id: facilities_near(route, store) for id, route in routes.items()}
    facility_counts = {id: len(facilities) for id, facilities in near.items()}
    options = [
        RouteOption(
            id=id,
            matched_preferences=sorted(route.preferences, key=list(EXTRA_COST).index),
            distance_m=round(route.length, 1),
            duration_s=round(route.seconds(req.mode)),
            indicators=make_indicators(route, near[id], reports, store),
            why=make_reasons(id, routes, facility_counts, req.mode),
            limitations=make_limitations(route, start, end, req.mode),
            segments=route.segments(),
            facilities=facilities_to_list(near[id], store),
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


# Recent routes. Nothing here commits. The endpoint does that.

KEPT_RECENT_ROUTES = 10


def save_recent_route(
    db: Session, user_id: str, req: RouteCompareRequest, option_count: int, now: datetime
) -> None:
    """Keep this comparison for a user with route history on, and forget all but her last ten."""
    route = RecentRoute(
        user_id=user_id,
        origin_lat=req.origin.lat,
        origin_lon=req.origin.lon,
        destination_lat=req.destination.lat,
        destination_lon=req.destination.lon,
        origin_name=req.origin_name or None,
        destination_name=req.destination_name or None,
        mode=req.mode,
        preference=req.preference,
        option_count=option_count,
        compared_at=now,
    )
    db.add(route)
    # Written before the check. SQLite then lets no other change in until the commit, so a history
    # that was turned off during the comparison cannot get a late entry.
    db.flush()
    if not db.scalar(select(User.route_history).where(User.id == user_id)):
        db.delete(route)
        db.flush()
        return
    mine = RecentRoute.user_id == user_id
    kept = select(RecentRoute.id).where(mine).order_by(RecentRoute.id.desc()).limit(KEPT_RECENT_ROUTES)
    db.execute(delete(RecentRoute).where(mine, RecentRoute.id.not_in(kept)))


def recent_routes(db: Session, user_id: str) -> list[RecentRouteOut]:
    """The newest first."""
    mine = select(RecentRoute).where(RecentRoute.user_id == user_id).order_by(RecentRoute.id.desc())
    return [RecentRouteOut.model_validate(route) for route in db.scalars(mine)]


def delete_recent_routes(db: Session, user_id: str) -> None:
    db.execute(delete(RecentRoute).where(RecentRoute.user_id == user_id))


def export_recent_routes(db: Session, user_id: str) -> list[dict[str, Any]]:
    return [route.model_dump(mode="json") for route in recent_routes(db, user_id)]


def forget_when_history_is_off(db: Session, user_id: str, preferences: Preferences) -> None:
    if not preferences.route_history:
        delete_recent_routes(db, user_id)


register_export("recent_routes", export_recent_routes)
register_erase(delete_recent_routes)
on_preference_change(forget_when_history_is_off)
