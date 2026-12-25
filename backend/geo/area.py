"""The area SheRoute covers, and the coarse cells that hide exact points."""

from math import floor

from backend.schemas.common import Point

PESHAWAR_BBOX = (71.38, 33.93, 71.66, 34.07)  # left, bottom, right, top (OSMnx 2 order)
MIN_LOCAL_REPORTS = 30
CELL_DEGREES = 0.0025  # about 250 m


def in_peshawar(p: Point) -> bool:
    left, bottom, right, top = PESHAWAR_BBOX
    return left <= p.lon <= right and bottom <= p.lat <= top


def cell_key(p: Point) -> tuple[int, int]:
    """Row (latitude) and column (longitude) of the cell that holds the point."""
    return floor(p.lat / CELL_DEGREES), floor(p.lon / CELL_DEGREES)


def snap_to_cell(p: Point) -> Point:
    """The centre of the point's cell."""
    row, column = cell_key(p)
    return Point(lat=round((row + 0.5) * CELL_DEGREES, 5), lon=round((column + 0.5) * CELL_DEGREES, 5))
