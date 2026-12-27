"""Turns the raw UK road-collision files (STATS19) into one table with one row per collision.

UK road-collision study. Not about Peshawar and not about harassment.
"""

from pathlib import Path
from typing import Any, NamedTuple

import numpy as np
import pandas as pd

from backend.ml.download import RAW_DIR, YEARS, file_name

# The years a model learns from. They decide which codes count as known.
KNOWN_CODE_YEARS = (2021, 2022, 2023)
DRIFT_CHECK_YEAR = 2024
FINAL_TEST_YEAR = 2025
# A feature is dropped when more than this share of its 2024 values are new codes.
MAX_NEW_CODE_SHARE = 0.01

TARGET = "collision_severity"  # 1 fatal, 2 serious, 3 slight

# Each number in these columns stands for a category, such as 6 for "single carriageway".
CODED = (
    "day_of_week", "speed_limit", "first_road_class", "road_type", "junction_detail", "pedestrian_crossing",
    "light_conditions", "weather_conditions", "road_surface_conditions", "urban_or_rural_area",
)
FLAGS = ("involves_pedestrian", "involves_cycle", "involves_motorcycle", "involves_hgv", "involves_bus")
# Every candidate for model input. `quality["dropped_features"]` names those that are not in the frame.
FEATURES = ("hour_sin", "hour_cos", "month", "number_of_vehicles", *CODED, *FLAGS)

# Columns that describe a row. They are never model inputs.
META = (
    "collision_index", "collision_year", "hour", "location_easting_osgr", "location_northing_osgr",
    "latitude", "longitude", "local_authority_ons_district",
)

# Columns that must never reach the frame. `*` stands for any text.
EXCLUDED = {
    "enhanced_*": "Made from the severity, so it gives the answer away.",
    "*_injury_based": "Says how the severity was recorded, so it hints at the answer.",
    "*_adjusted_*": "Made from the severity, so it gives the answer away.",
    "casualty_severity": "The collision severity is the worst casualty severity, so it gives the answer away.",
    "number_of_casualties": "Tied to the severity: when more people are hurt, it is more likely that one is hurt badly.",
    "did_police_officer_attend_scene_of_accident": "Police attend serious collisions more often, so it hints at the answer.",
    "police_force": "Forces record severity in different ways, so a model would learn the force, not the road.",
    "*_historic": "Old coding that is no longer filled in for every row.",
    "sex_of_*": "Personal data.",
    "age_of_driver": "Personal data.",
    "age_of_casualty": "Personal data.",
    "age_band_of_*": "Personal data.",
    "*_imd_decile": "Personal data: how deprived the person's home area is.",
    "lsoa_of_driver": "Personal data: the person's home area.",
    "lsoa_of_casualty": "Personal data: the person's home area.",
}

# How the police recorded the severity: 1 when it follows from the injuries they entered, 0 when they chose it.
# Only the quality report uses it.
INJURY_BASED = "collision_injury_based"

MISSING = -1
# Codes that the official data guide calls "unknown" or "unallocated". data/README.md says why they count as missing.
UNKNOWN_CODES = {
    "speed_limit": 99,
    "road_type": 9,
    "junction_detail": 99,
    "pedestrian_crossing": 99,
    "weather_conditions": 9,
    "road_surface_conditions": 9,
    "urban_or_rural_area": 3,
}

UNKNOWN_VEHICLE = 99
GOODS_VEHICLE_OF_UNKNOWN_WEIGHT = 98
VEHICLE_TYPES = {
    "involves_cycle": (1,),
    "involves_motorcycle": (2, 3, 4, 5, 23, 97),
    "involves_hgv": (20, 21),  # goods vehicles over 3.5 tonnes
    "involves_bus": (11,),  # 17 or more passenger seats
}
PEDESTRIAN = 3  # casualty_class

COORDINATES = ("location_easting_osgr", "location_northing_osgr", "latitude", "longitude")
COLLISION_COLUMNS = {
    "collision_index": "str",
    "collision_year": "int16",
    "date": "str",
    "time": "str",
    "local_authority_ons_district": "str",
    TARGET: "int8",
    INJURY_BASED: "Int16",
    "number_of_vehicles": "Int16",
    **dict.fromkeys(COORDINATES, "float64"),
    **dict.fromkeys(CODED, "Int16"),
}


class CleanResult(NamedTuple):
    """The cleaned rows, and a report on what was removed or missing that can be saved as JSON.

    In the frame, features are numbers and NaN means missing.
    """

    frame: pd.DataFrame
    quality: dict[str, Any]


