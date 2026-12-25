# Peshawar map snapshot

**© OpenStreetMap contributors.** The files in this folder, and the street picture `frontend/src/content/peshawar-streets.svg`, are made from [OpenStreetMap](https://www.openstreetmap.org/copyright) data. The data is available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). If you share a changed version of this data, credit OpenStreetMap contributors and use the same licence. A page that shows this data must show the credit too.

## Files

| File | What it holds |
| --- | --- |
| `walk_nodes.parquet`, `walk_edges.parquet` | The walking network (GeoParquet) |
| `drive_nodes.parquet`, `drive_edges.parquet` | The driving network (GeoParquet) |
| `facilities.json` | Hospitals, clinics, police, pharmacies, transport stops and fire stations |
| `places.json` | Named places and named roads, for search |
| `manifest.json` | The date of the map data, the area, the counts and the coverage |

`backend/geo/store.py` loads all of them. The app needs no other map file and no internet for this data.

## Edges

| Attribute | Meaning |
| --- | --- |
| `length` | Metres |
| `geometry` | The line of the road, longitude first |
| `name` | The name on the map, or empty |
| `highway` | The OpenStreetMap road class |
| `walkway` | `yes` for a mapped sidewalk, a crossing or a pedestrian street. `no` where the map says there is no sidewalk. Otherwise `unknown` |
| `lit` | `yes` or `no` where the map says so. Otherwise `unknown` |
| `near_facility` | True when a hospital, clinic, police post or transport stop is within 150 metres |
| `speed_kph` | Walking: 4.5. Driving: the mapped speed limit, or the average mapped limit for that road class. It does not include traffic |

Most streets have no mapped lighting and no mapped sidewalk. `unknown` means that nobody has mapped it. It does not mean that there is none, and it must never count in a street's favour.

## What we changed

- Roads closed to the public and the bus-only road of the BRT are left out.
- Only the largest connected part of each network is kept.
- Pieces of road between two junctions are joined. When the pieces disagree, `walkway` and `lit` become `unknown`.
- A facility mapped as an area gets one point inside the area.
- A real place that is mapped twice appears once.
- `name` is copied from the map. `name_en` is filled only when the map has an English name. Nothing is translated or guessed, so mistakes on the map appear here too.

## Rebuild

```sh
make geo
```

This needs the internet the first time. It keeps the downloads in `data/raw/osm`, which is not in git, and uses them again on the next run. To get newer map data, delete `data/raw/osm` first.
