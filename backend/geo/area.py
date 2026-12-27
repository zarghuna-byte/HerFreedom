"""Leeds pilot coverage and coarse cells that hide exact community-report points."""

from math import floor

from backend.schemas.common import Point

# Leeds pilot boundary: west, south, east, north (OSMnx 2 order).
LEEDS_BBOX = (-1.68, 53.75, -1.45, 53.88)
MIN_LOCAL_REPORTS = 30
CELL_DEGREES = 0.0025  # about 250 m


def in_leeds(p: Point) -> bool:
    left, bottom, right, top = LEEDS_BBOX
    return left <= p.lon <= right and bottom <= p.lat <= top


def cell_key(p: Point) -> tuple[int, int]:
    """Row (latitude) and column (longitude) of the cell that holds the point."""
    return floor(p.lat / CELL_DEGREES), floor(p.lon / CELL_DEGREES)


def snap_to_cell(p: Point) -> Point:
    """The centre of the point's cell."""
    row, column = cell_key(p)
    return Point(lat=round((row + 0.5) * CELL_DEGREES, 5), lon=round((column + 0.5) * CELL_DEGREES, 5))