def load_clean(raw_dir: Path = RAW_DIR) -> CleanResult:
    """Read the files that `download` saved for every year in YEARS and clean them."""
    collisions = _read(raw_dir, "collision", COLLISION_COLUMNS)
    if not collisions[TARGET].isin([1, 2, 3]).all():
        raise ValueError(f"{TARGET} holds a code other than 1, 2 or 3.")
    # -1 is a real longitude, so only the other coordinates use it as "missing".
    can_be_missing = [*COORDINATES[:3], "number_of_vehicles", *CODED]
    collisions[can_be_missing] = collisions[can_be_missing].mask(collisions[can_be_missing] == MISSING)
    collisions["local_authority_ons_district"] = collisions["local_authority_ons_district"].replace("-1", np.nan)

    is_duplicate = collisions.duplicated("collision_index")
    has_no_place = ~is_duplicate & collisions[list(COORDINATES)].isna().any(axis=1)
    valid_geography = (
        collisions["latitude"].between(49.0, 61.5)
        & collisions["longitude"].between(-8.5, 2.5)
        & collisions["location_easting_osgr"].between(0, 700_000)
        & collisions["location_northing_osgr"].between(0, 1_300_000)
    )
    invalid_coordinates = ~is_duplicate & ~has_no_place & ~valid_geography
    kept = ~is_duplicate & ~has_no_place & ~invalid_coordinates
    frame = collisions[kept].reset_index(drop=True)

    frame["month"] = pd.to_datetime(frame["date"], format="%d/%m/%Y", errors="coerce").dt.month
    frame["hour"] = pd.to_datetime(frame["time"], format="%H:%M", errors="coerce").dt.hour
    frame["hour_sin"] = np.sin(2 * np.pi * frame["hour"] / 24)
    frame["hour_cos"] = np.cos(2 * np.pi * frame["hour"] / 24)
    unseen_in_tables = _add_flags(frame, raw_dir)

    # Counted before any code is changed, so the report shows what the files hold.
    counted = ["hour", *(name for name in FEATURES if name not in ("hour_sin", "hour_cos"))]
    codes_per_year = {name: _codes_per_year(frame, name) for name in counted}
    for name, unknown in UNKNOWN_CODES.items():
        frame[name] = frame[name].mask(frame[name] == unknown)
    dropped, unseen_2024, unseen_2025 = _handle_new_codes(frame)
    missing_per_year = frame[list(FEATURES)].isna().groupby(frame["collision_year"]).mean().round(6)
    is_serious = frame[TARGET] == 2
    injury_based, chosen = frame[INJURY_BASED].isin([1]), frame[INJURY_BASED].isin([0])

    quality = {
        "rows_read": _rows_per_year(collisions),
        "duplicates_removed": _rows_per_year(collisions[is_duplicate]),
        "rows_without_coordinates_removed": _rows_per_year(collisions[has_no_place]),
        "rows_invalid_coordinates_removed": _rows_per_year(collisions[invalid_coordinates]),
        "rows_kept": _rows_per_year(frame),
        "rows_without_district": _rows_per_year(frame[frame["local_authority_ons_district"].isna()]),
        "missing_share": {name: round(float(frame[name].isna().mean()), 6) for name in FEATURES},
        "missing_share_per_year": {
            name: {str(year): float(share) for year, share in missing_per_year[name].items()} for name in FEATURES
        },
        "any_missing_share_per_year": _share_per_year(frame, frame[list(FEATURES)].isna().any(axis=1)),
        "injury_based_share_per_year": _share_per_year(frame[injury_based | chosen], injury_based),
        "serious_share_per_year": {
            "all": _share_per_year(frame, is_serious),
            "injury_based": _share_per_year(frame[injury_based], is_serious),
            "other": _share_per_year(frame[chosen], is_serious),
        },
        "codes_per_year": codes_per_year,
        "dropped_features": dropped,
        "unseen_2024_codes": unseen_2024,
        "unseen_2025_codes": unseen_2025,
        "unseen_vehicle_and_casualty_codes": unseen_in_tables,
    }
    features = [name for name in FEATURES if name not in dropped]
    frame = frame[[*META, *features, TARGET]].astype(dict.fromkeys([*features, "hour"], "float32"))
    return CleanResult(frame, quality)


def _read(raw_dir: Path, table: str, columns: dict[str, str]) -> pd.DataFrame:
    """One table for all years. Only the named columns are read."""
    return pd.concat(
        [pd.read_csv(raw_dir / file_name(table, year), usecols=list(columns), dtype=columns) for year in YEARS],
        ignore_index=True,
    )


