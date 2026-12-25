"""Evidence for the map: hotspots in reports, mapped walkways and lighting, and a summary for one point.

Missing data is never good news here. What is not known has no number, only words that say so.
"""

from collections import Counter
from collections.abc import Iterable
from datetime import date
from gzip import compress
from hashlib import sha256
from math import ceil, floor
from statistics import median

import numpy as np
import shapely
from pyproj import Transformer

from backend.api.errors import ApiError
from backend.geo.area import MIN_LOCAL_REPORTS, PESHAWAR_BBOX, in_peshawar, snap_to_cell
from backend.geo.store import GeoStore
from backend.schemas.common import Evidence, Indicator, Point, evidence_level
from backend.schemas.reports import PublicReport
from backend.schemas.safety import (
    Hotspot,
    HotspotResult,
    Incidents,
    LayerEvidence,
    LayerFeature,
    LayerGeometry,
    LayerProperties,
    MapLayers,
)
from backend.services.facility_service import FacilityService

NO_REPORTS = "No local reports yet. That does not mean lower risk."
PARTLY_OUTSIDE = "Part of this circle is outside the area that SheRoute covers. Nothing there is counted."

# Distances are in metres in UTM zone 42 north, which holds Peshawar.
TO_METRES = Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True)

CELL_DIAGONAL_M = 361  # a cell is about 231 by 277 m in Peshawar

MIN_CLUSTER_REPORTS = 5
MAX_CLUSTERS = 20  # to look for. With fewer, K-Means would join groups that are far apart, and both would be lost
MAX_SHOWN = 8
MIN_SILHOUETTE = 0.70  # evenly scattered reports stay below this, real groups are above
MIN_RADIUS_M = 250  # one cell. The place of a report is not known better than that
# A road of 1.5 km or more that is used evenly must not become a hotspot. So a circle is small, and of
# the reports in its group that are up to twice as far from its centre, nearly all must be inside.
MAX_RADIUS_M = 650
MIN_SHARE_INSIDE = 0.9

CATEGORY_WORDS = {
    "poor_lighting": "poor lighting",
    "pedestrian_infrastructure": "walkways and crossings",
    "street_harassment": "street harassment",
    "concerning_conditions": "worrying conditions",
    "broken_facility": "something broken",
    "other": "something else",
}

# Key, label, the facility types it counts, and the words for one and for more.
FACILITY_GROUPS = [
    ("medical", "Hospitals and clinics", {"hospital", "clinic"}, "hospital or clinic", "hospitals or clinics"),
    ("police", "Police stations", {"police"}, "police station", "police stations"),
    ("pharmacy", "Pharmacies", {"pharmacy"}, "pharmacy", "pharmacies"),
    ("transport", "Transport stops", {"transport"}, "transport stop", "transport stops"),
    ("fire_station", "Fire stations", {"fire_station"}, "fire station", "fire stations"),
]


def to_metres(degrees: np.ndarray) -> np.ndarray:
    """Rows of longitude and latitude as rows of metres east and north."""
    return np.column_stack(TO_METRES.transform(degrees[:, 0], degrees[:, 1]))


def in_metres(points: Iterable[Point]) -> np.ndarray:
    return to_metres(np.array([(p.lon, p.lat) for p in points]))


def metres_from(p: Point, spots: np.ndarray) -> np.ndarray:
    """The distance from the point to each of these rows of metres, in a straight line."""
    return np.hypot(*(spots - in_metres([p])).T)


def months_in_words(months: Iterable[str]) -> str:
    """Like "from November 2025 to January 2026"."""
    ordered = sorted(months)
    first_and_last = dict.fromkeys([ordered[0], ordered[-1]])
    return "from " + " to ".join(f"{date.fromisoformat(f'{month}-01'):%B %Y}" for month in first_and_last)


def report_evidence(note: str) -> Evidence:
    """`note` says what is shown. How many events nobody reports is unknown, so there is no coverage."""
    return Evidence(
        source="SheRoute community reports",
        collected_on=None,
        coverage=None,
        level=evidence_level(None),
        note=(
            f"{note} Reports come from people who chose to send one, and a moderator approved each of them. Many "
            "events are never reported, so few or no reports do not mean lower risk. Reports about harassment or "
            "worrying conditions appear in the next month at the earliest, and only when there are several in the "
            "same area."
        ),
    )


