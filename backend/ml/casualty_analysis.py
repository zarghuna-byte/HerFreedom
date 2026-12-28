"""Descriptive casualty-level sex and age summaries from official STATS19 rows.

Sex is the field name used by STATS19. Values 1 and 2 are reported as male/female
categories; other values remain unclassified. These categories are not gender identity.
"""
import json
from pathlib import Path

import pandas as pd

from backend.config import REPO_ROOT

from backend.ml.download import YEARS, file_name

CASUALTY_FIELDS = [
    "collision_index", "collision_year", "casualty_reference", "sex_of_casualty",
    "age_of_casualty", "age_band_of_casualty", "casualty_severity",
]
SEX = {1: "Male", 2: "Female"}
SEVERITY = {1: "Fatal", 2: "Serious", 3: "Slight"}
# The bands of the official data guide. The number in front keeps them in order.
AGE_BANDS = {
    1: "01 | 0 to 5", 2: "02 | 6 to 10", 3: "03 | 11 to 15", 4: "04 | 16 to 20", 5: "05 | 21 to 25", 6: "06 | 26 to 35",
    7: "07 | 36 to 45", 8: "08 | 46 to 55", 9: "09 | 56 to 65", 10: "10 | 66 to 75", 11: "11 | Over 75",
}
AREA = {1: "Urban", 2: "Rural"}
# In data/processed. The app reads only this file.
SUMMARY_FILE = "casualty_summary.json"


def casualty_summary(raw_dir: Path, explorer_file: Path | None = None) -> dict:
    parts = []
    for year in YEARS:
        file = raw_dir / file_name("casualty", year)
        if not file.exists():
            raise FileNotFoundError(file)
        part = pd.read_csv(file, usecols=CASUALTY_FIELDS, dtype={"collision_index": "string"}, low_memory=False)
        part["collision_year"] = year
        parts.append(part)
    all_rows = pd.concat(parts, ignore_index=True)
    key = ["collision_year", "collision_index", "casualty_reference"]
    duplicates = int(all_rows.duplicated(key).sum())
    all_rows = all_rows.drop_duplicates(key)
    known = all_rows[all_rows["sex_of_casualty"].isin(SEX)].copy()
    known["sex"] = known["sex_of_casualty"].map(SEX)
    known["severity"] = known["casualty_severity"].map(SEVERITY).fillna("Unknown code")
    known["age_group"] = known["age_band_of_casualty"].map(AGE_BANDS).fillna("12 | Not known")
    sex_severity = known.groupby(["sex", "severity"], observed=True).size().to_dict()
    sex_age = known.groupby(["sex", "age_group"], observed=True).size().to_dict()
    yearly = known.groupby(["collision_year", "sex"], observed=True).size().to_dict()
    counts = known["sex"].value_counts().to_dict()
    geographic = {"joined_casualty_rows": 0, "unmatched_casualty_rows": len(known), "female_collision_count": None,
                  "female_casualties_by_district": {}, "circumstances_by_sex": {}}
    if explorer_file is not None and explorer_file.exists():
        collisions = pd.read_parquet(explorer_file, columns=[
            "collision_index", "collision_year", "local_authority_ons_district", "collision_severity",
            "hour", "speed_limit", "urban_or_rural_area",
        ])
        collisions["collision_index"] = collisions["collision_index"].astype("string")
        joined = known.merge(collisions, on=["collision_index", "collision_year"], how="left", validate="many_to_one")
        geographic["joined_casualty_rows"] = int(joined["collision_severity"].notna().sum())
        geographic["unmatched_casualty_rows"] = int(joined["collision_severity"].isna().sum())
        female = joined[joined["sex"] == "Female"]
        geographic["female_collision_count"] = int(female.loc[female["collision_severity"].notna(), ["collision_year", "collision_index"]].drop_duplicates().shape[0])
        district = female["local_authority_ons_district"].dropna().value_counts()
        geographic["female_casualties_by_district"] = {str(k): int(v) for k, v in district.items()}
        for field in ("collision_severity", "urban_or_rural_area", "speed_limit"):
            words = {"collision_severity": SEVERITY, "urban_or_rural_area": AREA}.get(field)
            values = joined[field].map(words) if words else joined[field].where(joined[field] > 0).astype("Int64")
            group = joined.assign(**{field: values}).dropna(subset=[field]).groupby(["sex", field], observed=True).size()
            geographic["circumstances_by_sex"][field] = {f"{sex}|{value}": int(n) for (sex, value), n in group.items()}
    total = len(all_rows)
    unclassified = total - len(known)
    return {
        "source": "Department for Transport STATS19 casualty files",
        "years": [int(y) for y in YEARS], "casualty_rows": total,
        "classified_sex_rows": len(known), "unclassified_sex_rows": unclassified,
        "duplicate_casualty_keys_removed": duplicates,
        "sex_counts": counts,
        "severity_counts": {f"{s}|{v}": int(n) for (s, v), n in sex_severity.items()},
        "age_band_counts": {f"{s}|{a}": int(n) for (s, a), n in sex_age.items()},
        "year_counts": {f"{y}|{s}": int(n) for (y, s), n in yearly.items()},
        "geographic_and_collision_context": geographic,
        "note": (
            "Each row is a casualty, not a collision. Female/male are the dataset's recorded sex categories, "
            "not gender identity. Unknown and other codes are excluded from these comparisons. A collision can "
            "have multiple casualties; collision counts must not be inferred by summing these rows."
        ),
    }


def save_casualty_summary(data_dir: Path = REPO_ROOT / "data") -> Path:
    """Totals only, so the file is small and holds nothing about one person."""
    processed = data_dir / "processed"
    summary = casualty_summary(data_dir / "raw", processed / "collision_explorer.parquet")
    file = processed / SUMMARY_FILE
    part = file.with_name(file.name + ".part")
    part.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    part.replace(file)
    return file


if __name__ == "__main__":
    print(save_casualty_summary().name)
