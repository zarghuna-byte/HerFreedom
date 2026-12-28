# Leeds map snapshot

**© OpenStreetMap contributors.** The files in this folder, and the street picture `frontend/src/content/leeds-streets.svg`, are made from [OpenStreetMap](https://www.openstreetmap.org/copyright) data. The data is available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). If you share a changed version of this data, credit OpenStreetMap contributors and use the same licence. A page that shows this data must show the credit too.

## Files

| File | What it holds |
| --- | --- |
| `walk_nodes.parquet`, `walk_edges.parquet` | The walking network (GeoParquet) |
| `drive_nodes.parquet`, `drive_edges.parquet` | The driving network (GeoParquet) |
| `facilities.json` | Hospitals, clinics, police, pharmacies, transport stops and fire stations |
| `places.json` | Named places and named roads, for search |
| `exclusions.json` | Map entries that we leave out of the facilities or show as another type, with the reason for each. Written by hand |
| `manifest.json` | The date of the map data, the area, the counts and the coverage |

`backend/geo/store.py` loads all of them except `exclusions.json`, which only the build reads. The app needs no other map file and no internet for this data.

## Edges

| Attribute | Meaning |
| --- | --- |
| `length` | Metres |
| `geometry` | The line of the road, longitude first |
| `name` | The name on the map, or empty |
| `highway` | The OpenStreetMap road class |
| `walkway` | `yes` for a mapped sidewalk, a crossing or a pedestrian street. `no` where the map says there is no sidewalk. Otherwise `unknown` |
| `lit` | `yes` or `no` where the map says so. Otherwise `unknown` |
| `near_facility` | True when at least half of the edge's length is within 150 metres of a listed hospital, clinic, police station or transport stop |
| `speed_kph` | Walking: 4.5. Driving: the mapped speed limit, or the average mapped limit for that road class. It does not include traffic |

Most streets have no mapped lighting and no mapped sidewalk. `unknown` means that nobody has mapped it. It does not mean that there is none, and it must never count in a street's favour.

## What we changed

- Roads closed to the public and the bus-only road of the BRT are left out.
- Only the largest connected part of each network is kept. This drops some real roads, so **the network is not complete**. For example, a road that is cut off by the edge of the area can be missing from the driving network, because the map shows the bridges at both ends of that part as under construction.
- Pieces of road between two junctions are joined. When the pieces disagree, `walkway` and `lit` become `unknown`.
- A facility mapped as an area gets one point inside the area.
- A real place that is mapped twice with the same kind appears once. A place that is mapped twice with different kinds, such as a bank and its cash machine, can still appear twice.
- `name` is copied from the map. `name_en` and `name_ur` are filled only when the map has a separate English or Urdu name. Nothing is translated or guessed, so mistakes on the map appear here too.
- Most entries in `exclusions.json` are not facilities, because people cannot walk in there and get help, or board a bus there. The others are small health centres that the map marks as hospitals. We show them as clinics.

## The exclusions list

The map marks some check points as police and some numbered buildings as hospitals. It also marks some small health centres as hospitals. A person reviewed these and listed them in `exclusions.json`. Each entry has `osm_id`, `name`, `reason`, and either `keep_as_place` or `show_as`, never both:

- `osm_id`: the entry on the map, such as `node/4481034198`. Its page is `https://www.openstreetmap.org/node/4481034198`.
- `name`: the name on the map, for the reader.
- `keep_as_place`: the entry is not a facility. `true` when people may still want to travel there, such as a licence office. It then stays in `places.json` with the kind `office`. `false` leaves it out completely.
- `show_as`: the entry is a facility of another type, such as `clinic`. Both `facilities.json` and `places.json` use this type.
- `reason`: why the map's own type is wrong.

**The rule for hospitals:** an entry that the map marks as a hospital is shown as a clinic when its own name says clinic, dispensary, health centre, medical centre, maternity home or rehabilitation centre. An entry whose name says hospital, institute or complex, or whose name is not clear, stays as the map has it, unless this list leaves it out.

To change the list, edit the file and run `make geo`. To go back to what the map says, delete the entry from the list. At the end the build prints entries that a person should check: ids on the list that are no longer on the map, police entries with "check" or "jail" in the name, and hospitals or clinics with no letters in the name. It never removes an entry on its own. It also prints each road that it left out as closed, except the bus-only road.

## Rebuild

```sh
make geo
```

This needs the internet the first time. It keeps the downloads in `data/raw/osm`, which is not in git, and uses them again on the next run. To get newer map data, delete `data/raw/osm` first.