# Reports


def matching_in_words(count: int, total: int) -> str:
    return f"{count or 'None'} of the {total} public reports match{'es' if count == 1 else ''} these filters."


def incidents(reports: list[PublicReport], total: int) -> Incidents:
    """The reports to show. `total` is the number of public reports before the user's filters."""
    if total == 0:
        plain = NO_REPORTS
    elif not reports:
        plain = "No public report matches these filters. That does not mean lower risk."
    elif len(reports) == total:
        plain = f"{total} public report{'' if total == 1 else 's'}."
    else:
        plain = matching_in_words(len(reports), total)
    evidence = report_evidence(
        "Each report is shown at the centre of its 250 m map square and with its month, not at its exact place and day."
    )
    return Incidents(reports=reports, plain=plain, evidence=evidence)


# Hotspots


def hotspot_evidence() -> Evidence:
    return report_evidence(
        "A hotspot is a pattern in the reports, not proof about a place. This search finds only small, clearly "
        "separate groups and can miss others. Busy places get more reports because more people pass there."
    )


def hotspots(reports: list[PublicReport], total: int | None = None) -> HotspotResult:
    """Groups in the reports. `total` is the number of public reports before the user's filters."""
    total = len(reports) if total is None else total
    # Few reports often look like groups by chance, so a filter does not lower the minimum.
    available = min(total, len(reports)) >= MIN_LOCAL_REPORTS
    groups = find_groups(reports) if available else []
    shown = groups[:MAX_SHOWN]
    if total < MIN_LOCAL_REPORTS:
        so_far = f"Public reports so far: {total}." if total else "No local reports yet."
        reason = f"{so_far} SheRoute looks for hotspots when there are at least {MIN_LOCAL_REPORTS}."
    elif not available:
        reason = (
            f"{matching_in_words(len(reports), total)} That is too few to look for hotspots, "
            f"which takes at least {MIN_LOCAL_REPORTS}. Try fewer filters."
        )
    elif not groups:
        reason = "No clear concentration in the reports. That does not mean lower risk."
    else:
        found = "We found one clear group" if len(groups) == 1 else f"We found {len(groups)} clear groups"
        limit = f", and only the {MAX_SHOWN} largest are shown" if len(groups) > MAX_SHOWN else ""
        inside = sum(group.count for group in shown)
        where = "this circle" if len(shown) == 1 else "these circles"
        reason = f"{found} in the reports{limit}. {inside} of the {len(reports)} reports are in {where}."
    return HotspotResult(available=available, reason=reason, clusters=shown, evidence=hotspot_evidence())


def find_groups(reports: list[PublicReport]) -> list[Hotspot]:
    """The clear groups, the largest first."""
    spots = in_metres(report.cell for report in reports)
    labels = best_clusters(spots)
    groups = [np.flatnonzero(labels == label) for label in np.unique(labels)]
    found = [describe_group([reports[i] for i in group], spots[group]) for group in groups]
    if not any(found):
        # K-Means starts at two clusters, so it cannot say that nearly all reports are in one place.
        found = [describe_group(reports, spots)]
    return sorted(filter(None, found), key=lambda hotspot: (-hotspot.count, hotspot.centre.lat, hotspot.centre.lon))


def best_clusters(spots: np.ndarray) -> np.ndarray:
    """A cluster number for each report, or an empty array when no clusters are clear enough."""
    # Loaded here, because it takes seconds and most starts of the app never need it.
    from sklearn.cluster import KMeans
    from threadpoolctl import threadpool_limits

    cells, cell_of, sizes = np.unique(spots, axis=0, return_inverse=True, return_counts=True)
    apart = report_distances(cells)

    best_score, best = MIN_SILHOUETTE, np.array([])
    # One thread is much faster here. The data is small, and many threads mostly wait for each other.
    with threadpool_limits(1, user_api="openmp"):
        for k in range(2, min(MAX_CLUSTERS, len(cells)) + 1):
            labels = KMeans(k, n_init=10, random_state=42).fit(cells, sample_weight=sizes).labels_
            score = silhouette(apart, sizes, labels)
            if score >= best_score:
                best_score, best = score, labels[cell_of]
    return best


