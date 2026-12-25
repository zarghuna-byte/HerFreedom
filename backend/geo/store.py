"""The Peshawar map snapshot: roads, facilities and places, read from data/geographic."""

from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Self

import networkx as nx
import pyarrow.parquet as pq
import shapely
from pydantic import AwareDatetime, BaseModel, ConfigDict, TypeAdapter

GEO_FOLDER = "geographic"

Mode = Literal["walk", "drive"]
Status = Literal["yes", "no", "unknown"]
FacilityType = Literal["hospital", "clinic", "police", "pharmacy", "transport", "fire_station"]


class Facility(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    type: FacilityType
    name: str | None  # as the map writes it, often in Urdu
    name_en: str | None  # only when the map has an English name
    name_ur: str | None  # only when the map has a separate Urdu name
    lat: float
    lon: float
    phone: str | None
    opening_hours: str | None
    osm_url: str


class Place(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    kind: str
    name: str
    name_en: str | None
    name_ur: str | None
    lat: float
    lon: float


class Coverage(BaseModel):
    """Share of the walking network's length where the map has a value, 0 to 1."""

    walkway: float
    lit: float


class Manifest(BaseModel):
    source: str
    licence: str
    osm_timestamp: AwareDatetime
    bbox: tuple[float, float, float, float]  # left, bottom, right, top
    counts: dict[str, int]
    coverage: Coverage


@dataclass(frozen=True)
class GeoStore:
    graphs: dict[Mode, nx.MultiDiGraph]
    facilities: list[Facility]
    places: list[Place]
    manifest: Manifest

    @classmethod
    def load(cls, data_dir: Path) -> Self:
        folder = data_dir / GEO_FOLDER
        return cls(
            graphs={"walk": read_graph(folder, "walk"), "drive": read_graph(folder, "drive")},
            facilities=TypeAdapter(list[Facility]).validate_json((folder / "facilities.json").read_bytes()),
            places=TypeAdapter(list[Place]).validate_json((folder / "places.json").read_bytes()),
            manifest=Manifest.model_validate_json((folder / "manifest.json").read_bytes()),
        )

    def graph(self, mode: Mode) -> nx.MultiDiGraph:
        """The road network. Nodes have `x` and `y`; the README in the data folder lists the edge attributes."""
        return self.graphs[mode]


def read_graph(folder: Path, mode: Mode) -> nx.MultiDiGraph:
    # Read with pyarrow, not GeoPandas: it is faster, and an empty name stays None instead of NaN.
    nodes = pq.read_table(folder / f"{mode}_nodes.parquet").to_pydict()
    spots = shapely.from_wkb(nodes["geometry"])
    edges = pq.read_table(folder / f"{mode}_edges.parquet").to_pylist()
    lines = shapely.from_wkb([edge["geometry"] for edge in edges])

    graph = nx.MultiDiGraph(crs="EPSG:4326")
    graph.add_nodes_from(
        (node, {"x": x, "y": y})
        for node, x, y in zip(nodes["osmid"], shapely.get_x(spots).tolist(), shapely.get_y(spots).tolist())
    )
    for edge, line in zip(edges, lines):
        edge["geometry"] = line
        graph.add_edge(edge.pop("u"), edge.pop("v"), edge.pop("key"), **edge)
    return graph