def _add_flags(frame: pd.DataFrame, raw_dir: Path) -> dict[str, dict[str, int]]:
    """Add the five flags. Returns how many vehicles and people per year have a code that the known years never used."""
    ids = {"collision_index": "str", "collision_year": "int16"}
    casualties = _read(raw_dir, "casualty", ids | {"casualty_class": "Int16"})
    new_classes = _new_codes(casualties, "casualty_class", (MISSING,))
    frame["involves_pedestrian"] = _flag(frame, casualties, "casualty_class", (PEDESTRIAN,), (MISSING, *new_classes))

    vehicles = _read(raw_dir, "vehicle", ids | {"vehicle_type": "Int16"})
    new_types = _new_codes(vehicles, "vehicle_type", (MISSING, UNKNOWN_VEHICLE))
    for name, types in VEHICLE_TYPES.items():
        unclear = (MISSING, UNKNOWN_VEHICLE, *new_types)
        if name == "involves_hgv":
            unclear += (GOODS_VEHICLE_OF_UNKNOWN_WEIGHT,)
        frame[name] = _flag(frame, vehicles, "vehicle_type", types, unclear)

    unseen = {}
    for rows, column, codes in ((vehicles, "vehicle_type", new_types), (casualties, "casualty_class", new_classes)):
        in_frame = rows["collision_index"].isin(frame["collision_index"])
        unseen[column] = _rows_per_year(rows[in_frame & rows[column].isin(codes)])
    return unseen


def _new_codes(rows: pd.DataFrame, column: str, unknown: tuple[int, ...]) -> list[int]:
    """Codes that the known years never used. Nobody has checked what they mean, so they must not count as "no"."""
    in_known_years = rows["collision_year"].isin(KNOWN_CODE_YEARS)
    known = rows.loc[in_known_years, column].dropna().unique()
    return sorted(set(rows[column].dropna().unique()) - set(known) - set(unknown))


def _flag(
    frame: pd.DataFrame, people_or_vehicles: pd.DataFrame, column: str, yes: tuple[int, ...], unclear: tuple[int, ...]
) -> pd.Series:
    """1 when the collision has one of the `yes` codes, 0 when it has none, missing when that is not known."""
    codes, owners = people_or_vehicles[column], people_or_vehicles["collision_index"]
    found = frame["collision_index"].isin(owners[codes.isin(yes)])
    not_known = frame["collision_index"].isin(owners[codes.isna() | codes.isin(unclear)])
    has_rows = frame["collision_index"].isin(owners)
    return found.astype("float32").mask(~found & (not_known | ~has_rows))


def _handle_new_codes(frame: pd.DataFrame) -> tuple[dict[str, str], dict[str, int], dict[str, int]]:
    """Find codes that the known years never used.

    2024 decides whether a feature is dropped. 2025 decides nothing: its new codes become missing.
    Returns the dropped features, and how many new codes the other features have in 2024 and in 2025.
    """
    dropped, unseen_2024, unseen_2025 = {}, {}, {}
    years = frame["collision_year"]
    for name in CODED:
        values = frame[name]
        known = values[years.isin(KNOWN_CODE_YEARS)].dropna().unique()
        is_new = values.notna() & ~values.isin(known)
        in_check_year = years == DRIFT_CHECK_YEAR
        new_count, value_count = int(is_new[in_check_year].sum()), int(values[in_check_year].count())
        if new_count > MAX_NEW_CODE_SHARE * value_count:
            dropped[name] = (
                f"{new_count / value_count:.1%} of its {DRIFT_CHECK_YEAR} values are codes never seen in "
                f"{KNOWN_CODE_YEARS[0]}-{KNOWN_CODE_YEARS[-1]}. The limit is {MAX_NEW_CODE_SHARE:.0%}."
            )
            continue
        unseen_2024[name] = new_count
        is_new_2025 = is_new & (years == FINAL_TEST_YEAR)
        unseen_2025[name] = int(is_new_2025.sum())
        frame[name] = values.mask(is_new_2025)
    return dropped, unseen_2024, unseen_2025


def _rows_per_year(rows: pd.DataFrame) -> dict[str, int]:
    counts = rows["collision_year"].value_counts()
    return {str(year): int(counts.get(year, 0)) for year in YEARS}


def _share_per_year(rows: pd.DataFrame, is_so: pd.Series) -> dict[str, float]:
    """The share of these rows for which `is_so` is true. A year without rows is left out."""
    shares = is_so[rows.index].groupby(rows["collision_year"]).mean()
    return {str(year): round(float(share), 6) for year, share in shares.items()}


def _codes_per_year(frame: pd.DataFrame, name: str) -> dict[str, dict[str, int]]:
    """How often each code appears in each year, such as {"2021": {"1": 40, "missing": 2}}."""
    report: dict[str, dict[str, int]] = {}
    for (year, code), count in frame.groupby(["collision_year", name], dropna=False).size().items():
        report.setdefault(str(year), {})["missing" if pd.isna(code) else str(int(code))] = int(count)
    return report