def report_distances(cells: np.ndarray) -> np.ndarray:
    """How far a report of each cell is from another report of each cell, also of the same cell."""
    # We know the cell of a report, not its point. Two reports in one cell are on average about 150 m
    # apart. With 0 m, every cell with a few reports would look like a perfect cluster.
    apart = np.full((len(cells), len(cells)), CELL_DIAGONAL_M**2 / 6)
    for along_axis in cells.T:
        apart += np.subtract.outer(along_axis, along_axis) ** 2
    return np.sqrt(apart, out=apart)


def silhouette(apart: np.ndarray, sizes: np.ndarray, labels: np.ndarray) -> float:
    """How clear the clusters are, up to 1: the mean silhouette of all reports.

    `labels` has the cluster of each cell. All reports of a cell have the same silhouette, so it is calculated
    once for each cell and counts as often as the cell has reports (`sizes`). A table of all reports against all
    reports would need gigabytes when there are thousands.
    """
    is_own = labels[:, None] == np.unique(labels)
    in_cluster = sizes @ is_own
    totals = apart @ (is_own * sizes[:, None])  # from one report of each cell to all reports of each cluster
    others = (is_own * in_cluster).sum(axis=1) - 1
    # A report is not compared with itself.
    inside = (totals[is_own] - apart.diagonal()) / np.maximum(others, 1)
    outside = np.where(is_own, np.inf, totals / in_cluster).min(axis=1)
    scores = (outside - inside) / np.maximum(inside, outside)
    scores[others == 0] = 0  # by definition, for a cluster of one report
    return np.average(scores, weights=sizes)


def describe_group(reports: list[PublicReport], spots: np.ndarray) -> Hotspot | None:
    """The circle around these reports, or None when they are too few or not close together."""
    # The middle report in each direction, because a stray one can pull an average far away.
    centre = snap_to_cell(
        Point(lat=median(report.cell.lat for report in reports), lon=median(report.cell.lon for report in reports))
    )
    # Up to the far corner of each report's cell, because the report can be anywhere inside.
    reach = metres_from(centre, spots) + CELL_DIAGONAL_M / 2
    # K-Means puts every report in some cluster, also one that is far from everything. Such strays
    # must not hide a real group. They are left out of the circle and of its numbers.
    inside = reach <= MAX_RADIUS_M
    around = reach <= 2 * MAX_RADIUS_M
    if inside.sum() < max(MIN_CLUSTER_REPORTS, MIN_SHARE_INSIDE * around.sum()):
        return None
    members = [report for report, is_inside in zip(reports, inside) if is_inside]
    months = [report.month for report in members]
    return Hotspot(
        centre=centre,
        radius_m=max(MIN_RADIUS_M, ceil(reach[inside].max())),
        count=len(members),
        categories=count_by_size(report.category for report in members),
        time_bands=count_by_size(report.time_band for report in members),
        first_month=min(months),
        last_month=max(months),
    )


def count_by_size(values) -> dict[str, int]:
    """How often each value appears, the most common first and equal ones by name."""
    return dict(sorted(Counter(values).items(), key=lambda entry: (-entry[1], entry[0])))


# Walkways and lighting


def map_evidence(store: GeoStore, coverage: float | None, note: str) -> Evidence:
    return Evidence(
        source=store.manifest.source,
        collected_on=store.manifest.osm_timestamp.date(),
        coverage=coverage,
        level=evidence_level(coverage),
        note=note,
    )


def whole_percent(share: float) -> int:
    """Rounded down like the coverage badge on the pages, so it never claims more than is known."""
    return floor(100 * share + 1e-9)  # the small extra corrects floating point (100 * 0.29)


def share_in_words(share: float) -> str:
    if share <= 0:
        return "none"
    return "less than 1%" if share < 0.01 else f"{whole_percent(share)}%"


def layer_evidence(store: GeoStore) -> LayerEvidence:
    """How much of the city's streets the map knows something about. Two shares that never become one."""
    coverage = store.manifest.coverage
    nearly_nothing = ", which is nearly nothing" if coverage.lit < 0.05 else ""
    return LayerEvidence(
        walkway=map_evidence(
            store,
            coverage.walkway,
            f"The map says for {share_in_words(coverage.walkway)} of the street length in Peshawar whether "
            "there is a walkway. A street without a mark has not been mapped. It may have a walkway or not.",
        ),
        lit=map_evidence(
            store,
            coverage.lit,
            f"The map says for {share_in_words(coverage.lit)} of the street length in Peshawar whether it is "
            f"lit{nearly_nothing}. A street without a mark is not a dark street. We do not know its lighting.",
        ),
    )


