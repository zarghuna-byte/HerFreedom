"""The Leeds rows of the STATS19 road-collision records, for the map and for routes.

These are injury collisions that the police recorded in the past. They say nothing about harassment, and nothing
here predicts a collision or says that a place is safe.
"""

import logging
from functools import lru_cache
from math import cos, radians
from pathlib import Path
from typing import NamedTuple

import numpy as np
import shapely

from backend.config import REPO_ROOT
from backend.geo.area import LEEDS_BBOX
from backend.schemas.common import Evidence
from backend.schemas.safety import MapCollisions

logger = logging.getLogger(__name__)

FILE = REPO_ROOT / "data" / "processed" / "collision_explorer.parquet"
LEEDS_DISTRICT = "E08000035"
YEARS = "2021 to 2025"
SOURCE = "UK STATS19 road-collision records, Department for Transport, 2021 to 2025"

METRES_PER_DEGREE = np.array([111_195 * cos(radians(53.8)), 111_195])
CORRIDOR_METRES = 50


class Collisions(NamedTuple):
    tree: shapely.STRtree
    longitude: np.ndarray
    latitude: np.ndarray
    year: np.ndarray
    severity: np.ndarray  # 1 fatal, 2 serious, 3 slight
    unusual: np.ndarray  # marked by the Isolation Forest of the study
    group: np.ndarray  # the K-Means group of the study, or 0


class NearRoute(NamedTuple):
    total: int
    fatal: int
    serious: int
    slight: int
    unusual: int
    groups: list[int]

    @property
    def fatal_or_serious(self) -> int:
        return self.fatal + self.serious


@lru_cache(maxsize=2)
def _load(path: str, modified: int) -> Collisions:
    del modified  # part of the key: a new file is read again
    import pandas as pd

    table = pd.read_parquet(
        path,
        columns=["latitude", "longitude", "collision_year", "collision_severity", "is_anomaly", "hotspot_cluster",
                 "local_authority_ons_district"],
        filters=[("local_authority_ons_district", "==", LEEDS_DISTRICT)],
    ).dropna(subset=["latitude", "longitude"])
    west, south, east, north = LEEDS_BBOX
    margin = 0.005  # a route at the edge of the map also has records just outside it
    table = table[
        table["longitude"].between(west - margin, east + margin)
        & table["latitude"].between(south - margin, north + margin)
    ]
    points = shapely.points(table[["longitude", "latitude"]].to_numpy() * METRES_PER_DEGREE)
    return Collisions(
        tree=shapely.STRtree(points),
        longitude=table["longitude"].to_numpy(),
        latitude=table["latitude"].to_numpy(),
        year=table["collision_year"].to_numpy(dtype=int),
        severity=table["collision_severity"].to_numpy(dtype=int),
        unusual=table["is_anomaly"].fillna(False).to_numpy(dtype=bool),
        group=table["hotspot_cluster"].fillna(0).to_numpy(dtype=int),
    )


def collisions() -> Collisions | None:
    """None when the file is missing or cannot be read. The rest of the app works without it."""
    try:
        return _load(str(FILE), FILE.stat().st_mtime_ns)
    except (OSError, ValueError, KeyError) as error:
        logger.warning("The Leeds collision records cannot be used (%s).", type(error).__name__)
        return None


def near_line(line: shapely.LineString) -> NearRoute | None:
    """The records within 50 m of a line, which is in metres as in `route_service`."""
    known = collisions()
    if known is None:
        return None
    rows = known.tree.query(line, predicate="dwithin", distance=CORRIDOR_METRES)
    severity = known.severity[rows]
    return NearRoute(
        total=len(rows),
        fatal=int((severity == 1).sum()),
        serious=int((severity == 2).sum()),
        slight=int((severity == 3).sum()),
        unusual=int(known.unusual[rows].sum()),
        groups=sorted({int(group) for group in known.group[rows] if group > 0}),
    )


def count_by_line(lines: np.ndarray, metres: float) -> np.ndarray | None:
    """For each line, how many records are this close to it."""
    known = collisions()
    if known is None:
        return None
    found, _ = known.tree.query(lines, predicate="dwithin", distance=metres)
    return np.bincount(found, minlength=len(lines))


def map_collisions() -> MapCollisions | None:
    known = collisions()
    if known is None:
        return None
    return MapCollisions(
        lat=known.latitude.round(5).tolist(),
        lon=known.longitude.round(5).tolist(),
        year=known.year.tolist(),
        severity=known.severity.tolist(),
        years=sorted(set(known.year.tolist())),
        evidence=Evidence(
            source=SOURCE, collected_on=None, coverage=None, level="none",
            note="Only collisions with an injury that the police recorded. Many are never reported.",
        ),
        note=(
            "Past road collisions with an injury. This is about traffic. It says nothing about harassment, and it does "
            "not predict what will happen. Busy roads have more, because more people use them."
        ),
    )
