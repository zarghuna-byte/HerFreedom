# Data

## UK road collisions (STATS19)

**UK road-collision study. Not about Peshawar and not about harassment.**

SheRoute uses these files only for a separate machine-learning study. They play no part in routes, maps or reports for Peshawar.

| | |
|---|---|
| Source | [Road safety open data](https://www.gov.uk/government/statistical-data-sets/road-safety-open-data), Department for Transport |
| Years | 2021 to 2025, the final yearly files |
| Tables | Collisions, vehicles and casualties: 15 CSV files, about 250 MB |
| Licence | [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) |

Contains public sector information licensed under the Open Government Licence v3.0.

### Download

From the project folder, after `make setup`:

```sh
.venv/bin/python -m backend.ml.download
```

The files go to `data/raw/`, which is not in the repository. Files that are already there are not downloaded again. To get a fresh copy, delete the file first. The Department sometimes corrects older years, so a later download can differ a little.

### Limits

- Great Britain only: England, Scotland and Wales.
- Only collisions on public roads that the police recorded and in which someone was hurt. Collisions with damage only are not included, and some injuries are never reported.
- A count of collisions is not a level of risk. The files do not say how many people used each road.
- The police and the public fill in these records, so details can be wrong or missing.
- The files say nothing about harassment, crime or how a place feels.

### Cleaning

`backend/ml/clean.py` makes one row per collision. It removes repeated collisions and collisions without coordinates, and counts both. Its quality report also gives the missing share of each feature and the codes found in each year.

**Missing values.** `-1` means "data missing or out of range" in the [official data guide](https://assets.publishing.service.gov.uk/media/6ab2a71d997a4b2950cced58/dft-road-casualty-statistics-road-safety-open-dataset-data-guide-2025.xlsx). An empty cell is also missing.

**Unknown values.** These codes also count as missing:

| Column | Code | Official meaning |
|---|---|---|
| `speed_limit`, `junction_detail`, `pedestrian_crossing` | 99 | unknown (self reported) |
| `road_surface_conditions` | 9 | unknown (self reported) |
| `road_type`, `weather_conditions` | 9 | Unknown |
| `urban_or_rural_area` | 3 | Unallocated |

There are two reasons:

1. The files do not keep "unknown" and `-1` apart. For 2021 to 2023, unknown junctions in the old column are `-1` in the new one. From 2024 the new column also uses `99`.
2. "Unknown" mostly shows that a person filled in the report without the police, not what the road was like. From 2021 to 2024, 88% to 93% of collisions with these road, crossing, surface and weather codes were slight, against 76% of all collisions. A model could use the code as a hint about the answer.

The second reason is only partly solved. Missing values are still more common in slight collisions, so a model that treats "missing" as a category can still pick up this hint.

Two codes are kept because they still say something: `light_conditions` 7 (dark, street lighting unknown) and `weather_conditions` 8 (other).

**Vehicle flags.** `involves_cycle`, `involves_motorcycle`, `involves_hgv` and `involves_bus` come from the vehicle table, and `involves_pedestrian` from the casualty table. A flag is missing, not "no", when a vehicle has an unknown type and no other vehicle settles the question. "HGV" means a goods vehicle over 3.5 tonnes, so a goods vehicle of unknown weight leaves that flag missing. "Bus" means 17 or more passenger seats.

**Changed codes.** The coding rules changed in 2024. A feature is dropped if more than 1% of its 2024 values are codes never seen in 2021 to 2023. New codes in 2025 become missing and are counted. 2025 is never used to choose features, because it is kept for the final test.

**Columns left out.** `EXCLUDED` in `backend/ml/clean.py` lists them with a reason for each. They give the answer away, or they are personal, such as age, sex and home area.