def facility_evidence(store: GeoStore) -> Evidence:
    return map_evidence(
        store,
        None,
        "Volunteers make this map. We do not know how complete it is, so places may be missing and details may be old. "
        "Places outside the area that SheRoute covers are not counted.",
    )


class StreetMap:
    """The streets of one map snapshot, each one once. Preparing them takes a moment, so make it once."""

    def __init__(self, store: GeoStore):
        self.store = store
        # The walking network has two edges for each street, one for each direction.
        edges = store.graph("walk").edges(data=True)
        lines = shapely.normalize([edge["geometry"] for _, _, edge in edges])
        streets = {line: (edge["walkway"], edge["lit"]) for line, (_, _, edge) in zip(lines, edges)}
        self._walkway, self._lit = np.array(list(streets.values()), dtype=str).reshape(-1, 2).T
        self._shapes = shapely.STRtree(shapely.transform(list(streets), to_metres))
        self.layers_json = self._layers(streets).model_dump_json().encode()
        self.layers_gzip = compress(self.layers_json, mtime=0)
        self.layers_tag = f'"{sha256(self.layers_json).hexdigest()[:32]}"'  # another map gives another tag

    def metres_near(self, p: Point, radius_m: float) -> dict[str, dict[str, float]]:
        """The length of the streets in the circle, for each value of `walkway` and of `lit`."""
        circle = shapely.Point(in_metres([p])[0]).buffer(radius_m, quad_segs=32)
        near = self._shapes.query(circle, predicate="intersects")
        metres = shapely.length(shapely.intersection(self._shapes.geometries[near], circle))
        return {
            key: {status: float(metres[values[near] == status].sum()) for status in ("yes", "no", "unknown")}
            for key, values in (("walkway", self._walkway), ("lit", self._lit))
        }

    def _layers(self, streets: dict[shapely.LineString, tuple[str, str]]) -> MapLayers:
        # One feature for each pair of values, not for each street. The file is a third of the size,
        # and the map draws a few shapes instead of thousands.
        lines: dict[tuple[str, str], list] = {}
        for line, values in streets.items():
            if values != ("unknown", "unknown"):
                spots = [(round(lon, 5), round(lat, 5)) for lon, lat in line.coords]
                lines.setdefault(values, []).append(spots)

        return MapLayers(
            features=[
                LayerFeature(
                    properties=LayerProperties(walkway=walkway, lit=lit), geometry=LayerGeometry(coordinates=spots)
                )
                for (walkway, lit), spots in sorted(lines.items())
            ],
            evidence=layer_evidence(self.store),
        )


# Summary for one point


def area_summary(
    p: Point, reports: list[PublicReport], facilities: FacilityService, streets: StreetMap, radius_m: float = 1000
) -> list[Indicator]:
    """What is known within `radius_m` metres of the point. `reports` are all the public ones."""
    if not in_peshawar(p):
        raise ApiError(
            422, "outside_area", "This point is outside Peshawar. SheRoute only has information for Peshawar."
        )
    metres = streets.metres_near(p, radius_m)
    indicators = [
        reports_indicator(p, reports, radius_m),
        *facility_indicators(p, facilities, radius_m),
        street_indicator(
            metres["walkway"], streets.store, radius_m, key="walkways", what="walkways",
            yes="with a walkway", no="without one", unknown="We do not know whether the streets here have walkways.",
            note="A street that nobody has mapped may have a walkway or not.",
        ),
        street_indicator(
            metres["lit"], streets.store, radius_m, key="lighting", what="street lighting",
            yes="as lit", no="as not lit",
            unknown="We do not know how the streets here are lit. "
            "That does not mean that they are dark, or that they are lit.",
            note="A street without a mark is not a dark street. We do not know its lighting.",
        ),
    ]
    if reaches_outside(p, radius_m):
        for indicator in indicators:
            indicator.plain += f" {PARTLY_OUTSIDE}"
    return indicators


