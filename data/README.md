# Data

## UK road collisions (STATS19)

**STATS19 describes police-recorded injury road collisions. It does not record harassment.**

SheRoute uses these files for collision-level machine-learning experiments and a separate casualty-level descriptive analysis. The units are not merged into one training table.

## Published women's experience surveys

`make research-data` downloads two official aggregate workbooks into ignored `data/raw/`:

| Source | Coverage and period | What the tables contain |
|---|---|---|
| [ONS harassment findings from the Crime Survey for England and Wales](https://www.ons.gov.uk/peoplepopulationandcommunity/crimeandjustice/datasets/harassmentfindingsfromthecrimesurveyforenglandandwales) | England and Wales, year ending March 2026 | Prevalence by sex and age, types of non-sexual and sexual harassment, and broad settings/locations |
| [DfT Personal Safety on Transport supplementary tables](https://www.gov.uk/government/publications/personal-safety-on-transport) | Great Britain; 4,904 survey respondents; fieldwork March–April 2025 | Perceived safety and reported experiences by sex/age, mode, journey stage, and broad context |

These are survey estimates, not police incident counts or event-level records. Their released workbooks contain no precise harassment coordinates. Suppressed and low-base cells remain marked as published and are never treated as zero. They are served by separate APIs and are not joined to STATS19.

STATS19 casualty records are one row per casualty. Recorded sex categories are Male, Female, and unknown/other codes; sex does not establish gender identity. Casualty-to-collision context is joined on collision year and index with a many-to-one validation. Counts remain casualty-level unless explicitly described as unique collisions. Geographic summaries use the cleaned collision explorer; casualty rows without a match are reported separately.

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

`make ml` does this too, before it runs the study. The files go to `data/raw/`, which is not in the repository. Files that are already there are not downloaded again. To get a fresh copy, delete the file first. The Department sometimes corrects older years, so a later download can differ a little.

### Limits

- Great Britain only: England, Scotland and Wales.
- Only collisions on public roads that the police recorded and in which someone was hurt. Collisions with damage only are not included, and some injuries are never reported.
- A count of collisions is not a level of risk. The files do not say how many people used each road.
- The police and the public fill in these records, so details can be wrong or missing.
- The files say nothing about harassment, crime or how a place feels.

### Cleaning

`backend/ml/clean.py` makes one row per collision. It removes repeated collisions, collisions without coordinates, and coordinates outside the Great Britain latitude/longitude and British National Grid bounds; it counts each removal. Its quality report also gives the missing share of each feature in each year, the codes found in each year, and the number of collisions without a district.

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

**Missing junction details.** `junction_detail` is missing far more often from 2024, when the coding rules changed: in 2.0%, 1.7% and 2.3% of collisions in 2021, 2022 and 2023, then in 6.9% in 2024 and 8.0% in 2025. Take care when you compare junctions between these years.

**Vehicle flags.** `involves_cycle`, `involves_motorcycle`, `involves_hgv` and `involves_bus` come from the vehicle table, and `involves_pedestrian` from the casualty table. A flag is missing, not "no", when a vehicle has an unknown type and no other vehicle settles the question. The same is true for a vehicle or casualty code that never appears in 2021 to 2023, and the report counts these codes. There are none in the 2024 and 2025 files. "HGV" means a goods vehicle over 3.5 tonnes, so a goods vehicle of unknown weight leaves that flag missing. "Bus" means 17 or more passenger seats.

**Changed codes.** The coding rules changed in 2024. A feature is dropped if more than 1% of its 2024 values are codes never seen in 2021 to 2023. New codes in 2024 under this limit stay and are counted. New codes in 2025 become missing and are counted. The real files have none of either. 2025 is never used to choose features, because it is kept for the final test.

**How severity is recorded.** The police can choose a severity, or enter the injuries so that the severity follows from them. `collision_injury_based` says which. The second way was used for 50% of the collisions in 2021, 53% in 2022, 54% in 2023, 59% in 2024 and 87% in 2025. In each year 25% to 27% of these collisions were serious, against 17% to 20% of the others. So the rise in serious collisions, from 21% to 25%, does not have to mean that collisions became worse. The quality report gives these shares. The models never see the column.

**Columns left out.** `EXCLUDED` in `backend/ml/clean.py` lists the columns that must never reach a model. `*` stands for any text.

| Column | Why it is left out |
|---|---|
| `enhanced_*` | Made from the severity, so it gives the answer away. |
| `*_injury_based` | Says how the severity was recorded, so it hints at the answer. |
| `*_adjusted_*` | Made from the severity, so it gives the answer away. |
| `casualty_severity` | The collision severity is the worst casualty severity, so it gives the answer away. |
| `number_of_casualties` | Tied to the severity: when more people are hurt, it is more likely that one is hurt badly. |
| `did_police_officer_attend_scene_of_accident` | Police attend serious collisions more often, so it hints at the answer. |
| `police_force` | Forces record severity in different ways, so a model would learn the force, not the road. |
| `*_historic` | Old coding that is no longer filled in for every row. |
| `sex_of_*` | Personal data. |
| `age_of_driver` | Personal data. |
| `age_of_casualty` | Personal data. |
| `age_band_of_*` | Personal data. |
| `*_imd_decile` | Personal data: how deprived the person's home area is. |
| `lsoa_of_driver` | Personal data: the person's home area. |
| `lsoa_of_casualty` | Personal data: the person's home area. |

### Severity models

```sh
make ml
```

This gets the files that are missing, cleans them, trains the models and writes `data/processed/ml_results.json` plus `data/processed/collision_explorer.parquet`. The API reads these saved results and the compact map table. Trained Random Forest, Isolation Forest and Leeds K-Means artifacts go to `models/`, which is not in the repository.

The explorer serves at most 2,000 rows per request, in a repeatable shuffled order, so a time-ordered source file does not make the map show only its earliest records. It can filter the available years, Leeds K-Means group and Isolation Forest flag. The model outputs are fixed until the pipeline is run again; changing a filter does not retrain a model.

The question is which severity the police recorded: fatal, serious or slight. It is not about how risky a place or a person is.

- **Years.** The models learn from 2021 to 2023. The scores on 2024 choose the settings of the random forest. 2025 is used only to score the finished models: 2025 was held out for the final evaluation.
- **Comparison.** The random forest stands beside two simple methods that read the same inputs: logistic regression, and always giving the most common severity.
- **Missing values.** The main models fill a missing value with the most common value from 2021 to 2023, so that a blank is not a clue. A side check keeps "missing" as a category of its own. Its result is saved under `blanks_kept` and never replaces the main one.

### Groups of collisions

`make ml` also sorts the collisions in Leeds from 2021 to 2024 into groups with K-Means. The result is saved under `hotspots`.

- **Number of groups.** Every number from 4 to 20 is scored with the silhouette on all rows, and the best one is used. All scores are saved.
- **Checks.** The same number of groups is made from 5 random starts and compared. Then the study counts how many collisions in 2025 were within 500 metres of a centre. To compare, it does the same 100 times with random earlier collisions, as many as there are centres. 2025 is used for nothing else here. The groups were made more than once: first trials on 2021 to 2024 led to more random starts, 100 in place of 10. No setting was changed after the first look at 2025.
- **Reading it.** A centre is the middle of a large area, not a spot. K-Means always finds groups. A road with more traffic has more collisions.
- **Severity.** Fatal and serious are counted together, because a small number could point to one collision. Police in Leeds changed how they record severity in April 2021, and many other forces changed later. So the shares cannot be compared with the whole country. They cannot rank the parts of Leeds either, because some groups are small and chance alone can move a share by several points.

### Unusual records

An Isolation Forest marks the 1% of the records that differ most from the others. The result is saved under `anomalies`. **Unusual means rare in the records. It does not mean dangerous.**

- **Years.** It reads all five years, because it describes the records and is not tested on later ones. It does not read the severity. Several settings were tried on these same records. The number of trees, the way blanks are treated and the two limits named below were chosen after seeing those results.
- **Conditions.** A condition is listed when it is at least twice as common among the unusual records as among all records, and when at least 100 unusual records have it. Both must be true for each of 5 random starts. So a very rare condition can be missing, such as fog. A common one can be missing too, when it misses a limit in even one start. A condition on the list can also be common by itself, such as a wet road.
- **Missing values.** They are filled as in the main severity models, so a blank does not make a record unusual. The share of records with a blank is saved apart, and so is the share with an "other" or "unknown" answer. Neither is listed as a condition.