def reaches_outside(p: Point, radius_m: float) -> bool:
    """Whether a part of the circle lies outside the area that SheRoute covers."""
    left, bottom, right, top = PESHAWAR_BBOX
    sides = [(p.lat, left), (p.lat, right), (bottom, p.lon), (top, p.lon)]
    return bool(metres_from(p, in_metres(Point(lat=lat, lon=lon) for lat, lon in sides)).min() < radius_m)


def whole_metres(metres: float) -> int:
    """Rounded, but a short piece of street never becomes a zero."""
    return max(1, round(metres)) if metres else 0


def in_words(metres: float) -> str:
    return f"{round(metres / 1000, 1):g} km" if metres >= 1000 else f"{whole_metres(metres)} m"


def reports_indicator(p: Point, reports: list[PublicReport], radius_m: float) -> Indicator:
    near = []
    if reports:
        distances = metres_from(p, in_metres(report.cell for report in reports))
        near = [report for report, metres in zip(reports, distances) if metres <= radius_m]
    if near:
        when = months_in_words(report.month for report in near)
        about = ", ".join(
            f"{count} about {CATEGORY_WORDS[category]}"
            for category, count in count_by_size(report.category for report in near).items()
        )
        plain = f"{len(near)} report{'' if len(near) == 1 else 's'} within {in_words(radius_m)}, {when}: {about}."
        why = "Counted from the public reports. Each report counts at the centre of its 250 m map square."
    else:
        # "No local reports yet" would be false when there are some in another part of the city.
        plain = NO_REPORTS
        if reports:
            plain = f"No public report within {in_words(radius_m)}. That does not mean lower risk."
        why = f"There is no public report within {in_words(radius_m)} of this point, so there is nothing to count."
    return Indicator(
        key="reports", label="Community reports", available=bool(near), value=len(near) or None,
        unit="reports" if near else None, plain=plain, why=why,
        evidence=report_evidence("A report tells about one event, not about the whole area."),
    )


def facility_indicators(p: Point, facilities: FacilityService, radius_m: float) -> list[Indicator]:
    counts = Counter(
        facility.type for facility in facilities.nearby(p, None, radius_m, limit=len(facilities.store.facilities))
    )
    evidence = facility_evidence(facilities.store)
    indicators = []
    for key, label, types, one, many in FACILITY_GROUPS:
        count = sum(counts[kind] for kind in types)
        where = f"on the map within {in_words(radius_m)}"
        plain = f"{count} {one if count == 1 else many} {where}." if count else (
            f"No {one} {where}. The map may be incomplete, so there may be one that it does not show."
        )
        indicators.append(Indicator(
            key=key, label=label, available=True, value=count, unit="places", plain=plain,
            why="Counted from the places on OpenStreetMap, in a straight line from this point.", evidence=evidence,
        ))
    return indicators


def street_indicator(
    metres: dict[str, float], store: GeoStore, radius_m: float, *,
    key: str, what: str, yes: str, no: str, unknown: str, note: str,
) -> Indicator:
    """The street length that is mapped as "yes", next to how much is mapped at all."""
    total, known = sum(metres.values()), metres["yes"] + metres["no"]
    where = f"within {in_words(radius_m)}"
    # Next to mostly unknown streets, a 0 would read as a fact.
    unclear = not metres["yes"] and metres["unknown"] > total / 2
    if known and unclear:
        plain = (
            f"{unknown} {in_words(known)} of the {in_words(total)} of streets {where} is mapped {no}. "
            "For the rest, nobody has mapped it."
        )
        why = f"Nobody has mapped {what} for most of the streets {where} of this point."
    elif known:
        length = in_words(metres["yes"]) if metres["yes"] else "None"
        plain = f"{length} of the {in_words(total)} of streets {where} is mapped {yes}"
        plain += f", and {in_words(metres['no'])} is mapped {no}." if metres["no"] else "."
        if metres["unknown"]:
            plain += " For the rest, nobody has mapped it."
        why = "Added up from the streets and paths on OpenStreetMap."
    else:
        plain = unknown
        missing = f"Nobody has mapped {what}" if total else "There is no street on the map"
        why = f"{missing} {where} of this point."
    return Indicator(
        key=key, label=f"Mapped {what}", available=known > 0 and not unclear,
        value=None if unclear or not known else whole_metres(metres["yes"]),
        unit=None if unclear or not known else "m",
        plain=plain, why=why, evidence=map_evidence(store, known / total if total else None, note),
    )
